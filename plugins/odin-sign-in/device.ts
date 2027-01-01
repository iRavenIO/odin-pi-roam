// Who may use This device, the machine this Pi's server runs on: with `deviceAccess` at `owner`, the owner alone.
//
// Pi Roam gives This device to everyone with a role somewhere and to every session's agents. Files, terminals, the
// coding tools, file mentions, local MCP servers and the plugin tools all ask one thing: the caller's answer on that
// machine. A None row on it takes that answer away wherever it is asked from, so this keeps one for everybody but the
// owner, and for the agents of every session that is not the owner's alone. Pi Roam lets an Admin of the whole Pi pass
// None rows, so nobody but an owner stays one.
//
// Agents act through their session's worker only: a worker starts once its session was judged, and the session is
// judged again at each change of who reaches it. A session closed because others could reach it stays closed when they
// leave: what they said is still in it, and a run they started may still go on.
//
// Pi Roam has no role writes for plugins: they are made as the owner, on the owner's own `Workspace`.

import {
	awaitWithContext,
	BACKGROUND_CONTEXT,
	type Context,
	type Ctx,
	callerKeyOf,
	type FacetHost,
	type Host,
	isChordError,
	json,
	method,
	NO_THING,
	obj,
	Party,
	type PersonId,
	type PiRoamPrincipal,
	partyKey,
	queries,
	query,
	type Reference,
	type RegistryValue,
	RolePlaces,
	reportError,
	type SessionId,
	ShareList,
	type Static,
	sleep,
	str,
	type ThingId,
	type Watchable,
	Workspace,
	type WorkspaceId,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { MessagesKind } from "@earendil-works/pi-roam/v1/agent-to-agent";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import {
	Gives,
	OneThing,
	type People,
	RolePersons,
	type ServerRuntime,
	SessionAccess,
	type Things,
	type WorkerRunner,
} from "@earendil-works/pi-roam/v1/server";
import type { DeviceAccess } from "./config.ts";
import { odinSignInPlugin } from "./plugin.ts";
import { type DevicePrograms, type Look, restorePrograms, stopPrograms, type Watching } from "./programs.ts";

/** How long an owner's session waits for the first roster pass to say who the owner is, before it starts closed. */
const OWNER_WAIT_MS = 10_000;
const RETRY_MS = 1_000;
/** How long what could not be taken back waits for the next try. */
const LATER_MS = 30_000;

/**
 * Why a party is closed: `member`, a person; `shared`, a session others could reach, for good; `unverified`, a session
 * of the owner's while nobody can say who the owner is, until somebody can.
 */
type Why = "member" | "shared" | "unverified";

/** What this plugin wrote, to take back when `deviceAccess` is widened. */
const Written = obj({
	/** The party's key; for Agent to agent switched off in a session, the session's id. */
	key: str(),
	party: Party,
	why: str(),
	/** Agent to agent switched off in the party's session, rather than a None row. */
	network: str(),
});
type Written = Static<typeof Written>;

const Closed = odinSignInPlugin.table("device-closed", {
	version: 1,
	columns: { key: str(), party: json(Party, { version: 1 }), why: str(), network: str() },
	key: ["key"],
});

/** The rows this plugin wrote. Server code only. */
export const DeviceClosed = odinSignInPlugin.local("device-closed", {
	version: 1,
	params: {},
	members: {
		written: queries(Written, { all: obj({}) }),
		put: method(Written),
		forget: method(obj({ key: str() })),
	},
});

export function serveDeviceClosed(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(DeviceClosed, (_params, self) => {
		const rows = self.table(Closed);
		return {
			written: self.queries(rows, { map: (row) => row }, { all: (_args: Record<never, never>) => query(Closed) }),
			put: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(rows, row);
					return null;
				}, ctx),
			forget: ({ key }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(rows, { key });
					return null;
				}, ctx),
		};
	});
}

type Deps = {
	/** The setting in force; none until the settings were read. */
	readonly access: () => DeviceAccess | undefined;
	readonly runtime: RegistryValue<ServerRuntime>;
	readonly things: Reference<typeof Things>;
	readonly closed: Reference<typeof DeviceClosed>;
	readonly programs: Reference<typeof DevicePrograms>;
	readonly people: Reference<typeof People>;
};

type Judged = { readonly first: Promise<void>; end(): void };

