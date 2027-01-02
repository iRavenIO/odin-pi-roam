// The maker of the plugin's names, in a module of its own, so every file imports it without a cycle.

import { plugin } from "@earendil-works/pi-roam/v1";

export const desktopPlugin = plugin("odin.desktop");

/** Where omp is described to whoever it signs in to: it has no such page of its own, as the other agents have. */
export const OMP_CLIENT_PATH = desktopPlugin.route("omp.json");
