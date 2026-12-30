// The sign-in provider `odin`: a browser is sent to Heimdall, comes back with a code, and the plugin turns the identity
// token into a Pi Roam sign-in. The token reaches the page the way Pi Roam's own link pages hand one over: the page
// asks for it once and keeps it in the origin's storage.

import { type Context, type PersonId, type Reference, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import type { HttpRequest, HttpResponse, People } from "@earendil-works/pi-roam/v1/server";
import type { SignInFlow, SignInProvider } from "@earendil-works/pi-roam/v1/server/sign-in";
import type { OdinSettings } from "./config.ts";
import { messages } from "./messages.ts";
import { ATTEMPT_MS, Attempts, type Claims, HANDOVER_MS, newId, newVerifier, type Oidc } from "./oidc.ts";
import { PROVIDER, type RosterSync } from "./roster.ts";

/** Where the provider's routes live, and where Heimdall sends the browser back to. */
const PREFIX = "/_pi-roam/sign-in/odin/";
const CALLBACK = `${PREFIX}callback`;
const HANDOVER = `${PREFIX}token`;
const NO_STORE = { "Cache-Control": "no-store" };

/** What one attempt keeps between its start and its callback. */
type Pending = { readonly nonce: string; readonly verifier: string; readonly redirectUri: string };

/** What a callback came to: a sign-in, or why none was issued. */
type Outcome =
	| { readonly kind: "token"; readonly token: string }
	| { readonly kind: "refused" }
	| { readonly kind: "not-owner" };

export type SignInDeps = {
	readonly settings: () => OdinSettings | undefined;
	readonly oidc: Oidc;
	readonly roster: RosterSync;
	readonly flow: Reference<typeof SignInFlow>;
	readonly people: Reference<typeof People>;
	readonly report: (what: string, error: unknown, context: Context) => void;
};

/** The provider: its name is the prefix of its routes under `/_pi-roam/sign-in/`. */
export function odinProvider(deps: SignInDeps): SignInProvider {
	const attempts = new Attempts<Pending>();
	const handovers = new Attempts<string>();
	return {
		name: PROVIDER,
		title: messages.message("signInWithOdin"),
		routes: {
			"GET /": async (request, context) => {
				const settings = deps.settings();
				if (settings === undefined) return page(request.nonce, messages("notConfigured"));
				try {
					const endpoints = await deps.oidc.endpoints(settings.baseURL);
					const nonce = newId();
					const verifier = newVerifier();
					const redirectUri = `${request.origin}${CALLBACK}`;
					// The attempt's id is the state: one look at the callback spends it.
					const state = attempts.put({ nonce, verifier, redirectUri }, ATTEMPT_MS);
					const to = deps.oidc.authorize(endpoints, {
						clientId: settings.clientId,
						redirectUri,
						state,
						nonce,
						verifier,
					});
					return { kind: "redirect", to, status: 302, headers: NO_STORE };
				} catch (error) {
					deps.report("odin: a sign-in could not be started", error, context);
					return page(request.nonce, messages("failed"));
				}
			},
			"GET /callback": async (request, context) => {
				const settings = deps.settings();
				if (settings === undefined) return page(request.nonce, messages("notConfigured"));
				if (request.query.get("error") !== null) return page(request.nonce, messages("refused"));
				const state = request.query.get("state");
				const code = request.query.get("code");
				const pending = state === null ? undefined : attempts.take(state);
				if (pending === undefined || code === null || state === null)
					return page(request.nonce, messages("failed"));
				try {
					const endpoints = await deps.oidc.endpoints(settings.baseURL);
					const token = await deps.oidc.exchange(endpoints, {
						clientId: settings.clientId,
						redirectUri: pending.redirectUri,
						state,
						nonce: pending.nonce,
						verifier: pending.verifier,
						code,
					});
					const claims = await deps.oidc.claims(token, {
						issuer: endpoints.issuer,
						clientId: settings.clientId,
						nonce: pending.nonce,
						jwks: endpoints.jwks,
					});
					const outcome = await signIn(deps, settings, claims, request, context);
					if (outcome.kind === "refused") return page(request.nonce, messages("refused"));
					if (outcome.kind === "not-owner") return page(request.nonce, messages("notOwner"));
					return handoverPage(request.nonce, handovers.put(outcome.token, HANDOVER_MS));
				} catch (error) {
					deps.report("odin: a sign-in could not be finished", error, context);
					return page(request.nonce, messages("failed"));
				}
			},
			"POST /token": async (request): Promise<HttpResponse> => {
				const body = await request.json().catch(() => undefined);
				const id = isRecord(body) && typeof body.handover === "string" ? body.handover : undefined;
				const token = id === undefined ? undefined : handovers.take(id);
				if (token === undefined)
					return { kind: "json", status: 403, value: { refused: "invalid" }, headers: NO_STORE };
				return { kind: "json", value: { token, open: "/" }, headers: NO_STORE };
			},
		},
	};
}

/** The sign-in a verified identity gets, or why it gets none. */
async function signIn(
	deps: SignInDeps,
	settings: OdinSettings,
	claims: Claims,
	request: HttpRequest,
	context: Context,
): Promise<Outcome> {
	const subject = claims.sub;
	const label = browserLabel(request.headers.get("user-agent"));
	if (settings.ownerBinding === "heimdall-owner" && claims.role === "owner") {
		// Heimdall's owner becomes this Pi's owner, once: a Pi whose owner is bound to another Odin identity keeps it.
		const owner = await deps.people.owner({}, context);
		const bound = await boundTo(deps.flow, owner.person, context);
		if (bound.length > 0 && !bound.includes(subject)) return { kind: "not-owner" };
		if (bound.length === 0) await deps.flow.identify({ provider: PROVIDER, subject, person: owner.person }, context);
		const done = await deps.flow.complete(
			{ provider: PROVIDER, subject, name: owner.name, makes: "none", label, kind: "browser" },
			context,
		);
		return done.kind === "signed-in" ? { kind: "token", token: done.issued.token } : { kind: "refused" };
	}
	// Only people of Odin's roster enter: one that is not enrolled yet asks for a pass first.
	if ((await deps.flow.personOf({ provider: PROVIDER, subject }, context)) === null)
		await deps.roster.syncNow(context);
	const done = await deps.flow.complete(
		{ provider: PROVIDER, subject, name: nameOf(claims), makes: "none", label, kind: "browser" },
		context,
	);
	return done.kind === "signed-in" ? { kind: "token", token: done.issued.token } : { kind: "refused" };
}

/** The subjects of provider `odin` that are identities of person `person`. */
async function boundTo(flow: Reference<typeof SignInFlow>, person: PersonId, context: Context): Promise<string[]> {
	const found = await flow.identities.ofPerson.page({ person }, 100, context);
	return found.items.filter((identity) => identity.provider === PROVIDER).map((identity) => identity.subject);
}

/** The name a new person would get: the token's, else its address, else its subject; at most 200 characters. */
function nameOf(claims: Claims): string {
	const name = claims.name ?? claims.email ?? claims.sub;
	return name.slice(0, 200);
}

/** The browsers a `User-Agent` names, the first that matches (Edge and Opera also say Chrome; Chrome says Safari). */
const BROWSERS: readonly (readonly [RegExp, string])[] = [
	[/\bEdg(e|A|iOS)?\//, "Edge"],
	[/\bOPR\/|\bOpera\b/, "Opera"],
	[/\bSamsungBrowser\//, "Samsung Internet"],
	[/\bFirefox\/|\bFxiOS\//, "Firefox"],
	[/\bCriOS\/|\bChrome\//, "Chrome"],
	[/\bSafari\//, "Safari"],
];

/** The systems a `User-Agent` names, the first that matches (Android says Linux; an iPhone says Mac OS X). */
const SYSTEMS: readonly (readonly [RegExp, string])[] = [
	[/\bAndroid\b/, "Android"],
	[/\biPhone\b/, "iPhone"],
	[/\biPad\b/, "iPad"],
	[/\bCrOS\b/, "ChromeOS"],
	[/\bMac OS X\b|\bMacintosh\b/, "Mac"],
	[/\bWindows\b/, "Windows"],
	[/\bLinux\b/, "Linux"],
];

/** A sign-in's label for a browser, from the request's `User-Agent` ("Chrome · Android"). Nothing decides by it. */
function browserLabel(userAgent: string | null): string {
	if (userAgent === null) return "";
	const named = [BROWSERS, SYSTEMS]
		.map((names) => names.find(([pattern]) => pattern.test(userAgent))?.[1])
		.filter((name) => name !== undefined);
	return named.join(" · ");
}

/** A page that says `status` and offers the way back into Pi. No inline style: the page's policy allows none. */
function page(nonce: string, status: string): HttpResponse {
	return {
		kind: "html",
		headers: NO_STORE,
		body: [
			"<!doctype html>",
			'<html lang="en">',
			'<meta charset="utf-8">',
			'<meta name="viewport" content="width=device-width, initial-scale=1">',
			"<title>Pi Roam</title>",
			"<main>",
			`<p id="status">${escaped(status)}</p>`,
			`<p><a href="/">${escaped(messages("backToPi"))}</a></p>`,
			"</main>",
			...script(nonce, []),
			"</html>",
		].join("\n"),
	};
}

/** The page of a finished sign-in: it fetches the token once, keeps it and opens Pi. */
function handoverPage(nonce: string, handover: string): HttpResponse {
	return {
		kind: "html",
		headers: NO_STORE,
		body: [
			"<!doctype html>",
			'<html lang="en">',
			'<meta charset="utf-8">',
			'<meta name="viewport" content="width=device-width, initial-scale=1">',
			"<title>Pi Roam</title>",
			"<main>",
			`<p id="status">${escaped(messages("signingIn"))}</p>`,
			"</main>",
			...script(nonce, [
				"const status = document.getElementById('status');",
				`fetch(${JSON.stringify(HANDOVER)}, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ handover: ${JSON.stringify(handover)} }) })`,
				"  .then((answer) => (answer.ok ? answer.json() : undefined), () => undefined)",
				"  .then((answer) => {",
				`    if (typeof answer?.token === 'string') { localStorage.setItem(${JSON.stringify(SIGN_IN_STORAGE)}, answer.token); location.replace('/'); return; }`,
				`    status.textContent = ${JSON.stringify(messages("failed"))};`,
				"  });",
			]),
			"</html>",
		].join("\n"),
	};
}

function script(nonce: string, lines: readonly string[]): string[] {
	return lines.length === 0 ? [] : [`<script nonce="${escaped(nonce)}">`, ...lines, "</script>"];
}

function escaped(text: string): string {
	return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
