// Heimdall's OpenID Connect doors, used from the server: the discovery document and the key set (kept in memory), the
// authorization address with PKCE, the code exchange and the check of the identity token. The standard library only.

import { createHash, randomBytes } from "node:crypto";

/** How long a fetched document is kept. */
const KEEP_MS = 10 * 60_000;
/** How long a request to Heimdall may take. */
const REQUEST_MS = 10_000;
/** How long an unknown key may wait for a refetch. */
const REFETCH_MS = 60_000;
/** How long a sign-in attempt's state lives. */
export const ATTEMPT_MS = 10 * 60_000;
/** How long a finished sign-in waits for its page to fetch it. */
export const HANDOVER_MS = 60_000;

/** Heimdall's endpoints for one installation. */
export type Endpoints = {
	readonly issuer: string;
	readonly authorization: string;
	readonly token: string;
	readonly jwks: string;
};

/** What the identity token says of the person who signed in. */
export type Claims = {
	readonly sub: string;
	readonly name?: string;
	readonly email?: string;
	readonly role?: string;
};

/** A failed step of a sign-in. Its text is fixed: it never holds a value from Heimdall's answer. */
export class OidcError extends Error {}

/** A new random id: a state, a nonce or a hand-over id. */
export function newId(): string {
	return randomBytes(32).toString("base64url");
}

/** A new PKCE code verifier: 64 characters of the alphabet Heimdall takes. */
export function newVerifier(): string {
	return randomBytes(48).toString("base64url");
}

/** The PKCE challenge of `verifier`: base64url of its SHA-256, without padding. */
export function challengeOf(verifier: string): string {
	return createHash("sha256").update(verifier).digest("base64url");
}

/** Values kept for a while under a single-use id, the oldest dropped when there are too many. */
export class Attempts<T> {
	readonly #entries = new Map<string, { readonly value: T; readonly until: number }>();
	readonly #most: number;

	constructor(most = 1000) {
		this.#most = most;
	}

	/** Keeps `value` under a new id for `ms` milliseconds and answers the id. */
	put(value: T, ms: number, now = Date.now()): string {
		if (this.#entries.size >= this.#most) {
			const oldest = this.#entries.keys().next().value;
			if (oldest !== undefined) this.#entries.delete(oldest);
		}
		const id = newId();
		this.#entries.set(id, { value, until: now + ms });
		return id;
	}

	/** The value kept under `id`, once: a second ask, or one too late, answers nothing. */
	take(id: string, now = Date.now()): T | undefined {
		const held = this.#entries.get(id);
		if (held === undefined) return undefined;
		this.#entries.delete(id);
		return held.until > now ? held.value : undefined;
	}
}

/** Heimdall's OpenID Connect surface of one installation. */
export class Oidc {
	#endpoints: { readonly at: number; readonly value: Endpoints } | undefined;
	#keys: { readonly at: number; readonly keys: ReadonlyMap<string, CryptoKey> } | undefined;
	#refetchedAt = 0;
	readonly #now: () => number;

	constructor(now: () => number = Date.now) {
		this.#now = now;
	}

