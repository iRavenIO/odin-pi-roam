// The sign-in provider: the redirect to Heimdall, the callback, the hand-over of the token to the page, and who a
// verified identity becomes.

import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { createContext, runInContext } from "node:vm";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { type TestThings, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { CLIENT_ID } from "./stand-in.ts";
import { signedIn, signIn, startWorld, until, type World } from "./world.ts";

let world: World;

const USERS = [
	{ id: "usr_ann", display_name: "Ann", status: "active" as const, role: "admin", groups: [] },
	{ id: "usr_owner", display_name: "Owner", status: "active" as const, role: "owner", groups: [] },
];

before(async () => {
	world = await startWorld({ users: USERS });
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

it("refuses a callback whose state was already spent", async () => {
	const first = await signIn(world, { sub: "usr_ann", name: "Ann", role: "admin" });
	assert.ok(first.callback !== undefined);
	const replay = await fetch(first.callback, { redirect: "manual" });
	assert.equal(replay.status, 200);
	assert.match(await replay.text(), /could not be finished/);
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
