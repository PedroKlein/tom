import { homePath, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { HomeTileProps, PixelGlyph } from "@earendil-works/pi-roam/v1/web/home";
import { useLayoutEffect } from "react";
import { TomApp } from "../../contract.ts";
import { messages } from "../../messages.ts";

/** Roseta & Onda on the 5-row pixel grid: guitar rosette crossed by a sound wave. */
const ROSETA_ONDA: PixelGlyph = {
	columns: 9,
	cells: [
		[0, 3, "coral"],
		[0, 4, "coral"],
		[0, 5, "coral"],
		[1, 2, "coral"],
		[1, 3, "yellow"],
		[1, 6, "coral"],
		[1, 8, "yellow"],
		[2, 1, "yellow"],
		[2, 2, "coral"],
		[2, 4, "yellow"],
		[2, 6, "coral"],
		[2, 7, "yellow"],
		[3, 0, "yellow"],
		[3, 2, "coral"],
		[3, 5, "yellow"],
		[3, 6, "coral"],
		[4, 3, "coral"],
		[4, 4, "coral"],
		[4, 5, "coral"],
	],
};

export function TomTile({ onTile }: HomeTileProps): null {
	const { t } = useMessages(messages);

	useLayoutEffect(() => {
		onTile({ title: t("app"), glyph: ROSETA_ONDA, path: homePath([], TomApp) });
	}, [onTile, t]);

	return null;
}
