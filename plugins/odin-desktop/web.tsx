// Desktop on the page: its kind of place, its app, and its tile on Pi's Home beside Coding.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	AppsIcon,
	appView,
	Components,
	componentOf,
	homePath,
	SmartToyIcon,
	useMessages,
	workspacePage,
} from "@earendil-works/pi-roam/v1/web";
import { AppTiles } from "@earendil-works/pi-roam/v1/web/chrome";
import { type HomeTileProps, homePart } from "@earendil-works/pi-roam/v1/web/home";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { useLayoutEffect } from "react";
import { AGENTS_GUIDE, AgentsGuide } from "./agents-guide.tsx";
import { Desktop, DesktopApp } from "./contract.ts";
import { DesktopAppView } from "./desktop-app.tsx";
import { HomeTiles, SCREEN } from "./home-tiles.tsx";
import { messages } from "./messages.ts";
import { desktopPlugin } from "./plugin.ts";
import { desktopRoute } from "./route.ts";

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
	self.contribute(Components, [componentOf(AppTiles, HomeTiles, { replaces: true })]);
	preferenceSection(self, {
		name: AGENTS_GUIDE,
		title: messages.message("guide"),
		icon: SmartToyIcon,
		component: AgentsGuide,
	});
	self.contribute(Translations, messages.translations);
});
