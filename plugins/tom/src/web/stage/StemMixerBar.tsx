import type { JSX } from "react";
import { useEffect, useState } from "react";
import type {
	SpeedRampController,
	SpeedRampState,
	StemId,
	StemMixer,
	StemMixerSnapshot,
	VocalPreset,
} from "../../audio/index.ts";
import type { TomTranslator } from "../i18n.ts";
import type { StageMediaKind } from "./useStageMedia.ts";
import "../theme/tokens.css";
import "./stage.css";

export interface StemMixerBarProps {
	readonly mixer: StemMixer;
	readonly translator?: TomTranslator;
	readonly media?: StageMediaKind;
	readonly stemsAvailable?: boolean;
	readonly loaded?: boolean;
	readonly speedRamp?: SpeedRampController;
	readonly loopLabel?: string;
	readonly syncedLabel?: string;
	readonly title?: string;
	readonly onStateChange?: (snapshot: StemMixerSnapshot) => void;
	readonly onSpeedRampChange?: (state: SpeedRampState) => void;
}

const STEM_LABELS: Readonly<Record<StemId, string>> = {
	vocals: "Vocals",
	drums: "Drums",
	bass: "Bass",
	guitar: "Guitar",
	piano: "Piano",
	other: "Other",
};

const VOCAL_PRESETS: readonly (readonly [VocalPreset, string])[] = [
	["mute", "Mute"],
	["guide-25", "25% Guide"],
	["full", "Full"],
];

function formatTranspose(semitones: number): string {
	if (semitones > 0) {
		return `+${String(semitones)} st`;
	}

	return `${String(semitones)} st`;
}

