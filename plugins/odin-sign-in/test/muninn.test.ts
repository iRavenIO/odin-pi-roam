// Muninn for a private session: whose consent a read uses, who is refused, and where the person's tokens stay. Real
// sign-ins, a real vault and a session's worker with a scripted model. In front of the Heimdall stand-in stands one that
// gives access tokens and answers Muninn's routes by Muninn's rule: a token reads its user's own space and the shared
// spaces that user was given, and anything else is not found.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Host,
	isChordError,
	type PersonId,
	type PiRoamPrincipal,
	until as untilValue,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type AttemptId, CredentialSignIn } from "@earendil-works/pi-roam/v1/auth";
import { callerKey, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { type TestHarness, type TestThings, testHarness, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { MuninnConsents } from "../muninn.ts";
import { MUNINN_FLOW, type MuninnId, MuninnKind } from "../muninn-kind.ts";
import { CLIENT_ID } from "./stand-in.ts";
import { signIn, startWorld, until, type World } from "./world.ts";

const PLUGIN = fileURLToPath(new URL("..", import.meta.url));
const DESK = "spc_01jh0000000000000000000000";

type Visitor = { readonly person: PersonId; readonly page: Host<PiRoamPrincipal> };
type Front = Awaited<ReturnType<typeof startFront>>;

let front: Front;
let world: World;
let store: TestThings;
let beth: Visitor;
let cam: Visitor;
let owner: Visitor;
let harness: TestHarness;

before(async () => {
	front = await startFront();
	const user = (id: string, name: string, role = "reader") => ({
		id,
		display_name: name,
		status: "active" as const,
		role,
		groups: [],
	});
	world = await startWorld(
		{ users: [user("usr_beth", "Beth"), user("usr_cam", "Cam"), user("usr_owner", "Owner", "owner")] },
		{ baseURL: front.origin, muninn: true },
	);
	front.behind(world.standIn.origin);
	store = await thingsStore(world.server.host, world.context);
	beth = await enter("usr_beth");
	cam = await enter("usr_cam");
	owner = await enter("usr_owner", "owner");
});

after(async () => {
	await world.close();
	await front.close();
});

beforeEach(async () => {
	front.reset();
	harness = await privateSession(beth);
});

afterEach(async () => {
	await harness.close(world.context);
});

async function enter(sub: string, role = "reader"): Promise<Visitor> {
	const { token } = await signIn(world, { sub, role });
	assert.ok(token, `${sub} signs in`);
	const principal = await (await world.server.host.get(SignIns, {}, world.context)).verify(token, world.context);
	assert.ok(principal?.kind === "person");
	return { person: principal.person, page: await world.server.client(principal, world.context) };
}

/** A session only `of` and this Pi's owner can open, with its worker. */
async function privateSession(of: Visitor): Promise<TestHarness> {
	const made = await testHarness(world.server, { plugins: [PLUGIN] }, world.context);
	await share(made.workspace, of.person, "admin");
	const place = await owner.page.get(Workspace, { workspace: made.workspace }, world.context);
	assert.ok(place.setPrivate);
	await place.setPrivate({ private: true }, world.context);
	return made;
}

async function share(workspace: WorkspaceId, person: PersonId, role: "admin" | "viewer" | "none"): Promise<void> {
	const place = await owner.page.get(Workspace, { workspace }, world.context);
	assert.ok(place.setRole);
	await place.setRole({ party: { kind: "person", person }, role }, world.context);
}

/** Starts a consent from `by`'s own page: the attempt, and the address at Heimdall the browser is sent to. */
async function startConsent(by: Visitor) {
	const { context } = world;
	const signIns = await by.page.get(CredentialSignIn, {}, context);
	const started = await signIns.start({ flow: MUNINN_FLOW, method: "oauth" }, context);
	const asked = await untilValue(
		signIns.attempt,
		(now) => now?.attempt === started && now.notices.some(({ type }) => type === "auth_url"),
		context,
	);
	const notice = asked?.notices.find((one) => one.type === "auth_url");
	assert.ok(notice?.type === "auth_url");
	const address = new URL(notice.url);
	assert.equal(address.searchParams.get("scope"), "openid muninn.user");
	assert.equal(address.searchParams.get("client_id"), CLIENT_ID);
	assert.equal(address.searchParams.get("redirect_uri"), `${world.pi}/_pi-roam/sign-in/odin/callback`);
	return { signIns, started, address };
}

/** Consents at Heimdall as Odin user `sub`, from `by`'s own page; the finished attempt. */
async function consent(by: Visitor, sub: string): Promise<AttemptId> {
	const { signIns, started, address } = await startConsent(by);
	const ended = await allow(address, sub, signIns);
	assert.equal(ended?.status, "done");
	return started;
}

/** Heimdall's user `sub` allows it and the browser comes back; how the attempt ended. */
async function allow(address: URL, sub: string, signIns: Awaited<ReturnType<typeof startConsent>>["signIns"]) {
	world.standIn.next = { sub };
	const back = await fetch(address, { redirect: "manual" });
	const page = await fetch(back.headers.get("location") ?? "");
	assert.match(await page.text(), /Odin answered/);
	return untilValue(signIns.attempt, (now) => now?.status !== "working", world.context);
}

async function make(by: Visitor, workspace: WorkspaceId, attempt: AttemptId): Promise<MuninnId> {
	const place = await by.page.get(Workspace, { workspace }, world.context);
	assert.ok(place.makeThing);
	const { thing } = await place.makeThing(
		{ kind: MuninnKind.name, name: "Muninn", input: { attempt } },
		world.context,
	);
	return thing as MuninnId;
}

const connect = async (by: Visitor, sub: string, workspace: WorkspaceId): Promise<MuninnId> =>
	make(by, workspace, await consent(by, sub));

/** A search as the agents of `from`'s session ask it: the server sees their worker and nothing of a person. */
function searchAs(from: TestHarness, muninn: MuninnId, space = "me", workspace = from.workspace) {
	return world.server.host.root(
		async (ctx) => {
			const held = await ctx.get(MuninnKind.contract, { workspace, thing: muninn });
			assert.ok(held.search, "the agents may read through it");
			return held.search({ space, q: "plan" }, ctx);
		},
		world.context,
		{ principal: { kind: "worker", session: from.session } },
	);
}

const refusedWith = (words: RegExp) => (error: unknown) => {
	assert.ok(error instanceof Error);
	assert.match(error.message, words);
	assert.ok(!front.texts.some((text) => error.message.includes(text)), "a refusal tells nothing of the content");
	return true;
};

it("lets the agent read its person's own and granted spaces, and keeps the tokens on the server", async () => {
	front.grants.set(DESK, new Set(["usr_beth"]));
	const muninn = await connect(beth, "usr_beth", harness.workspace);
	harness.respond([
		fauxAssistantMessage(
			fauxToolCall("codemode", {
				code: `
					const muninn = ${JSON.stringify(muninn)};
					const t = Object.fromEntries(Object.entries(tools).filter(([name]) => name.includes("muninn")));
					const call = (verb, args) => t[Object.keys(t).find((name) => name.endsWith("__" + verb))]({ muninn, ...args });
					return {
						spaces: (await call("spaces", {})).spaces,
						own: (await call("search", { q: "plan", k: 3 })).hits.map(({ text }) => text),
						shared: (await call("search", { q: "plan", space: "${DESK}" })).hits.map(({ text }) => text),
						recalled: (await call("recall", { q: "plan" })).items.map(({ text }) => text),
						refused: await call("search", { q: "plan", space: "spc_none" }).catch(({ message }) => message),
					};`,
			}),
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage("done"),
	]);
	await harness.ask("What did I plan?", world.context);
	const [result] = harness.results();
	assert.ok(result && !result.isError, result?.text);
	assert.deepEqual(JSON.parse(result.text.slice(result.text.indexOf("{"))), {
		spaces: [
			{ space: "me", kind: "user", name: "me" },
			{ space: DESK, kind: "shared", name: "Desk" },
		],
		own: ["note of usr_beth"],
		shared: [`note of ${DESK}`],
		recalled: ["memory of usr_beth"],
		refused: "muninn: Muninn has no such space for this person",
	});
	assert.deepEqual(
		front.asked.map(({ user, route }) => [user, route]),
		[
			["usr_beth", "GET /muninn/v1/spaces"],
			["usr_beth", "POST /muninn/v1/spaces/me/search"],
			["usr_beth", `POST /muninn/v1/spaces/${DESK}/search`],
			["usr_beth", "POST /muninn/v1/spaces/me/memory/recall"],
			["usr_beth", "POST /muninn/v1/spaces/spc_none/search"],
		],
	);
	assert.deepEqual(front.asked[1]?.body, { q: "plan", k: 3 });

	const seen = JSON.stringify([harness.results(), [...harness.sections()]]);
	const stored = await bytesUnder(world.server.dataDir);
	assert.ok(front.tokens.length >= 2);
	for (const token of front.tokens) {
		assert.ok(!seen.includes(token), "no token in what the agent was given");
		assert.ok(!stored.includes(token), "no token in clear in the server's data");
	}
});

it("refuses another person's agents, pages and accounts", async () => {
	const muninn = await connect(beth, "usr_beth", harness.workspace);
	const other = await privateSession(cam);
	try {
		const forbidden = (error: unknown) => isChordError(error, "forbidden");
		await assert.rejects(searchAs(other, muninn), forbidden);
		await assert.rejects(searchAs(other, muninn, "me", harness.workspace), forbidden);
		await assert.rejects(
			cam.page.get(MuninnKind.contract, { workspace: harness.workspace, thing: muninn }, world.context),
			forbidden,
		);
		const own = await beth.page.get(
			MuninnKind.contract,
			{ workspace: harness.workspace, thing: muninn },
			world.context,
		);
		assert.equal(own.search, undefined, "a page reads nothing through it, its person's neither");

		const elsewhere = await consent(cam, "usr_beth");
		await assert.rejects(make(cam, other.workspace, elsewhere), refusedWith(/another Odin account/));
		const hers = await consent(beth, "usr_beth");
		await assert.rejects(make(cam, other.workspace, hers), "another person's consent is not theirs to use");
	} finally {
		await other.close(world.context);
	}
	assert.deepEqual(front.asked, [], "Muninn was never asked");
});

it("reads a shared space only while Muninn grants it, and never names another person's", async () => {
	const muninn = await connect(beth, "usr_beth", harness.workspace);
	front.grants.set(DESK, new Set(["usr_cam"]));
	await assert.rejects(searchAs(harness, muninn, DESK), refusedWith(/no such space for this person/));
	front.grants.set(DESK, new Set(["usr_beth"]));
	assert.deepEqual(
		(await searchAs(harness, muninn, DESK)).hits.map(({ text }) => text),
		[`note of ${DESK}`],
	);
	front.grants.delete(DESK);
	await assert.rejects(searchAs(harness, muninn, DESK), refusedWith(/no such space for this person/));
	front.asked.length = 0;
	for (const space of ["usr_cam", "me/../usr_cam", `${DESK}/../me`])
		await assert.rejects(searchAs(harness, muninn, space), (error) => isChordError(error, "invalid"));
	assert.deepEqual(front.asked, []);
});

it("connects only in a session nobody else can open", async () => {
	await share(harness.workspace, cam.person, "viewer");
	const attempt = await consent(beth, "usr_beth");
	await assert.rejects(make(beth, harness.workspace, attempt), refusedWith(/private session of one person/));
	await share(harness.workspace, cam.person, "none");
	const muninn = await make(beth, harness.workspace, attempt);
	assert.equal((await searchAs(harness, muninn)).hits.length, 1);
});

it("gives nothing back once others can open the session, also when Muninn had been asked already", async () => {
	const muninn = await connect(beth, "usr_beth", harness.workspace);
	const release = front.hold();
	const running = searchAs(harness, muninn);
	const refusal = assert.rejects(running, refusedWith(/others can open this session/));
	await until(
		async () => front.asked.length,
		(count) => count === 1,
	);
	await share(harness.workspace, cam.person, "viewer");
	release();
	await refusal;
	await assert.rejects(searchAs(harness, muninn), refusedWith(/others can open this session/));
	assert.equal(front.asked.length, 1, "the second was refused before Muninn was asked");
	await share(harness.workspace, cam.person, "none");
	assert.equal((await searchAs(harness, muninn)).hits.length, 1);

	// A group, and another session's agents, are others whoever is behind them.
	const { context } = world;
	const group = await store.makeGroup({ name: "Desk", managedBy: { kind: "people" } }, context);
	const other = await testHarness(world.server, { plugins: [PLUGIN] }, context);
	try {
		const place = await owner.page.get(Workspace, { workspace: harness.workspace }, context);
		for (const party of [
			{ kind: "group", group },
			{ kind: "agent", session: other.session },
		] as const) {
			await place.setRole?.({ party, role: "viewer" }, context);
			await assert.rejects(searchAs(harness, muninn), refusedWith(/others can open this session/), party.kind);
			await place.unsetRole?.({ party }, context);
			assert.equal((await searchAs(harness, muninn)).hits.length, 1);
		}
	} finally {
		await other.close(context);
	}

	// The transcript alone can be shared too: a role on the session's agent and none on the session.
	const session = harness.session;
	const agent = await world.server.host.root(async (ctx) => {
		const { answer } = await ctx.get(SessionAccess, { session, callerKey: callerKey({ kind: "worker", session }) });
		return (await untilValue(answer, (now) => now !== undefined, ctx))?.agentThing;
	}, world.context);
	assert.ok(agent);
	const place = await owner.page.get(Workspace, { workspace: harness.workspace }, world.context);
	await place.setRole?.(
		{ party: { kind: "person", person: cam.person }, role: "viewer", thing: agent },
		world.context,
	);
	await assert.rejects(searchAs(harness, muninn), refusedWith(/others can open this session/));
});

it("asks for a new consent when this Pi gets another owner", async () => {
	const muninn = await connect(beth, "usr_beth", harness.workspace);
	const owned = await store.createPerson({ name: "Second owner", madeBy: { kind: "manual" } }, world.context);
	await store.setOwner({ person: owned, owner: true }, world.context);
	try {
		await assert.rejects(searchAs(harness, muninn), refusedWith(/another owner/));
	} finally {
		await store.setOwner({ person: owned, owner: false }, world.context);
	}
	assert.equal((await searchAs(harness, muninn)).hits.length, 1);
});

it("renews the consent once for calls at the same time, and ends it with Heimdall's or the person's word", async () => {
	front.seconds = 1;
	const muninn = await connect(beth, "usr_beth", harness.workspace);
	front.seconds = 600;
	await Promise.all([searchAs(harness, muninn), searchAs(harness, muninn), searchAs(harness, muninn)]);
	assert.equal(front.renewals, 1);

	const second = await connect(beth, "usr_beth", harness.workspace);
	const live = front.live();
	await store.remove({ workspace: harness.workspace, thing: second }, world.context);
	await until(
		async () => front.live(),
		(count) => count === live - 1,
	);

	const gone = await privateSession(beth);
	await connect(beth, "usr_beth", gone.workspace);
	await gone.close(world.context);
	await store.removeWorkspace({ workspace: gone.workspace }, world.context);
	await until(
		async () => front.live(),
		(count) => count === live - 1,
	);

	front.seconds = 1;
	const third = await connect(beth, "usr_beth", harness.workspace);
	front.endAll();
	await assert.rejects(searchAs(harness, third), refusedWith(/consent has ended/));
	const before = front.refusals;
	await assert.rejects(searchAs(harness, third), refusedWith(/consent has ended/));
	assert.equal(front.refusals, before, "a consent that ended is not tried again");
});

it("sends a renewal token only to the installation that is configured", async () => {
	const next = await startFront();
	next.behind(world.standIn.origin);
	try {
		front.seconds = 1;
		const first = await connect(beth, "usr_beth", harness.workspace);

		await world.configure({ baseURL: next.origin, muninn: true });
		await until(
			() => searchAs(harness, first).then(String, String),
			(answer) => answer.includes("consent has ended"),
		);
		// Until the switch was read, the first one was still the right place to renew.
		front.posted.length = 0;
		next.seconds = 1;
		const second = await connect(beth, "usr_beth", harness.workspace);
		next.seconds = 600;
		assert.equal((await searchAs(harness, second)).hits.length, 1);
		assert.deepEqual(next.posted, ["authorization_code", "refresh_token"]);
		assert.deepEqual(front.posted, [], "the installation before gets nothing of the new one");

		// Back at the first one, whose endpoints are looked up again; it is replaced while it answers that.
		await world.configure({ baseURL: front.origin, muninn: true });
		await until(
			() => searchAs(harness, second).then(String, String),
			(answer) => answer.includes("consent has ended"),
		);
		const discovery = front.holdRoute("/openid-configuration");
		const refusal = assert.rejects(searchAs(harness, first), refusedWith(/muninn/));
		await discovery.asked;
		await world.configure({ baseURL: next.origin, muninn: true });
		await until(
			() =>
				searchAs(harness, second).then(
					() => true,
					() => false,
				),
			(answered) => answered,
		);
		discovery.release();
		await refusal;
		assert.deepEqual(front.posted, [], "no token goes to an installation that is configured no longer");
	} finally {
		await backToFront();
		await next.close();
	}
});

it("sends no consent code once another installation is configured", async () => {
	const next = await startFront();
	next.behind(world.standIn.origin);
	try {
		const held = await connect(beth, "usr_beth", harness.workspace);
		const { signIns, address } = await startConsent(beth);
		front.posted.length = 0;
		await world.configure({ baseURL: next.origin, muninn: true });
		await until(
			() => searchAs(harness, held).then(String, String),
			(answer) => answer.includes("consent has ended"),
		);
		assert.equal((await allow(address, "usr_beth", signIns))?.status, "ended");
		assert.deepEqual([front.posted, next.posted], [[], []]);
	} finally {
		await backToFront();
		await next.close();
	}
});

it("keeps no consent of an installation that was replaced while or after it answered", async () => {
	const next = await startFront();
	next.behind(world.standIn.origin);
	try {
		const held = await connect(beth, "usr_beth", harness.workspace);
		const finished = await consent(beth, "usr_beth");
		const { signIns, address } = await startConsent(cam);
		const token = front.holdRoute("/heimdall/token");
		const running = allow(address, "usr_cam", signIns);
		await token.asked;
		await world.configure({ baseURL: next.origin, muninn: true });
		await until(
			() => searchAs(harness, held).then(String, String),
			(answer) => answer.includes("consent has ended"),
		);
		token.release();
		assert.equal((await running)?.status, "ended");
		await assert.rejects(make(beth, harness.workspace, finished), refusedWith(/another installation/));
	} finally {
		await backToFront();
		await next.close();
	}
});

it("ends a removed consent nowhere but at the installation that is configured", async () => {
	const next = await startFront();
	next.behind(world.standIn.origin);
	try {
		const first = await connect(beth, "usr_beth", harness.workspace);
		await world.configure({ baseURL: next.origin, muninn: true });
		await until(
			() => searchAs(harness, first).then(String, String),
			(answer) => answer.includes("consent has ended"),
		);
		const second = await connect(beth, "usr_beth", harness.workspace);
		await world.configure({ baseURL: front.origin, muninn: true });
		await until(
			() => searchAs(harness, second).then(String, String),
			(answer) => answer.includes("consent has ended"),
		);

		// The first one's endpoints are looked up again for the removal, and it is replaced while it answers that.
		const live = front.live();
		const discovery = front.holdRoute("/openid-configuration");
		const removed = store.remove({ workspace: harness.workspace, thing: first }, world.context);
		await discovery.asked;
		await world.configure({ baseURL: next.origin, muninn: true });
		await until(
			() =>
				searchAs(harness, second).then(
					() => true,
					() => false,
				),
			(answered) => answered,
		);
		discovery.release();
		await removed;
		// A consent's calls wait in line: this one is answered when the removal is done.
		const consents = await world.server.host.get(MuninnConsents, {}, world.context);
		await assert.rejects(consents.access({ thing: first }, world.context), refusedWith(/consent has ended/));
		assert.equal(front.live(), live, "the installation before was sent nothing");
	} finally {
		await backToFront();
		await next.close();
	}
});

/** Configures the installation every other case uses, and waits until a sign-in is sent there. */
async function backToFront(): Promise<void> {
	await world.configure({ baseURL: front.origin, muninn: true });
	await until(
		async () => (await fetch(`${world.pi}/_pi-roam/sign-in/odin/`, { redirect: "manual" })).headers.get("location"),
		(to) => to?.startsWith(front.origin) === true,
	);
}

/** Every file under `folder`, as one text of single bytes. */
async function bytesUnder(folder: string): Promise<string> {
	const entries = await readdir(folder, { recursive: true, withFileTypes: true });
	const files = entries.filter((entry) => entry.isFile());
	return (await Promise.all(files.map((file) => readFile(join(file.parentPath, file.name), "latin1")))).join("\n");
}

/** Heimdall's token routes and Muninn's read routes, before the Heimdall stand-in, which answers all the rest. */
async function startFront() {
	let found: (origin: string) => void = () => {};
	const behind = new Promise<string>((resolve) => {
		found = resolve;
	});
	let origin = "";
	// Sessions at Heimdall by their current renewal token, and users by access token.
	const sessions = new Map<string, string>();
	const users = new Map<string, string>();
	let held: Promise<void> | undefined;
	let waiting: { readonly route: string; readonly asked: () => void; readonly released: Promise<void> } | undefined;
	const state = {
		seconds: 600,
		renewals: 0,
		refusals: 0,
		grants: new Map<string, Set<string>>(),
		/** The grant types its token route was sent, in order. */
		posted: [] as string[],
		asked: [] as { user: string | undefined; route: string; body: unknown }[],
		tokens: [] as string[],
		texts: [] as string[],
	};
	const issue = (user: string) => {
		const access = `access-${randomBytes(24).toString("hex")}`;
		const refresh = `refresh-${randomBytes(24).toString("hex")}`;
		sessions.set(refresh, user);
		users.set(access, user);
		state.tokens.push(access, refresh);
		return { access_token: access, refresh_token: refresh, expires_in: state.seconds, scope: "openid muninn.user" };
	};

	const answer = async (request: IncomingMessage): Promise<{ status: number; value: unknown; to?: string }> => {
		const url = new URL(request.url ?? "/", origin);
		const chunks: Buffer[] = [];
		for await (const chunk of request) chunks.push(Buffer.from(chunk));
		const body = Buffer.concat(chunks).toString("utf8");
		const route = `${request.method} ${url.pathname}`;
		const form = new URLSearchParams(body);
		if (route === "POST /heimdall/token") state.posted.push(form.get("grant_type") ?? "");
		if (waiting !== undefined && url.pathname.endsWith(waiting.route)) {
			waiting.asked();
			await waiting.released;
		}
		if (route === "POST /heimdall/revoke") {
			sessions.delete(form.get("token") ?? "");
			return { status: 200, value: {} };
		}
		if (route === "POST /heimdall/token" && form.get("grant_type") === "refresh_token") {
			const old = form.get("refresh_token") ?? "";
			const user = form.get("client_id") === CLIENT_ID ? sessions.get(old) : undefined;
			if (user === undefined) {
				state.refusals += 1;
				return { status: 400, value: { error: "invalid_grant" } };
			}
			sessions.delete(old);
			state.renewals += 1;
			return { status: 200, value: issue(user) };
		}
		if (url.pathname.startsWith("/muninn/")) {
			const user = users.get(request.headers.authorization?.replace(/^Bearer /, "") ?? "");
			state.asked.push({ user, route, body: body === "" ? undefined : JSON.parse(body) });
			await held;
			return user === undefined ? { status: 401, value: {} } : muninn(user, route);
		}
		if (route === "GET /heimdall/authorize") {
			const sent = await fetch(new URL(url.pathname + url.search, await behind), { redirect: "manual" });
			return { status: sent.status, value: {}, to: sent.headers.get("location") ?? "" };
		}
		const passed = await fetch(new URL(url.pathname + url.search, await behind), {
			method: request.method ?? "GET",
			headers: {
				...(request.headers.authorization ? { authorization: request.headers.authorization } : {}),
				...(request.headers["content-type"] ? { "content-type": request.headers["content-type"] } : {}),
			},
			...(body === "" ? {} : { body }),
		});
		const value = (await passed.json()) as Record<string, unknown>;
		if (url.pathname.endsWith("/openid-configuration"))
			return {
				status: passed.status,
				value: {
					...value,
					authorization_endpoint: `${origin}/heimdall/authorize`,
					token_endpoint: `${origin}/heimdall/token`,
					revocation_endpoint: `${origin}/heimdall/revoke`,
				},
			};
		if (route === "POST /heimdall/token" && typeof value.id_token === "string") {
			const claims = JSON.parse(Buffer.from(value.id_token.split(".")[1] ?? "", "base64url").toString("utf8"));
			return { status: passed.status, value: { ...value, ...issue(claims.sub) } };
		}
		return { status: passed.status, value };
	};

	const muninn = (user: string, route: string): { status: number; value: unknown } => {
		const granted = [...state.grants].filter(([, readers]) => readers.has(user)).map(([space]) => space);
		if (route === "GET /muninn/v1/spaces")
			return {
				status: 200,
				value: {
					spaces: [
						{ kind: "user", user, name: "me", read: true, write: true },
						...granted.map((id) => ({ kind: "shared", id, name: "Desk", read: true, write: false })),
					],
				},
			};
		const [, space, what] = /^POST \/muninn\/v1\/spaces\/([^/]+)\/(search|memory\/recall)$/.exec(route) ?? [];
		if (space === undefined || !(space === "me" || granted.includes(space)))
			return { status: 404, value: { error: { code: "space_not_found", message: "No such space." } } };
		const whose = space === "me" ? user : space;
		const text = what === "search" ? `note of ${whose}` : `memory of ${whose}`;
		state.texts.push(text);
		const found = { commit: 1, meaning: true };
		if (what === "search") {
			const hit = { file: "fil_1", path: "plan.md", version: 1, heading: "Plan", text, score: 0.5 };
			return { status: 200, value: { ...found, hits: [hit] } };
		}
		const item = {
			id: "mem_1",
			at: "2026-12-01T08:00:00Z",
			author: "user",
			kind: "fact",
			subject: null,
			tags: [],
			source: null,
			expires: null,
			version: 1,
			text,
			score: 0.5,
		};
		return { status: 200, value: { ...found, items: [item] } };
	};

	const server = createServer((request, response) => {
		answer(request).then(
			({ status, value, to }) =>
				response
					.writeHead(status, { "content-type": "application/json", ...(to && { location: to }) })
					.end(JSON.stringify(value)),
			() => response.writeHead(500).end(),
		);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	assert.ok(typeof address === "object" && address !== null);
	origin = `http://127.0.0.1:${address.port}`;
	return Object.assign(state, {
		origin,
		behind: found,
		live: () => sessions.size,
		endAll: () => sessions.clear(),
		/** Muninn answers nothing until the returned function is called. */
		hold: () => {
			const gate = Promise.withResolvers<void>();
			held = gate.promise;
			return () => {
				held = undefined;
				gate.resolve();
			};
		},
		/** The route that ends with `route` waits for `release`; `asked` resolves once somebody wants it. */
		holdRoute: (route: string) => {
			const asked = Promise.withResolvers<void>();
			const released = Promise.withResolvers<void>();
			waiting = { route, asked: asked.resolve, released: released.promise };
			return {
				asked: asked.promise,
				release: () => {
					waiting = undefined;
					released.resolve();
				},
			};
		},
		reset: () => {
			Object.assign(state, { seconds: 600, renewals: 0, refusals: 0 });
			state.grants.clear();
			state.asked.length = 0;
			state.posted.length = 0;
			state.texts.length = 0;
		},
		close: () => {
			server.closeAllConnections();
			return new Promise<void>((resolve) => server.close(() => resolve()));
		},
	});
}