export class DeviceGuard {
	readonly #deps: Deps;
	readonly #sessions = new Map<SessionId, Judged>();
	readonly #wakes = new Set<() => void>();
	/** The sessions whose worker was stopped here because they could not be judged. */
	readonly #suspended = new Set<SessionId>();
	/** The sessions stopped by anybody else: judging them again starts none. */
	readonly #stoppedByHand = new Set<SessionId>();
	/** What could not be taken back yet, and was told. */
	readonly #told = new Set<string>();
	/** Whether the owner is who Heimdall says; unknown until a roster pass said so. */
	#owner: boolean | undefined;
	/** Once the programs of others were stopped: no session's worker starts before. */
	readonly #stopped = Promise.withResolvers<void>();

	constructor(deps: Deps) {
		this.#deps = deps;
	}

	/** Judges everybody again: the setting changed. */
	changed(): void {
		for (const wake of [...this.#wakes]) wake();
	}

	/** What a roster pass found: whether Heimdall's owner is this Pi's. */
	ownerIs(verified: boolean): void {
		this.#owner = verified;
		this.changed();
	}

	/** Closes This device to `person`, unless they are the owner: awaited before a sign-in of theirs is issued. */
	async admit(person: PersonId, context: Context): Promise<void> {
		if (this.#deps.access() === "members" || person === (await this.#deps.things.owner({}, context))) return;
		const device = await this.#device(context);
		await this.#close(device, { kind: "person", person }, "member", context);
	}

	/** The runner that starts a session's worker only once the session was judged. */
	wrap(inner: WorkerRunner): WorkerRunner {
		// Workers that ran before this plugin's code did.
		for (const session of Object.keys(inner.state())) this.#judge(session as SessionId, inner);
		return {
			start: async (address, context) => {
				const session = address.params.session;
				// The route starts no session that is stopped.
				this.#stoppedByHand.delete(session);
				const judged = this.#judge(session, inner);
				try {
					await awaitWithContext(Promise.all([this.#stopped.promise, judged.first]), context);
					return await inner.start(address, context);
				} catch (error) {
					judged.end();
					throw error;
				}
			},
			stop: (session) => {
				this.#stoppedByHand.add(session);
				return inner.stop(session);
			},
			retry: (session) => {
				this.#stoppedByHand.delete(session);
				inner.retry(session);
			},
			remove: async (session, context) => {
				await inner.remove(session, context);
				this.#sessions.get(session)?.end();
			},
			stored: (context) => inner.stored(context),
			state: () => inner.state(),
			pids: () => inner.pids(),
			reload: (context) => inner.reload(context),
		};
	}

	/** Keeps the people's rows, and the programs of others stopped, for the plugin's life. */
	async run(context: Context): Promise<void> {
		let watching: Watching | undefined;
		while (context.abortSignal?.aborted !== true) {
			const looked = await this.#held(context, async (ctx, own, watched, change, watchedAs) => {
				const access = this.#deps.access();
				const { things, programs } = this.#deps;
				const look: Look = { ctx, own, watched, things, programs };
				let left = false;
				if (access === "owner") {
					const began = Date.now();
					// People first: nobody but the owner gives a server a program after that. Whoever had to be closed may
					// have done so just before.
					if (await this.#judgePeople(ctx, watched, watchedAs)) watching = undefined;
					const servers = await stopPrograms(look, watching);
					watching = { since: watching?.since ?? began, servers };
					this.#stopped.resolve();
				} else if (access === "members") {
					watching = undefined;
					this.#stopped.resolve();
					left = await this.#open(ctx);
					left = (await restorePrograms(look)) || left;
				}
				await (left ? Promise.race([change, sleep(LATER_MS, ctx)]) : change);
			});
			// What changed during a failure was not looked on at.
			if (!looked) watching = undefined;
		}
		for (const judged of this.#sessions.values()) judged.end();
	}

	/** Runs `judge`, as the server (`ctx`) and the owner (`own`), with what it reads watched; a failure is reported and tried again. */
	async #held(
		context: Context,
		judge: (
			ctx: Ctx<PiRoamPrincipal>,
			own: Ctx<PiRoamPrincipal>,
			watched: Watched,
			change: Promise<void>,
			watchedAs: WatchedAs,
		) => Promise<void>,
	): Promise<boolean> {
		const { promise: change, resolve: wake } = Promise.withResolvers<void>();
		const ended = () => wake();
		this.#wakes.add(wake);
		context.abortSignal?.addEventListener("abort", ended, { once: true });
		try {
			const { host } = this.#deps.runtime.value;
			await host.root(async (ctx) => {
				const watched: Watched = async (source) => {
					const watch = await source.watch(ctx);
					watch.start(async () => wake());
					return watch.value;
				};
				// Held as that person until the look is over: some lists are their own only.
				const watchedAs: WatchedAs = (person, open) =>
					new Promise((resolve, reject) => {
						const principal: PiRoamPrincipal = { kind: "person", person, name: "" };
						const look = async (theirs: Ctx<PiRoamPrincipal>) => {
							const watch = await (await open(theirs)).watch(theirs);
							watch.start(async () => wake());
							resolve(watch.value);
							await change;
						};
						host.root(look, ctx, { principal }).catch(reject);
					});
				const principal = await this.#ownerPrincipal(ctx);
				await host.root((own) => judge(ctx, own, watched, change, watchedAs), ctx, { principal });
			}, context);
			return true;
		} catch (error) {
			if (context.abortSignal?.aborted === true) return true;
			// The server closing, or a reference ended by a reload: nothing to tell, and still no answer.
			if (!isChordError(error, "released"))
				reportError("odin: who may use This device could not be checked; trying again", error, context);
			await sleep(RETRY_MS, context).catch(() => undefined);
			return false;
		} finally {
			wake();
			this.#wakes.delete(wake);
			context.abortSignal?.removeEventListener("abort", ended);
		}
	}

	/** Closes This device to everybody but the owners; true when somebody had it. */
	async #judgePeople(ctx: Ctx<PiRoamPrincipal>, watched: Watched, watchedAs: WatchedAs): Promise<boolean> {
		const device = (await watched((await ctx.get(OneThing, { kind: ThisDevice.name })).thing)) as ThingId;
		if (device === NO_THING) return true;
		const pi = await this.#deps.things.pi({}, ctx);
		const owner = await this.#deps.things.owner({}, ctx);
		const atPi = (await watched((await ctx.get(ShareList, { workspace: pi, thing: NO_THING })).list)).rows;
		const onDevice = (await watched((await ctx.get(ShareList, { workspace: pi, thing: device })).list)).rows;
		const { persons } = await ctx.get(RolePersons, { workspace: pi });
		const owners = new Set<PersonId>([owner]);
		for (const { party, owner: flagged } of atPi) if (flagged && party.kind === "person") owners.add(party.person);
		const written = new Set((await this.#written(ctx)).map(({ key }) => key));
		let had = false;
		for (const person of await watched(persons)) {
			if (owners.has(person)) continue;
			const party: Party = { kind: "person", person };
			const has = await this.#has(person, pi, device, ctx, watched, watchedAs);
			if (!has && written.has(partyKey(party))) continue;
			had = true;
			await this.#close(device, party, "member", ctx);
		}
		for (const { party, owner: flagged, role, elevation } of atPi) {
			if (flagged || party.kind === "agent" || role !== "admin") continue;
			had = true;
			reportError(
				"odin: an Admin of the whole Pi was made an Editor",
				new Error("deviceAccess is owner, and an Admin of the whole Pi could use This device"),
				ctx,
			);
			await this.#asOwner(pi, ctx, async (place) => {
				if (elevation !== null) await place.takeBack?.({ party }, ctx);
				else await place.setRole?.({ party, role: "editor" }, ctx);
			});
		}
		// A group's own row on the device; its members' None rows hold against all but Admin.
		for (const row of onDevice) {
			if (row.party.kind !== "group" || row.role !== "admin") continue;
			if (atPi.some(({ partyKey: key, role }) => key === row.partyKey && role === "admin")) continue;
			had = true;
			await this.#close(device, row.party, "member", ctx);
		}
		return had;
	}

	/**
	 * Whether `person` gets anything on `device` now, told when that changes. A None row counts wherever the device is
	 * asked from, so the topmost places they are present at tell for those below.
	 */
	async #has(
		person: PersonId,
		pi: WorkspaceId,
		device: ThingId,
		ctx: Ctx<PiRoamPrincipal>,
		watched: Watched,
		watchedAs: WatchedAs,
	): Promise<boolean> {
		const params = { under: pi, kind: "", containers: false, makes: "", activity: false };
		const { rows } = await watchedAs(person, async (theirs) => (await theirs.get(RolePlaces, params)).list);
		const present = new Set(rows.map(({ workspace }) => workspace));
		const top = rows.filter(({ path }) => !path.slice(0, -1).some(({ workspace }) => present.has(workspace)));
		let has = false;
		for (const workspace of new Set([pi, ...top.map((row) => row.workspace)])) {
			const gives = await ctx.get(Gives, { workspace, callerKey: callerKeyOf({ kind: "person", person }) });
			if (Object.hasOwn(await watched(gives.answers), device)) has = true;
		}
		return has;
	}

	/**
	 * Takes back what was written here: Pi Roam's own roles decide again. Forgets a row only once that is done or its
	 * party is deleted; true when some are left, for a later try.
	 */
	async #open(ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
		const all = await this.#written(ctx);
		if (all.length === 0) return false;
		const { things } = this.#deps;
		const device = await this.#device(ctx);
		const pi = await things.pi({}, ctx);
		let left = false;
		for (const { key, party, network } of all) {
			try {
				if (party.kind === "agent") {
					const [place] = await things.archivedOf({ workspaces: [party.session] }, ctx);
					// An archive holds the session's rows; they come back with it.
					if (place?.archived) {
						left = true;
						continue;
					}
					if (place === undefined) {
						await this.#deps.closed.forget({ key }, ctx);
						continue;
					}
				}
				if (network !== "" && party.kind === "agent")
					await this.#asOwner(party.session, ctx, async (place) => {
						if (place.hideThing === undefined) throw new Error("the owner can't switch Agent to agent on here");
						await place.hideThing({ thing: network as ThingId, shown: true }, ctx);
					});
				else
					await this.#asOwner(pi, ctx, async (place) => {
						if (place.unsetRole === undefined) throw new Error("the owner can't share This device");
						await place.unsetRole({ party, thing: device }, ctx);
					});
				await this.#deps.closed.forget({ key }, ctx);
				this.#told.delete(key);
			} catch (error) {
				if (party.kind === "person" && (await this.#deps.people.named({ person: party.person }, ctx)) === null) {
					await this.#deps.closed.forget({ key }, ctx);
					continue;
				}
				left = true;
				if (!this.#told.has(key)) reportError("odin: a row on This device could not be taken back yet", error, ctx);
				this.#told.add(key);
			}
		}
		return left;
	}