export function StemMixerBar({
	mixer,
	translator,
	media = "none",
	stemsAvailable = false,
	loaded = true,
	speedRamp,
	loopLabel = "Off",
	syncedLabel = "Media ready",
	title = "Stems",
	onStateChange,
	onSpeedRampChange,
}: StemMixerBarProps): JSX.Element {
	const [snapshot, setSnapshot] = useState<StemMixerSnapshot>(() => mixer.getSnapshot());
	const [rampState, setRampState] = useState<SpeedRampState | null>(() => speedRamp?.getState() ?? null);

	useEffect(() => {
		const unsubscribe = mixer.subscribe((next) => {
			setSnapshot(next);
			onStateChange?.(next);
		});

		return unsubscribe;
	}, [mixer, onStateChange]);

	const handleToggleSpeedRamp = (): void => {
		if (speedRamp === undefined) {
			return;
		}

		const nextEnabled = !(rampState?.config.enabled ?? false);
		const next = speedRamp.configure({ enabled: nextEnabled });
		setRampState(next);

		if (nextEnabled) {
			mixer.setPlaybackRate(speedRamp.getPlaybackRate());
		}

		onSpeedRampChange?.(next);
	};

	const handleCleanPass = (): void => {
		if (speedRamp === undefined) {
			return;
		}

		const result = speedRamp.recordLoopPass(true);
		setRampState(result.state);

		if (result.stepped) {
			mixer.setPlaybackRate(result.playbackRate);
		}

		onSpeedRampChange?.(result.state);
	};

	const handleResetRamp = (): void => {
		if (speedRamp === undefined) {
			return;
		}

		const next = speedRamp.reset();
		setRampState(next);

		if (next.config.enabled) {
			mixer.setPlaybackRate(speedRamp.getPlaybackRate());
		}

		onSpeedRampChange?.(next);
	};

	const mediaLabels: Readonly<Record<StageMediaKind, string>> = {
		video: syncedLabel,
		audio: translator?.t("stageRecording") ?? "Recording",
		synth: translator?.t("stageSynthScore") ?? "Synthesized score",
		none: translator?.t("stageMediaUnavailable") ?? "Media unavailable",
	};

	const mediaLabel = mediaLabels[media];
	const speedPercent = Math.round(snapshot.rate * 100);
	const recording = media === "audio" || media === "video";

	return (
		<section className="tom-stems-panel" data-tom-stem-mixer="true">
			<div className="tom-stems-head">
				<span>{title}</span>
				<div className="tom-stems-head-actions">
					<span className="tom-status" data-tom-media-kind={media} data-tom-media-loaded={loaded}>
						{mediaLabel}
					</span>
					<button
						type="button"
						className="tom-btn small main"
						data-tom-transport-play="true"
						disabled={media === "none" || !loaded}
						onClick={() => {
							mixer.togglePlay();
						}}
					>
						{snapshot.playing ? "Pause" : "Play"}
					</button>
				</div>
			</div>

			{stemsAvailable ? null : (
				<p data-tom-stems-unavailable="true">{translator?.t("stageStemsUnavailable") ?? "Stems unavailable"}</p>
			)}
			<fieldset disabled={!stemsAvailable} style={{ border: 0, padding: 0, margin: 0 }}>
				<div className="tom-stems-list">
					{snapshot.stems.map((stem) => (
						<div key={stem.id} className="tom-stem-row" data-tom-stem-row={stem.id}>
							<span className="tom-stem-name">{STEM_LABELS[stem.id]}</span>
							<input
								type="range"
								className="tom-stem-slider"
								min={0}
								max={100}
								step={1}
								value={stem.gain}
								aria-label={`${STEM_LABELS[stem.id]} gain`}
								data-tom-stem-gain={stem.id}
								onChange={(event) => {
									mixer.setStemGain(stem.id, Number(event.target.value));
								}}
							/>
							<span className="tom-stem-pct" data-tom-stem-pct={stem.id}>
								{stem.gain}%
							</span>
							<button
								type="button"
								className="tom-ms-btn"
								aria-label={`Mute ${STEM_LABELS[stem.id]}`}
								aria-pressed={stem.muted}
								data-tom-stem-mute={stem.id}
								onClick={() => {
									mixer.toggleMute(stem.id);
								}}
							>
								M
							</button>
							<button
								type="button"
								className="tom-ms-btn"
								aria-label={`Solo ${STEM_LABELS[stem.id]}`}
								aria-pressed={stem.solo}
								data-tom-stem-solo={stem.id}
								onClick={() => {
									mixer.toggleSolo(stem.id);
								}}
							>
								S
							</button>
						</div>
					))}
				</div>

				<div className="tom-vocal-presets" data-tom-vocal-presets="true">
					<span>Vocal Guide</span>
					<div className="tom-segment">
						{VOCAL_PRESETS.map(([preset, label]) => (
							<button
								key={preset}
								type="button"
								aria-pressed={snapshot.vocalPreset === preset}
								data-tom-vocal-preset={preset}
								onClick={() => {
									mixer.applyVocalPreset(preset);
								}}
							>
								{label}
							</button>
						))}
					</div>
				</div>
			</fieldset>
			<div className="tom-stretch-grid">
				<div className="tom-stretch-cell">
					<span>Speed</span>
					<div className="tom-stretch-val">
						<strong data-tom-speed-value="true">{speedPercent}%</strong>
						<span className="tom-stretch-steppers">
							<button
								type="button"
								className="tom-mini-btn"
								aria-label="Decrease speed"
								data-tom-speed-dec="true"
								onClick={() => {
									mixer.setPlaybackRate(snapshot.rate - 0.05);
								}}
							>
								-
							</button>
							<button
								type="button"
								className="tom-mini-btn"
								aria-label="Increase speed"
								data-tom-speed-inc="true"
								onClick={() => {
									mixer.setPlaybackRate(snapshot.rate + 0.05);
								}}
							>
								+
							</button>
						</span>
					</div>
				</div>

				<div className="tom-stretch-cell">
					<span>Transpose</span>
					<div className="tom-stretch-val">
						<strong data-tom-transpose-value="true">{formatTranspose(snapshot.semitones)}</strong>
						<span className="tom-stretch-steppers">
							<button
								type="button"
								className="tom-mini-btn"
								aria-label="Transpose down"
								data-tom-transpose-dec="true"
								disabled={recording}
								onClick={() => {
									mixer.setTranspose(snapshot.semitones - 1);
								}}
							>
								-
							</button>
							<button
								type="button"
								className="tom-mini-btn"
								aria-label="Transpose up"
								data-tom-transpose-inc="true"
								disabled={recording}
								onClick={() => {
									mixer.setTranspose(snapshot.semitones + 1);
								}}
							>
								+
							</button>
						</span>
					</div>
				</div>

				<div className="tom-stretch-cell">
					<span>A–B Loop</span>
					<div className="tom-stretch-val">
						<strong data-tom-loop-label="true">{loopLabel}</strong>
						<button
							type="button"
							className="tom-mini-btn"
							aria-label="Formant-safe pitch shift"
							aria-pressed={snapshot.formantSafe}
							data-tom-formant-toggle="true"
							disabled={recording}
							onClick={() => {
								mixer.setFormantSafe(!snapshot.formantSafe);
							}}
						>
							{snapshot.formantSafe ? "Fmt ON" : "Fmt"}
						</button>
					</div>
				</div>
			</div>

			{rampState !== null ? (
				<div className="tom-ramp-bar" data-tom-speed-ramp="true">
					<div className="tom-ramp-info">
						<button
							type="button"
							className="tom-layer-btn"
							aria-pressed={rampState.config.enabled}
							data-tom-ramp-toggle="true"
							onClick={handleToggleSpeedRamp}
						>
							Speed Ramp: {rampState.config.enabled ? "ON" : "OFF"}
						</button>
						<span className="tom-mono" data-tom-ramp-status="true">
							{rampState.currentPercent}% → {rampState.config.targetPercent}% · Rep {rampState.cleanPassesInStep}
							/{rampState.config.passesPerStep}
						</span>
					</div>
					<div className="tom-ramp-actions">
						<button
							type="button"
							className="tom-mini-btn"
							data-tom-ramp-pass="true"
							disabled={!rampState.config.enabled || rampState.reachedTarget}
							onClick={handleCleanPass}
						>
							Report clean pass
						</button>
						<button type="button" className="tom-mini-btn" data-tom-ramp-reset="true" onClick={handleResetRamp}>
							Reset
						</button>
					</div>
				</div>
			) : null}
		</section>
	);
}
