// The plugin's settings file, read through Pi Roam's config reader: the Pi's own `odin.sign-in.json` and the device
// policy's `/etc/pi/odin.sign-in.json`. The device policy's value is the one in force; the Pi's own is a fallback.
// The file holds no secret, and neither does this process: what needs a key of the installation goes to `serviceURL`,
// where a proxy outside Pi Roam's container adds it. Agents can read every file the server can.

import { bool, int, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import {
	type ConfigEntryReport,
	type ConfigState,
	defineConfigFile,
	type LayerRead,
} from "@earendil-works/pi-roam/v1/server";
import { odinSignInPlugin } from "./plugin.ts";

/** The reporter of the file's state: `pi-roam config check` waits for its report. */
export const ODIN_REPORTER = odinSignInPlugin.id("keeper");

const Schema = obj({
	baseURL: str({ min: 1 }),
	serviceURL: str({ min: 1 }),
	clientId: str({ min: 1 }),
	saga: opt(bool()),
	muninn: opt(bool()),
	ownerBinding: opt(oneOf("heimdall-owner", "none")),
	deviceAccess: opt(oneOf("owner", "members")),
	roleGroups: opt(bool()),
	refreshMinutes: opt(int({ min: 1, max: 60 })),
});

/** What one layer of the file holds. */
type Layer = Static<typeof Schema>;

/** The settings in force, with the defaults of the fields a layer may leave out. */
export type OdinSettings = {
	/** The installation's public address: sign-in, and the issuer its identity tokens have to name. */
	readonly baseURL: string;
	/** The proxy that adds the installation's keys. */
	readonly serviceURL: string;
	readonly clientId: string;
	readonly ownerBinding: "heimdall-owner" | "none";
	readonly roleGroups: boolean;
	readonly refreshMinutes: number;
};

/** The Pi's and the device policy's `odin.sign-in.json`. */
export const OdinFile = defineConfigFile({
	name: "odin.sign-in.json",
	format: "json",
	schema: Schema,
	display: {
		"/baseURL": "value",
		"/serviceURL": "value",
		"/clientId": "value",
		"/saga": "value",
		"/muninn": "value",
		"/ownerBinding": "value",
		"/deviceAccess": "value",
		"/roleGroups": "value",
		"/refreshMinutes": "value",
	},
	reporters: [ODIN_REPORTER],
});

/** The settings in force at `state`, or none while no layer has a value. */
export function settingsOf(state: ConfigState<Layer, Layer>): OdinSettings | undefined {
	const value = layerValue(state.layers.admin) ?? layerValue(state.layers.pi);
	if (value === undefined) return undefined;
	return {
		baseURL: value.baseURL,
		serviceURL: value.serviceURL,
		clientId: value.clientId,
		ownerBinding: value.ownerBinding ?? "heimdall-owner",
		roleGroups: value.roleGroups ?? true,
		refreshMinutes: value.refreshMinutes ?? 5,
	};
}

/**
 * Whether `a` and `b` name one installation, one client and one policy of who owns this Pi. What was read or claimed
 * under the one counts under the other only then.
 */
export function sameInstallation(a: OdinSettings | undefined, b: OdinSettings | undefined): boolean {
	return (
		a?.baseURL === b?.baseURL &&
		a?.serviceURL === b?.serviceURL &&
		a?.clientId === b?.clientId &&
		a?.ownerBinding === b?.ownerBinding
	);
}

export type SagaSettings = { readonly serviceURL: string };

/** Only device policy can enable the exporter or choose where the traces are sent. */
export function sagaSettingsOf(state: ConfigState<Layer, Layer>): SagaSettings | undefined {
	const admin = layerValue(state.layers.admin);
	return admin?.saga ? { serviceURL: admin.serviceURL } : undefined;
}

export type MuninnSettings = { readonly baseURL: string; readonly clientId: string };

/** Only device policy can let sessions read Muninn or choose where people's tokens are sent. */
export function muninnSettingsOf(state: ConfigState<Layer, Layer>): MuninnSettings | undefined {
	const admin = layerValue(state.layers.admin);
	return admin?.muninn ? { baseURL: admin.baseURL, clientId: admin.clientId } : undefined;
}

/** Who may use This device: the owner alone, or everyone Pi Roam's own roles give it to. */
export type DeviceAccess = "owner" | "members";

/**
 * Only device policy can widen it, and only a file read now: a value it refuses, a file gone wrong or the Pi's own file
 * leave it at the owner, whatever was in force before.
 */
export function deviceAccessOf(state: ConfigState<Layer, Layer>): DeviceAccess {
	const { admin } = state.layers;
	if (admin.kind !== "read" || admin.sources.some(({ kept }) => kept)) return "owner";
	return admin.value.deviceAccess ?? "owner";
}

/** The plugin's report of a generation: whether sign-in with Odin is on. */
export function reportOf(state: ConfigState<Layer, Layer>): ConfigEntryReport[] {
	const on = settingsOf(state) !== undefined;
	return [
		{
			at: "/",
			status: on ? "applied" : "not-applied",
			text: on ? "sign-in with Odin is on" : "no odin.sign-in.json: sign-in with Odin is off",
		},
	];
}

/** A layer's value: its own, or its last good one while it cannot be read. */
function layerValue(layer: LayerRead<Layer>): Layer | undefined {
	if (layer.kind === "read") return layer.value;
	if (layer.kind === "unreadable") return layer.held?.value;
	return undefined;
}
