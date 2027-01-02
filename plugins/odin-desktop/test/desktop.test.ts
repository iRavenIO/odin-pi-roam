// What a new Desktop is made with: it opens in its own app, and its agents get no coding, terminal or plugin tools. And
// what lies above every Desktop opens beside the person's own.

import assert from "node:assert/strict";
import { it } from "node:test";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
	callerKeyOf,
	BACKGROUND_CONTEXT as context,
	type KindName,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MessagesKind } from "@earendil-works/pi-roam/v1/agent-to-agent";
import { PLUGIN_SWITCHES, PluginToolsKind } from "@earendil-works/pi-roam/v1/control";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { TERMINAL_SWITCHES, TerminalToolsKind } from "@earendil-works/pi-roam/v1/terminals";
import { ids, openPage, owner, person, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { CODING_SWITCHES, CodingToolsKind } from "@earendil-works/pi-roam/v1/tools";
import { Calendar } from "../../../test/calendar-stand-in/contract.ts";
import { CALENDAR, Desktop, DesktopApp } from "../contract.ts";
import { desktopPlugin } from "../plugin.ts";

const PLUGIN = fileURLToPath(new URL("..", import.meta.url));
const DELEGATES = fileURLToPath(new URL("../../../test/delegates-stand-in", import.meta.url));
const CALENDAR_PLUGIN = fileURLToPath(new URL("../../../test/calendar-stand-in", import.meta.url));
const BY = { kind: "plugin", plugin: desktopPlugin.name } as const;

it("opens a new Desktop in its app, with the developer tools off there and on in Pi", async () => {
	const server = await testServer({ plugins: [PLUGIN] }, context);
	try {
		await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const made = await makeWorkspace(things, Desktop, { workspace: pi, name: "Acme", input: {}, by: BY }, ctx);
			const place = await ctx.get(Workspace, made);
			assert.deepEqual(place.info.value.opensWith, { kind: "app", app: DesktopApp });
			const toolsAt = async <K extends { readonly name: KindName }>(kind: K, workspace: WorkspaceId) => {
				const { list } = await ctx.get(ThingsList, { workspace, kind: kind.name, from: "here" });
				const { rows } = await until(list, ({ rows }) => rows.length === 1, within(`one ${kind.name}`, ctx));
				return { workspace, thing: rows[0]!.thing };
			};
			const off = async (workspace: WorkspaceId) => {
				const coding = await ctx.get(CodingToolsKind.contract, await toolsAt(CodingToolsKind, workspace));
				const terminal = await ctx.get(TerminalToolsKind.contract, await toolsAt(TerminalToolsKind, workspace));
				const plugin = await ctx.get(PluginToolsKind.contract, await toolsAt(PluginToolsKind, workspace));
				return [coding.disabled!.value, terminal.disabled!.value, plugin.disabled!.value].map((names) =>
					[...names].sort(),
				);
			};
			assert.deepEqual(
				await off(made.workspace),
				[CODING_SWITCHES, TERMINAL_SWITCHES, PLUGIN_SWITCHES].map((names) => [...names].sort()),
			);
			assert.deepEqual(await off(pi), [[], [], []]);
			const network = await ctx.get(MessagesKind.contract, await toolsAt(MessagesKind, made.workspace));
			assert.deepEqual(network.disabled!.value, [], "the Desktop's agents have a network of their own");
		}, context);
		assert.deepEqual(server.errors, []);
	} finally {
		await server.close(context);
	}
});

it("opens what belongs to all of Pi beside the person's Desktop, and says so where there is none", async () => {
	const page = await openPage(
		{ plugins: [PLUGIN], as: owner, viewport: { width: 1200, height: 800, phone: false }, allowWarnings: "not ours" },
		context,
	);
	const { browser, server } = page;
	const says = (words: string) => `document.body.innerText.includes(${JSON.stringify(words)})`;
	try {
		const { pi, thing } = await server.host.root(async (ctx) => {
			const pi = await (await ctx.get(Things, {})).pi({}, ctx);
			const { list } = await ctx.get(ThingsList, { workspace: pi, kind: CodingToolsKind.name, from: "here" });
			const { rows } = await until(list, ({ rows }) => rows.length === 1, within("Pi's coding tools", ctx));
			return { pi, thing: rows[0]!.thing };
		}, context);
		const open = () => page.open(`/w/${pi}/t/${thing}?app=${DesktopApp}`);
		await open();
		await browser.wait(says("can't show"));
		await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			await makeWorkspace(things, Desktop, { workspace: pi, name: "Acme", input: {}, by: BY }, ctx);
		}, context);
		await open();
		await browser.wait(`${says("Today")} && ${says("New chat")}`);
		assert.equal(await browser.evaluate(says("can't show")), false);
	} finally {
		await page.close(context);
	}
});

