import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { mentionExpander } from "@earendil-works/pi-roam/v1/worker/mentions";
import { TomTakes } from "../../contract.ts";
import { STUDY_TOOL_NAMES } from "./entries.ts";
import { TakeMention } from "./take-mention.ts";

const NOTE_KEPT = `the person's own take, recorded with the microphone in the browser and saved at path (on the machine Pi runs on) when this message was sent: pass path to ${STUDY_TOOL_NAMES.transcribeRecording} to transcribe and chart it. Never use it to write or suggest lyrics, melodies or harmonies for their compositions`;

const NOTE_NOT_HELD =
	"a take the person recorded with the microphone in the browser whose audio didn't reach Tom (it was too long, or the upload failed): only its length and format reach you";

const NOTE_NO_MICROPHONE =
	"a take timed in the browser without a microphone (none was available): it has no audio, only its length";

const GONE =
	"Tom no longer holds this take's audio (Tom restarted between the recording and the send): ask the person to record it again";

export function registerTakeExpansion(self: FacetSelf): void {
	mentionExpander(self, TakeMention, {
		ids: ({ take }) => [["take", take]],
		available: () => ({ kind: "readable" }),
		expand: async (subject, at, _budget, ctx) => {
			const facts: [string, string][] = [
				["durationSec", subject.durationSec.toFixed(1)],
				["mimeType", subject.mimeType],
				["recordedAt", subject.recordedAt],
			];

			if (subject.audio === undefined) {
				return {
					kind: "expanded",
					attributes: [...facts, ["note", subject.microphone ? NOTE_NOT_HELD : NOTE_NO_MICROPHONE]],
					content: [],
				};
			}

			const takes = await ctx.get(TomTakes, {});

			try {
				const kept = await takes.keep(
					{
						audio: subject.audio,
						take: subject.take,
						conversation: at.conversation,
						recordedAt: subject.recordedAt,
						durationSec: subject.durationSec,
					},
					ctx,
				);

				if (kept === null) {
					return { kind: "failed", reason: GONE };
				}

				return {
					kind: "expanded",
					attributes: [["path", kept.path], ...facts, ["note", NOTE_KEPT]],
					content: [],
				};
			} finally {
				takes.release();
			}
		},
	});
}
