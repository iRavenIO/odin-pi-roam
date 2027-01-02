// A Desktop opens with the Desktop app, has the business apps this Pi has, and its agents get no coding, terminal or
// plugin tools: Pi Roam's own settings of a place, which an editor of the Desktop may change in its Settings. Its agents
// have a network of their own: whoever a Desktop is shared with reads no answers of the chats beside it.

import { contribute, defineFacet, type KindName } from "@earendil-works/pi-roam/v1";
import { MessagesKind } from "@earendil-works/pi-roam/v1/agent-to-agent";
import { PLUGIN_SWITCHES, PluginToolsKind } from "@earendil-works/pi-roam/v1/control";
import { serveSelections, ThingKinds, workspaceServer } from "@earendil-works/pi-roam/v1/server";
import { TERMINAL_SWITCHES, TerminalToolsKind } from "@earendil-works/pi-roam/v1/terminals";
import { CODING_SWITCHES, CodingToolsKind } from "@earendil-works/pi-roam/v1/tools";
import { APPS, Desktop, DesktopApp, RecentChats } from "./contract.ts";
import { desktopPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	/** The kinds this Pi has now. */
	let installed: () => readonly KindName[] = () => [];
	contribute(host, desktopPlugin.id("installed"), (self) => {
		const kinds = self.registry(ThingKinds);
		installed = () => [...kinds.value.keys()];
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
	});
});
