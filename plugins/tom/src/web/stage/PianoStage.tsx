import { type JSX, useEffect, useMemo, useState } from "react";
import { SpeedRampController, StemMixer } from "../../audio/index.ts";
import type { SongFocusClip } from "../../domain/index.ts";
import type { MusicI18nPreferences } from "../../i18n/index.ts";
import type { BarBeatTarget, BarLoopSelection, FocusBarRange, ScoreTheme } from "../../notation/index.ts";
import {
	buildPianoKeyboardLayout,
	formatMidiNoteName,
	type MidiInputLike,
	MidiWaitController,
	PIANO_STAGE_PRESET,
	type PianoHandIsolation,
	type PianoKeyGeometry,
	type PianoStagePreset,
	type PianoWaitSnapshot,
} from "../../stages/index.ts";
import { ScoreCanvas } from "./ScoreCanvas.tsx";
import { StemMixerBar } from "./StemMixerBar.tsx";

interface MidiAccessLike {
	readonly inputs: { forEach(cb: (input: MidiInputLike) => void): void };
}

export interface PianoStageProps {
	readonly preset?: PianoStagePreset;
	readonly i18n?: MusicI18nPreferences;
	readonly theme?: ScoreTheme;
	readonly requestMidiAccess?: (() => Promise<MidiAccessLike>) | null;
}

const HAND_OPTIONS: readonly (readonly [PianoHandIsolation, string])[] = [
	["lh", "LH only"],
	["rh", "RH only"],
	["both", "Both hands"],
];

function defaultRequestMidiAccess(): (() => Promise<MidiAccessLike>) | null {
	if (typeof navigator === "undefined") {
		return null;
	}

	const nav = navigator as Navigator & { requestMIDIAccess?: () => Promise<MidiAccessLike> };

	if (typeof nav.requestMIDIAccess !== "function") {
		return null;
	}

	return async () => (nav.requestMIDIAccess as () => Promise<MidiAccessLike>).call(navigator);
}

function keyFill(
	key: PianoKeyGeometry,
	snapshot: PianoWaitSnapshot,
	controller: MidiWaitController,
): { readonly fill: string; readonly stroke: string; readonly state: string; readonly hand: string } {
	const state = controller.getKeyVisualState(key.midi);
	const isLh = snapshot.lhTargetNotes.includes(key.midi);
	const isRh = snapshot.rhTargetNotes.includes(key.midi);
	let hand = "none";

	if (isLh) {
		hand = "lh";
	} else if (isRh) {
		hand = "rh";
	}

	switch (state) {
		case "hit":
			return { fill: "var(--tom-good)", stroke: "var(--tom-good)", state, hand };
		case "wrong":
			return { fill: "var(--tom-bad)", stroke: "var(--tom-bad)", state, hand };
		case "waiting":
			return {
				fill: key.isBlack ? "var(--tom-warn)" : "var(--tom-warn-soft)",
				stroke: "var(--tom-warn)",
				state,
				hand,
			};
		case "idle":
			return {
				fill: key.isBlack ? "var(--tom-ink)" : "var(--tom-surface)",
				stroke: "var(--tom-line-2)",
				state,
				hand,
			};
	}
}