it("leads a person with no role at Pi into the Desktop that is shared with them", async () => {
	const shared = { to: undefined as WorkspaceId | undefined };
	const page = await openPage(
		{
			plugins: [PLUGIN, DELEGATES],
			as: async (server, ctx) => {
				shared.to = await server.host.root(async (ctx) => {
					const things = await ctx.get(Things, {});
					const pi = await things.pi({}, ctx);
					await makeWorkspace(things, Desktop, { workspace: pi, name: "Closed", input: {}, by: BY }, ctx);
					const made = await makeWorkspace(
						things,
						Desktop,
						{ workspace: pi, name: "Team", input: {}, by: BY },
						ctx,
					);
					return made.workspace;
				}, ctx);
				return person(server, { name: "Sue", in: [shared.to] }, ctx);
			},
			viewport: { width: 1200, height: 800, phone: false },
			allowWarnings: "not ours",
		},
		context,
	);
	const { browser } = page;
	const says = (words: string) => `document.body.innerText.includes(${JSON.stringify(words)})`;
	try {
		await page.open("/");
		await browser.wait(`${says("Welcome")} && ${says("Desktop")}`);
		assert.deepEqual(
			await browser.evaluate(
				`[...document.querySelectorAll("[data-home-app] a")].map((tile) => tile.innerText.trim())`,
			),
			["Coding", "Desktop"],
		);
		await browser.evaluate(
			`[...document.querySelectorAll("[data-home-app] a")].find((tile) => tile.innerText.trim() === "Desktop").click()`,
		);
		await browser.wait(`${says("Today")} && ${says("New chat")}`);
		assert.ok(await browser.evaluate(`location.pathname.endsWith(${JSON.stringify(shared.to)})`));
		await browser.evaluate(
			`[...document.querySelectorAll("nav a")].find((link) => link.innerText.trim() === "Agents on your computer").click()`,
		);
		await browser.wait(says("1. Get a code"));
		assert.equal(
			await browser.evaluate(says("Open the settings of Global")),
			false,
			"no way to a page closed to them",
		);
	} finally {
		await page.close(context);
	}
});