	/** The endpoints of the installation at `baseURL`. */
	async endpoints(baseURL: string): Promise<Endpoints> {
		const kept = this.#endpoints;
		if (kept !== undefined && this.#now() - kept.at < KEEP_MS) return kept.value;
		const answer = await json(`${baseURL.replace(/\/+$/, "")}/heimdall/.well-known/openid-configuration`);
		const value = endpointsOf(answer);
		this.#endpoints = { at: this.#now(), value };
		return value;
	}

	/** The address a browser is sent to for one sign-in attempt. */
	authorize(endpoints: Endpoints, attempt: Attempt): string {
		const query = new URLSearchParams({
			response_type: "code",
			client_id: attempt.clientId,
			redirect_uri: attempt.redirectUri,
			scope: "openid email profile",
			state: attempt.state,
			nonce: attempt.nonce,
			code_challenge: challengeOf(attempt.verifier),
			code_challenge_method: "S256",
		});
		return `${endpoints.authorization}?${query.toString()}`;
	}

	/** The identity token Heimdall answers for an authorization code. */
	async exchange(endpoints: Endpoints, attempt: Attempt & { readonly code: string }): Promise<string> {
		const body = new URLSearchParams({
			grant_type: "authorization_code",
			client_id: attempt.clientId,
			redirect_uri: attempt.redirectUri,
			code: attempt.code,
			code_verifier: attempt.verifier,
		});
		const answer = await json(endpoints.token, {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
			body: body.toString(),
		});
		const token = isRecord(answer) && typeof answer.id_token === "string" ? answer.id_token : undefined;
		if (token === undefined) throw new OidcError("the token endpoint answered no identity token");
		return token;
	}

	/** The claims of `token`, once its signature and its issuer, audience, nonce and times are checked. */
	async claims(token: string, expected: Expected): Promise<Claims> {
		const parts = token.split(".");
		if (parts.length !== 3) throw new OidcError("the identity token is not a JWT");
		const header = decode(parts[0]);
		const payload = decode(parts[1]);
		if (!isRecord(header) || header.alg !== "ES256" || typeof header.kid !== "string")
			throw new OidcError("the identity token is not signed with ES256");
		const input = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
		const signature = new Uint8Array(Buffer.from(parts[2] ?? "", "base64url"));
		if (!(await this.#signed(header.kid, expected.jwks, signature, input)))
			throw new OidcError("the signature of the identity token is not valid");
		if (!isRecord(payload)) throw new OidcError("the identity token holds no claims");
		const now = Math.floor(this.#now() / 1000);
		if (payload.iss !== expected.issuer) throw new OidcError("the identity token is of another issuer");
		const audience = payload.aud;
		if (audience !== expected.clientId && !(Array.isArray(audience) && audience.includes(expected.clientId)))
			throw new OidcError("the identity token is for another client");
		if (typeof payload.exp !== "number" || payload.exp <= now) throw new OidcError("the identity token has expired");
		if (typeof payload.iat !== "number" || payload.iat > now + 60)
			throw new OidcError("the identity token is not valid yet");
		if (payload.nonce !== expected.nonce) throw new OidcError("the identity token answers another sign-in");
		if (typeof payload.sub !== "string" || payload.sub === "") throw new OidcError("the identity token names nobody");
		return {
			sub: payload.sub,
			name: text(payload.name),
			email: text(payload.email),
			role: text(payload.role),
		};
	}

	/**
	 * Whether `signature` is the signature of `input` under the key `kid` of the set at `jwks`. A key that was replaced
	 * under its id costs one more look at the set, at most once a minute.
	 */
	async #signed(kid: string, jwks: string, signature: BufferSource, input: BufferSource): Promise<boolean> {
		const key = await this.#key(kid, jwks, false);
		if (await verifies(key, signature, input)) return true;
		const again = await this.#key(kid, jwks, true);
		return again !== key && (await verifies(again, signature, input));
	}

	/** The key `kid` of the set at `jwks`: the kept one, or the set fetched again, at most once a minute. */
	async #key(kid: string, jwks: string, again: boolean): Promise<CryptoKey> {
		const kept = this.#keys;
		const known = kept?.keys.get(kid);
		if (!again && known !== undefined && this.#now() - kept!.at < KEEP_MS) return known;
		if (kept !== undefined && this.#now() - this.#refetchedAt < REFETCH_MS) {
			if (known !== undefined) return known;
			throw new OidcError("the identity token names a key Heimdall does not publish");
		}
		this.#refetchedAt = this.#now();
		const answer = await json(jwks);
		const keys = new Map<string, CryptoKey>();
		for (const entry of isRecord(answer) && Array.isArray(answer.keys) ? answer.keys : []) {
			if (
				!isRecord(entry) ||
				entry.kty !== "EC" ||
				entry.crv !== "P-256" ||
				typeof entry.kid !== "string" ||
				typeof entry.x !== "string" ||
				typeof entry.y !== "string"
			)
				continue;
			try {
				keys.set(
					entry.kid,
					await crypto.subtle.importKey(
						"jwk",
						{ kty: "EC", crv: "P-256", x: entry.x, y: entry.y, ext: true },
						{ name: "ECDSA", namedCurve: "P-256" },
						false,
						["verify"],
					),
				);
			} catch {
				// A key this client cannot use is left out; the token that names it is refused.
			}
		}
		this.#keys = { at: this.#now(), keys };
		const key = keys.get(kid);
		if (key === undefined) throw new OidcError("the identity token names a key Heimdall does not publish");
		return key;
	}
}

/** One sign-in attempt: who asks, where the answer comes back, and what proves it. */
export type Attempt = {
	readonly clientId: string;
	readonly redirectUri: string;
	readonly state: string;
	readonly nonce: string;
	readonly verifier: string;
};

/** What an identity token must answer to. */
export type Expected = {
	readonly issuer: string;
	readonly clientId: string;
	readonly nonce: string;
	readonly jwks: string;
};

/** Whether `signature` is the ECDSA P-256 signature of `input` under `key`. */
async function verifies(key: CryptoKey, signature: BufferSource, input: BufferSource): Promise<boolean> {
	try {
		return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, signature, input);
	} catch {
		return false;
	}
}

async function json(url: string, init?: RequestInit): Promise<unknown> {
	let answer: Response;
	try {
		answer = await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_MS) });
	} catch {
		throw new OidcError("Heimdall could not be reached");
	}
	if (!answer.ok) throw new OidcError(`Heimdall answered ${answer.status}`);
	try {
		return await answer.json();
	} catch {
		throw new OidcError("Heimdall answered something that is not JSON");
	}
}

function endpointsOf(answer: unknown): Endpoints {
	const read = (name: string): string => {
		const value = isRecord(answer) ? answer[name] : undefined;
		if (typeof value !== "string" || value === "") throw new OidcError("the discovery document is incomplete");
		return value;
	};
	return {
		issuer: read("issuer"),
		authorization: read("authorization_endpoint"),
		token: read("token_endpoint"),
		jwks: read("jwks_uri"),
	};
}

function decode(part: string): unknown {
	try {
		return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
	} catch {
		throw new OidcError("the identity token is not a JWT");
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
	return typeof value === "string" && value !== "" ? value : undefined;
}
