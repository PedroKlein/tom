import { defineFacet } from "@earendil-works/pi-roam/v1";
import { appView, MenuBookIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { JSX } from "react";
import { messages } from "./messages.ts";
import { tomPlugin } from "./plugin.ts";

export const TomApp = tomPlugin.app("app");

function TomAppView(): JSX.Element {
	const { t } = useMessages(messages);

	return (
		<main style={{ padding: "24px", fontFamily: "var(--semantic-font-family-ui)" }}>
			<h1>{t("app")}</h1>
			<p>{t("studioHome")}</p>
		</main>
	);
}

export default defineFacet((_host, self) => {
	appView(self, {
		id: TomApp,
		title: messages.message("app"),
		icon: MenuBookIcon,
		component: TomAppView,
	});
});
