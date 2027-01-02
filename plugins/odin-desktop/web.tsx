// Desktop on the page: its kind of place, its app, and its tile on Pi's Home beside Coding.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { AppsIcon, appView, homePath, SmartToyIcon, useMessages, workspacePage } from "@earendil-works/pi-roam/v1/web";
import { type HomeTileProps, homePart, type PixelGlyph } from "@earendil-works/pi-roam/v1/web/home";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { useLayoutEffect } from "react";
import { AGENTS_GUIDE, AgentsGuide } from "./agents-guide.tsx";
import { Desktop, DesktopApp } from "./contract.ts";
import { DesktopAppView } from "./desktop-app.tsx";
import { messages } from "./messages.ts";
import { desktopPlugin } from "./plugin.ts";
import { desktopRoute } from "./route.ts";

/** A screen on its stand, on the pixel grid of Pi's Home. */
const SCREEN: PixelGlyph = {
	columns: 5,
	cells: [
		...[0, 1, 2, 3, 4].map((column) => [0, column, "blue"] as const),
		[1, 0, "blue"],
		[1, 4, "blue"],
		...[0, 1, 2, 3, 4].map((column) => [2, column, "blue"] as const),
		[3, 2, "coral"],
		...[1, 2, 3].map((column) => [4, column, "yellow"] as const),
	],
};

function Tile({ onTile }: HomeTileProps) {
	const { t } = useMessages(messages);
	const title = t("desktop");
	useLayoutEffect(() => {
		onTile({ title, glyph: SCREEN, path: homePath([], DesktopApp) });
	}, [onTile, title]);
	return null;
}

export default defineFacet((_host, self) => {
	workspacePage(self, Desktop, { title: messages.message("desktop"), icon: AppsIcon });
	appView(self, {
		id: DesktopApp,
		title: messages.message("desktop"),
		icon: AppsIcon,
		component: DesktopAppView,
		route: desktopRoute,
		settingsPiece: "settings",
	});
	homePart(self, { slot: "tile", part: desktopPlugin.id("tile"), component: Tile });
	preferenceSection(self, {
		name: AGENTS_GUIDE,
		title: messages.message("guide"),
		icon: SmartToyIcon,
		component: AgentsGuide,
	});
	self.contribute(Translations, messages.translations);
});
