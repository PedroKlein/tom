import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { MusicSessionKind } from "./contract.ts";
import { musicSessionTools } from "./src/session/tools.ts";

export default defineFacet((_host, self) => {
	thingHarness(self, MusicSessionKind, (things) => {
		if (things.length === 0) {
			return {};
		}

		return {
			description:
				"Tom Music Session: cover pipeline progress, playable chord cards, LearnHarness checks, and mix diagnostics.",
			tools: [...musicSessionTools],
		};
	});
});
