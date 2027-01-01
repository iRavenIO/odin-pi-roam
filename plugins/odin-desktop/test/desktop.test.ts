// What a new Desktop is made with: it opens in its own app, and its agents get no coding, terminal or plugin tools.

import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type KindName,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { PLUGIN_SWITCHES, PluginToolsKind } from "@earendil-works/pi-roam/v1/control";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { TERMINAL_SWITCHES, TerminalToolsKind } from "@earendil-works/pi-roam/v1/terminals";
import { testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { CODING_SWITCHES, CodingToolsKind } from "@earendil-works/pi-roam/v1/tools";
import { Desktop, DesktopApp } from "../contract.ts";
import { desktopPlugin } from "../plugin.ts";

const PLUGIN = fileURLToPath(new URL("..", import.meta.url));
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
		}, context);
		assert.deepEqual(server.errors, []);
	} finally {
		await server.close(context);
	}
});
