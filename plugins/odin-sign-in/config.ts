// The plugin's settings file, read through Pi Roam's config reader: the Pi's own `odin.sign-in.json` and the device
// policy's `/etc/pi/odin.sign-in.json`. The device policy's value is the one in force; the Pi's own is a fallback.
// The file holds no secret: the Heimdall key is named by its path and read from there at each pass.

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
	clientId: str({ min: 1 }),
	keyFile: str({ min: 1 }),
	ownerBinding: opt(oneOf("heimdall-owner", "none")),
	roleGroups: opt(bool()),
	refreshMinutes: opt(int({ min: 1, max: 60 })),
});

/** What one layer of the file holds. */
type Layer = Static<typeof Schema>;

/** The settings in force, with the defaults of the fields a layer may leave out. */
export type OdinSettings = {
	readonly baseURL: string;
	readonly clientId: string;
	readonly keyFile: string;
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
		"/clientId": "value",
		"/keyFile": "value",
		"/ownerBinding": "value",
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
		clientId: value.clientId,
		keyFile: value.keyFile,
		ownerBinding: value.ownerBinding ?? "heimdall-owner",
		roleGroups: value.roleGroups ?? true,
		refreshMinutes: value.refreshMinutes ?? 5,
	};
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