it("gives a Desktop a calendar of its own, and nobody in it the one of all of Pi", async () => {
	const page = await openPage(
		{
			plugins: [PLUGIN, CALENDAR_PLUGIN],
			as: owner,
			viewport: { width: 1200, height: 800, phone: false },
			allowWarnings: "not ours",
		},
		context,
	);
	const { browser, server } = page;
	try {
		assert.equal(Calendar.name, CALENDAR);
		const { pi, team, ours } = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const made = await makeWorkspace(things, Desktop, { workspace: pi, name: "Team", input: {}, by: BY }, ctx);
			const team = made.workspace;
			const { list } = await ctx.get(ThingsList, { workspace: team, kind: Calendar.name, from: "here" });
			const { rows } = await until(list, ({ rows }) => rows.length === 1, within("the Desktop's calendar", ctx));
			return { pi, team, ours: rows[0]!.thing };
		}, context);
		const sue = await server.client(await person(server, { name: "Sue", in: [team] }, context), context);
		const { list } = await sue.get(ThingsList, { workspace: team, kind: Calendar.name, from: "" }, context);
		const { rows } = await until(list, ({ rows }) => rows.length > 0, within("what Sue sees", context));
		assert.deepEqual(
			rows.map(({ thing }) => thing),
			[ours],
		);
		const agents = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const { workspace: session } = await makeWorkspace(
				things,
				SessionWorkspace,
				{ workspace: team, name: "Chat", input: {}, by: BY },
				ctx,
			);
			const callerKey = callerKeyOf({ kind: "agent", session: ids.session(session) });
			const reach: Record<string, boolean[]> = { [Calendar.name]: [], [MessagesKind.name]: [] };
			for (const [kind, reached] of Object.entries(reach))
				for (const at of [pi, team]) {
					const { list } = await ctx.get(ThingsList, { workspace: at, kind: kind as KindName, from: "here" });
					const { rows } = await until(list, ({ rows }) => rows.length === 1, within(kind, ctx));
					const answer = () => things.answerOf({ workspace: session, thing: rows[0]!.thing, callerKey }, ctx);
					for (let i = 0; i < 50 && ((await answer()) !== null) !== (at === team); i++) await setTimeout(100);
					reached.push((await answer()) !== null);
				}
			return reach;
		}, context);
		assert.deepEqual(
			agents,
			{ [Calendar.name]: [false, true], [MessagesKind.name]: [false, true] },
			"a chat's agents reach the Desktop's own, and not what is above it",
		);
		await page.open(`/w/${pi}/${team}?app=${DesktopApp}`);
		const links = `[...document.querySelectorAll("nav a")].filter((link) => link.innerText.trim() === "Calendar")`;
		await browser.wait(`${links}.length > 0`);
		assert.equal(await browser.evaluate(`${links}.length`), 1, "the owner may open both, and the sidebar has one");
		assert.ok(await browser.evaluate(`${links}[0].href.includes(${JSON.stringify(ours)})`));
	} finally {
		await page.close(context);
	}
});

it("says how agents outside come in, with this Pi's own address, where it lets them in", async () => {
	for (const lets of [true, false]) {
		const page = await openPage(
			{
				plugins: lets ? [PLUGIN, DELEGATES] : [PLUGIN],
				as: owner,
				viewport: { width: 1200, height: 800, phone: false },
				allowWarnings: "not ours",
			},
			context,
		);
		const { browser, server } = page;
		const says = (words: string) => `document.body.innerText.includes(${JSON.stringify(words)})`;
		const press = (words: string) =>
			`[...document.querySelectorAll("nav a")].find((link) => link.innerText.trim() === ${JSON.stringify(words)})`;
		try {
			const pi = await server.host.root(async (ctx) => {
				const things = await ctx.get(Things, {});
				const pi = await things.pi({}, ctx);
				await makeWorkspace(things, Desktop, { workspace: pi, name: "Acme", input: {}, by: BY }, ctx);
				return pi;
			}, context);
			await page.open(`/w/${pi}/-/~settings?app=${DesktopApp}`);
			await browser.wait(says("Settings and people"));
			assert.equal(await browser.evaluate(`${press("Agents on your computer")} !== undefined`), lets);
			if (!lets) continue;
			await browser.evaluate(`${press("Agents on your computer")}.click()`);
			await browser.wait(says("1. Get a code"));
			const origin = await browser.evaluate("location.origin");
			for (const line of [
				`claude mcp add --transport http --scope user pi-room ${origin}/x/delegates`,
				"claude mcp login pi-room",
				`codex mcp add pi-room --url ${origin}/x/delegates`,
				"codex mcp login pi-room",
				`pi mcp add pi-room --url ${origin}/x/delegates`,
				"pi mcp login pi-room",
				`opencode mcp add --global --url ${origin}/x/delegates pi-room`,
				"opencode mcp auth pi-room",
				`"clientId":"${origin}/x/odin.desktop/omp.json"`,
				"/mcp reauth pi-room",
			])
				assert.ok(await browser.evaluate(says(line)), line);
			const described = await fetch(`${origin}/x/odin.desktop/omp.json`);
			assert.equal(described.status, 200);
			const { client_id, redirect_uris } = (await described.json()) as Record<string, unknown>;
			assert.equal(client_id, `${origin}/x/odin.desktop/omp.json`);
			assert.deepEqual(redirect_uris, ["http://localhost/callback", "http://127.0.0.1/callback"]);
			await browser.evaluate(
				`[...document.querySelectorAll("a")].find((link) => link.innerText.trim() === "Open the settings of Global").click()`,
			);
			await browser.wait(says("Stand-in row"));
		} finally {
			await page.close(context);
		}
	}
});