export function PianoStage({
	preset = PIANO_STAGE_PRESET,
	i18n,
	theme = "light",
	requestMidiAccess = defaultRequestMidiAccess(),
}: PianoStageProps): JSX.Element {
	const [loopRange, setLoopRange] = useState<FocusBarRange | null>({ startBar: 1, endBar: 4 });
	const [activeClip, setActiveClip] = useState<SongFocusClip | null>(preset.focusClips[0] ?? null);
	const [midiStatus, setMidiStatus] = useState<string>("On-screen keyboard");

	const mixer = useMemo(
		() =>
			new StemMixer({
				durationSec: preset.durationSec,
				initialRate: Math.max(0.5, Math.min(1.5, preset.bpmCurrent / preset.bpmTarget)),
			}),
		[preset.durationSec, preset.bpmCurrent, preset.bpmTarget],
	);

	const speedRamp = useMemo(
		() =>
			new SpeedRampController({
				enabled: true,
				startPercent: 75,
				targetPercent: 90,
				stepPercent: 5,
				passesPerStep: 3,
			}),
		[],
	);

	const controller = useMemo(
		() =>
			new MidiWaitController({
				steps: preset.waitSteps,
				enabled: true,
				handMode: "both",
				loop: true,
				onPauseTransport: () => {
					mixer.pause();
				},
				onStepAdvance: (step) => {
					if (step !== null) {
						mixer.seek(step.timeSec);
					}
				},
			}),
		[preset.waitSteps, mixer],
	);

	const [waitSnapshot, setWaitSnapshot] = useState<PianoWaitSnapshot>(() => controller.getSnapshot());

	useEffect(() => {
		const unsubscribe = controller.subscribe(setWaitSnapshot);

		return () => {
			unsubscribe();
			controller.dispose();
		};
	}, [controller]);

	useEffect(() => {
		if (requestMidiAccess === null) {
			return;
		}

		let cancelled = false;

		requestMidiAccess()
			.then((access) => {
				if (cancelled) {
					return;
				}

				const found: MidiInputLike[] = [];

				access.inputs.forEach((input) => {
					found.push(input);
				});

				const first = found[0];

				if (first !== undefined) {
					controller.attachMidiInput(first);
					setMidiStatus(first.name ?? "Web MIDI input");
				}
			})
			.catch(() => {
				if (!cancelled) {
					setMidiStatus("On-screen keyboard (Web MIDI unavailable)");
				}
			});

		return () => {
			cancelled = true;
		};
	}, [controller, requestMidiAccess]);

	const layout = useMemo(() => buildPianoKeyboardLayout(45, 71, i18n), [i18n]);

	const currentStep = waitSnapshot.currentStep;
	const currentBar = currentStep?.bar ?? 1;
	const stepTimeSec = currentStep?.timeSec ?? 0;

	const waitingLabel =
		waitSnapshot.waitingNotes.length > 0
			? waitSnapshot.waitingNotes.map((n) => formatMidiNoteName(n, i18n, { preferFlats: n % 12 === 10 })).join(" + ")
			: "—";

	let handLabel = "LH + RH";

	if (waitSnapshot.handMode === "lh") {
		handLabel = "LH";
	} else if (waitSnapshot.handMode === "rh") {
		handLabel = "RH";
	}

	const handleBarJump = (target: BarBeatTarget): void => {
		controller.jumpToBar(target.bar);
		mixer.seek(target.timeSec);
	};

	const handleLoopSelect = (selection: BarLoopSelection): void => {
		setActiveClip(null);
		setLoopRange({ startBar: selection.startBar, endBar: selection.endBar });
		mixer.setLoopBounds({ startSec: selection.startSec, endSec: selection.endSec });
		controller.jumpToBar(selection.startBar);
	};

	const playKey = (midi: number): void => {
		controller.noteOn(midi, 80);

		window.setTimeout(() => {
			controller.noteOff(midi);
		}, 160);
	};

	const renderSvgKey = (key: PianoKeyGeometry): JSX.Element => {
		const visual = keyFill(key, waitSnapshot, controller);
		const fingering = currentStep?.fingerings?.[key.midi];

		return (
			<g key={key.midi} className="tom-piano-key">
				<rect
					x={key.x + 0.5}
					y="0.5"
					width={key.width - 1}
					height={key.height}
					rx={key.isBlack ? 3 : 5}
					fill={visual.fill}
					stroke={visual.stroke}
					strokeWidth={visual.state === "idle" ? 1 : 2}
				/>
				{!key.isBlack ? (
					<text
						x={key.x + key.width / 2}
						y={key.height - 10}
						textAnchor="middle"
						fontSize="10"
						fontFamily="var(--tom-font-mono)"
						fontWeight={visual.state === "idle" ? 500 : 700}
						fill={visual.state === "hit" || visual.state === "wrong" ? "var(--tom-on-main)" : "var(--tom-ink-2)"}
						pointerEvents="none"
					>
						{key.label}
					</text>
				) : null}
				{visual.hand !== "none" && visual.state !== "idle" ? (
					<text
						x={key.x + key.width / 2}
						y={key.isBlack ? key.height - 26 : key.height - 30}
						textAnchor="middle"
						fontSize="9"
						fontWeight="700"
						fill={key.isBlack || visual.state !== "waiting" ? "var(--tom-on-main)" : "var(--tom-warn-text)"}
						pointerEvents="none"
					>
						{visual.hand.toUpperCase()}
						{fingering !== undefined ? ` ${fingering}` : ""}
					</text>
				) : null}
			</g>
		);
	};

	const renderKeyButton = (key: PianoKeyGeometry): JSX.Element => {
		const visual = keyFill(key, waitSnapshot, controller);
		const leftPct = (key.x / (layout.width + 1)) * 100;
		const widthPct = (key.width / (layout.width + 1)) * 100;
		const heightPct = (key.height / (layout.height + 1)) * 100;

		return (
			<button
				key={`btn-${String(key.midi)}`}
				type="button"
				aria-label={`Piano key ${key.label}`}
				data-tom-piano-key={key.midi}
				data-tom-key-state={visual.state}
				data-tom-key-hand={visual.hand}
				style={{
					position: "absolute",
					left: `${leftPct.toFixed(3)}%`,
					top: 0,
					width: `${widthPct.toFixed(3)}%`,
					height: `${heightPct.toFixed(3)}%`,
					border: 0,
					padding: 0,
					background: "transparent",
					cursor: "pointer",
					zIndex: key.isBlack ? 2 : 1,
				}}
				onClick={() => {
					playKey(key.midi);
				}}
			/>
		);
	};

	return (
		<div style={{ display: "flex", flexDirection: "column", gap: "12px" }} data-tom-piano-stage="true">
			<div className="tom-stage-toolbar" data-name="Hand isolation and Wait Mode toolbar">
				<div className="tom-stage-toolbar-group">
					<strong>Hands:</strong>
					<div className="tom-segment" data-tom-hand-selector="true">
						{HAND_OPTIONS.map(([mode, label]) => (
							<button
								key={mode}
								type="button"
								aria-pressed={waitSnapshot.handMode === mode}
								data-tom-hand-mode={mode}
								onClick={() => {
									controller.setHandMode(mode);
								}}
							>
								{label}
							</button>
						))}
					</div>

					<button
						type="button"
						className={waitSnapshot.enabled ? "tom-status good" : "tom-status"}
						style={{ cursor: "pointer", border: 0 }}
						aria-pressed={waitSnapshot.enabled}
						data-tom-wait-toggle="true"
						onClick={() => {
							controller.setEnabled(!waitSnapshot.enabled);
						}}
					>
						Wait mode: {waitSnapshot.enabled ? "ON" : "OFF"} ({midiStatus})
					</button>
				</div>

				<div className="tom-stage-toolbar-group">
					<span className="tom-tag tom-mono" data-tom-wait-step="true">
						Bar {currentBar} · Step {waitSnapshot.stepIndex + 1}/{waitSnapshot.totalSteps}
					</span>
					<span className="tom-tag tom-mono" data-tom-wait-completed="true">
						Cleared {waitSnapshot.completedSteps}
					</span>
					<button
						type="button"
						className="tom-mini-btn"
						data-tom-wait-reset="true"
						onClick={() => {
							controller.reset();
						}}
					>
						Reset
					</button>
				</div>
			</div>

			<div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 300px", gap: "12px" }}>
				<div style={{ display: "flex", flexDirection: "column", gap: "8px", minWidth: 0 }}>
					<div
						className="tom-stage-card-head"
						style={{ padding: "0 4px" }}
						data-tom-wait-target="true"
						data-tom-wait-state={waitSnapshot.transportPausedByWait ? "waiting" : "playing"}
					>
						<span>
							<strong>Engraved Grand Staff</strong> · {preset.voiceLeadingHint}
						</span>
						<span style={{ color: "var(--tom-warn-text)", fontWeight: 600 }}>
							Waiting for {handLabel}: {waitingLabel}
						</span>
					</div>

					<ScoreCanvas
						source={preset.scoreSource}
						format={preset.format}
						mode="grand-staff"
						i18n={i18n}
						romanNumeralsByBar={preset.romanNumeralsByBar}
						currentTimeSec={stepTimeSec + 0.05}
						loopRange={loopRange}
						focusClip={activeClip}
						speedRampSummary="Speed ramp 75% → 90%"
						theme={theme}
						heading="Grand Staff (Treble + Bass)"
						onBarJump={handleBarJump}
						onLoopSelect={handleLoopSelect}
					/>
				</div>

				<StemMixerBar
					mixer={mixer}
					speedRamp={speedRamp}
					title="Backing Stems"
					loopLabel={loopRange !== null ? `${String(loopRange.startBar)}–${String(loopRange.endBar)}` : "Off"}
				/>
			</div>

			<section className="tom-stage-card" data-name="Interactive piano keyboard with MIDI feedback">
				<div className="tom-stage-card-head">
					<span>
						<strong>Live MIDI Keyboard</strong> · LH/RH targets in amber · hits in green · wrong keys in red
					</span>
					<span className="tom-mono">
						Octaves 2–4
						{waitSnapshot.lastVelocity !== null ? ` · Velocity ${String(waitSnapshot.lastVelocity)}` : ""}
					</span>
				</div>

				<div className="tom-piano-kbd-wrap">
					<div style={{ position: "relative", width: "100%" }}>
						<svg
							viewBox={`0 0 ${String(layout.width + 1)} ${String(layout.height + 1)}`}
							width="100%"
							height={layout.height + 1}
							style={{ display: "block" }}
							data-tom-piano-keyboard="true"
							role="img"
							aria-label="Interactive piano keyboard"
						>
							{layout.whiteKeys.map(renderSvgKey)}
							{layout.blackKeys.map(renderSvgKey)}
						</svg>
						<div style={{ position: "absolute", inset: 0 }}>
							{layout.whiteKeys.map(renderKeyButton)}
							{layout.blackKeys.map(renderKeyButton)}
						</div>
					</div>
				</div>
			</section>
		</div>
	);
}
