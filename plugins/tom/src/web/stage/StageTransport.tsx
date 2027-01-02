import { type CSSProperties, type JSX, useEffect, useRef, useState } from "react";
import type { SpeedRampController, SpeedRampState, StemMixer, StemMixerSnapshot } from "../../audio/index.ts";
import type { SongSection } from "../../domain/index.ts";
import type { TomTranslator } from "../i18n.ts";
import type { StageLoopState } from "./useStageLoop.ts";
import type { StageMediaKind } from "./useStageMedia.ts";

export interface StageTransportProps {
	readonly mixer: StemMixer;
	readonly translator: TomTranslator;
	readonly media: StageMediaKind;
	readonly loaded: boolean;
	readonly currentTimeSec: number;
	readonly durationSec: number;
	readonly sections: readonly SongSection[];
	readonly loop: StageLoopState;
	readonly onSeek: (timeSec: number) => void;
	readonly speedRamp?: SpeedRampController;
	readonly transpose?: boolean;
}

const SEEK_STEP_SEC = 5;

const MEDIA_LABELS = {
	video: "transportMediaRecording",
	audio: "transportMediaRecording",
	synth: "transportMediaSynth",
	none: "transportMediaNone",
} as const;

const MEDIA_TITLES = {
	video: "stageRecording",
	audio: "stageRecording",
	synth: "stageSynthScore",
	none: "stageMediaUnavailable",
} as const;

const NO_SPACE =
	"button, a, input, textarea, select, [contenteditable], [role='slider'], [role='separator'], [role='tab']";

const NO_ARROWS = "input, textarea, select, [contenteditable], [role='slider'], [role='separator'], [role='tablist']";

export function formatTimecode(sec: number): string {
	const safe = Math.max(0, Math.floor(sec));

	return `${String(Math.floor(safe / 60))}:${String(safe % 60).padStart(2, "0")}`;
}

function formatTranspose(semitones: number): string {
	return semitones > 0 ? `+${String(semitones)} st` : `${String(semitones)} st`;
}

function useTransportKeys(
	bar: { readonly current: HTMLElement | null },
	mixer: StemMixer,
	durationSec: number,
	enabled: boolean,
	onSeek: (timeSec: number) => void,
): void {
	useEffect(() => {
		if (!enabled) {
			return undefined;
		}

		const onKey = (event: KeyboardEvent): void => {
			if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) {
				return;
			}

			const { target } = event;
			const stage = bar.current?.closest("[data-tom-stage-shell]");

			if (!(target instanceof Element) || stage === null || stage === undefined) {
				return;
			}

			if (target !== target.ownerDocument.body && !stage.contains(target)) {
				return;
			}

			if (target.closest("[data-tom-stage-chat]") !== null) {
				return;
			}

			if (event.key === " " && target.closest(NO_SPACE) === null) {
				event.preventDefault();
				mixer.togglePlay();

				return;
			}

			const step = { ArrowLeft: -SEEK_STEP_SEC, ArrowRight: SEEK_STEP_SEC }[event.key];

			if (step !== undefined && target.closest(NO_ARROWS) === null) {
				event.preventDefault();
				const end = durationSec > 0 ? durationSec : Number.POSITIVE_INFINITY;
				onSeek(Math.min(end, Math.max(0, mixer.getCurrentTime() + step)));
			}
		};

		globalThis.document.addEventListener("keydown", onKey);

		return () => {
			globalThis.document.removeEventListener("keydown", onKey);
		};
	}, [bar, mixer, durationSec, enabled, onSeek]);
}

function PlayIcon({ playing }: { readonly playing: boolean }): JSX.Element {
	return (
		<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor">
			{playing ? (
				<>
					<rect x="6" y="5" width="4" height="14" rx="1" />
					<rect x="14" y="5" width="4" height="14" rx="1" />
				</>
			) : (
				<path d="M8 5.5v13a1 1 0 0 0 1.52.85l10.4-6.5a1 1 0 0 0 0-1.7L9.52 4.65A1 1 0 0 0 8 5.5Z" />
			)}
		</svg>
	);
}

