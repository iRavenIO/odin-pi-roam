// The sign-in provider: the redirect to Heimdall, the callback, the hand-over of the token to the page, and who a
// verified identity becomes.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, it } from "node:test";
import { createContext, runInContext } from "node:vm";
import { isChordError, Workspace } from "@earendil-works/pi-roam/v1";
import { callerKey, People, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { SignInFlow, SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { owner, type TestThings, testHarness, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { CLIENT_ID, startStandIn } from "./stand-in.ts";
import { signedIn, signIn, startWorld, until, type World } from "./world.ts";

/** What the page of a failed sign-in shows. The page of a finished one has the same words in its script. */
const FAILED = /<p id="status">The sign-in could not be finished/;

let world: World;

const USERS = [
	{ id: "usr_ann", display_name: "Ann", status: "active" as const, role: "admin", groups: [] },
	{ id: "usr_beth", display_name: "Beth", status: "active" as const, role: "reader", groups: ["grp_desk"] },
	{ id: "usr_cam", display_name: "Cam", status: "active" as const, role: "reader", groups: [] },
	{ id: "usr_owner", display_name: "Owner", status: "active" as const, role: "owner", groups: [] },
];

before(async () => {
	world = await startWorld({ users: USERS, groups: [{ id: "grp_desk", name: "Desk" }] });
});

after(async () => {
	await world.close();
});

const store = (): Promise<TestThings> => thingsStore(world.server.host, world.context);

it("starts Odin sign-in only on a signed-out homepage", async () => {
	const page = await fetch(world.pi);
	assert.equal(page.status, 200);
	const bootstrap = (await page.text()).match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)?.[1];
	assert.ok(bootstrap, "Pi Roam serves its head bootstrap");
	for (const [pathname, session, expected] of [
		["/", null, ["/_pi-roam/sign-in/odin/"]],
		["/", "existing-sign-in", []],
		["/_pi-roam/sign-in/odin/callback", null, []],
	] as const) {
		const redirects: string[] = [];
		const context = createContext({
			localStorage: { getItem: () => session },
			location: { pathname, replace: (target: string) => redirects.push(target) },
			document: {
				currentScript: { nonce: "test" },
				createElement: () => ({ text: "" }),
				documentElement: { setAttribute: () => {} },
				head: {
					append({ text }: { text: string }) {
						try {
							runInContext(text, context);
						} catch {
							// A browser reports an inline script's error without interrupting the calling script.
						}
					},
				},
			},
		});
		runInContext(bootstrap, context);
		assert.deepEqual(redirects, expected, pathname);
	}
});

it("sends the browser to Heimdall with PKCE", async () => {
	const answer = await fetch(`${world.pi}/_pi-roam/sign-in/odin/`, { redirect: "manual" });
	assert.equal(answer.status, 302);
	const location = new URL(answer.headers.get("location") ?? "");
	assert.equal(location.origin, world.standIn.origin);
	assert.equal(location.pathname, "/heimdall/authorize");
	assert.equal(location.searchParams.get("response_type"), "code");
	assert.equal(location.searchParams.get("client_id"), CLIENT_ID);
	assert.equal(location.searchParams.get("redirect_uri"), `${world.pi}/_pi-roam/sign-in/odin/callback`);
	assert.equal(location.searchParams.get("scope"), "openid email profile");
	assert.equal(location.searchParams.get("code_challenge_method"), "S256");
	assert.match(location.searchParams.get("code_challenge") ?? "", /^[A-Za-z0-9_-]{43}$/);
	assert.ok((location.searchParams.get("state") ?? "").length > 20, "the state is a random id");
	assert.ok((location.searchParams.get("nonce") ?? "").length > 20, "the nonce is a random id");
});

it("signs a user of the roster in, and hands the token over once", async () => {
	const first = await signIn(world, { sub: "usr_ann", name: "Ann", email: "ann@example.org", role: "admin" });
	assert.equal(first.status, 200);
	assert.ok(first.token !== undefined, "the page gets a token");
	assert.equal(await signedIn(world, first.token), true);
	assert.equal(await signedIn(world, "not-a-token"), false);
	const again = await fetch(`${world.pi}/_pi-roam/sign-in/odin/token`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ handover: first.handover }),
	});
	assert.equal(again.status, 403, "the hand-over id is spent");
});

