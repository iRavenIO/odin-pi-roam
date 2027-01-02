// A Desktop opens with the Desktop app, has the business apps this Pi has, and its agents get no coding, terminal or
// plugin tools: Pi Roam's own settings of a place, which an editor of the Desktop may change in its Settings. Its agents
// have a network of their own: whoever a Desktop is shared with reads no answers of the chats beside it. The network and the
// calendar above are switched off in it, since its agents could still reach them by their ids.

import { contribute, defineFacet, type KindName, ThingsList, until, Workspace } from "@earendil-works/pi-roam/v1";
import { MessagesKind } from "@earendil-works/pi-roam/v1/agent-to-agent";
import { PLUGIN_SWITCHES, PluginToolsKind } from "@earendil-works/pi-roam/v1/control";
import {
	Http,
	ServerRuntime,
	serveSelections,
	ThingKinds,
	Things,
	workspaceServer,
} from "@earendil-works/pi-roam/v1/server";
import { TERMINAL_SWITCHES, TerminalToolsKind } from "@earendil-works/pi-roam/v1/terminals";
import { CODING_SWITCHES, CodingToolsKind } from "@earendil-works/pi-roam/v1/tools";
import { APPS, CALENDAR, Desktop, DesktopApp, RecentChats } from "./contract.ts";
import { desktopPlugin, OMP_CLIENT_PATH } from "./plugin.ts";

export default defineFacet((host) => {
	/** The kinds this Pi has now. */
	let installed: () => readonly KindName[] = () => [];
	let runtime: () => ServerRuntime;
	contribute(host, desktopPlugin.id("installed"), (self) => {
		const kinds = self.registry(ThingKinds);
		const running = self.registry(ServerRuntime);
		runtime = () => running.value;
		installed = () => [...kinds.value.keys()];
		return {};
	});
	contribute(host, desktopPlugin.id("http"), (self) => {
		self.contribute(Http, {
			routes: {
				// Public, since the sign-in of outside agents reads it as a stranger. It may send people back to their own computer only.
				[`GET ${OMP_CLIENT_PATH}`]: {
					public: true,
					handler: async ({ origin }) => ({
						kind: "json",
						value: {
							client_id: `${origin}${OMP_CLIENT_PATH}`,
							client_name: "omp",
							application_type: "native",
							redirect_uris: ["http://localhost/callback", "http://127.0.0.1/callback"],
							grant_types: ["authorization_code", "refresh_token"],
							response_types: ["code"],
							token_endpoint_auth_method: "none",
						},
					}),
				},
			},
		});
		return {};
	});
	serveSelections(host, [RecentChats]);
	workspaceServer(host, Desktop, {
		making: async () => ({
			opensWith: { kind: "app", app: DesktopApp },
			things: [
				{ kind: CodingToolsKind, name: "Coding tools", input: { disabled: [...CODING_SWITCHES] }, fixed: false },
				{
					kind: TerminalToolsKind,
					name: "Terminal tools",
					input: { disabled: [...TERMINAL_SWITCHES] },
					fixed: false,
				},
				{ kind: PluginToolsKind, name: "Plugin tools", input: { disabled: [...PLUGIN_SWITCHES] }, fixed: false },
				{ kind: MessagesKind, name: "Agent to agent", input: { disabled: [] }, fixed: false },
				...APPS.flatMap((app) => {
					const kind = installed().find((name) => name === app.kind);
					if (kind === undefined) return [];
					return [{ kind: { kind: "thing" as const, name: kind }, name: app.name, input: {}, fixed: false }];
				}),
			],
		}),
		made: async ({ parent, thing: workspace }, ctx) => {
			const person = await (await ctx.get(Things, {})).owner({}, ctx);
			await runtime().host.root(
				async (own) => {
					const place = await own.get(Workspace, { workspace });
					for (const kind of [MessagesKind.name, ...installed().filter((name) => name === CALENDAR)]) {
						const { list } = await own.get(ThingsList, { workspace: parent, kind, from: "" });
						const { rows } = await until(list, () => true, own);
						for (const { thing } of rows) await place.hideThing?.({ thing, shown: false }, own);
					}
				},
				ctx,
				{ principal: { kind: "person", person, name: "" } },
			);
		},
	});
});