export function StageTransport({
	mixer,
	translator,
	media,
	loaded,
	currentTimeSec,
	durationSec,
	sections,
	loop,
	onSeek,
	speedRamp,
	transpose = true,
}: StageTransportProps): JSX.Element {
	const { t } = translator;
	const bar = useRef<HTMLElement>(null);
	const [snapshot, setSnapshot] = useState<StemMixerSnapshot>(() => mixer.getSnapshot());
	const [ramp, setRamp] = useState<SpeedRampState | null>(() => speedRamp?.getState() ?? null);
	const playable = media !== "none" && loaded;

	useEffect(() => mixer.subscribe(setSnapshot), [mixer]);
	useTransportKeys(bar, mixer, durationSec, playable, onSeek);

	const updateRamp = (next: SpeedRampState, rate?: number): void => {
		setRamp(next);

		if (rate !== undefined) {
			mixer.setPlaybackRate(rate);
		}
	};

	const recording = media === "audio" || media === "video";
	const duration = Math.max(durationSec, 0);
	const shown = Math.min(currentTimeSec, duration > 0 ? duration : currentTimeSec);
	const progress = duration > 0 ? (shown / duration) * 100 : 0;
	const looping = loop.label !== null;

	return (
		<section
			ref={bar}
			className="tom-transport"
			data-tom-transport="true"
			data-tom-transport-playing={snapshot.playing ? "true" : "false"}
			aria-label={t("transportLabel")}
			data-name="Sticky bottom transport"
		>
			{sections.length > 0 ? (
				<fieldset className="tom-transport-sections" data-name="Seek bar with allin1 sections">
					<legend className="tom-sr">{t("transportSections")}</legend>
					{sections.map((section) => (
						<button
							key={section.id}
							type="button"
							className="tom-transport-section"
							style={{ flexGrow: Math.max(0.5, section.endSec - section.startSec) }}
							aria-pressed={loop.sectionId === section.id}
							data-tom-transport-section={section.id}
							title={`${section.label} · ${formatTimecode(section.startSec)}–${formatTimecode(section.endSec)}`}
							onClick={() => {
								loop.loopSection(section);
							}}
						>
							{section.label}
						</button>
					))}
					{duration > 0 ? (
						<span className="tom-transport-head" style={{ left: `${String(progress)}%` }} aria-hidden="true" />
					) : null}
				</fieldset>
			) : null}

			<input
				type="range"
				className="tom-transport-seek"
				min={0}
				max={duration > 0 ? duration : 1}
				step={0.1}
				value={duration > 0 ? shown : 0}
				disabled={!playable || duration <= 0}
				aria-label={t("transportSeek")}
				aria-valuetext={`${formatTimecode(shown)} / ${formatTimecode(duration)}`}
				style={{ "--tom-transport-progress": `${String(progress)}%` } as CSSProperties}
				data-tom-transport-seek="true"
				data-name="Seek bar"
				onChange={(event) => {
					onSeek(Number(event.target.value));
				}}
			/>

			<div className="tom-transport-row">
				<button
					type="button"
					className="tom-transport-play"
					data-tom-transport-play="true"
					data-name="Play / pause (Space)"
					disabled={!playable}
					aria-keyshortcuts="Space"
					onClick={() => {
						mixer.togglePlay();
					}}
				>
					<PlayIcon playing={snapshot.playing} />
					<span className="tom-sr">{snapshot.playing ? t("transportPause") : t("transportPlay")}</span>
				</button>

				<span className="tom-transport-time tom-mono" data-tom-stage-time="true" data-name="Time">
					{formatTimecode(shown)} / {formatTimecode(duration)}
				</span>

				<span
					className={playable ? "tom-status good" : "tom-status"}
					title={t(MEDIA_TITLES[media])}
					data-tom-media-kind={media}
					data-name="Media status"
					data-tom-media-loaded={loaded}
				>
					{media !== "none" && !loaded ? t("loading") : t(MEDIA_LABELS[media])}
				</span>

				<span className="tom-transport-hint">{t("transportKeys")}</span>

				<div className="tom-transport-tools">
					<button
						type="button"
						className="tom-transport-toggle"
						aria-pressed={looping}
						disabled={!looping && sections.length === 0}
						data-tom-transport-loop="true"
						data-name="Loop toggle"
						title={t("transportLoopHint")}
						onClick={() => {
							loop.toggleAt(mixer.getCurrentTime());
						}}
					>
						{t("transportLoop")} · <span data-tom-loop-label="true">{loop.label ?? t("transportLoopOff")}</span>
					</button>

					<span className="tom-transport-group" data-name="Speed stepper">
						<span>{t("transportSpeed")}</span>
						<button
							type="button"
							className="tom-mini-btn"
							aria-label={t("transportSpeedDown")}
							data-tom-speed-dec="true"
							onClick={() => {
								mixer.setPlaybackRate(snapshot.rate - 0.05);
							}}
						>
							−
						</button>
						<strong className="tom-mono" data-tom-speed-value="true">
							{Math.round(snapshot.rate * 100)}%
						</strong>
						<button
							type="button"
							className="tom-mini-btn"
							aria-label={t("transportSpeedUp")}
							data-tom-speed-inc="true"
							onClick={() => {
								mixer.setPlaybackRate(snapshot.rate + 0.05);
							}}
						>
							+
						</button>
					</span>

					{speedRamp !== undefined && ramp !== null ? (
						<span className="tom-transport-ramp" data-tom-speed-ramp="true">
							<button
								type="button"
								className="tom-transport-toggle"
								aria-pressed={ramp.config.enabled}
								data-tom-ramp-toggle="true"
								data-name="Speed ramp toggle"
								onClick={() => {
									const next = speedRamp.configure({ enabled: !ramp.config.enabled });
									updateRamp(next, next.config.enabled ? speedRamp.getPlaybackRate() : undefined);
								}}
							>
								{t("transportRamp")}
							</button>
							{ramp.config.enabled ? (
								<>
									<span className="tom-mono tom-transport-ramp-status" data-tom-ramp-status="true">
										{ramp.currentPercent}% → {ramp.config.targetPercent}% · Rep {ramp.cleanPassesInStep}/
										{ramp.config.passesPerStep}
									</span>
									<button
										type="button"
										className="tom-mini-btn"
										data-tom-ramp-pass="true"
										disabled={ramp.reachedTarget}
										onClick={() => {
											const result = speedRamp.recordLoopPass(true);
											updateRamp(result.state, result.stepped ? result.playbackRate : undefined);
										}}
									>
										{t("transportCleanPass")}
									</button>
									<button
										type="button"
										className="tom-mini-btn"
										data-tom-ramp-reset="true"
										onClick={() => {
											const next = speedRamp.reset();
											updateRamp(next, next.config.enabled ? speedRamp.getPlaybackRate() : undefined);
										}}
									>
										{t("transportRampReset")}
									</button>
								</>
							) : null}
						</span>
					) : null}

					{transpose ? (
						<span className="tom-transport-group" data-name="Transpose stepper">
							<span>{t("transportKey")}</span>
							<button
								type="button"
								className="tom-mini-btn"
								aria-label={t("transportKeyDown")}
								data-tom-transpose-dec="true"
								disabled={recording}
								onClick={() => {
									mixer.setTranspose(snapshot.semitones - 1);
								}}
							>
								−
							</button>
							<strong className="tom-mono" data-tom-transpose-value="true">
								{formatTranspose(snapshot.semitones)}
							</strong>
							<button
								type="button"
								className="tom-mini-btn"
								aria-label={t("transportKeyUp")}
								data-tom-transpose-inc="true"
								disabled={recording}
								onClick={() => {
									mixer.setTranspose(snapshot.semitones + 1);
								}}
							>
								+
							</button>
						</span>
					) : null}
				</div>
			</div>
		</section>
	);
}