it("grants private session access via an Odin group and denies a signed-in non-member", async () => {
	const beth = await signIn(world, { sub: "usr_beth", name: "Beth", role: "reader" });
	const cam = await signIn(world, { sub: "usr_cam", name: "Cam", role: "reader" });
	assert.ok(beth.token);
	assert.ok(cam.token);

	const signIns = await world.server.host.get(SignIns, {}, world.context);
	const people = await store();
	const [bethPrincipal, camPrincipal, roster] = await Promise.all([
		signIns.verify(beth.token, world.context),
		signIns.verify(cam.token, world.context),
		people.persons(world.context),
	]);
	assert.ok(bethPrincipal?.kind === "person");
	assert.ok(camPrincipal?.kind === "person");
	assert.notEqual(bethPrincipal.person, camPrincipal.person);
	assert.equal(roster.find((row) => row.person === bethPrincipal.person)?.name, "Beth");
	assert.equal(roster.find((row) => row.person === camPrincipal.person)?.name, "Cam");

	const memberships = await people.groupsOf(bethPrincipal.person, world.context);
	const groups = await Promise.all(memberships.map(({ group }) => people.group(group, world.context)));
	const desk = groups.find((group) => group?.name === "Desk");
	assert.ok(desk, "Beth belongs to the mirrored Heimdall group");

	const harness = await testHarness(world.server, { plugins: [] }, world.context);
	try {
		const admin = await world.server.client(await owner(world.server, world.context), world.context);
		const place = { workspace: harness.workspace };
		const share = await admin.get(Workspace, place, world.context);
		assert.ok(share.setPrivate && share.setRole);
		await share.setPrivate({ private: true }, world.context);
		await share.setRole({ party: { kind: "group", group: desk.group }, role: "viewer" }, world.context);

		const [bethAccess, camAccess] = await world.server.host.root(async (ctx) => {
			const readAccess = async (principal: typeof bethPrincipal) => {
				const { answer } = await ctx.get(SessionAccess, {
					session: harness.session,
					callerKey: callerKey(principal),
				});
				const held = await answer.watch(ctx);
				try {
					return held.value;
				} finally {
					await held.stop();
				}
			};
			return Promise.all([readAccess(bethPrincipal), readAccess(camPrincipal)]);
		}, world.context);
		assert.ok(bethAccess?.ticks.includes("read"), "the intended reader can open the private session");
		assert.equal(camAccess, null, "the other signed-in user has no access to the private session");

		const [bethPage, camPage] = await Promise.all([
			world.server.client(bethPrincipal, world.context),
			world.server.client(camPrincipal, world.context),
		]);
		const visible = await bethPage.get(Workspace, place, world.context);
		const info = await visible.info.watch(world.context);
		try {
			assert.ok(info.value.present && info.value.private);
		} finally {
			await info.stop();
		}
		await assert.rejects(camPage.get(Workspace, place, world.context), (error) => isChordError(error, "forbidden"));
	} finally {
		await harness.close(world.context);
	}
});

it("refuses a callback whose state was already spent", async () => {
	const first = await signIn(world, { sub: "usr_ann", name: "Ann", role: "admin" });
	assert.ok(first.callback !== undefined);
	const replay = await fetch(first.callback, { redirect: "manual" });
	assert.equal(replay.status, 200);
	assert.match(await replay.text(), FAILED);
});

it("refuses a subject that is not in Odin's roster", async () => {
	const first = await signIn(world, { sub: "usr_stranger", name: "Stranger", role: "reader" });
	assert.equal(first.status, 200);
	assert.equal(first.token, undefined);
	assert.match(first.page, /may not enter/);
});

it("refuses a sign-in that Heimdall answers with an error", async () => {
	const start = await fetch(`${world.pi}/_pi-roam/sign-in/odin/`, { redirect: "manual" });
	const authorize = new URL(start.headers.get("location") ?? "");
	const refused = new URL(authorize.searchParams.get("redirect_uri") ?? "");
	refused.searchParams.set("error", "access_denied");
	const answer = await fetch(refused, { redirect: "manual" });
	assert.equal(answer.status, 200);
	assert.match(await answer.text(), /may not enter/);
});

