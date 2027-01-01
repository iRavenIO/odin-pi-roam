// Local MCP servers under `deviceAccess` at `owner`. Pi Roam checks who may run a program when a server is made or
// changed, and runs what is there already for everyone who holds the server. It tells no plugin who wrote a server's
// command last: an Editor may have changed the owner's while `members` was in force.
//
// So every program that was there before is stopped, whoever made the server, until the owner gives it one again. What
// a server gets from then on, while this plugin looks on and This device is closed to everybody else, is the owner's,
// and is kept as approved: that very command, its arguments and its folder. At a start anything else is stopped again.
//
// A stopped server leads nowhere, and what it ran is kept here, to be put back when `deviceAccess` is widened. Holding a
// server starts its program, so nothing here holds one before what it runs was settled as that address: a connection
// runs only what the two agree on. Servers kept from a config file are the operator's and go on.

import type { FacetHost, Static } from "@earendil-works/pi-roam/v1";
import {
	type Ctx,
	type FolderPath,
	idOf,
	json,
	method,
	obj,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	queries,
	query,
	type Reference,
	reportWarning,
	SelectionList,
	ShareList,
	str,
	type ThingId,
	type Watchable,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { McpServerKind, McpTransport } from "@earendil-works/pi-roam/v1/mcp";
import { sameRuns, serveSelections, ThingBlocks, type ThingRuns, type Things } from "@earendil-works/pi-roam/v1/server";
import { odinSignInPlugin } from "./plugin.ts";

/** Where a stopped server leads: a name that no resolver answers (RFC 6761). */
const NOWHERE = { kind: "http", url: "https://stopped-by-device-access.invalid/" } as const;

const NOWHERE_RUNS = { kind: "url", url: NOWHERE.url } as const;

const McpServers = odinSignInPlugin.selection("mcp-servers", {
	kinds: [McpServerKind],
	depth: "everything",
	sort: [{ by: "madeAt", dir: "asc" }],
});

const Program = obj({
	thing: str<ThingId>(),
	/** The workspace it lived in when last seen. */
	parent: str<WorkspaceId>(),
	/** `stopping`, `stopped`, or `approved`: the owner gave it the program it runs. */
	state: str(),
	/** What it ran when it was stopped, or what was approved. */
	ran: McpTransport,
});
type Program = Static<typeof Program>;

const Programs = odinSignInPlugin.table("device-programs", {
	version: 1,
	columns: {
		thing: str<ThingId>(),
		parent: str<WorkspaceId>(),
		state: str(),
		ran: json(McpTransport, { version: 1 }),
	},
	key: ["thing"],
});

/** The programs stopped here. Server code only: what they ran may hold secrets. */
export const DevicePrograms = odinSignInPlugin.local("device-programs", {
	version: 1,
	params: {},
	members: {
		programs: queries(Program, { all: obj({}) }),
		put: method(Program),
		forget: method(obj({ thing: str<ThingId>() })),
	},
});

export function serveDevicePrograms(host: FacetHost<PiRoamPrincipal>): void {
	serveSelections(host, [McpServers]);
	host.serve(DevicePrograms, (_params, self) => {
		const rows = self.table(Programs);
		return {
			programs: self.queries(rows, { map: (row) => row }, { all: (_args: Record<never, never>) => query(Programs) }),
			put: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(rows, row);
					return null;
				}, ctx),
			forget: ({ thing }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(rows, { thing });
					return null;
				}, ctx),
		};
	});
}

/** One look at the MCP servers: as the server (`ctx`) and as the owner (`own`), with what it reads watched. */
export type Look = {
	readonly ctx: Ctx<PiRoamPrincipal>;
	readonly own: Ctx<PiRoamPrincipal>;
	readonly watched: <T>(source: Watchable<T>) => Promise<T>;
	readonly things: Reference<typeof Things>;
	readonly programs: Reference<typeof DevicePrograms>;
};

/** What the plugin has looked on at without a gap, with This device closed to all but the owner. */
export type Watching = {
	/** Since when: a server made later is the owner's. */
	readonly since: number;
	/** The servers the last look found: what changes there now is the owner's doing. One out of an archive is not among them. */
	readonly servers: ReadonlySet<ThingId>;
};

/**
 * Stops every local program nobody approved, and answers the servers it found. `watching`: none at a first look, which
 * approves nothing.
 */
