// The plugin on the server: its settings file (`odin.sign-in.json`), the roster of Odin's users and groups, and the
// sign-in provider that lets them in.

import { type Context, contribute, defineFacet, reportError } from "@earendil-works/pi-roam/v1";
import {
	ConfigFiles,
	configFile,
	PageHeadScripts,
	People,
	type PluginGroupSource,
	PluginGroupSources,
} from "@earendil-works/pi-roam/v1/server";
import { SignInFlow, SignInProviders, SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { ODIN_REPORTER, OdinFile, type OdinSettings, reportOf, settingsOf } from "./config.ts";
import { Oidc } from "./oidc.ts";
import { odinSignInPlugin } from "./plugin.ts";
import { RosterSync } from "./roster.ts";
import { odinProvider } from "./sign-in.ts";

export default defineFacet((host, self) => {
	self.contribute(ConfigFiles, [OdinFile]);
	self.contribute(PageHeadScripts, {
		when: "signedOut",
		// The callback hands over the session from a different path. Leave it and all deep links alone.
		source: 'if (location.pathname === "/") location.replace("/_pi-roam/sign-in/odin/");',
	});
	contribute(host, odinSignInPlugin.id("odin"), (own) => {
		const file = configFile(own, OdinFile);
		let settings: OdinSettings | undefined;
		own.on(own.follow(file.attach), ({ value: state }) => {
			settings = settingsOf(state);
			file.report({ generation: state.generation, reporter: ODIN_REPORTER, entries: reportOf(state) });
		});
		// The roster's group source: connected while a pass succeeds, withdrawn while one fails.
		const groupSource = own.writable<PluginGroupSource | null>(null);
		own.contribute(PluginGroupSources, groupSource);
		const flow = own.get(SignInFlow, {});
		const signIns = own.get(SignIns, {});
		const people = own.get(People, {});
		const oidc = new Oidc();
		const roster = new RosterSync({ settings: () => settings, oidc, flow, signIns, people, groupSource });
		own.onLive(async (context) => {
			await roster.loop(context);
		});
		own.contribute(
			SignInProviders,
			odinProvider({
				settings: () => settings,
				oidc,
				roster,
				flow,
				people,
				report: (what: string, error: unknown, context: Context) => reportError(what, error, context),
			}),
		);
	});
});