it("signs Heimdall's owner in as this Pi's owner, and enrolls nobody else", async () => {
	const things = await store();
	const before = await until(
		() => things.persons(world.context),
		(rows) => rows.some((row) => row.name === "Ann"),
	);
	const owner = before.find((row) => row.owner);
	assert.ok(owner !== undefined, "this Pi has an owner");
	const first = await signIn(world, { sub: "usr_owner", name: "Owner", role: "owner" });
	assert.ok(first.token !== undefined, "Heimdall's owner signs in");
	const signIns = await world.server.host.get(SignIns, {}, world.context);
	const principal = await signIns.verify(first.token, world.context);
	assert.equal(principal?.kind, "person");
	assert.equal(principal?.kind === "person" ? principal.person : undefined, owner.person);
	const persons = await things.persons(world.context);
	assert.equal(persons.filter((row) => row.owner).length, 1, "one owner");
	assert.equal(persons.length, before.length, "Heimdall's owner was not enrolled as a person of the roster");
	// A second sign-in of the same identity is the same owner.
	const again = await signIn(world, { sub: "usr_owner", name: "Owner", role: "owner" });
	assert.ok(again.token !== undefined);
	assert.equal(await signedIn(world, again.token), true);
});

/** Where a new sign-in is sent now: the configured installation's authorization address. */
const sentTo = async (at = world): Promise<URL> => {
	const start = await fetch(`${at.pi}/_pi-roam/sign-in/odin/`, { redirect: "manual" });
	return new URL(start.headers.get("location") ?? "about:blank");
};

it("sends no code of a sign-in that another installation started", async () => {
	const other = await startOther();
	try {
		const started = await fetch(await sentTo(), { redirect: "manual" });
		const callback = started.headers.get("location") ?? "";
		assert.match(callback, /code=/);
		await world.configure({ baseURL: other.origin });
		await until(
			() => sentTo(),
			(to) => to.origin === other.origin,
		);
		const answer = await fetch(callback, { redirect: "manual" });
		assert.match(await answer.text(), FAILED);
		assert.deepEqual(other.posted, []);
	} finally {
		await world.configure({});
		await until(
			() => sentTo(),
			(to) => to.origin === world.standIn.origin,
		);
		await other.close();
	}
});

it("sends no code to an installation that is replaced while it is looked up", async () => {
	const other = await startOther();
	try {
		await world.configure({ baseURL: other.origin });
		const to = await until(
			() => sentTo(),
			({ origin }) => origin === other.origin,
		);
		const callback = new URL(to.searchParams.get("redirect_uri") ?? "");
		callback.searchParams.set("code", "a-code");
		callback.searchParams.set("state", to.searchParams.get("state") ?? "");

		// A look at the first installation drops what is kept of the other, which is then looked up again, and waits.
		await world.configure({});
		await until(
			() => sentTo(),
			({ origin }) => origin === world.standIn.origin,
		);
		const release = other.hold();
		// A start that waits for the other one says so by its silence.
		const waiting: Promise<unknown>[] = [];
		const answered = async () => {
			const sent = sentTo();
			waiting.push(sent);
			return Promise.race([sent, new Promise<undefined>((resolve) => setTimeout(resolve, 200))]);
		};
		await world.configure({ baseURL: other.origin });
		await until(answered, (to) => to === undefined && other.looks() > 0);
		const before = other.looks();
		const answer = fetch(callback, { redirect: "manual" });
		await until(
			async () => other.looks(),
			(looks) => looks > before,
		);
		await world.configure({});
		await until(answered, (to) => to?.origin === world.standIn.origin);
		release();
		assert.match(await (await answer).text(), FAILED);
		await Promise.all(waiting);
		assert.deepEqual(other.posted, []);
	} finally {
		await world.configure({});
		await until(
			() => sentTo(),
			(to) => to.origin === world.standIn.origin,
		);
		await other.close();
	}
});

