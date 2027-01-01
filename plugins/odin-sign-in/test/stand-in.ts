// A stand-in for an installation at two addresses. The public one has the OpenID Connect surface the plugin uses: it signs
// identity tokens with a key of its own and publishes it, and it checks the PKCE verifier of every code it answers. The
// other is the proxy that holds the installation's keys: the users, the groups and Saga's door for spans are there alone.

import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

export const CLIENT_ID = "cli_pi_roam";

export type StandInUser = {
	id: string;
	display_name: string;
	status: "active" | "suspended";
	role: string;
	groups: string[];
};

export type StandInGroup = { id: string; name: string };

/** Who the next identity token names. */
export type Identity = { sub: string; name?: string; email?: string; role?: string };

/** What the next identity token gets wrong. */
export type Tamper = "signature" | "audience" | "issuer" | "nonce" | "expired" | undefined;

export type Authorization = {
	clientId: string;
	redirectUri: string;
	state: string;
	nonce: string;
	challenge: string;
};

export type StandIn = {
	/** The installation's base address. */
	readonly origin: string;
	readonly issuer: string;
	readonly jwks: string;
	/** The address of the proxy. */
	readonly serviceURL: string;
	users: StandInUser[];
	groups: StandInGroup[];
	next: Identity;
	tamper: Tamper;
	/** True: the users and the groups answer 503. */
	down: boolean;
	/** The list of users waits for `release`; `asked` resolves once somebody wants it. */
	holdUsers(): { readonly asked: Promise<void>; readonly release: () => void };
	/** Every authorization request it saw. */
	readonly seen: Authorization[];
	/** The body of every post of spans. */
	readonly traces: string[];
	/** An identity token for `claims`, signed with its key. */
	sign(claims: Record<string, unknown>): Promise<string>;
	/** A new key under the same id: what a key replaced without a new id looks like. */
	rotate(): Promise<void>;
	close(): Promise<void>;
};

type Code = { clientId: string; redirectUri: string; nonce: string; challenge: string };

