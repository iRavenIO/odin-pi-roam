// The Desktop app's piece of the address: none shows the focus (at the Desktop itself Today), else one of its screens.

import type { RouteShape } from "@earendil-works/pi-roam/v1/web";

export type Screen = "focus" | "new" | "inbox" | "settings";

const SEGMENTS = { "~new": "new", "~inbox": "inbox", "~settings": "settings" } as const;

export const desktopRoute: RouteShape<Screen> = {
	parse: (segments) => {
		const [first] = segments;
		if (first === undefined || !(first in SEGMENTS)) return { value: "focus", inner: segments };
		return segments.length === 1 ? { value: SEGMENTS[first as keyof typeof SEGMENTS], inner: [] } : undefined;
	},
	format: (value) => (value === "focus" ? [] : [`~${value}`]),
};