for (const [route, identity, who] of [
	["token", { sub: "usr_old_owner", role: "owner" }, "the owner"],
	["jwks.json", { sub: "usr_old_owner", role: "owner" }, "the owner"],
	["token", { sub: "usr_ann", role: "reader" }, "a member"],
	["jwks.json", { sub: "usr_ann", role: "reader" }, "a member"],
] as const) {
	it(`refuses ${who} of an installation that is replaced while its ${route} is awaited`, async () => {
		// A Pi of its own: nobody is bound to its owner yet.
		const old = await startOld();
		const own = await startWorld({ users: USERS }, { baseURL: old.origin });
		old.behind(own.standIn.origin);
		try {
			own.standIn.next = identity;
			const held = old.hold(route);
			const sent = await fetch(await sentTo(own), { redirect: "manual" });
			const answer = fetch(sent.headers.get("location") ?? "");
			await held.asked;
			await own.configure({});
			await until(
				() => sentTo(own),
				({ origin }) => origin === own.standIn.origin,
			);
			held.release();
			assert.match(await (await answer).text(), FAILED);
			await assertUnbound(own);
			// The installation that replaced it still gives this Pi its owner.
			assert.ok((await signIn(own, { sub: "usr_owner", role: "owner" })).token);
		} finally {
			await own.close();
			await old.close();
		}
	});
}

it("binds nobody when the binding is switched off while the installation answers", async () => {
	const old = await startOld();
	const own = await startWorld({ users: USERS }, { baseURL: old.origin });
	old.behind(own.standIn.origin);
	try {
		own.standIn.next = { sub: "usr_owner", role: "owner" };
		const held = old.hold("token");
		const sent = await fetch(await sentTo(own), { redirect: "manual" });
		const answer = fetch(sent.headers.get("location") ?? "");
		await held.asked;
		// The binding shows nowhere by itself: the client does, and is the first one again once both files were read.
		for (const clientId of ["cli_other", CLIENT_ID]) {
			await own.configure({ baseURL: old.origin, ownerBinding: "none", clientId });
			await until(
				() => sentTo(own),
				({ searchParams }) => searchParams.get("client_id") === clientId,
			);
		}
		held.release();
		assert.match(await (await answer).text(), FAILED);
		await assertUnbound(own);
	} finally {
		await own.close();
		await old.close();
	}
});

it("applies no roster of an installation that is replaced while it answers, and lets no sign-in rely on it", async () => {
	const own = await startWorld({ users: USERS });
	const next = await startStandIn();
	next.users = [{ id: "usr_new", display_name: "New", status: "active", role: "reader", groups: [] }];
	next.next = { sub: "usr_new", name: "New", role: "reader" };
	const named = async () =>
		(await (await thingsStore(own.server.host, own.context)).persons(own.context)).map(({ name }) => name);
	try {
		await until(named, (names) => names.includes("Ann"));
		own.standIn.users = [
			{ id: "usr_late", display_name: "Late", status: "active", role: "reader", groups: [] },
			...USERS,
		];
		const held = own.standIn.holdUsers();
		const old = signIn(own, { sub: "usr_late", role: "reader" });
		await held.asked;
		await own.configure({ baseURL: next.origin, serviceURL: next.serviceURL });
		await until(
			() => sentTo(own),
			({ origin }) => origin === next.origin,
		);
		const entered = signIn(own);
		// Time to come as far as the roster: a sign-in that waits there shows nowhere.
		await new Promise((resolve) => setTimeout(resolve, 500));
		held.release();
		assert.equal((await old).token, undefined);
		assert.ok((await entered).token, "a pass of its own installation lets the new one's user in");
		const names = await named();
		assert.ok(names.includes("New"));
		assert.ok(!names.includes("Late"), "the old roster was not applied");
	} finally {
		await own.close();
		await next.close();
	}
});

it("releases no binding when the handover is called off while the roster is read", async () => {
	const own = await startWorld({ users: USERS });
	/** The binding shows nowhere by itself: the client does, and is the first one again once both files were read. */
	const bindingIs = async (ownerBinding: string) => {
		for (const clientId of ["cli_other", CLIENT_ID]) {
			await own.configure({ ownerBinding, clientId });
			await until(
				() => sentTo(own),
				({ searchParams }) => searchParams.get("client_id") === clientId,
			);
		}
	};
	try {
		// The plugin's own first pass is over, so that none but the held one runs with the binding off.
		await until(
			async () => (await thingsStore(own.server.host, own.context)).persons(own.context),
			(rows) => rows.some(({ name }) => name === "Ann"),
		);
		assert.ok((await signIn(own, { sub: "usr_owner", role: "owner" })).token);
		await bindingIs("none");
		const held = own.standIn.holdUsers();
		const pass = signIn(own, { sub: "usr_stranger", role: "reader" });
		await held.asked;
		await bindingIs("heimdall-owner");
		held.release();
		await pass;
		await assert.rejects(assertUnbound(own), assert.AssertionError);
	} finally {
		await own.close();
	}
});

