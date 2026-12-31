import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { tomPlugin } from "./plugin.ts";
import { musicSessionTools } from "./src/session/tools.ts";

export default defineFacet((host) => {
	contribute(host, tomPlugin.id("music-session-tools"), (part) => {
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: tomPlugin.id("music-session"),
				tools: [...musicSessionTools],
			}),
		]);
	});
});
