// Muninn for a private session, on the server. A session's worker proves only which session it is, so nothing here
// takes a user from it: the person is the one who consented at Heimdall, in that session, on their own page. Each read
// checks that consent and who can open the session, asks Muninn as that person, and checks both again before it answers.
// The tokens stay in Pi Roam's vault, bound to the thing; the worker gets Muninn's answer and nothing else.

import {
	arr,
	BACKGROUND_CONTEXT,
	bool,
	type Context,
	type Ctx,
	callerKeyOf,
	type FacetHost,
	type Host,
	json,
	type MessageData,
	method,
	NO_THING,
	obj,
	PersonId,
	type PiRoamPrincipal,
	PluginError,
	SessionId,
	ShareList,
	sessionOf,
	str,
	ThingId,
	until,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { ServerRuntime, SessionAccess, thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	type CredentialFlow,
	type OAuthReturnHandler,
	saveSignInCredential,
} from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { SignInFlow } from "@earendil-works/pi-roam/v1/server/sign-in";
import type { MuninnSettings } from "./config.ts";
import { messages } from "./messages.ts";
import { listSpaces, type MuninnAccess, MuninnError, recall, search } from "./muninn-api.ts";
import { MUNINN_FLOW, MuninnKind } from "./muninn-kind.ts";
import { GrantEnded, newId, newVerifier, type Oidc, type Tokens } from "./oidc.ts";
import { odinSignInPlugin } from "./plugin.ts";
import { PROVIDER } from "./roster.ts";
import { CALLBACK } from "./sign-in.ts";

/** What the consent asks for. Muninn has no narrower scope: that the plugin only reads is the plugin's doing. */
const SCOPE = "muninn.user";
/** How long before its end an access token is renewed. */
const EARLY_MS = 30_000;

/** What of a consent is asked for before every read. */
const Consent = obj({
	session: SessionId,
	person: PersonId,
	/** The person's Odin user, as Heimdall's identity token named it. */
	subject: str(),
	/** This Pi's owners when the person consented: they can open every session, and the consent form says so. */
	owners: arr(PersonId),
	/** The installation that gave the tokens; they are sent to no other. */
	baseURL: str(),
});

const Consents = odinSignInPlugin.table("muninn-consents", {
	version: 1,
	columns: {
		thing: ThingId,
		consent: json(Consent, { version: 1 }),
		/** The opaque vault token of the person's Heimdall tokens. */
		secret: str(),
		/** Heimdall refused to renew: only a new consent helps. */
		ended: bool(),
	},
	key: ["thing"],
});

/** The consents and their tokens. Server code only: a page or a worker cannot hold it. */
export const MuninnConsents = odinSignInPlugin.local("muninn-consents", {
	version: 1,
	params: {},
	members: {
		/** Keeps `person`'s finished Heimdall consent for the thing being made, if Heimdall named that same person. */
		keep: method(obj({ thing: ThingId, workspace: WorkspaceId, person: PersonId, attempt: AttemptId })),
		/** Refuses unless the consent covers `session`'s agents, in `workspace`, and everyone who can open it now. */
		check: method(obj({ thing: ThingId, workspace: WorkspaceId, session: SessionId })),
		/** An access token of the consent, renewed when it is about to end. */
		access: method(obj({ thing: ThingId }), obj({ baseURL: str(), token: str() })),
		remove: method(obj({ thing: ThingId })),
	},
});

export type MuninnDeps = {
	/** The settings in force; none while device policy has not turned Muninn on. */
	readonly settings: () => MuninnSettings | undefined;
	readonly oidc: Oidc;
};

/** Serves the kind and keeps its consents. */
export function serveMuninn(host: FacetHost<PiRoamPrincipal>, { settings, oidc }: MuninnDeps): void {
	host.serve(MuninnConsents, (_params, self) => {
		const rows = self.table(Consents);
		const secrets = self.get(Secrets, {});
		const flow = self.get(SignInFlow, {});
		const runtime = self.registry(ServerRuntime);
		const read = (thing: ThingId, context: Context) => self.tx((tx) => tx.get(rows, { thing }), context);
		// One at a time for each consent: Heimdall takes a renewal token once, and ends the session of one sent twice.
		const lines = new Map<ThingId, Promise<unknown>>();
		const inLine = <T>(thing: ThingId, run: () => Promise<T>): Promise<T> => {
			const turn = (lines.get(thing) ?? Promise.resolve()).then(run, run);
			lines.set(thing, turn);
			const done = () => {
				if (lines.get(thing) === turn) lines.delete(thing);
			};
			turn.then(done, done);
			return turn;
		};
		/** Where the tokens of the installation at `baseURL` may be sent: nowhere once another one is configured. */
		const heimdallOf = async (baseURL: string) => {
			const endpoints = await oidc.endpoints(baseURL);
			// Read after the look, which takes its time: nothing waits between this and the sending.
			const now = settings();
			if (now?.baseURL !== baseURL) throw refused(ENDED);
			return { endpoints, clientId: now.clientId };
		};
		const tokensOf = (thing: ThingId, secret: string, context: Context): Promise<Tokens> =>
			withSecret(
				secrets,
				{ thing, token: secret },
				(bytes) => JSON.parse(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf8")),
				context,
			);
		return {
			keep: async ({ thing, workspace, person, attempt }, ctx) => {
				if (settings() === undefined) throw refused(OFF, messages.message("muninnOff"));
				const session = sessionOf(workspace);
				const owners = await ownersBeside(runtime.value.host, { workspace, session, person }, ctx);
				if (owners === undefined)
					throw refused("only in a private session of one person", messages.message("muninnNotPrivate"));
				const { token, metadata } = await saveSignInCredential(
					{ person, attempt, flow: MUNINN_FLOW, thing, binding: "unbound" },
					async (credential) => {
						// Only this plugin's flow makes a credential of this name.
						const { subject, baseURL, tokens } = credential as Credential;
						const named = await flow.personOf({ provider: PROVIDER, subject }, ctx);
						if (named !== person)
							throw refused("another Odin account consented", messages.message("muninnOtherAccount"));
						// It may have waited here since another installation was configured, whose users these are not.
						if (baseURL !== settings()?.baseURL)
							throw refused("another installation was asked for this consent", messages.message("muninnFinish"));
						return { value: tokens, metadata: { subject, baseURL } };
					},
					ctx,
				);
				await self.tx(async (tx) => {
					tx.put(rows, {
						thing,
						consent: { session, person, owners, ...metadata },
						secret: token,
						ended: false,
					});
				}, ctx);
				return null;
			},
			check: async ({ thing, workspace, session }, ctx) => {
				const row = await read(thing, ctx);
				if (row === undefined || row.ended || row.consent.baseURL !== settings()?.baseURL) throw refused(ENDED);
				const { consent } = row;
				if (session !== consent.session || sessionOf(workspace) !== session)
					throw refused("this consent is for another session's agents");
				if ((await flow.personOf({ provider: PROVIDER, subject: consent.subject }, ctx)) !== consent.person)
					throw refused(ENDED);
				const owners = await ownersBeside(runtime.value.host, { workspace, session, person: consent.person }, ctx);
				if (owners === undefined) throw refused("others can open this session, so Muninn is closed here");
				if (!owners.every((owner) => consent.owners.includes(owner)))
					throw refused("this Pi has another owner since the person consented; they have to connect Muninn again");
				return null;
			},
			access: ({ thing }, ctx) =>
				inLine(thing, async () => {
					const row = await read(thing, ctx);
					const now = settings();
					if (row === undefined || now === undefined || row.consent.baseURL !== now.baseURL || row.ended)
						throw refused(ENDED);
					const held = await tokensOf(thing, row.secret, ctx);
					if (held.expires - Date.now() > EARLY_MS) return { baseURL: now.baseURL, token: held.access };
					let next: Tokens;
					try {
						const { endpoints, clientId } = await heimdallOf(now.baseURL);
						next = await oidc.renew(endpoints, clientId, held.refresh);
					} catch (error) {
						if (!(error instanceof GrantEnded)) throw refused("Heimdall could not renew the consent; try again");
						await self.tx(async (tx) => tx.update(rows, { thing }, { ended: true }), BACKGROUND_CONTEXT);
						throw refused(ENDED);
					}
					// The old renewal token is spent: the new one is kept even when whoever asked has gone.
					const value = Buffer.from(JSON.stringify(next), "utf8");
					try {
						await secrets.replace({ thing, token: row.secret, value }, BACKGROUND_CONTEXT);
					} finally {
						value.fill(0);
					}
					return { baseURL: now.baseURL, token: next.access };
				}),
			remove: ({ thing }, ctx) =>
				inLine(thing, async () => {
					const row = await read(thing, ctx);
					if (row === undefined) return null;
					try {
						const { refresh } = await tokensOf(thing, row.secret, ctx);
						if (settings()?.baseURL === row.consent.baseURL) {
							const { endpoints, clientId } = await heimdallOf(row.consent.baseURL);
							await oidc.revoke(endpoints, clientId, refresh);
						}
					} catch {
						// Heimdall away or the value gone: the tokens are dropped here all the same, and nobody else has them.
					}
					await secrets.remove({ thing, token: row.secret }, ctx);
					await self.tx(async (tx) => tx.delete(rows, { thing }), ctx);
					return null;
				}),
		};
	});

	thingServer(host, MuninnKind, {
		implement: ({ thing, workspace, caller, self }) => {
			const consents = self.get(MuninnConsents, {});
			const reading = async <T>(
				ask: (access: MuninnAccess) => Promise<T>,
				ctx: Ctx<PiRoamPrincipal>,
			): Promise<T> => {
				if (caller.kind !== "agent") throw refused("only a session's agents read Muninn here");
				const here = { thing, workspace, session: caller.session };
				await consents.check(here, ctx);
				const { baseURL, token } = await consents.access({ thing }, ctx);
				let answer: T;
				try {
					answer = await ask({ baseURL, token, ...(ctx.abortSignal ? { signal: ctx.abortSignal } : {}) });
				} catch (error) {
					if (error instanceof MuninnError) throw refused(error.message);
					throw error;
				}
				// Muninn took its time: the session may have been shared, or the consent taken back, meanwhile.
				await consents.check(here, ctx);
				return answer;
			};
			return {
				spaces: (_args, ctx) => reading(listSpaces, ctx),
				search: (question, ctx) => reading((access) => search(access, question), ctx),
				recall: (question, ctx) => reading((access) => recall(access, question), ctx),
			};
		},
		making: async ({ thing, workspace, input, by }, ctx) => {
			// The kind is people's to make; an agent's or a plugin's make has nobody who could consent.
			if (by.kind !== "person") throw refused("only a person consents", messages.message("muninnNotPrivate"));
			const consents = await ctx.get(MuninnConsents, {});
			await consents.keep({ thing, workspace, person: by.person, attempt: input.attempt }, ctx);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(MuninnConsents, {})).remove({ thing }, ctx);
		},
	});
}

/**
 * This Pi's owners beside `person` among those who can open `session` now, or nothing when anybody else can: another
 * person, a group or another session's agents. It reads what Share shows, for the session and for the agent in it,
 * whose transcript can be shared alone. Owners are told apart because Pi Roam lets them open every session.
 */
function ownersBeside(
	host: Host<PiRoamPrincipal>,
	{ workspace, session, person }: { workspace: WorkspaceId; session: SessionId; person: PersonId },
	context: Context,
): Promise<PersonId[] | undefined> {
	return host.root(async (ctx) => {
		const callerKey = callerKeyOf({ kind: "agent", session });
		const { answer } = await ctx.get(SessionAccess, { session, callerKey });
		const agent = await until(answer, (now) => now !== undefined, ctx);
		// Not a session, or one that is archived or gone.
		if (agent === null) return undefined;
		const owners = new Set<PersonId>();
		for (const thing of [NO_THING, agent.agentThing]) {
			const { list } = await ctx.get(ShareList, { workspace, thing });
			const { rows } = await until(list, (now) => now !== undefined, ctx);
			let present = false;
			for (const { party, owner } of rows) {
				if (party.kind === "agent" && party.session === session) continue;
				if (party.kind !== "person") return undefined;
				if (party.person === person) present = true;
				else if (owner) owners.add(party.person);
				else return undefined;
			}
			if (!present) return undefined;
		}
		return [...owners];
	}, context);
}

const OFF = "Muninn is not set up on this Pi";
const ENDED = "the consent has ended; the person has to connect Muninn again";

/** A refusal: a fixed text for the agent and logs, and a message where a person reads it. */
function refused(why: string, message?: MessageData): PluginError {
	return new PluginError(
		odinSignInPlugin.id("muninn-refused"),
		`muninn: ${why}`,
		message === undefined ? undefined : { message },
	);
}

/** A finished consent, held on the server until the thing that keeps it is made. */
type Credential = { readonly subject: string; readonly baseURL: string; readonly tokens: Tokens };

/** The sign-in flow of the kind: Heimdall asks the person, and the browser comes back to the sign-in's own address. */
export function muninnFlow(
	{ settings, oidc }: MuninnDeps,
	returns: () => OAuthReturnHandler | undefined,
): CredentialFlow {
	return {
		flow: MUNINN_FLOW,
		methods: [{ method: "oauth", label: messages.message("muninnConsent"), browser: true }],
		failures: "own",
		run: async (interaction, { browserOrigin }) => {
			const now = settings();
			const receiver = returns();
			if (now === undefined || receiver === undefined || browserOrigin === undefined)
				throw new Error(messages("muninnOff"));
			const endpoints = await oidc.endpoints(now.baseURL);
			const attempt = {
				clientId: now.clientId,
				redirectUri: `${browserOrigin}${CALLBACK}`,
				state: newId(),
				nonce: newId(),
				verifier: newVerifier(),
			};
			const back = receiver.expect({ state: attempt.state, redirectUrl: attempt.redirectUri }, interaction.signal);
			try {
				interaction.notify({ type: "auth_url", url: oidc.authorize(endpoints, attempt, `openid ${SCOPE}`) });
				const answer = await back.response;
				if (answer === null) throw new Error(messages("muninnDenied"));
				// The person took their time, and so may Heimdall: another installation may be configured by now.
				const stillAsked = () => {
					if (settings()?.baseURL !== now.baseURL) throw new Error(messages("muninnDenied"));
				};
				stillAsked();
				const { identity, tokens } = await oidc.exchange(endpoints, { ...attempt, code: answer.code });
				const { sub } = await oidc.claims(identity, { ...endpoints, ...attempt });
				stillAsked();
				if (tokens === undefined || !tokens.scopes.includes(SCOPE)) throw new Error(messages("muninnDenied"));
				const credential: Credential = { subject: sub, baseURL: now.baseURL, tokens };
				return credential;
			} finally {
				back.close();
			}
		},
	};
}