/** Asserts that no Odin identity is this Pi's owner. */
async function assertUnbound(own: World): Promise<void> {
	const { host } = own.server;
	const machine = (await (await host.get(People, {}, own.context)).owner({}, own.context)).person;
	const flow = await host.get(SignInFlow, {}, own.context);
	const { items } = await flow.identities.ofPerson.page({ person: machine }, 100, own.context);
	assert.deepEqual(
		items.filter(({ provider }) => provider === "odin"),
		[],
	);
}

/** An installation before the Heimdall stand-in, at an address of its own, whose token and key routes can wait. */
async function startOld() {
	const target = Promise.withResolvers<string>();
	let origin = "";
	let release = () => {};
	let held: { readonly route: string; readonly asked: () => void; readonly released: Promise<void> } | undefined;
	const server = createServer(async (request, response) => {
		const url = new URL(request.url ?? "/", origin);
		let body = "";
		for await (const chunk of request) body += chunk;
		if (held !== undefined && url.pathname.endsWith(`/${held.route}`)) {
			held.asked();
			await held.released;
		}
		const passed = await fetch(new URL(url.pathname + url.search, await target.promise), {
			method: request.method ?? "GET",
			redirect: "manual",
			...(body === "" ? {} : { body, headers: { "content-type": "application/x-www-form-urlencoded" } }),
		});
		let text = await passed.text();
		if (url.pathname.endsWith("/openid-configuration")) {
			const doors = {
				authorization_endpoint: "authorize",
				token_endpoint: "token",
				jwks_uri: ".well-known/jwks.json",
			};
			const moved = Object.entries(doors).map(([name, path]) => [name, `${origin}/heimdall/${path}`]);
			text = JSON.stringify({ ...JSON.parse(text), ...Object.fromEntries(moved) });
		}
		const to = passed.headers.get("location");
		response
			.writeHead(passed.status, to === null ? { "content-type": "application/json" } : { location: to })
			.end(text);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	assert.ok(typeof address === "object" && address !== null);
	origin = `http://127.0.0.1:${address.port}`;
	return {
		origin,
		behind: target.resolve,
		/** `route` waits for `release`; `asked` resolves once somebody wants it. */
		hold: (route: string) => {
			const asked = Promise.withResolvers<void>();
			const released = Promise.withResolvers<void>();
			held = { route, asked: asked.resolve, released: released.promise };
			release = () => {
				held = undefined;
				released.resolve();
			};
			return { asked: asked.promise, release };
		},
		close: () => {
			release();
			server.closeAllConnections();
			return new Promise<void>((resolve) => server.close(() => resolve()));
		},
	};
}

/** Another installation's Heimdall: it says where its doors are, and keeps what its token route is sent. */
async function startOther() {
	const posted: string[] = [];
	let looks = 0;
	let held: Promise<void> | undefined;
	let origin = "";
	const server = createServer(async (request, response) => {
		const answer = (status: number, value: unknown) =>
			response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
		if (request.url === "/heimdall/token") {
			let body = "";
			for await (const chunk of request) body += chunk;
			posted.push(body);
			return answer(400, { error: "invalid_grant" });
		}
		if (held !== undefined) {
			looks += 1;
			await held;
		}
		answer(200, {
			issuer: `${origin}/heimdall`,
			authorization_endpoint: `${origin}/heimdall/authorize`,
			token_endpoint: `${origin}/heimdall/token`,
			jwks_uri: `${origin}/heimdall/.well-known/jwks.json`,
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	assert.ok(typeof address === "object" && address !== null);
	origin = `http://127.0.0.1:${address.port}`;
	return {
		origin,
		posted,
		/** How many looks at the discovery document came since it is held. */
		looks: () => looks,
		/** The discovery document waits for the returned function. */
		hold: () => {
			const gate = Promise.withResolvers<void>();
			held = gate.promise;
			return () => {
				held = undefined;
				gate.resolve();
			};
		},
		close: () => {
			server.closeAllConnections();
			return new Promise<void>((resolve) => server.close(() => resolve()));
		},
	};
}
