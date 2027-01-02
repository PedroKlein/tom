import { type JSX, useEffect, useMemo, useState } from "react";
import { SpeedRampController, StemMixer } from "../../audio/index.ts";
import type { SongFocusClip } from "../../domain/index.ts";
import type { MusicI18nPreferences } from "../../i18n/index.ts";
import {
	type BarBeatTarget,
	type BarLoopSelection,
	type FocusBarRange,
	mergeNotationLayers,
	type NotationLayers,
	type ScoreTheme,
	scoreNoteEvents,
	soundingAt,
} from "../../notation/index.ts";
import {
	buildPianoKeyboardLayout,
	formatMidiNoteName,
	type MidiInputLike,
	MidiWaitController,
	type PianoHandIsolation,
	type PianoKeyGeometry,
	type PianoWaitSnapshot,
	type PracticeSource,
} from "../../stages/index.ts";
import { barAt } from "../../stages/stage-control.ts";
import type { TomTranslator } from "../i18n.ts";
import { ScoreCanvas } from "./ScoreCanvas.tsx";
import { StemMixerBar } from "./StemMixerBar.tsx";
import { type StageControl, useStageControl } from "./useStageControl.ts";
import { useStageMedia } from "./useStageMedia.ts";

interface MidiAccessLike {
	readonly inputs: { forEach(cb: (input: MidiInputLike) => void): void };
}

