import type { JSX } from "react";
import { useEffect, useState } from "react";
import type { StemId, StemMixer, StemMixerSnapshot, VocalPreset } from "../../audio/index.ts";
import type { TomTranslator } from "../i18n.ts";
import "../theme/tokens.css";
import "./stage.css";

export interface StemMixerBarProps {
	readonly mixer: StemMixer;
	readonly translator?: TomTranslator;
	readonly stemsAvailable?: boolean;
	readonly title?: string;
	readonly onStateChange?: (snapshot: StemMixerSnapshot) => void;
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

export function StemMixerBar({
	mixer,
	translator,
	stemsAvailable = false,
	title = "Stems",
	onStateChange,
}: StemMixerBarProps): JSX.Element {
	const [snapshot, setSnapshot] = useState<StemMixerSnapshot>(() => mixer.getSnapshot());

	useEffect(() => {
		const unsubscribe = mixer.subscribe((next) => {
			setSnapshot(next);
			onStateChange?.(next);
		});

		return unsubscribe;
	}, [mixer, onStateChange]);

	return (
		<section className="tom-stems-panel" data-tom-stem-mixer="true">
			<div className="tom-stems-head">
				<span>{title}</span>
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
		</section>
	);
}
