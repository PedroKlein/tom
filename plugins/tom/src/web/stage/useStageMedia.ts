import { type RefObject, useEffect, useMemo, useState } from "react";
import type { StemId, StemMixer } from "../../audio/index.ts";
import { scoreNoteEvents } from "../../notation/index.ts";
import {
	createRecordingMedia,
	createScoreSynthMedia,
	createVideoExternalMediaHandler,
	type PracticeSource,
	type RecordingMedia,
	type ScoreVoice,
	scoreDurationSec,
} from "../../stages/index.ts";
import { VisualSynth } from "../../visual-sdk/synth.ts";

export type StageMediaKind = "video" | "audio" | "synth" | "none";

export interface StageMedia {
	readonly kind: StageMediaKind;
	readonly stems: readonly StemId[];
	readonly loaded: boolean;
}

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

function stemEntries(source: PracticeSource): [StemId, string][] {
	return Object.entries(source.stemUrls ?? {}) as [StemId, string][];
}

function track(url: string): HTMLAudioElement {
	const element = new Audio();
	element.preload = "auto";
	element.src = url;

	return element;
}

function useRecording(
	mixer: StemMixer,
	source: PracticeSource,
	video: RefObject<HTMLVideoElement | null> | null,
	active: boolean,
	onTime: (sec: number) => void,
): boolean {
	const [loaded, setLoaded] = useState(false);

	useEffect(() => {
		if (!active) {
			return undefined;
		}

		const stems = new Map(stemEntries(source).map(([id, url]) => [id, track(url)] as const));
		const mix = stems.size === 0 && source.audioUrl !== undefined ? track(source.audioUrl) : undefined;
		const picture = video?.current ?? undefined;
		const sound = mix === undefined ? [...stems.values()] : [mix];
		const all: HTMLMediaElement[] = picture === undefined ? sound : [picture, ...sound];
		const settled = new AbortController();
		let pending = all.length;
		let media: RecordingMedia | undefined;
		let unsubscribe = (): void => undefined;
		let frame = 0;

		const tick = (): void => {
			media?.tick();
			onTime(media?.getCurrentTime() ?? 0);
			frame = globalThis.requestAnimationFrame(tick);
		};

		const start = (): void => {
			const playable = (element: HTMLMediaElement | undefined): element is HTMLMediaElement =>
				element?.error === null;

			const working = new Map([...stems].filter(([, element]) => playable(element)));

			if (working.size === 0 && !playable(mix)) {
				return;
			}

			const started = createRecordingMedia({
				stems: working,
				...(playable(mix) ? { mix } : {}),
				...(playable(picture) ? { video: picture } : {}),
			});

			media = started;
			mixer.setDuration(started.backingTrackDuration);
			mixer.attachExternalMedia(started);

			const apply = (snap: ReturnType<StemMixer["getSnapshot"]>): void => {
				started.setGains(snap.effectiveGains);
				started.setLoop(snap.loopBounds);
				onTime(started.getCurrentTime());
				globalThis.cancelAnimationFrame(frame);

				if (snap.playing) {
					frame = globalThis.requestAnimationFrame(tick);
				}
			};

			apply(mixer.getSnapshot());
			unsubscribe = mixer.subscribe(apply);
			setLoaded(true);
		};

		const settle = (): void => {
			pending -= 1;

			if (pending === 0) {
				start();
			}
		};

		for (const element of all) {
			element.addEventListener(
				"ended",
				() => {
					mixer.pause();
				},
				{ signal: settled.signal },
			);

			if (element.readyState >= 1) {
				settle();
			} else {
				element.addEventListener("loadedmetadata", settle, { once: true, signal: settled.signal });
				element.addEventListener("error", settle, { once: true, signal: settled.signal });
			}
		}

		return () => {
			settled.abort();
			unsubscribe();
			globalThis.cancelAnimationFrame(frame);

			if (media !== undefined) {
				mixer.pause();
				mixer.attachExternalMedia(null);
				media.dispose();
			}

			for (const element of sound) {
				element.removeAttribute("src");
				element.load();
			}

			setLoaded(false);
		};
	}, [active, mixer, onTime, source, video]);

	return loaded;
}

export function useStageMedia(
	mixer: StemMixer,
	source: PracticeSource,
	videoRef: RefObject<HTMLVideoElement | null> | null,
	onTime: (sec: number) => void,
): StageMedia {
	const score = useMemo(() => readScore(source), [source]);
	const stems = useMemo(() => stemEntries(source).map(([id]) => id), [source]);
	const recording = source.audioUrl !== undefined || stems.length > 0;
	const hasVideo = source.videoUrl !== undefined && videoRef !== null;
	let kind: StageMediaKind = score === null ? "none" : "synth";

	if (recording) {
		kind = "audio";
	}

	if (hasVideo) {
		kind = "video";
	}

	const loaded = useRecording(mixer, source, hasVideo ? videoRef : null, recording, onTime);
	const [playing, setPlaying] = useState(false);

	useEffect(() => {
		if (recording) {
			return undefined;
		}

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
	}, [kind, mixer, recording, score, source.durationSec, videoRef]);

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

	return { kind, stems, loaded: recording ? loaded : kind !== "none" };
}
