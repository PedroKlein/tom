import { useEffect, useLayoutEffect, useRef } from "react";
import type { StemMixer } from "../../audio/index.ts";
import type { NotationLayers } from "../../notation/index.ts";
import type { PracticeSource, StageKind } from "../../stages/index.ts";
import {
	barAt,
	loopTarget,
	STAGE_LAYER_KEYS,
	type StageCommand,
	StageCommandError,
	type StageHandler,
	type StageLive,
	type StageLoop,
	sectionAt,
	seekTarget,
} from "../../stages/stage-control.ts";
import type { StageMediaKind } from "./useStageMedia.ts";

export interface StageControl {
	attach(handler: StageHandler): () => void;
}

export interface StageControlBinding {
	readonly stage: StageKind;
	readonly mixer: StemMixer;
	readonly source: PracticeSource;
	readonly media: StageMediaKind;
	readonly loaded: boolean;
	readonly loop: Omit<StageLoop, "startSec" | "endSec"> | null;
	readonly layers?: NotationLayers;
	readonly seek: (timeSec: number) => void;
	readonly setLoop: (loop: StageLoop | null) => void;
	readonly setLayers?: (layers: NotationLayers) => void;
}

function live(binding: StageControlBinding): StageLive {
	const snap = binding.mixer.getSnapshot();
	const timeSec = binding.mixer.getCurrentTime();
	const bar = barAt(binding.source, timeSec);
	const section = sectionAt(binding.source.sections ?? [], timeSec);
	const recording = binding.media === "audio" || binding.media === "video";

	return {
		stage: binding.stage,
		media: binding.media,
		loaded: binding.loaded,
		playing: snap.playing,
		timeSec,
		durationSec: snap.durationSec,
		...(bar === undefined ? {} : { bar }),
		...(section === undefined ? {} : { sectionId: section.id }),
		loop: binding.loop === null || snap.loopBounds === null ? null : { ...binding.loop, ...snap.loopBounds },
		speedPercent: Math.round(snap.rate * 100),
		transpose: snap.semitones,
		stems: recording
			? snap.stems
					.filter(({ id }) => binding.source.stemUrls?.[id] !== undefined)
					.map(({ id, gain, muted, solo }) => ({ id, gain, muted, solo }))
			: [],
		...(binding.layers === undefined
			? {}
			: { layers: Object.fromEntries(STAGE_LAYER_KEYS.map((key) => [key, binding.layers?.[key] ?? false])) }),
	};
}

function run(binding: StageControlBinding, command: StageCommand): void {
	const { mixer, source } = binding;
	const now = mixer.getCurrentTime();

	switch (command.op) {
		case "read":
			return;
		case "seek":
			binding.seek(seekTarget(source, command, now));

			return;
		case "play":
			if (binding.media === "none" || !binding.loaded) {
				throw new StageCommandError("this Stage has nothing to play yet");
			}

			mixer.play();

			return;
		case "pause":
			mixer.pause();

			return;
		case "loop":
			binding.setLoop(loopTarget(source, command, now));

			return;
		case "clear-loop":
			binding.setLoop(null);

			return;
		case "speed":
			if (command.percent === undefined) {
				throw new StageCommandError("speed needs a percent");
			}

			mixer.setPlaybackRate(command.percent / 100);

			return;
		case "stem": {
			const stems = live(binding).stems;
			const stem = stems.find((entry) => entry.id === command.stem);

			if (stem === undefined) {
				throw new StageCommandError(
					stems.length === 0
						? "this Stage has no stems"
						: `no ${String(command.stem)} stem; stems: ${stems.map((entry) => entry.id).join(", ")}`,
				);
			}

			if (command.gain !== undefined) {
				mixer.setStemGain(stem.id, command.gain);
			}

			if (command.muted !== undefined && command.muted !== stem.muted) {
				mixer.toggleMute(stem.id);
			}

			if (command.solo !== undefined && command.solo !== stem.solo) {
				mixer.toggleSolo(stem.id);
			}

			return;
		}

		case "layers":
			if (binding.layers === undefined || binding.setLayers === undefined) {
				throw new StageCommandError("this Stage shows no score");
			}

			binding.setLayers({ ...binding.layers, ...command.layers });
	}
}

export function useStageControl(control: StageControl | undefined, binding: StageControlBinding): void {
	const latest = useRef(binding);

	useLayoutEffect(() => {
		latest.current = binding;
	});

	useEffect(
		() =>
			control?.attach({
				read: () => live(latest.current),
				run: (command) => {
					run(latest.current, command);
				},
			}),
		[control],
	);
}
