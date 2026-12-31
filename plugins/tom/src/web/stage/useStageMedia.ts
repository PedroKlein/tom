import { type RefObject, useEffect, useMemo, useState } from "react";
import type { StemMixer } from "../../audio/index.ts";
import { scoreNoteEvents } from "../../notation/index.ts";
import {
	createScoreSynthMedia,
	createVideoExternalMediaHandler,
	type PracticeSource,
	type ScoreVoice,
	scoreDurationSec,
} from "../../stages/index.ts";
import { VisualSynth } from "../../visual-sdk/synth.ts";

export type StageMediaKind = "video" | "synth" | "none";

function synthVoice(): ScoreVoice & { readonly dispose: () => void } {
	const synth = new VisualSynth();

	return {
		playChord: (midi, durationSec) => {
			void synth.playChord(midi, { durationSec: Math.min(4, durationSec), strumSec: 0.012 });
		},
		stopAll: () => {
			synth.stopAll();
		},
		dispose: () => {
			synth.dispose();
		},
	};
}

function readScore(source: PracticeSource): ReturnType<typeof scoreNoteEvents> | null {
	if (source.scoreSource === undefined || source.format === undefined) {
		return null;
	}

	try {
		const score = scoreNoteEvents(source.scoreSource, source.format);

		return score.events.length > 0 ? score : null;
	} catch {
		return null;
	}
}

export function useStageMedia(
	mixer: StemMixer,
	source: PracticeSource,
	videoRef: RefObject<HTMLVideoElement | null> | null,
	onTime: (sec: number) => void,
): StageMediaKind {
	const score = useMemo(() => readScore(source), [source]);
	const hasVideo = source.videoUrl !== undefined && videoRef !== null;
	let kind: StageMediaKind = score === null ? "none" : "synth";

	if (hasVideo) {
		kind = "video";
	}

	const [playing, setPlaying] = useState(false);

	useEffect(() => {
		if (kind === "video") {
			const video = videoRef?.current;

			if (video !== null && video !== undefined) {
				mixer.attachExternalMedia(createVideoExternalMediaHandler(video));
			}

			return () => {
				mixer.attachExternalMedia(null);
			};
		}

		if (kind === "none" || score === null) {
			return undefined;
		}

		const voice = synthVoice();

		const media = createScoreSynthMedia(score, voice, {
			transpose: () => mixer.getSnapshot().semitones,
			onEnd: () => {
				mixer.pause();
			},
		});

		if ((source.durationSec ?? 0) <= 0) {
			mixer.setDuration(scoreDurationSec(score));
		}

		mixer.attachExternalMedia(media);
		let loop = mixer.getSnapshot().loopBounds;
		media.setLoop(loop);

		const unsubscribe = mixer.subscribe((snap) => {
			setPlaying(snap.playing);

			if (snap.loopBounds !== loop) {
				loop = snap.loopBounds;
				media.setLoop(loop);
			}
		});

		return () => {
			unsubscribe();
			mixer.pause();
			mixer.attachExternalMedia(null);
			media.dispose();
			voice.dispose();
		};
	}, [kind, mixer, score, source.durationSec, videoRef]);

	useEffect(() => {
		if (!playing || kind !== "synth") {
			return undefined;
		}

		let frame = 0;

		const tick = (): void => {
			onTime(mixer.getCurrentTime());
			frame = globalThis.requestAnimationFrame(tick);
		};

		frame = globalThis.requestAnimationFrame(tick);

		return () => {
			globalThis.cancelAnimationFrame(frame);
		};
	}, [kind, mixer, onTime, playing]);

	return kind;
}