export async function stopPrograms(look: Look, watching: Watching | undefined): Promise<ReadonlySet<ThingId>> {
	const { ctx, watched, things, programs } = look;
	const known = new Map((await written(look)).map((program) => [program.thing, program]));
	const live = await servers(look);
	for (const { thing, parent, madeAt } of live) {
		let program = known.get(thing);
		if (program !== undefined && program.parent !== parent) {
			program = { ...program, parent };
			await programs.put(program, ctx);
		}
		// Watched, not held: a change of what it runs is looked at when it happens.
		await watched((await ctx.get(ThingBlocks, { thing, kind: McpServerKind.name })).judged);
		const runs = (await things.judgedRow({ thing }, ctx))?.runs;
		const ran = runs?.kind === "command" ? transportOf(runs) : undefined;
		if (program?.state !== "stopping") {
			if (ran === undefined || runs === undefined) continue;
			if (program?.state === "approved" && sameRuns(runs, runsOf(program.ran))) continue;
			if ((await things.keptOf({ thing }, ctx)) !== null) continue;
			if (
				watching !== undefined &&
				(watching.servers.has(thing) || (program === undefined && madeAt >= watching.since))
			) {
				await programs.put({ thing, parent, state: "approved", ran }, ctx);
				continue;
			}
			program = { thing, parent, state: "stopping", ran };
			await programs.put(program, ctx);
		}
		const { token } = await things.markRuns({ thing }, ctx);
		await things.settleRuns({ thing, token, current: { kind: "known", runs: NOWHERE_RUNS } }, ctx);
		await lead(look, thing, parent, NOWHERE);
		await programs.put({ ...program, state: "stopped" }, ctx);
		// Never what it ran: a command line may hold secrets.
		reportWarning(
			`odin: local MCP server ${thing}, made by ${await makerOf(thing, parent, ctx)}, was stopped: deviceAccess is owner`,
			ctx,
		);
	}
	return new Set(live.map(({ thing }) => thing));
}

/**
 * Gives the stopped servers their programs back: Pi Roam's own roles decide again. Forgets one only once that is done
 * or it is deleted; true when some are left, for a later try.
 */
export async function restorePrograms(look: Look): Promise<boolean> {
	const { ctx, things, programs } = look;
	const all = await written(look);
	// What was approved counts no more: others may change it from now on.
	for (const { thing, state } of all) if (state === "approved") await programs.forget({ thing }, ctx);
	const stopped = all.filter(({ state }) => state !== "approved");
	if (stopped.length === 0) return false;
	const live = new Map((await servers(look)).map(({ thing, parent }) => [thing, parent]));
	let left = false;
	for (const { thing, parent, ran } of stopped) {
		const at = live.get(thing);
		if (at === undefined) {
			// In an archived workspace it comes back; out of a live or a removed one it is deleted.
			const [place] = await things.archivedOf({ workspaces: [parent] }, ctx);
			if (place?.archived) left = true;
			else await programs.forget({ thing }, ctx);
			continue;
		}
		const runs = (await things.judgedRow({ thing }, ctx))?.runs;
		try {
			// Led somewhere else since, it is no longer ours to put back.
			if (runs === undefined || sameRuns(runs, NOWHERE_RUNS)) await lead(look, thing, at, ran);
			await programs.forget({ thing }, ctx);
		} catch {
			// Its folder is gone, or device policy refuses it now. The error may name what it ran.
			left = true;
			reportWarning(`odin: local MCP server ${thing} could not be given its program back yet`, ctx);
		}
	}
	return left;
}

function runsOf(ran: McpTransport): ThingRuns {
	return ran.kind === "http"
		? { kind: "url", url: ran.url }
		: { kind: "command", command: ran.command, args: ran.args, folder: ran.folder ?? null };
}

function transportOf({ command, args, folder }: Extract<ThingRuns, { kind: "command" }>): McpTransport {
	// The store's folder is a placed one, as a transport's is.
	return { kind: "stdio", command, args: [...args], ...(folder === null ? {} : { folder: folder as FolderPath }) };
}

async function lead({ own }: Look, thing: ThingId, workspace: WorkspaceId, transport: Program["ran"]): Promise<void> {
	const server = idOf(McpServerKind, { thing, kind: McpServerKind.name });
	if (server === undefined) return;
	const held = await own.get(McpServerKind.contract, { workspace, thing: server });
	if (held.setTransport === undefined) throw new Error("the owner can't change a local MCP server");
	await held.setTransport({ transport }, own);
}

/** Every live MCP server, the workspace it lives in, and when it was made. */
async function servers({ ctx, watched }: Look): Promise<{ thing: ThingId; parent: WorkspaceId; madeAt: number }[]> {
	const params = { screen: odinSignInPlugin.id("device"), selection: McpServers.name, workspace: PI_WORKSPACE };
	const held = await ctx.get(SelectionList, params);
	for (;;) {
		const { rows, moreAfter } = await watched(held.list);
		if (!moreAfter) {
			// A row's `n1` is its first sort key: here, when it was made.
			return rows.map(({ row, parent, n1 }) => ({ thing: row as ThingId, parent, madeAt: n1 }));
		}
		await held.more(ctx);
	}
}

/**
 * Who made `thing`, by the Admin row Pi Roam gives a person on what they make: agents get none, and a removed person's
 * is gone. An owner is listed by their row at Pi, with whether they have one here too.
 */
async function makerOf(thing: ThingId, workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>): Promise<string> {
	const watch = await (await ctx.get(ShareList, { workspace, thing })).list.watch(ctx);
	await watch.stop();
	const { rows } = watch.value;
	for (const { party, by, owner } of rows) {
		if (!owner && party.kind === "person" && by.kind === "system" && by.as === "maker")
			return `person ${party.person}`;
	}
	return rows.some(({ owner, rowHere }) => owner && rowHere) ? "the owner" : "an agent or somebody who is gone";
}

async function written({ ctx, programs }: Look): Promise<Program[]> {
	const found: Program[] = [];
	let after: string | undefined;
	do {
		const page = await programs.programs.all.page({}, 200, ctx, after === undefined ? {} : { after });
		found.push(...page.items);
		after = page.next;
	} while (after !== undefined);
	return found;
}
