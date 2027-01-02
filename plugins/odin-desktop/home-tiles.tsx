// The apps a page offers, as Home's own tiles: Coding and Desktop. Pi lists every app in a row of its own to a person who has
// no role at Pi, and the pages of a company are all in Desktop's sidebar.

import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { PixelGlyph } from "@earendil-works/pi-roam/v1/web/home";
import type { CSSProperties } from "react";
import { DesktopApp } from "./contract.ts";
import styles from "./desktop.module.css";
import { messages } from "./messages.ts";

/** A screen on its stand, on the pixel grid of Pi's Home. */
export const SCREEN: PixelGlyph = {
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

/** `</>`, as Pi's Home draws Coding. */
const CODE: PixelGlyph = {
	columns: 9,
	cells: [
		...[2, 1, 0, 1, 2].map((column, row) => [row, column, "coral"] as const),
		...[5, 5, 4, 3, 3].map((column, row) => [row, column, "yellow"] as const),
		...[6, 7, 8, 7, 6].map((column, row) => [row, column, "blue"] as const),
	],
};

/** The tiles, each to the place the page shows; without the app that draws the page. */
export function HomeTiles() {
	const { t } = useMessages(messages);
	const drawing = new URLSearchParams(location.search).get("app");
	return (
		<div className={styles.tiles}>
			{[
				{ app: CodingApp, title: t("coding"), glyph: CODE },
				{ app: DesktopApp, title: t("desktop"), glyph: SCREEN },
			]
				.filter(({ app }) => app !== drawing)
				.map(({ app, title, glyph }) => (
					<a className={styles.tile} href={`${location.pathname}?app=${app}`} key={app}>
						<span
							aria-hidden="true"
							className={styles.glyph}
							style={{ gridTemplateColumns: `repeat(${glyph.columns}, 0.4375rem)` }}
						>
							{glyph.cells.map(([row, column, color]) => (
								<i data-color={color} key={`${row}:${column}`} style={at(row, column)} />
							))}
						</span>
						{title}
					</a>
				))}
		</div>
	);
}

const at = (row: number, column: number): CSSProperties => ({ gridRow: row + 1, gridColumn: column + 1 });