	#judge(session: SessionId, runner: WorkerRunner): Judged {
		this.#sessions.get(session)?.end();
		const life = withCancel(BACKGROUND_CONTEXT);
		const { promise: first, resolve } = Promise.withResolvers<void>();
		const judged: Judged = {
			first,
			end: () => {
				if (this.#sessions.get(session) === judged) this.#sessions.delete(session);
				life.cancel();
			},
		};
		this.#sessions.set(session, judged);
		void this.#follow(session, runner, resolve, life.context);
		return judged;
	}

	async #follow(session: SessionId, runner: WorkerRunner, safe: () => void, context: Context): Promise<void> {
		const since = Date.now();
		while (context.abortSignal?.aborted !== true) {
			const done = await this.#held(context, async (ctx, own, watched, change) => {
				const waits = await this.#judgeSession(session, Date.now() - since > OWNER_WAIT_MS, ctx, own, watched);
				if (waits) return void (await Promise.race([change, sleep(OWNER_WAIT_MS, ctx)]));
				safe();
				if (this.#suspended.delete(session) && !this.#stoppedByHand.has(session)) runner.retry(session);
				await change;
			});
			// A running worker whose session can't be judged does not go on, until it can.
			if (!done) {
				this.#suspended.add(session);
				await runner.stop(session).catch(() => undefined);
			}
		}
	}

	/**
	 * Closes This device to `session`'s agents unless the session is the owner's alone. True: who the owner is is not
	 * known yet, and everything else would leave it open.
	 */
	async #judgeSession(
		session: SessionId,
		waited: boolean,
		ctx: Ctx<PiRoamPrincipal>,
		own: Ctx<PiRoamPrincipal>,
		watched: Watched,
	): Promise<boolean> {
		const access = this.#deps.access();
		if (access === undefined) return true;
		if (access === "members") return false;
		const device = await this.#device(ctx);
		const agents: Party = { kind: "agent", session };
		const gives = await ctx.get(Gives, { workspace: session, callerKey: callerKeyOf({ kind: "agent", session }) });
		const answers = await watched(gives.answers);
		const works = answers[device]?.ticks.includes("work") === true;
		const why = (await this.#written(ctx)).find(({ key }) => key === partyKey(agents))?.why;
		if (!works && why !== "unverified") return false;
		if (!(await this.#ownersAlone(session, ctx, own, watched))) {
			await this.#close(device, agents, "shared", ctx);
			if (works) await this.#mustBeClosed(session, device, ctx);
			return false;
		}
		// Another session's agents, whoever sends to them, could message this one's.
		for (const [thing, { kind }] of Object.entries(answers)) {
			if (kind !== MessagesKind.name) continue;
			await this.#deps.closed.put({ key: `network:${session}`, party: agents, why: "shared", network: thing }, ctx);
			await this.#asOwner(session, ctx, async (place) => {
				if (place.hideThing === undefined) throw new Error("the owner can't switch Agent to agent off here");
				await place.hideThing({ thing: thing as ThingId, shown: false }, ctx);
			});
		}
		if (this.#owner === undefined && !waited && works) return true;
		if (this.#owner !== true) {
			if (works) {
				await this.#close(device, agents, "unverified", ctx);
				await this.#mustBeClosed(session, device, ctx);
			}
		} else if (why === "unverified") {
			const pi = await this.#deps.things.pi({}, ctx);
			await this.#asOwner(pi, ctx, async (place) => {
				await place.unsetRole?.({ party: agents, thing: device }, ctx);
			});
			await this.#deps.closed.forget({ key: partyKey(agents) }, ctx);
		}
		return false;
	}

	/** Refuses while `session`'s agents still work on `device`: an Admin of the whole Pi passes None rows. */
	async #mustBeClosed(session: SessionId, device: ThingId, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
		const callerKey = callerKeyOf({ kind: "agent", session });
		const answer = await this.#deps.things.answerOf({ workspace: session, thing: device, callerKey }, ctx);
		if (answer?.ticks.includes("work")) throw new Error("a session's agents are Admin of the whole Pi");
	}

	/**
	 * Whether nobody but an owner is let in on `session` or its agent, and nobody but an owner is an Editor above it,
	 * where the instructions and settings its agents get come from.
	 */
	async #ownersAlone(
		session: SessionId,
		ctx: Ctx<PiRoamPrincipal>,
		own: Ctx<PiRoamPrincipal>,
		watched: Watched,
	): Promise<boolean> {
		const access = await ctx.get(SessionAccess, { session, callerKey: callerKeyOf({ kind: "agent", session }) });
		const agent = await watched(access.answer);
		if (agent === null) return false;
		const rows = async (workspace: WorkspaceId, thing: ThingId) =>
			(await watched((await ctx.get(ShareList, { workspace, thing })).list)).rows.filter(
				({ owner, party }) => !owner && !(party.kind === "agent" && party.session === session),
			);
		if ((await rows(session, NO_THING)).length > 0 || (await rows(session, agent.agentThing)).length > 0)
			return false;
		let at: WorkspaceId | null = session;
		for (;;) {
			const info: { readonly parent: WorkspaceId | null } = await watched(
				(await own.get(Workspace, { workspace: at })).info,
			);
			at = info.parent;
			if (at === null) return true;
			if ((await rows(at, NO_THING)).some(({ role }) => role === "editor" || role === "admin")) return false;
		}
	}

	async #close(device: ThingId, party: Party, why: Why, context: Context): Promise<void> {
		const pi = await this.#deps.things.pi({}, context);
		await this.#deps.closed.put({ key: partyKey(party), party, why, network: "" }, context);
		await this.#asOwner(pi, context, async (place, ctx) => {
			if (place.setRole === undefined) throw new Error("the owner can't share This device");
			await place.setRole({ party, role: "none", thing: device }, ctx);
		});
	}

	async #written(context: Context): Promise<Written[]> {
		const found: Written[] = [];
		let after: string | undefined;
		do {
			const page = await this.#deps.closed.written.all.page({}, 200, context, after === undefined ? {} : { after });
			found.push(...page.items);
			after = page.next;
		} while (after !== undefined);
		return found;
	}

	#device(context: Context): Promise<ThingId> {
		return this.#deps.runtime.value.host.root(async (ctx) => {
			const device = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value;
			if (device === NO_THING) throw new Error("This device is not set up yet");
			return device;
		}, context);
	}

	async #ownerPrincipal(context: Context): Promise<PiRoamPrincipal> {
		return { kind: "person", person: await this.#deps.things.owner({}, context), name: "" };
	}

	async #asOwner(
		workspace: WorkspaceId,
		context: Context,
		act: (place: Reference<typeof Workspace>, ctx: Ctx<PiRoamPrincipal>) => Promise<void>,
	): Promise<void> {
		const host: Host<PiRoamPrincipal> = this.#deps.runtime.value.host;
		await host.root(async (ctx) => act(await ctx.get(Workspace, { workspace }), ctx), context, {
			principal: await this.#ownerPrincipal(context),
		});
	}
}

/** Reads a value and judges again once it changes. */
type Watched = <T>(source: Watchable<T>) => Promise<T>;

/** The same, as `person`, of what `open` holds as them. */
type WatchedAs = <T>(person: PersonId, open: (theirs: Ctx<PiRoamPrincipal>) => Promise<Watchable<T>>) => Promise<T>;
