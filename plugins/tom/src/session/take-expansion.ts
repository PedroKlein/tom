import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { mentionExpander } from "@earendil-works/pi-roam/v1/worker/mentions";
import { TakeMention } from "./take-mention.ts";

const NOTE_MICROPHONE =
	"a take the person recorded with the microphone in the browser; only its length and format reach you, not its audio";

const NOTE_NO_MICROPHONE =
	"a take timed in the browser without a microphone (none was available): it has no audio, only its length";

export function registerTakeExpansion(self: FacetSelf): void {
	mentionExpander(self, TakeMention, {
		ids: ({ take }) => [["take", take]],
		available: () => ({ kind: "readable" }),
		expand: async (subject) =>
			Promise.resolve({
				kind: "expanded",
				attributes: [
					["durationSec", subject.durationSec.toFixed(1)],
					["mimeType", subject.mimeType],
					["recordedAt", subject.recordedAt],
					["note", subject.microphone ? NOTE_MICROPHONE : NOTE_NO_MICROPHONE],
				],
				content: [],
			}),
	});
}
