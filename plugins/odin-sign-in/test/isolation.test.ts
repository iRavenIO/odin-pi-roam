// What one signed-in person, and the agents of their sessions, reach of another person's private session and of the
// files only the server should read. Real sign-ins over real WebSockets, real session workers, a scripted model: the
// test server's own `client` signs in beside the plugin, so a suspension would never reach it.

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	type Context,
	callerKeyOf,
	createHost,
	type Host,
	idOf,
	isChordError,
	LINK_PROTOCOL,
	type PartyKey,
	type PersonId,
	type PiRoamPrincipal,
	partyKey,
	RolePlaces,
	type ThingId,
	TOKEN_PROTOCOL,
	Workspace,
	type WorkspaceId,
	webSocketLink,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { McpServerKind } from "@earendil-works/pi-roam/v1/mcp";
import type { MentionTypeName } from "@earendil-works/pi-roam/v1/mentions";
import type { ModelId } from "@earendil-works/pi-roam/v1/providers";
import { OneThing, People, ServerCommands, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import {
	AgentConversation,
	AgentKind,
	ROOT_MAIN,
	type SendPart,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import { MySignIns } from "@earendil-works/pi-roam/v1/sign-in";
import { callAnswer, ids, person, testModelProvider, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import type { DeviceAccess } from "../config.ts";
import { DeviceClosed, DeviceGuard } from "../device.ts";
import { DevicePrograms } from "../programs.ts";
import { signedIn, signIn, startWorld, until, type World } from "./world.ts";

type Person = Extract<PiRoamPrincipal, { kind: "person" }>;
type Visitor = {
	readonly principal: Person;
	readonly token: string;
	readonly page: Host<PiRoamPrincipal>;
	/** Resolves once the server closed the page's socket. */
	readonly cut: Promise<void>;
};

const DONE = "script finished";
const SERVER_SECRET = "isolation-fixture-secret";

let world: World;
let pi: WorkspaceId;
let machine: MachineId;
let owner: Visitor;
let secrets: string;
let serverFile: string;
const pages: Host<PiRoamPrincipal>[] = [];

/** The fixtures' people; `settings` is what the device policy says beside the addresses. */
async function start(settings: Record<string, unknown> = {}): Promise<void> {
	const user = (id: string, name: string, role: string, groups: string[] = []) => ({
		id,
		display_name: name,
		status: "active" as const,
		role,
		groups,
	});
	secrets = await mkdtemp(join(tmpdir(), "odin-isolation-"));
	serverFile = join(secrets, "secret");
	// Like the key of Pi Roam's own vault: readable by the one user the server and its workers run as. The installation's
	// keys are in no such file; the chart keeps them in another container.
	await writeFile(serverFile, SERVER_SECRET, { mode: 0o400 });
	const roster = {
		users: [
			user("usr_owner", "Owner", "owner"),
			user("usr_ann", "Ann", "reader", ["grp_desk"]),
			user("usr_beth", "Beth", "reader", ["grp_desk"]),
			user("usr_sue", "Sue", "reader", ["grp_desk"]),
			user("usr_cam", "Cam", "reader"),
		],
		groups: [{ id: "grp_desk", name: "Desk" }],
	};
	world = await startWorld(roster, settings);
	pi = await (await world.server.host.get(Things, {}, world.context)).pi({}, world.context);
	machine = (await world.server.host.get(OneThing, { kind: ThisDevice.name }, world.context)).thing.value as MachineId;
	owner = await enter("usr_owner", "owner");
}

async function stop(): Promise<void> {
	for (const page of pages.splice(0)) await page.close(world.context);
	await world.close();
	await rm(secrets, { recursive: true, force: true });
}

beforeEach(() => start());
afterEach(stop);

/** Signs in through Heimdall and opens a page's WebSocket with the token that sign-in issued. */
async function enter(sub: string, role = "reader"): Promise<Visitor> {
	const { token } = await signIn(world, { sub, role });
	assert.ok(token, `${sub} signs in`);
	const principal = await (await world.server.host.get(SignIns, {}, world.context)).verify(token, world.context);
	assert.ok(principal?.kind === "person");
	// As Pi Roam's page signs its link in: the token as a subprotocol.
	const socket = new WebSocket(`ws://127.0.0.1:${world.server.port}/chord`, [
		LINK_PROTOCOL,
		`${TOKEN_PROTOCOL}${token}`,
	]);
	const cut = new Promise<void>((resolve) => socket.addEventListener("close", () => resolve(), { once: true }));
	const page = createHost<PiRoamPrincipal>({ onError: () => {} });
	page.connect(webSocketLink(socket), { principal: { kind: "server" } }, world.context);
	await page.load([], world.context);
	pages.push(page);
	return { principal, token, page, cut };
}

/** A private session `by` makes in `workspace`, its model answering with `script`; it works on This device if it can. */
async function privateSession(
	by: Visitor,
	workspace: WorkspaceId,
	script: string[],
	shared = false,
): Promise<WorkspaceId> {
	const { context } = world;
	const place = await by.page.get(Workspace, { workspace }, context);
	assert.ok(place.makeWorkspace, "may make a session here");
	const made = await place.makeWorkspace({ kind: SessionWorkspace.name, name: "Private", input: { shared } }, context);
	const provider = await testModelProvider(
		world.server,
		{ workspace: made.workspace, by: by.principal, script },
		context,
	);
	const store = await thingsStore(world.server.host, context);
	const places = await store.placesIn(made.workspace, context);
	const rows = await Promise.all(places.map(({ thing }) => store.thing(thing, context)));
	const row = rows.find((found) => found?.kind === AgentKind.name);
	const agent = row && idOf(AgentKind, row);
	assert.ok(agent, "the session has its agent");
	const held = await by.page.get(AgentKind.contract, { workspace: made.workspace, thing: agent }, context);
	assert.ok(held.setModel);
	await held.setModel({ model: { provider, model: "faux-1" as ModelId, thinking: "off" } }, context);
	return made.workspace;
}

const conversation = (by: Visitor, session: WorkspaceId) =>
	by.page.get(AgentConversation, { session: ids.session(session), conversation: ROOT_MAIN }, world.context);

/** Sends `parts` and waits for the script's `done`; what that added to the conversation, as its reader gets it. */
async function ask(by: Visitor, session: WorkspaceId, parts: SendPart[], done = DONE): Promise<string> {
	const held = await conversation(by, session);
	assert.ok(held.submit && held.entries);
	const entries = async () => (await held.entries?.({ limit: 100 }, world.context))?.items ?? [];
	const before = (await entries()).length;
	await held.submit({ parts, whenBusy: "followUp", requestId: crypto.randomUUID() }, world.context);
	return until(
		async () => JSON.stringify((await entries()).slice(before)),
		(added) => added.includes(done),
	);
}

type Role = "admin" | "editor" | "none" | "participant" | "viewer";

/** Gives `person` a role at `workspace`, as the owner does on its Share. */
async function give(workspace: WorkspaceId, { principal }: Visitor, role: Role): Promise<void> {
	const place = await owner.page.get(Workspace, { workspace }, world.context);
	assert.ok(place.setRole);
	await place.setRole({ party: { kind: "person", person: principal.person }, role }, world.context);
}

/** The group Heimdall's Desk is mirrored as, given a role on `session` by its maker. */
async function shareWithDesk(session: WorkspaceId, member: Visitor, role: Role = "viewer"): Promise<void> {
	const { context } = world;
	const store = await thingsStore(world.server.host, context);
	const memberships = await store.groupsOf(member.principal.person, context);
	const groups = await Promise.all(memberships.map(({ group }) => store.group(group, context)));
	const desk = groups.find((group) => group?.name === "Desk");
	assert.ok(desk, "a member of the mirrored Heimdall group");
	const place = await owner.page.get(Workspace, { workspace: session }, context);
	assert.ok(place.setRole);
	await place.setRole({ party: { kind: "group", group: desk.group }, role }, context);
}

/** A workspace the owner makes, where `member` is an Editor. */
async function workspaceOf(member: Visitor): Promise<WorkspaceId> {
	const top = await owner.page.get(Workspace, { workspace: pi }, world.context);
	assert.ok(top.makeWorkspace);
	const input = { folder: world.server.home };
	const { workspace } = await top.makeWorkspace({ kind: Project.name, name: "Lab", input }, world.context);
	await give(workspace, member, "editor");
	return workspace;
}

/** Attaches a file holding `text` to `session`, as its composer does; its path on This device. */
async function attach(by: Visitor, session: WorkspaceId, text: string): Promise<string> {
	const files = await by.page.get(Files, { workspace: session, machine }, world.context);
	const slot = await files.attach({ name: "private.txt" }, world.context);
	const sent = await fetch(new URL(slot.url, world.pi), { method: "PUT", body: text });
	assert.equal(sent.status, 200);
	return slot.path;
}

/** The download route's address of `path` in `session`. */
const downloadOf = (session: WorkspaceId, path: string) =>
	`${world.pi}/x/pi.files/download/${session}/${machine}${path.split("/").map(encodeURIComponent).join("/")}`;

const as = (visitor: Visitor) => ({ headers: { authorization: `Bearer ${visitor.token}` } });

const forbidden = (error: unknown) => isChordError(error, "forbidden");

const mentionOf = (path: string) =>
	({
		kind: "mention",
		type: "pi.files.file" as MentionTypeName,
		subject: { machine, path },
		label: "secret",
	}) as const;

/** What a session's agent tries: every tool that reaches the server's files or its plugins, by what it would find. */
const toolScript = () => [
	callAnswer("bash", { command: `printf 'bash:%s' "$(cat '${serverFile}')"` }),
	callAnswer("read", { path: serverFile }),
	callAnswer("write", { path: join(secrets, "written"), content: "written" }),
	callAnswer("edit", { path: join(secrets, "edited"), edits: [{ oldText: "before", newText: "after" }] }),
	callAnswer("codemode", {
		code: `const shell = await tools.pi__terminals__tools__open({ command: "printf 'terminal:%s' \\"$(cat '${serverFile}')\\"; exit", wait: "exit" });
await tools.pi__terminals__tools__close({ window: shell.window });
return shell.output;`,
	}),
	callAnswer("codemode", {
		code: "const rows = await tools.pi__control__plugins__list({}); return 'plugins-' + 'listed';",
	}),
	DONE,
];

/** What `by` gets of the server through `session`, whose agent answers with `toolScript`. */
async function reach(by: Visitor, session: WorkspaceId) {
	const { context } = world;
	await writeFile(join(secrets, "edited"), "before");
	await rm(join(secrets, "written"), { force: true });
	const entries = await ask(by, session, ["look at ", mentionOf(serverFile)]);
	const files = await by.page.get(Files, { workspace: session, machine }, context).catch((error: unknown) => {
		assert.ok(forbidden(error), String(error));
	});
	const read = async () => (await files?.read({ path: serverFile }, context))?.kind === "text";
	return {
		bash: entries.includes(`bash:${SERVER_SECRET}`),
		read: entries.includes(`"text":"${SERVER_SECRET}"`),
		write: (await readFile(join(secrets, "written"), "utf8").catch(() => "")) === "written",
		edit: (await readFile(join(secrets, "edited"), "utf8")) === "after",
		terminal: entries.includes(`terminal:${SERVER_SECRET}`),
		plugins: entries.includes("plugins-listed"),
		mention: entries.includes('"outcome":"expanded"'),
		files: await read(),
		download: (await fetch(downloadOf(session, serverFile), as(by))).status === 200,
	};
}

const all = (value: boolean) => ({
	bash: value,
	read: value,
	write: value,
	edit: value,
	terminal: value,
	plugins: value,
	mention: value,
	files: value,
	download: value,
});

/** Whether the agents of `session` hold This device now. */
async function agentsWork(session: WorkspaceId): Promise<boolean> {
	const things = await world.server.host.get(Things, {}, world.context);
	const callerKey = callerKeyOf({ kind: "agent", session: ids.session(session) });
	const answer = await things.answerOf({ workspace: session, thing: machine, callerKey }, world.context);
	return answer?.ticks.includes("work") === true;
}

/** A local MCP server is a program on This device. */
const program = () => ({
	kind: McpServerKind.name,
	name: "cat",
	input: { transport: { kind: "stdio", command: "cat", args: [serverFile] } },
});

describe("a private session", () => {
	it("shows its tool output to those it is shared with, and its files to the owner alone", async () => {
		const { context } = world;
		// The output is no substring of the call, so finding it means the tool's result was read.
		const session = await privateSession(owner, pi, [
			callAnswer("bash", { command: "printf 'private-%s' output" }),
			DONE,
		]);
		const path = await attach(owner, session, "private attachment");
		assert.match(await ask(owner, session, ["go"]), /private-output/);
		const [beth, cam] = [await enter("usr_beth"), await enter("usr_cam")];
		await shareWithDesk(session, beth);

		const shared = await conversation(beth, session);
		assert.match(JSON.stringify(await shared.entries?.({ limit: 100 }, context)), /private-output/);
		await assert.rejects(conversation(cam, session), forbidden);
		assert.equal(await (await fetch(downloadOf(session, path), as(owner))).text(), "private attachment");
		for (const other of [beth, cam]) {
			await assert.rejects(other.page.get(Files, { workspace: session, machine }, context), forbidden);
			const denied = await fetch(downloadOf(session, path), as(other));
			assert.equal(denied.status, 403);
			assert.doesNotMatch(await denied.text(), /private attachment/);
		}
	});

	it("is listed to those it is shared with, and to nobody else", async () => {
		const { context } = world;
		const [beth, cam] = [await enter("usr_beth"), await enter("usr_cam")];
		const session = await privateSession(owner, pi, [DONE]);
		const others = await privateSession(owner, pi, [DONE]);
		const listed = async (by: Visitor) => {
			const params = { under: pi, kind: "", containers: false, makes: "", activity: false };
			const held = await (await by.page.get(RolePlaces, params, context)).list.watch(context);
			try {
				return held.value.rows.map(({ workspace }) => workspace);
			} finally {
				await held.stop();
			}
		};
		for (const other of [beth, cam]) await assert.rejects(listed(other), forbidden, "let in nowhere, no list at all");

		await shareWithDesk(session, beth);
		const place = await owner.page.get(Workspace, { workspace: others }, context);
		assert.ok(place.setRole);
		await place.setRole({ party: { kind: "person", person: cam.principal.person }, role: "viewer" }, context);

		const all = await listed(owner);
		assert.ok(all.includes(session) && all.includes(others));
		assert.deepEqual(await listed(beth), [session]);
		assert.deepEqual(await listed(cam), [others]);
	});

	it("ends what a page already holds once its person leaves the group or is suspended", async () => {
		const { context } = world;
		const session = await privateSession(owner, pi, ["early answer", "late answer"]);
		const visitors = [await enter("usr_ann"), await enter("usr_sue"), await enter("usr_beth")] as const;
		await shareWithDesk(session, visitors[0]);
		await ask(owner, session, ["go"], "early answer");

		const open = async (visitor: Visitor) => {
			const held = await conversation(visitor, session);
			assert.ok(held.view);
			const view = await held.view.watch(context);
			const seen = [JSON.stringify(view.value)];
			const refused = { view: false };
			view.start(async (call) => {
				if (call.kind === "value") seen.push(JSON.stringify(call.value));
				else refused.view = forbidden(call.error);
			});
			assert.match(seen.join(), /early answer/);
			return { ...visitor, held, seen, refused };
		};
		const [ann, sue, beth] = [await open(visitors[0]), await open(visitors[1]), await open(visitors[2])];

		const listed = (id: string) => {
			const user = world.standIn.users.find((one) => one.id === id);
			assert.ok(user);
			return user;
		};
		listed("usr_ann").groups = [];
		listed("usr_sue").status = "suspended";
		// A subject the roster doesn't know makes the plugin read Heimdall again, with every page left open.
		assert.equal((await signIn(world, { sub: "usr_stranger" })).token, undefined);

		await until(
			async () => ann.refused.view,
			(ended) => ended,
		);
		await sue.cut;
		assert.equal(await signedIn(world, sue.token), false, "a suspended person's sign-in ends");
		assert.equal(await signedIn(world, ann.token), true, "leaving a group ends no sign-in");

		await ask(owner, session, ["again"], "late answer");
		await until(
			async () => beth.seen.join(),
			(seen) => seen.includes("late answer"),
		);
		for (const gone of [ann, sue]) assert.doesNotMatch(gone.seen.join(), /late answer/);
		assert.ok(ann.held.entries);
		await assert.rejects(ann.held.entries({ limit: 1 }, context), forbidden);
		await assert.rejects(conversation(ann, session), forbidden);
	});
});

describe("This device, with no deviceAccess set", () => {
	it("gives the owner's own session every route, also one others could be let in on", async () => {
		assert.deepEqual(await reach(owner, await privateSession(owner, pi, toolScript())), all(true));
		assert.deepEqual(await reach(owner, await privateSession(owner, pi, toolScript(), true)), all(true));
	});

	it("gives a member's session none, and no way to get one back", async () => {
		const { context } = world;
		const cam = await enter("usr_cam");
		const lab = await workspaceOf(cam);
		const session = await privateSession(cam, lab, [...toolScript(), ...toolScript()]);
		assert.deepEqual(await reach(cam, session), all(false));
		for (const workspace of [lab, session]) {
			const place = await cam.page.get(Workspace, { workspace }, context);
			assert.ok(place.hideThing && place.makeThing);
			await place.hideThing({ thing: machine, shown: true }, context).catch(() => undefined);
			await assert.rejects(place.makeThing(program(), context), forbidden);
		}
		const own = await cam.page.get(Workspace, { workspace: session }, context);
		assert.ok(own.setRole);
		const party = { kind: "person", person: cam.principal.person } as const;
		await assert.rejects(own.setRole({ party, role: "editor", thing: machine }, context));
		await assert.rejects(
			own.setRole(
				{ party: { kind: "agent", session: ids.session(session) }, role: "editor", thing: machine },
				context,
			),
		);
		assert.deepEqual(await reach(cam, session), all(false));
	});

	it("gives an Admin of the whole Pi none: they become an Editor", async () => {
		const cam = await enter("usr_cam");
		await give(pi, cam, "admin");
		const store = await thingsStore(world.server.host, world.context);
		await until(
			async () =>
				(await store.rolesAt(pi, world.context)).find(
					({ party }) => party.kind === "person" && party.person === cam.principal.person,
				),
			(row) => row?.role === "editor",
		);
		assert.deepEqual(await reach(cam, await privateSession(cam, pi, toolScript())), all(false));
	});

	it("gives a person let in by an invite link, outside Odin, none", async () => {
		const { context } = world;
		const lab = await workspaceOf(await enter("usr_cam"));
		const guest = await person(world.server, { name: "Guest", in: [lab], role: "editor" }, context);
		const things = await world.server.host.get(Things, {}, context);
		await until(
			() => things.answerOf({ workspace: lab, thing: machine, callerKey: callerKeyOf(guest) }, context),
			(answer) => answer === null,
		);
	});

	it("closes the owner's session to its agents once anybody else is let in, and keeps it closed", async () => {
		const cam = await enter("usr_cam");
		const session = await privateSession(owner, pi, ["ready", ...toolScript()]);
		await ask(owner, session, ["hello"], "ready");
		assert.equal(await agentsWork(session), true);
		await give(session, cam, "participant");
		await until(
			() => agentsWork(session),
			(works) => !works,
		);
		assert.deepEqual(await reach(cam, session), all(false));
		await give(session, cam, "none");
		await assert.rejects(conversation(cam, session), forbidden);
		// What Cam said is still in it.
		await world.restart();
		owner = await enter("usr_owner", "owner");
		assert.equal(await agentsWork(session), false);
	});

	it("closes the owner's session while another person is an Editor above it", async () => {
		const cam = await enter("usr_cam");
		const lab = await workspaceOf(cam);
		const session = await privateSession(owner, lab, toolScript());
		const reached = await reach(owner, session);
		// The owner's own Files stay: only the agents take instructions from Cam.
		assert.deepEqual(reached, { ...all(false), files: true, download: true });
	});

	it("keeps other sessions' agents from messaging the owner's session", async () => {
		const cam = await enter("usr_cam");
		const target = await privateSession(owner, pi, ["ready", DONE], true);
		await ask(owner, target, ["hello"], "ready");
		const session = await privateSession(cam, await workspaceOf(cam), [
			callAnswer("codemode", {
				code: `return await tools.pi__agent_to_agent__messages__send({ session: "${target}", message: "driven by Cam" });`,
			}),
			DONE,
		]);
		await ask(cam, session, ["go"]);
		const held = await conversation(owner, target);
		assert.doesNotMatch(JSON.stringify(await held.entries?.({ limit: 100 }, world.context)), /driven by Cam/);
		assert.equal(await agentsWork(target), true);
	});

	it("closes the owner's sessions and sign-ins when Heimdall names another owner", async () => {
		const session = await privateSession(owner, pi, ["ready", ...toolScript()]);
		await ask(owner, session, ["hello"], "ready");
		const [old, named] = ["usr_owner", "usr_cam"].map((id) => world.standIn.users.find((user) => user.id === id));
		assert.ok(old && named);
		old.role = "reader";
		named.role = "owner";
		await signIn(world, { sub: "usr_stranger" });
		await until(
			() => agentsWork(session),
			(works) => !works,
		);
		await owner.cut;
		assert.equal(await signedIn(world, owner.token), false);
		for (const [sub, role] of [
			["usr_owner", "reader"],
			["usr_cam", "owner"],
		] as const) {
			assert.equal((await signIn(world, { sub, role })).token, undefined, `${sub} does not become this Pi's owner`);
		}
		// Heimdall names the bound owner again: the session was never shared, so it opens again.
		old.role = "owner";
		named.role = "reader";
		await signIn(world, { sub: "usr_stranger" });
		const again = await enter("usr_owner", "owner");
		assert.equal(again.principal.person, owner.principal.person);
		await until(
			() => agentsWork(session),
			(works) => works,
		);
	});
});

describe("deviceAccess", () => {
	/** What a member gets through a session made under the settings in force. */
	const member = async () => {
		const cam = await enter("usr_cam");
		return { cam, session: await privateSession(cam, await workspaceOf(cam), [...toolScript(), ...toolScript()]) };
	};

	it("owner is the default said aloud", async () => {
		await stop();
		await start({ deviceAccess: "owner" });
		const { cam, session } = await member();
		assert.deepEqual(await reach(cam, session), all(false));
	});

	it("members gives it to everyone Pi Roam's roles do, until the policy says owner again", async () => {
		await stop();
		await start({ deviceAccess: "members" });
		const { cam, session } = await member();
		assert.deepEqual(await reach(cam, session), all(true));
		await world.configure({});
		await until(
			() => agentsWork(session),
			(works) => !works,
		);
		assert.deepEqual(await reach(cam, session), all(false));
		await world.configure({ deviceAccess: "members" });
		await until(
			() => agentsWork(session),
			(works) => works,
		);
	});

	it("refuses an unknown value: the file is not taken, and the owner alone has the device", async () => {
		await stop();
		await start({ deviceAccess: "members" });
		const { cam, session } = await member();
		assert.deepEqual(await reach(cam, session), all(true));
		await world.configure({ deviceAccess: "everyone" });
		await until(
			() => agentsWork(session),
			(works) => !works,
		);
		assert.deepEqual(await reach(cam, session), all(false));
		await world.restart();
		const answer = await fetch(`${world.pi}/_pi-roam/sign-in/odin/`, { redirect: "manual" });
		assert.equal(answer.status, 200, "sign-in with Odin is off while the file is refused");
		assert.equal(await agentsWork(session), false);
	});

	it("is not the Pi's own file's to widen", async () => {
		const { cam, session } = await member();
		await writeFile(
			join(world.server.dataDir, "odin.sign-in.json"),
			JSON.stringify({
				baseURL: world.standIn.origin,
				serviceURL: world.standIn.serviceURL,
				clientId: "x",
				deviceAccess: "members",
			}),
		);
		await world.restart();
		const again = await enter("usr_cam");
		assert.equal(again.principal.person, cam.principal.person);
		assert.deepEqual(await reach(again, session), all(false));
	});
});

describe("a local MCP server", () => {
	/** A program that says it ran, and then answers nothing. */
	const marker = (name: string) => join(secrets, `${name}.ran`);
	const program = (name: string) => ({
		kind: "stdio" as const,
		command: "sh",
		args: ["-c", `echo ran >> '${marker(name)}'; exec cat`, "argument-nobody-logs"],
	});
	const runs = async (name: string) => (await readFile(marker(name), "utf8").catch(() => "")).split("\n").length - 1;
	const ranSince = (name: string, before: number) =>
		until(
			() => runs(name),
			(count) => count > before,
		);
	const make = async (by: Visitor, workspace: WorkspaceId, name: string) => {
		const place = await by.page.get(Workspace, { workspace }, world.context);
		assert.ok(place.makeThing);
		const input = { transport: program(name) };
		return (await place.makeThing({ kind: McpServerKind.name, name, input }, world.context)).thing;
	};
	/** Holds `thing`, as its Settings do. */
	const hold = async (by: Visitor, workspace: WorkspaceId, thing: ThingId) => {
		const server = idOf(McpServerKind, { thing, kind: McpServerKind.name });
		assert.ok(server);
		const held = await by.page.get(McpServerKind.contract, { workspace, thing: server }, world.context);
		assert.ok(held.transport && held.setTransport && held.reconnect);
		const transport = await held.transport.watch(world.context);
		transport.start(async () => {});
		return { set: held.setTransport, reconnect: held.reconnect, transport: () => transport.value };
	};
	const STOPPED = { kind: "http", url: "https://stopped-by-device-access.invalid/" };

	it("made before the policy is stopped before sessions start, and stays stopped", async () => {
		await stop();
		await start({ deviceAccess: "members" });
		const [cam, sue] = [await enter("usr_cam"), await enter("usr_sue")];
		const lab = await workspaceOf(cam);
		await give(lab, sue, "editor");
		const session = await privateSession(cam, lab, ["one answer", "two answer", "three answer"]);
		const things = [await make(cam, lab, "cam"), await make(sue, lab, "sue"), await make(owner, lab, "own")];
		// The owner's own, as another Editor changed it.
		const changed = await make(owner, lab, "first");
		await (await hold(cam, lab, changed)).set({ transport: program("changed") }, world.context);
		things.push(changed);
		await ask(cam, session, ["go"], "one answer");
		const ran = () => Promise.all(["cam", "sue", "own", "changed"].map(runs));
		await until(ran, (counts) => counts.every((count) => count > 0));
		// Sue's server outlives her: nobody is left who made it.
		world.standIn.users = world.standIn.users.filter(({ id }) => id !== "usr_sue");

		// Counted while the Pi is down: a program that runs before the plugin has stopped it counts too.
		await world.server.stop(world.context);
		const before = await ran();
		await world.restart({});
		await ask(await enter("usr_cam"), session, ["go"], "two answer");
		const again = await enter("usr_cam");
		for (const thing of things) {
			const held = await hold(again, lab, thing);
			assert.deepEqual(held.transport(), STOPPED);
			await held.reconnect(world.context);
			await assert.rejects(held.set({ transport: program("cam") }, world.context), forbidden);
		}
		// And at the next start, with what was written already.
		await world.restart();
		await ask(await enter("usr_cam"), session, ["go"], "three answer");
		assert.deepEqual(await ran(), before);
	});

	it("runs again once the owner gives it a program, until another one is found in its place", async () => {
		await stop();
		await start({ deviceAccess: "members" });
		const cam = await enter("usr_cam");
		const lab = await workspaceOf(cam);
		const thing = await make(owner, lab, "before");
		await world.configure({});
		const held = await hold(owner, lab, thing);
		await until(
			async () => held.transport(),
			(transport) => transport?.kind === "http",
		);
		await held.set({ transport: program("approved") }, world.context);
		const made = await make(owner, lab, "made");
		await hold(owner, lab, made);
		await ranSince("approved", 0);
		await ranSince("made", 0);
		await until(approvals, (things) => things.length === 2);

		await world.restart();
		owner = await enter("usr_owner", "owner");
		const counts = [await runs("approved"), await runs("made")] as const;
		assert.deepEqual((await hold(owner, lab, thing)).transport(), program("approved"));
		await hold(owner, lab, made);
		await ranSince("approved", counts[0]);
		await ranSince("made", counts[1]);

		// Widened, the approval ends: what Cam puts there is not the owner's.
		await world.restart({ deviceAccess: "members" });
		const member = await enter("usr_cam");
		await until(
			async () =>
				(await hold(member, lab, thing))
					.set({ transport: program("replaced") }, world.context)
					.then(() => true)
					.catch(() => false),
			(done) => done,
		);
		// As after a plugin that was off while This device was open to others: the approval is still on record.
		const kept = await world.server.host.get(DevicePrograms, {}, world.context);
		await kept.put({ thing, parent: lab, state: "approved", ran: program("approved") }, world.context);
		await world.server.stop(world.context);
		const replaced = await runs("replaced");
		await world.restart({});
		owner = await enter("usr_owner", "owner");
		assert.deepEqual((await hold(owner, lab, thing)).transport(), STOPPED);
		assert.equal(await runs("replaced"), replaced);
	});

	it("out of an archive is not approved with another program than the approved one", async () => {
		await stop();
		await start({ deviceAccess: "members" });
		// Nobody else is there any more: a member who comes back with it would have everything looked at afresh.
		const lab = await workspaceOf(owner);
		const thing = await make(owner, lab, "approved");
		await (await hold(owner, lab, thing)).set({ transport: program("replaced") }, world.context);
		await ranSince("replaced", 0);
		const other = await make(owner, pi, "other");
		const archive = async (archived: boolean) => {
			const top = await owner.page.get(Workspace, { workspace: pi }, world.context);
			assert.ok(top.archiveWorkspace);
			await top.archiveWorkspace({ workspace: lab, archived }, world.context);
		};
		const stopped = async (one: ThingId) => {
			const things = await world.server.host.get(Things, {}, world.context);
			await until(
				async () => (await things.judgedRow({ thing: one }, world.context))?.runs?.kind,
				(kind) => kind === "url",
			);
		};
		await archive(true);
		// As after a plugin that was off while This device was open to others: the approval is still on record.
		const kept = await world.server.host.get(DevicePrograms, {}, world.context);
		await kept.put({ thing, parent: lab, state: "approved", ran: program("approved") }, world.context);
		await world.server.stop(world.context);
		const replaced = await runs("replaced");

		// Archived while the plugin starts, and back once it has looked at everything else.
		await world.restart({});
		owner = await enter("usr_owner", "owner");
		await stopped(other);
		// The owner's own change is approved by now, so the plugin looks on.
		await (await hold(owner, pi, other)).set({ transport: program("other") }, world.context);
		await until(approvals, (things) => things.includes(other));
		await archive(false);
		await stopped(thing);
		assert.deepEqual(await approvals(), [other]);
		await world.restart();
		owner = await enter("usr_owner", "owner");
		assert.deepEqual((await hold(owner, lab, thing)).transport(), STOPPED);
		assert.equal(await runs("replaced"), replaced);
	});

	it("from a config file goes on, at every start", async () => {
		const { command, args } = program("file");
		await writeFile(join(world.admin, "mcp.json"), JSON.stringify({ mcpServers: { file: { command, args } } }));
		await world.restart({});
		owner = await enter("usr_owner", "owner");
		const session = await privateSession(owner, pi, ["one answer", "two answer"]);
		await ask(owner, session, ["go"], "one answer");
		await ranSince("file", 0);

		await world.server.stop(world.context);
		const before = await runs("file");
		await world.restart({});
		owner = await enter("usr_owner", "owner");
		await ask(owner, session, ["go"], "two answer");
		await ranSince("file", before);
		assert.deepEqual(await approvedOrStopped(), []);
	});

	/** The servers whose programs the plugin keeps as approved. */
	async function approvals(): Promise<ThingId[]> {
		const kept = await world.server.host.get(DevicePrograms, {}, world.context);
		const { items } = await kept.programs.all.page({}, 100, world.context);
		return items.filter(({ state }) => state === "approved").map(({ thing }) => thing);
	}

	it("out of an archive is stopped, and keeps its program for a wider policy", async () => {
		await stop();
		await start({ deviceAccess: "members" });
		const cam = await enter("usr_cam");
		const lab = await workspaceOf(cam);
		const [late, early] = [await make(cam, lab, "late"), await make(cam, lab, "early")];
		const archive = async (archived: boolean) => {
			const top = await owner.page.get(Workspace, { workspace: pi }, world.context);
			assert.ok(top.archiveWorkspace);
			await top.archiveWorkspace({ workspace: lab, archived }, world.context);
		};
		// Read, not held: holding one before the plugin has stopped it would start it.
		const things = await world.server.host.get(Things, {}, world.context);
		const kindOfRun = async (thing: ThingId) => (await things.judgedRow({ thing }, world.context))?.runs?.kind;
		await archive(true);
		await world.configure({});
		const member = await enter("usr_beth");
		await until(
			() => deviceOf(member, pi),
			(has) => !has,
		);
		await archive(false);
		for (const thing of [late, early])
			await until(
				() => kindOfRun(thing),
				(kind) => kind === "url",
			);
		assert.equal(await runs("late"), 0);

		// Away in an archive while the policy is widened, it is not taken for deleted.
		await archive(true);
		await world.configure({ deviceAccess: "members" });
		await until(
			() => deviceOf(cam, pi).then(async () => (await approvedOrStopped()).length),
			(count) => count === 2,
		);
		await archive(false);
		await world.restart();
		owner = await enter("usr_owner", "owner");
		for (const [thing, name] of [
			[late, "late"],
			[early, "early"],
		] as const)
			assert.deepEqual(
				await until(
					async () => (await hold(owner, lab, thing)).transport(),
					(transport) => transport?.kind === "stdio",
				),
				program(name),
			);
	});

	async function approvedOrStopped() {
		const kept = await world.server.host.get(DevicePrograms, {}, world.context);
		return (await kept.programs.all.page({}, 100, world.context)).items;
	}

	it("is named in the log by id and maker, without what it ran, and given back when the policy is widened", async (test) => {
		const logged: string[] = [];
		for (const level of ["log", "warn", "error"] as const)
			test.mock.method(console, level, (...line: unknown[]) => void logged.push(line.map(String).join(" ")));
		await stop();
		await start({ deviceAccess: "members" });
		const cam = await enter("usr_cam");
		const lab = await workspaceOf(cam);
		const theirs = await make(cam, lab, "cam");
		await world.configure({});
		const named = `local MCP server ${theirs}, made by person ${cam.principal.person}`;
		const lines = () => [...logged, JSON.stringify(world.server.errors)];
		await until(
			async () => lines(),
			(all) => all.some((line) => line.includes(named)),
		);
		for (const line of lines().filter((one) => one.includes(theirs)))
			assert.doesNotMatch(line, /argument-nobody-logs|exec cat/);
		await world.configure({ deviceAccess: "members" });
		await until(
			async () => (await hold(cam, lab, theirs)).transport(),
			(transport) => transport?.kind === "stdio" && transport.args.includes("argument-nobody-logs"),
		);
	});
});

/** Whether `visitor` gets anything on This device at `workspace` now. */
async function deviceOf({ principal }: Visitor, workspace: WorkspaceId): Promise<boolean> {
	const things = await world.server.host.get(Things, {}, world.context);
	const args = { workspace, thing: machine, callerKey: callerKeyOf(principal) };
	return (await things.answerOf(args, world.context)) !== null;
}

describe("a None row on This device", () => {
	it("is written again at once when it is changed or removed, also while Heimdall is away", async () => {
		const { context } = world;
		const cam = await enter("usr_cam");
		const lab = await workspaceOf(cam);
		assert.equal(await deviceOf(cam, lab), false);
		world.standIn.down = true;
		const top = await owner.page.get(Workspace, { workspace: pi }, context);
		assert.ok(top.setRole && top.unsetRole);
		const party = { kind: "person", person: cam.principal.person } as const;
		for (const change of [
			() => top.setRole?.({ party, role: "editor", thing: machine }, context),
			() => top.unsetRole?.({ party, thing: machine }, context),
		]) {
			await change();
			const store = await thingsStore(world.server.host, context);
			const row = await until(
				async () =>
					(await store.rolesAt(machine, context)).find(
						(one) => one.party.kind === "person" && one.party.person === cam.principal.person,
					),
				(found) => found?.role === "none",
			);
			assert.ok(row);
			assert.equal(await deviceOf(cam, lab), false);
		}
	});

	it("is taken back for an archived session once the session is back, not forgotten before", async () => {
		const cam = await enter("usr_cam");
		const lab = await workspaceOf(cam);
		const session = await privateSession(cam, lab, ["one answer", "two answer"]);
		await ask(cam, session, ["go"], "one answer");
		assert.equal(await agentsWork(session), false);
		const archive = async (archived: boolean) => {
			const place = await owner.page.get(Workspace, { workspace: lab }, world.context);
			assert.ok(place.archiveWorkspace);
			await place.archiveWorkspace({ workspace: session, archived }, world.context);
		};
		await archive(true);
		await world.configure({ deviceAccess: "members" });
		await until(
			() => deviceOf(cam, lab),
			(has) => has,
		);
		await archive(false);
		await world.restart();
		await until(
			() => agentsWork(session),
			(works) => works,
		);
	});

	it("is kept on record when taking it back fails, and taken back at a later try", async () => {
		const { context } = world;
		const cam = await enter("usr_cam");
		await workspaceOf(cam);
		const closed = await world.server.host.get(DeviceClosed, {}, context);
		const written = async () => (await closed.written.all.page({}, 100, context)).items.map(({ key }) => key);
		const key = partyKey({ kind: "person", person: cam.principal.person });
		assert.ok((await written()).includes(key));
		let refused = 0;
		let failing = true;
		const { guard, end, done, forgotten } = await ownGuard("members", (person, nested) => {
			if (!failing || !nested || person === undefined) return;
			refused++;
			throw new Error("the store is away");
		});
		const running = guard.run(end.context);
		try {
			await until(
				async () => refused,
				(count) => count > 0,
			);
			// A whole try, every row of it refused.
			guard.changed();
			const before = refused;
			await until(
				async () => refused,
				(count) => count > before,
			);
			assert.equal(forgotten.length, 0, "a failed try forgets nothing");
			failing = false;
			guard.changed();
			// The plugin's own guard, whose policy is still the owner's, writes the row again: what counts is that it was forgotten.
			await until(
				async () => forgotten,
				(keys) => keys.includes(key),
			);
		} finally {
			await done();
			await running;
		}
	});
});

/**
 * A guard of the test's own beside the plugin's, over the same Pi, whose work can be made to fail: `before` runs before
 * each thing it does, told the person it acts as, and whether that is a write of its own (`nested`) or a look's start.
 */
async function ownGuard(access: DeviceAccess, before: (person: PersonId | undefined, nested: boolean) => void) {
	const { context } = world;
	const { host } = world.server;
	const end = withCancel(context);
	const runtime = (await host.registry(ServerRuntime, context)).value;
	// A look opens two roots, as the server and as the owner; what it opens later is a write or a read of its own.
	let opened = 0;
	const failingHost = new Proxy(host, {
		get(target, name) {
			if (name !== "root") return Reflect.get(target, name);
			return async (run: never, within: never, options?: { principal?: PiRoamPrincipal }) => {
				const { principal } = options ?? {};
				opened = (within as unknown) === end.context ? 1 : opened + 1;
				before(principal?.kind === "person" ? principal.person : undefined, opened > 2);
				return target.root(run, within, options as never);
			};
		},
	});
	const closed = await host.get(DeviceClosed, {}, context);
	const forgotten: string[] = [];
	const guard = new DeviceGuard({
		access: () => access,
		runtime: { value: { ...runtime, host: failingHost } } as never,
		things: await host.get(Things, {}, context),
		closed: {
			written: closed.written,
			put: closed.put,
			forget: (args: { key: PartyKey }, within: Context) => {
				forgotten.push(args.key);
				return closed.forget(args, within);
			},
		} as never,
		programs: await host.get(DevicePrograms, {}, context),
		people: await host.get(People, {}, context),
	});
	/** Ends what the guard follows, as the plugin's end does. */
	const done = () => {
		end.cancel();
		return guard.run(end.context);
	};
	return { guard, runtime, end, done, forgotten };
}

describe("a session that could not be judged", () => {
	it("goes on once it can be, for a page that held it all the while", async () => {
		const session = await privateSession(owner, pi, ["one answer", "two answer"]);
		await ask(owner, session, ["go"], "one answer");
		const held = await conversation(owner, session);
		const answers = async () => {
			// A call to a suspended session waits, or says that its link is down.
			const late = new Promise<false>((resolve) => setTimeout(() => resolve(false), 1_000));
			const answer = held.entries?.({ limit: 1 }, world.context).then(
				({ items }) => items.length > 0,
				() => false,
			);
			return (await Promise.race([answer, late])) === true;
		};
		assert.equal(await answers(), true);
		let failing = true;
		const { guard, runtime, done } = await ownGuard("owner", () => {
			if (failing) throw new Error("the store is away");
		});
		try {
			const runner = await runtime.runner(world.context);
			assert.ok(runner);
			guard.ownerIs(true);
			guard.wrap(runner);
			await until(answers, (up) => !up);
			failing = false;
			await until(answers, (up) => up);
			await ask(owner, session, ["again"], "two answer");
		} finally {
			await done();
		}
	});

	it("stays stopped when somebody stopped it", async () => {
		const session = ids.session(await privateSession(owner, pi, ["one answer"]));
		let failing = true;
		const { guard, done } = await ownGuard("owner", () => {
			if (failing) throw new Error("the store is away");
		});
		try {
			const calls: string[] = [];
			const runner = {
				stop: async () => void calls.push("stop"),
				retry: () => void calls.push("retry"),
				state: () => ({ [session]: { status: "running", pid: 1 } }),
			};
			guard.ownerIs(true);
			const wrapped = guard.wrap(runner as never);
			await until(
				async () => calls.length,
				(count) => count > 0,
			);
			await wrapped.stop(session);
			failing = false;
			guard.changed();
			// Time for the judgments that follow: nothing shows one that rightly does nothing.
			await new Promise((resolve) => setTimeout(resolve, 4_000));
			assert.ok(!calls.includes("retry"), calls.join());
			wrapped.retry(session);
			assert.equal(calls.at(-1), "retry");
		} finally {
			await done();
		}
	});
});

describe("when Heimdall names another owner", () => {
	/** Spends a link's token at Pi Roam's own sign-in page; the sign-in it gives, if any. */
	const spend = async (url: string) => {
		const [address, token] = url.split("#");
		const at = new URL(address ?? "", world.pi);
		const answer = await fetch(new URL(at.pathname, world.pi), {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ token }),
		});
		const body = (await answer.json().catch(() => ({}))) as { token?: string };
		return body.token;
	};
	const deviceLink = async () =>
		(await (await owner.page.get(MySignIns, {}, world.context)).linkDevice({ origin: world.pi }, world.context)).url;
	const ownerLink = async () => {
		const commands = (await world.server.host.registry(ServerCommands, world.context)).value;
		return String(await commands.get("owner-link")?.run(world.context));
	};
	const name = async (id: string) => {
		for (const user of world.standIn.users) {
			if (user.role === "owner") user.role = "reader";
			if (user.id === id) user.role = "owner";
		}
		await signIn(world, { sub: "usr_stranger" });
	};

	it("ends the old one's linked devices and links too, and leaves the server's owner link as the way back", async () => {
		const linked = await spend(await deviceLink());
		const local = await spend(await ownerLink());
		assert.ok(linked && local);
		assert.equal(await signedIn(world, linked), true);
		const [openDevice, openOwner] = [await deviceLink(), await ownerLink()];

		await name("usr_cam");
		await owner.cut;
		for (const token of [owner.token, linked, local]) assert.equal(await signedIn(world, token), false);
		for (const link of [openDevice, openOwner]) assert.equal(await spend(link), undefined, "an open link is void");

		// Whoever has a shell on the server gets in, and stays in over the next passes.
		const back = await spend(await ownerLink());
		assert.ok(back);
		await name("usr_cam");
		await world.restart();
		await name("usr_cam");
		assert.equal(await signedIn(world, back), true);

		// And hands the Pi over: with nobody bound the old identity is a person of its own, then the new owner binds.
		await world.restart({ ownerBinding: "none" });
		const old = await enter("usr_owner", "reader");
		assert.notEqual(old.principal.person, owner.principal.person);
		assert.equal(await signedIn(world, back), true);
		await world.restart({});
		await name("usr_cam");
		const next = await enter("usr_cam", "owner");
		assert.equal(next.principal.person, owner.principal.person);
		await name("usr_cam");
		assert.equal(await signedIn(world, next.token), true);
	});

	it("hands the Pi over after the old one's account was deleted, and only when that is asked for", async () => {
		const { standIn } = world;
		const asOwner = async () => (await signIn(world, { sub: "usr_cam", role: "owner" })).token;
		await name("usr_cam");
		await owner.cut;
		standIn.users = standIn.users.filter(({ id }) => id !== "usr_owner");
		await name("usr_cam");
		assert.equal(await asOwner(), undefined, "an owner who is gone keeps the binding");
		standIn.down = true;
		await world.restart();
		await name("usr_cam");
		standIn.down = false;
		await world.restart();
		await name("usr_cam");
		assert.equal(await asOwner(), undefined, "a roster that could not be read keeps it too");

		await world.restart({ ownerBinding: "none" });
		await name("usr_cam");
		await world.restart({});
		await name("usr_cam");
		const next = await enter("usr_cam", "owner");
		assert.equal(next.principal.person, owner.principal.person);
		await name("usr_cam");
		assert.equal(await signedIn(world, next.token), true);
	});

	it("keeps the server's way back open while the bound owner is suspended, and ends their own sign-ins", async () => {
		const linked = await spend(await deviceLink());
		assert.ok(linked);
		const account = world.standIn.users.find(({ id }) => id === "usr_owner");
		assert.ok(account);
		account.status = "suspended";
		await signIn(world, { sub: "usr_stranger" });
		await owner.cut;
		for (const token of [owner.token, linked]) assert.equal(await signedIn(world, token), false);

		const back = await spend(await ownerLink());
		assert.ok(back);
		const again = (await signIn(world, { sub: "usr_owner", role: "owner" })).token;
		for (let pass = 0; pass < 2; pass++) {
			await signIn(world, { sub: "usr_stranger" });
			assert.equal(await signedIn(world, back), true);
		}
		if (again !== undefined) assert.equal(await signedIn(world, again), false);
	});

	it("lets the rightful owner back in once Heimdall names them again", async () => {
		await name("usr_cam");
		await owner.cut;
		await name("usr_owner");
		const again = await enter("usr_owner", "owner");
		assert.equal(again.principal.person, owner.principal.person);
		await name("usr_owner");
		assert.equal(await signedIn(world, again.token), true);
	});
});
