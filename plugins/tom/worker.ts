import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { MusicSessionKind } from "./contract.ts";
import { studyTools } from "./src/session/study-tools.ts";
import { registerTakeExpansion } from "./src/session/take-expansion.ts";
import { musicSessionTools } from "./src/session/tools.ts";

export default defineFacet((_host, self) => {
	registerTakeExpansion(self);

	thingHarness(self, MusicSessionKind, (things) => {
		if (things.length === 0) {
			return {};
		}

		return {
			description:
				"Tom Music Session: study material tailored to the person (read their context, propose and update study items the person accepts, log what they practised, open practice screens), plus cover pipeline progress, chord cards, checks and mix diagnostics.",
			tools: [...studyTools, ...musicSessionTools],
		};
	});
});
