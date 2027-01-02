// The roster: Odin's users become this Pi's people, its groups are mirrored, and people and sign-ins go when the users
// do. Heimdall's owner is left out of the roster: that identity belongs to this Pi's owner.

import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { PluginGroupSources } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { type TestThings, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { signedIn, signIn, startWorld, until, type World } from "./world.ts";

let world: World;

const USERS = [
	{ id: "usr_ann", display_name: "Ann", status: "active" as const, role: "admin", groups: ["grp_desk"] },
	{ id: "usr_bob", display_name: "Bob", status: "active" as const, role: "reader", groups: [] },
	{ id: "usr_sue", display_name: "Sue", status: "active" as const, role: "reader", groups: [] },
	{ id: "usr_kim", display_name: "Kim", status: "active" as const, role: "", groups: [] },
	{ id: "usr_owner", display_name: "Owner", status: "active" as const, role: "owner", groups: [] },
];

before(async () => {
	world = await startWorld({ users: USERS, groups: [{ id: "grp_desk", name: "Desk" }] });
});

after(async () => {
	await world.close();
});

const store = (): Promise<TestThings> => thingsStore(world.server.host, world.context);

const names = async (things: TestThings): Promise<string[]> =>
	(await things.persons(world.context)).map((row) => row.name).sort();

/** The names of the groups `person` is in, through every source. */
async function groupsOf(things: TestThings, person: string): Promise<string[]> {
	const rows = await things.persons(world.context);
	const row = rows.find((one) => one.name === person);
	assert.ok(row !== undefined, `${person} is a person`);
	const named: string[] = [];
	for (const member of await things.groupsOf(row.person, world.context)) {
		named.push((await things.group(member.group, world.context))?.name ?? "?");
	}
	return named.sort();
}

/** What this plugin's group source says in the registry: nothing while it is withdrawn. */
async function groupSource(): Promise<string | undefined> {
	const registry = await world.server.host.registry(PluginGroupSources, world.context);
	for (const entry of registry.value.values()) {
		if (entry.value?.source?.plugin === "odin.sign-in") return entry.value.kind;
	}
	return undefined;
}

it("makes a person for every user, and none for Heimdall's owner", async () => {
	const things = await store();
	const persons = await until(
		() => things.persons(world.context),
		(rows) => rows.some((row) => row.name === "Ann"),
	);
	const named = persons.map((row) => row.name);
	for (const name of ["Ann", "Bob", "Sue"]) assert.ok(named.includes(name), `${name} is a person`);
	assert.ok(!named.includes("Owner"), "Heimdall's owner is not enrolled");
	assert.equal(persons.filter((row) => row.owner).length, 1, "this Pi's owner is the only owner");
});

it("mirrors Heimdall's groups and one group per role", async () => {
	const things = await store();
	assert.deepEqual(
		await until(
			() => groupsOf(things, "Ann"),
			(named) => named.length >= 2,
		),
		["Desk", "odin-admin"],
	);
	assert.deepEqual(await groupsOf(things, "Bob"), ["odin-reader"]);
	assert.deepEqual(await groupsOf(things, "Kim"), [], "nobody is in a group of no role");
});

it("connects the group source once a pass succeeds", async () => {
	assert.equal(await until(groupSource, (kind) => kind === "verified"), "verified");
});

it("removes the person of a user that leaves Heimdall, and ends their sign-ins", async () => {
	const first = await signIn(world, { sub: "usr_ann", name: "Ann", role: "admin" });
	assert.ok(first.token !== undefined, "Ann signs in");
	assert.equal(await signedIn(world, first.token), true);
	world.standIn.users = world.standIn.users.filter((user) => user.id !== "usr_ann");
	await world.restart();
	const things = await store();
	await until(
		() => names(things),
		(named) => !named.includes("Ann"),
	);
	assert.equal(await signedIn(world, first.token), false, "the sign-in of a removed user ends");
});

it("ends the sign-ins of a suspended user and keeps their person", async () => {
	const first = await signIn(world, { sub: "usr_sue", name: "Sue", role: "reader" });
	assert.ok(first.token !== undefined, "Sue signs in");
	const user = world.standIn.users.find((one) => one.id === "usr_sue");
	assert.ok(user !== undefined);
	user.status = "suspended";
	await world.restart();
	await until(
		() => signedIn(world, first.token ?? ""),
		(ok) => !ok,
	);
	const things = await store();
	const persons = await things.persons(world.context);
	const sue = persons.find((row) => row.name === "Sue");
	assert.ok(sue !== undefined, "a suspended user keeps their person");
	const signIns = await world.server.host.get(SignIns, {}, world.context);
	const left = await signIns.rows.ofPersonByLastUse.page({ person: sue.person }, 100, world.context);
	assert.equal(left.items.length, 0, "no sign-in of a suspended user is left, whatever issued it");
});

it("withdraws the group source while Heimdall cannot be read, and connects it again", async () => {
	world.standIn.down = true;
	await world.restart();
	assert.equal(await until(groupSource, (kind) => kind === undefined), undefined);
	world.standIn.down = false;
	await world.restart();
	assert.equal(await until(groupSource, (kind) => kind === "verified"), "verified");
});