export interface PianoStageProps {
	readonly source: PracticeSource;
	readonly control?: StageControl;
	readonly translator: TomTranslator;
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
	source,
	control,
	translator,
	i18n,
	theme = "light",
	requestMidiAccess = defaultRequestMidiAccess(),
}: PianoStageProps): JSX.Element {
	const [loopRange, setLoopRange] = useState<FocusBarRange | null>(null);
	const [layers, setLayers] = useState<NotationLayers>(() => mergeNotationLayers("grand-staff"));
	const [activeClip, setActiveClip] = useState<SongFocusClip | null>(source.focusClips?.[0] ?? null);
	const [midiStatus, setMidiStatus] = useState<string>("On-screen keyboard");

	const mixer = useMemo(
		() =>
			new StemMixer({
				durationSec: source.durationSec ?? 0,
				initialRate: 1,
			}),
		[source.durationSec],
	);

	const speedRamp = useMemo(
		() =>
			new SpeedRampController({
				enabled: false,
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
				steps: source.waitSteps ?? [],
				enabled: (source.waitSteps?.length ?? 0) > 0,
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
		[source.waitSteps, mixer],
	);

	const [transportSec, setTransportSec] = useState<number | null>(null);
	const { kind: media, stems, loaded } = useStageMedia(mixer, source, null, setTransportSec);

	const [waitSnapshot, setWaitSnapshot] = useState<PianoWaitSnapshot>(() => controller.getSnapshot());

	useEffect(() => {
		const unsubscribe = controller.subscribe(setWaitSnapshot);

		return () => {
			unsubscribe();
			controller.dispose();
		};
	}, [controller]);

	const connectMidi = async (): Promise<void> => {
		if (requestMidiAccess === null) {
			setMidiStatus("Web MIDI unavailable");

			return;
		}

		try {
			const access = await requestMidiAccess();
			const found: MidiInputLike[] = [];

			access.inputs.forEach((input) => {
				found.push(input);
			});

			const first = found[0];
			if (first !== undefined) {
				controller.attachMidiInput(first);
				setMidiStatus(first.name ?? "Web MIDI input");
			} else {
				setMidiStatus("Web MIDI unavailable");
			}
		} catch {
			setMidiStatus("Web MIDI unavailable");
		}
	};

	const scoreEvents = useMemo(() => {
		if (source.scoreSource === undefined || source.format === undefined) {
			return null;
		}

		try {
			return scoreNoteEvents(source.scoreSource, source.format);
		} catch {
			return null;
		}
	}, [source.scoreSource, source.format]);

	const range = useMemo(() => {
		const pitches = scoreEvents?.events.flatMap((event) => event.notes.map((note) => note.midi)) ?? [];
		const low = Math.max(21, Math.min(45, ...pitches));
		const high = Math.min(108, Math.max(71, ...pitches));

		return { low: low - (low % 12), high: high + (11 - (high % 12)) };
	}, [scoreEvents]);

	const layout = useMemo(() => buildPianoKeyboardLayout(range.low, range.high, i18n), [range, i18n]);

	const currentStep = waitSnapshot.currentStep;
	const currentBar = currentStep?.bar ?? 1;
	const stepTimeSec = currentStep?.timeSec ?? 0;
	const playheadSec = transportSec ?? stepTimeSec;

	const sounding =
		scoreEvents === null || scoreEvents.events.length === 0
			? null
			: soundingAt(scoreEvents, playheadSec, source.syncPoints);

	const soundingNow = new Set(sounding?.now.map((note) => note.midi) ?? []);
	const soundingNext = new Set(sounding?.next.map((note) => note.midi) ?? []);

	const noteNames = (midis: ReadonlySet<number>): string =>
		[...midis].map((midi) => formatMidiNoteName(midi, i18n, { preferFlats: midi % 12 === 10 })).join(", ");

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

	useStageControl(control, {
		stage: "piano",
		mixer,
		source,
		media,
		loaded,
		loop:
			loopRange === null
				? null
				: { label: `${String(loopRange.startBar)}–${String(loopRange.endBar)}`, ...loopRange },
		layers,
		setLayers,
		seek: (timeSec) => {
			const bar = barAt(source, timeSec);

			if (bar !== undefined) {
				controller.jumpToBar(bar);
			}

			mixer.seek(timeSec);
		},
		setLoop: (loop) => {
			setActiveClip(null);

			setLoopRange(
				loop?.startBar !== undefined && loop.endBar !== undefined
					? { startBar: loop.startBar, endBar: loop.endBar }
					: null,
			);

			if (loop !== null) {
				if (loop.startBar !== undefined) {
					controller.jumpToBar(loop.startBar);
				}

				mixer.seek(loop.startSec);
			}

			mixer.setLoopBounds(loop === null ? null : { startSec: loop.startSec, endSec: loop.endSec });
		},
	});

	const playKey = (midi: number): void => {
		controller.noteOn(midi, 80);

		window.setTimeout(() => {
			controller.noteOff(midi);
		}, 160);
	};

	const renderSvgKey = (key: PianoKeyGeometry): JSX.Element => {
		const visual = keyFill(key, waitSnapshot, controller);
		const fingering = currentStep?.fingerings?.[key.midi];
		const playing = visual.state === "idle" && soundingNow.has(key.midi);
		const upcoming = visual.state === "idle" && !playing && soundingNext.has(key.midi);
		let keySounding: "now" | "next" | undefined;

		if (playing) {
			keySounding = "now";
		} else if (upcoming) {
			keySounding = "next";
		}

		return (
			<g key={key.midi} className="tom-piano-key" data-tom-key-sounding={keySounding}>
				<rect
					x={key.x + 0.5}
					y="0.5"
					width={key.width - 1}
					height={key.height}
					rx={key.isBlack ? 3 : 5}
					fill={playing ? "var(--tom-main)" : visual.fill}
					stroke={upcoming ? "var(--tom-main)" : visual.stroke}
					strokeWidth={visual.state === "idle" && !upcoming ? 1 : 2}
					strokeDasharray={upcoming ? "4 3" : undefined}
				/>
				{!key.isBlack ? (
					<text
						x={key.x + key.width / 2}
						y={key.height - 10}
						textAnchor="middle"
						fontSize="10"
						fontFamily="var(--tom-font-mono)"
						fontWeight={visual.state === "idle" ? 500 : 700}
						fill={
							playing || visual.state === "hit" || visual.state === "wrong"
								? "var(--tom-on-main)"
								: "var(--tom-ink-2)"
						}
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
					<button
						type="button"
						className="tom-btn small"
						onClick={() => {
							void connectMidi();
						}}
					>
						{translator.t("stageConnectMidi")}
					</button>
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
						disabled={(source.waitSteps?.length ?? 0) === 0}
						onClick={() => {
							controller.setEnabled(!waitSnapshot.enabled);
						}}
					>
						Wait mode: {waitSnapshot.enabled ? "ON" : "OFF"} ({midiStatus})
					</button>
				</div>

				<div className="tom-stage-toolbar-group">
					<span className="tom-tag tom-mono" data-tom-wait-step="true">
						{waitSnapshot.totalSteps === 0
							? translator.t("stageTargetsUnavailable")
							: `Bar ${String(currentBar)} · Step ${String(waitSnapshot.stepIndex + 1)}/${String(waitSnapshot.totalSteps)}`}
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
							<strong>Engraved Grand Staff</strong> · {source.voiceLeadingHint}
						</span>
						<span style={{ color: "var(--tom-warn-text)", fontWeight: 600 }}>
							Waiting for {handLabel}: {waitingLabel}
						</span>
					</div>

					{source.scoreSource !== undefined && source.format !== undefined ? (
						<ScoreCanvas
							source={source.scoreSource}
							format={source.format}
							translator={translator}
							mode="grand-staff"
							layers={layers}
							onLayersChange={setLayers}
							i18n={i18n}
							romanNumeralsByBar={source.romanNumeralsByBar}
							syncPoints={source.syncPoints}
							currentTimeSec={playheadSec}
							loopRange={loopRange}
							focusClip={activeClip}
							theme={theme}
							heading="Grand Staff (Treble + Bass)"
							onBarJump={handleBarJump}
							onLoopSelect={handleLoopSelect}
						/>
					) : (
						<p data-tom-score-unavailable="true">{translator.t("stageScoreUnavailable")}</p>
					)}
				</div>

				<StemMixerBar
					translator={translator}
					media={media}
					stemsAvailable={stems.length > 0}
					loaded={loaded}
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
						Octaves {Math.floor(range.low / 12) - 1}–{Math.floor(range.high / 12) - 1}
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
							aria-label={translator.t("keyboardLabel", noteNames(soundingNow), noteNames(soundingNext))}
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
