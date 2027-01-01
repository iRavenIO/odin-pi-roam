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
	ServerRuntime,
	Things,
	WorkerRunnerWraps,
} from "@earendil-works/pi-roam/v1/server";
import { CredentialFlows, OAuthReturnReceiver } from "@earendil-works/pi-roam/v1/server/auth";
import { SignInFlow, SignInProviders, SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import {
	type DeviceAccess,
	deviceAccessOf,
	type MuninnSettings,
	muninnSettingsOf,
	ODIN_REPORTER,
	OdinFile,
	type OdinSettings,
	reportOf,
	type SagaSettings,
	sagaSettingsOf,
	settingsOf,
} from "./config.ts";
import { DeviceClosed, DeviceGuard, serveDeviceClosed } from "./device.ts";
import { FormerOwner, serveFormerOwner } from "./former-owner.ts";
import { muninnFlow, serveMuninn } from "./muninn.ts";
import { Oidc } from "./oidc.ts";
import { odinSignInPlugin } from "./plugin.ts";
import { DevicePrograms, serveDevicePrograms } from "./programs.ts";
import { RosterSync } from "./roster.ts";
import { serveSaga } from "./saga.ts";
import { odinProvider } from "./sign-in.ts";

export default defineFacet((host, self) => {
	let saga: SagaSettings | undefined;
	serveSaga(host, () => saga);
	let muninn: MuninnSettings | undefined;
	const oidc = new Oidc();
	const muninnDeps = { settings: () => muninn, oidc };
	serveMuninn(host, muninnDeps);
	serveDeviceClosed(host);
	serveDevicePrograms(host);
	serveFormerOwner(host);
	self.contribute(ConfigFiles, [OdinFile]);
	self.contribute(PageHeadScripts, {
		when: "signedOut",
		// The callback hands over the session from a different path. Leave it and all deep links alone.
		source: 'if (location.pathname === "/") location.replace("/_pi-roam/sign-in/odin/");',
	});
	contribute(host, odinSignInPlugin.id("odin"), (own) => {
		const file = configFile(own, OdinFile);
		let settings: OdinSettings | undefined;
		let deviceAccess: DeviceAccess | undefined;
		const device = new DeviceGuard({
			access: () => deviceAccess,
			runtime: own.registry(ServerRuntime),
			things: own.get(Things, {}),
			closed: own.get(DeviceClosed, {}),
			programs: own.get(DevicePrograms, {}),
			people: own.get(People, {}),
		});
		own.contribute(WorkerRunnerWraps, (inner) => device.wrap(inner));
		own.onLive((context) => device.run(context));
		own.on(own.follow(file.attach), ({ value: state }) => {
			settings = settingsOf(state);
			saga = sagaSettingsOf(state);
			muninn = muninnSettingsOf(state);
			const access = deviceAccessOf(state);
			if (access !== deviceAccess) {
				deviceAccess = access;
				device.changed();
			}
			file.report({ generation: state.generation, reporter: ODIN_REPORTER, entries: reportOf(state) });
		});
		// The roster's group source: connected while a pass succeeds, withdrawn while one fails.
		const groupSource = own.writable<PluginGroupSource | null>(null);
		own.contribute(PluginGroupSources, groupSource);
		const flow = own.get(SignInFlow, {});
		const signIns = own.get(SignIns, {});
		const people = own.get(People, {});
		const returns = own.registry(OAuthReturnReceiver);
		own.contribute(CredentialFlows, [muninnFlow(muninnDeps, () => returns.value)]);
		const roster = new RosterSync({
			settings: () => settings,
			oidc,
			flow,
			signIns,
			people,
			groupSource,
			device,
			formerOwner: own.get(FormerOwner, {}),
		});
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
				device,
				received: (request) => returns.value?.receive(request) ?? "invalid",
				report: (what: string, error: unknown, context: Context) => reportError(what, error, context),
			}),
		);
	});
});