/** Starts the stand-in on two ports of its own. */
export async function startStandIn(): Promise<StandIn> {
	let pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
	let jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
	const kid = "stand-in";
	const codes = new Map<string, Code>();
	let held: { readonly asked: () => void; readonly released: Promise<void> } | undefined;

	const sign = async (claims: Record<string, unknown>): Promise<string> => {
		const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
		const input = `${part({ alg: "ES256", typ: "JWT", kid })}.${part(claims)}`;
		const signature = await crypto.subtle.sign(
			{ name: "ECDSA", hash: "SHA-256" },
			pair.privateKey,
			new TextEncoder().encode(input),
		);
		return `${input}.${Buffer.from(signature).toString("base64url")}`;
	};

	const standIn: StandIn = {
		origin: "",
		issuer: "",
		jwks: "",
		serviceURL: "",
		users: [],
		groups: [],
		next: { sub: "usr_nobody" },
		tamper: undefined,
		down: false,
		holdUsers: () => {
			const asked = Promise.withResolvers<void>();
			const released = Promise.withResolvers<void>();
			held = { asked: asked.resolve, released: released.promise };
			const release = () => {
				held = undefined;
				released.resolve();
			};
			return { asked: asked.promise, release };
		},
		seen: [],
		traces: [],
		sign,
		rotate: async () => {
			pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
			jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
		},
		close: async () => {
			for (const server of [site, proxy]) await new Promise<void>((resolve) => server.close(() => resolve()));
		},
	};

	const site = serve(handle);
	const proxy = serve(handleKeyed);
	const origin = await listen(site);
	Object.assign(standIn, {
		origin,
		serviceURL: await listen(proxy),
		issuer: `${origin}/heimdall`,
		jwks: `${origin}/heimdall/.well-known/jwks.json`,
	});

	async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
		const url = new URL(request.url ?? "/", origin);
		const json = (status: number, value: unknown) => {
			response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
		};
		if (url.pathname === "/heimdall/.well-known/openid-configuration")
			return json(200, {
				issuer: standIn.issuer,
				authorization_endpoint: `${origin}/heimdall/authorize`,
				token_endpoint: `${origin}/heimdall/token`,
				jwks_uri: standIn.jwks,
			});
		if (url.pathname === "/heimdall/.well-known/jwks.json")
			return json(200, { keys: [{ ...jwk, kid, alg: "ES256", use: "sig" }] });
		if (url.pathname === "/heimdall/authorize") {
			const query = url.searchParams;
			const authorization: Authorization = {
				clientId: query.get("client_id") ?? "",
				redirectUri: query.get("redirect_uri") ?? "",
				state: query.get("state") ?? "",
				nonce: query.get("nonce") ?? "",
				challenge: query.get("code_challenge") ?? "",
			};
			standIn.seen.push(authorization);
			const code = randomBytes(16).toString("base64url");
			codes.set(code, {
				clientId: authorization.clientId,
				redirectUri: authorization.redirectUri,
				nonce: authorization.nonce,
				challenge: authorization.challenge,
			});
			const back = new URL(authorization.redirectUri);
			back.searchParams.set("code", code);
			back.searchParams.set("state", authorization.state);
			response.writeHead(302, { location: back.toString() }).end();
			return;
		}
		if (url.pathname === "/heimdall/token" && request.method === "POST") {
			const form = new URLSearchParams(await text(request));
			const code = codes.get(form.get("code") ?? "");
			const verifier = form.get("code_verifier") ?? "";
			const challenge = createHash("sha256").update(verifier).digest("base64url");
			if (
				code === undefined ||
				form.get("grant_type") !== "authorization_code" ||
				form.get("client_id") !== code.clientId ||
				form.get("redirect_uri") !== code.redirectUri ||
				challenge !== code.challenge
			)
				return json(400, { error: "invalid_grant" });
			codes.delete(form.get("code") ?? "");
			const now = Math.floor(Date.now() / 1000);
			const tamper = standIn.tamper;
			const identity = standIn.next;
			const token = await sign({
				iss: tamper === "issuer" ? `${origin}/other` : standIn.issuer,
				sub: identity.sub,
				aud: tamper === "audience" ? "cli_other" : code.clientId,
				iat: now,
				exp: tamper === "expired" ? now - 10 : now + 600,
				nonce: tamper === "nonce" ? "another-nonce" : code.nonce,
				...(identity.name === undefined ? {} : { name: identity.name }),
				...(identity.email === undefined ? {} : { email: identity.email }),
				...(identity.role === undefined ? {} : { role: identity.role }),
			});
			const parts = token.split(".");
			const signature = Buffer.from(parts[2] ?? "", "base64url");
			if (tamper === "signature") signature[0] = (signature[0] ?? 0) ^ 0xff;
			return json(200, {
				access_token: "at",
				token_type: "Bearer",
				expires_in: 600,
				id_token: `${parts[0]}.${parts[1]}.${signature.toString("base64url")}`,
			});
		}
		json(404, { error: "not_found" });
	}

	async function handleKeyed(request: IncomingMessage, response: ServerResponse): Promise<void> {
		const url = new URL(request.url ?? "/", standIn.serviceURL);
		const json = (status: number, value: unknown) => {
			response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
		};
		// The proxy would replace it; the plugin has none to send.
		if (request.headers.authorization !== undefined) return json(400, { error: "unexpected_authorization" });
		if (url.pathname === "/heimdall/v1/users" || url.pathname === "/heimdall/v1/groups") {
			if (standIn.down) return json(503, { error: "store_unavailable" });
			if (url.pathname === "/heimdall/v1/groups") return json(200, { groups: standIn.groups });
			if (held !== undefined) {
				held.asked();
				await held.released;
			}
			const limit = Number(url.searchParams.get("limit") ?? "200");
			const from = Number(url.searchParams.get("cursor") ?? "0");
			const page = standIn.users.slice(from, from + limit);
			const next = from + page.length;
			return json(200, { users: page, next_cursor: next < standIn.users.length ? String(next) : null });
		}
		if (url.pathname === "/saga/v1/spans" && request.method === "POST") {
			standIn.traces.push(await text(request));
			return json(202, { accepted: 1 });
		}
		json(404, { error: "not_found" });
	}

	return standIn;
}

function serve(handle: (request: IncomingMessage, response: ServerResponse) => Promise<void>): Server {
	return createServer((request, response) => {
		handle(request, response).catch(() => {
			response.writeHead(500, { "content-type": "application/json" }).end('{"error":"server_error"}');
		});
	});
}

/** Starts `server` on a free port; its address. */
async function listen(server: Server): Promise<string> {
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	return `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;
}

async function text(request: IncomingMessage): Promise<string> {
	const chunks: Buffer[] = [];
	for await (const chunk of request) chunks.push(Buffer.from(chunk));
	return Buffer.concat(chunks).toString("utf8");
}
