import { type JSX, useEffect, useMemo, useRef, useState } from "react";
import { SpeedRampController, StemMixer, type StemMixerSnapshot, type VocalPreset } from "../../audio/index.ts";
import type { PitchRange, SongFocusClip } from "../../domain/index.ts";
import type { MusicI18nPreferences } from "../../i18n/index.ts";
import type { BarBeatTarget, BarLoopSelection, FocusBarRange, ScoreTheme } from "../../notation/index.ts";
import {
	detectPitchYin,
	evaluateComfortRange,
	formatMidiNoteName,
	midiToHz,
	type PitchStreamSource,
	transposeChordLine,
	transposeChordSymbol,
	VOCAL_STAGE_PRESET,
	type VocalPitchContourPoint,
	type VocalPitchDetection,
	type VocalStagePreset,
} from "../../stages/index.ts";
import { ScoreCanvas } from "./ScoreCanvas.tsx";
import { StemMixerBar } from "./StemMixerBar.tsx";

export interface VocalKaraokeStageProps {
	readonly preset?: VocalStagePreset;
	readonly comfortRange?: PitchRange;
	readonly i18n?: MusicI18nPreferences;
	readonly theme?: ScoreTheme;
	readonly pitchStream?: PitchStreamSource | null;
}

const VOCAL_PRESET_BTNS: readonly (readonly [VocalPreset, string])[] = [
	["mute", "Muted (Karaoke)"],
	["guide-25", "Guide 25%"],
	["full", "Full"],
];

function createMicPitchStream(): PitchStreamSource {
	let rafId = 0;
	let stream: MediaStream | null = null;
	let ctx: AudioContext | null = null;

	return {
		async start(onFrame) {
			if (typeof navigator === "undefined" || typeof navigator.mediaDevices.getUserMedia !== "function") {
				throw new Error("Microphone unavailable");
			}

			stream = await navigator.mediaDevices.getUserMedia({ audio: true });
			ctx = new AudioContext();
			const source = ctx.createMediaStreamSource(stream);
			const analyser = ctx.createAnalyser();
			analyser.fftSize = 2048;
			source.connect(analyser);

			const buffer = new Float32Array(analyser.fftSize);
			const sampleRate = ctx.sampleRate;

			const tick = (): void => {
				analyser.getFloatTimeDomainData(buffer);
				onFrame(buffer, sampleRate);
				rafId = window.requestAnimationFrame(tick);
			};

			rafId = window.requestAnimationFrame(tick);
		},
		stop() {
			if (rafId !== 0) {
				window.cancelAnimationFrame(rafId);
				rafId = 0;
			}

			if (stream !== null) {
				for (const track of stream.getTracks()) {
					track.stop();
				}

				stream = null;
			}

			if (ctx !== null) {
				void ctx.close();
				ctx = null;
			}
		},
	};
}

function generateSineFrame(hz: number, sampleRate: number, length = 2048): Float32Array {
	const buf = new Float32Array(length);

	for (let i = 0; i < length; i += 1) {
		buf[i] = 0.5 * Math.sin((2 * Math.PI * hz * i) / sampleRate);
	}

	return buf;
}

function formatCents(cents: number): string {
	return cents > 0 ? `+${String(cents)} cents` : `${String(cents)} cents`;
}

export function VocalKaraokeStage({
	preset = VOCAL_STAGE_PRESET,
	comfortRange,
	i18n,
	theme = "light",
	pitchStream = null,
}: VocalKaraokeStageProps): JSX.Element {
	const effectiveComfortRange = comfortRange ?? preset.defaultComfortRange;

	const mixer = useMemo(() => {
		const m = new StemMixer({
			durationSec: preset.durationSec,
			initialRate: Math.max(0.5, Math.min(1.5, preset.bpmCurrent / preset.bpmTarget)),
			initialSemitones: preset.initialTranspose,
			formantSafe: true,
		});

		m.applyVocalPreset("mute");

		return m;
	}, [preset.durationSec, preset.bpmCurrent, preset.bpmTarget, preset.initialTranspose]);

	const speedRamp = useMemo(
		() =>
			new SpeedRampController({
				enabled: false,
				startPercent: 80,
				targetPercent: 100,
				stepPercent: 5,
				passesPerStep: 2,
			}),
		[],
	);

	const [mixerSnap, setMixerSnap] = useState<StemMixerSnapshot>(() => mixer.getSnapshot());
	const [currentTimeSec, setCurrentTimeSec] = useState<number>(2.9);
	const [loopRange, setLoopRange] = useState<FocusBarRange | null>({ startBar: 2, endBar: 4 });
	const [activeClip, setActiveClip] = useState<SongFocusClip | null>(preset.focusClips[1] ?? null);

	const [micActive, setMicActive] = useState<boolean>(false);
	const [micError, setMicError] = useState<string | null>(null);
	const [latestPitch, setLatestPitch] = useState<VocalPitchDetection | null>(null);

	const [contour, setContour] = useState<readonly VocalPitchContourPoint[]>([
		{ timeSec: 0.4, midi: 58.0, cents: 0, onTarget: true },
		{ timeSec: 1.2, midi: 58.1, cents: 10, onTarget: true },
		{ timeSec: 2.0, midi: 60.05, cents: 5, onTarget: true },
		{ timeSec: 2.8, midi: 60.04, cents: 4, onTarget: true },
	]);

	const activeStreamRef = useRef<PitchStreamSource | null>(null);
	const timeCursorRef = useRef<number>(3.0);

	useEffect(() => {
		const unsubscribe = mixer.subscribe(setMixerSnap);

		return () => {
			unsubscribe();
			activeStreamRef.current?.stop();
			activeStreamRef.current = null;
		};
	}, [mixer]);

	const transposedKey = useMemo(
		() => transposeChordSymbol(preset.originalKey, mixerSnap.semitones, i18n),
		[preset.originalKey, mixerSnap.semitones, i18n],
	);

	const comfortEval = useMemo(
		() =>
			evaluateComfortRange(
				preset.originalMelodyLowMidi,
				preset.originalMelodyHighMidi,
				mixerSnap.semitones,
				effectiveComfortRange,
				i18n,
			),
		[preset.originalMelodyLowMidi, preset.originalMelodyHighMidi, mixerSnap.semitones, effectiveComfortRange, i18n],
	);

	const shiftedTargets = useMemo(
		() =>
			preset.melodyTargets.map((target) => ({
				...target,
				midi: target.midi + mixerSnap.semitones,
			})),
		[preset.melodyTargets, mixerSnap.semitones],
	);

	const ingestAudioFrame = (buffer: Float32Array, sampleRate: number): void => {
		const detection = detectPitchYin(buffer, sampleRate, {
			...(i18n !== undefined ? { i18n } : {}),
			preferFlats: mixerSnap.semitones <= 0,
		});

		setLatestPitch(detection);

		if (detection.midi !== null) {
			const detectedMidi = detection.midi;
			const nextT = (timeCursorRef.current % 6.2) + 0.25;
			timeCursorRef.current = nextT;

			const targetAtT =
				shiftedTargets.find((item) => nextT >= item.startSec && nextT <= item.endSec) ?? shiftedTargets[0];

			const targetMidi = targetAtT?.midi ?? detection.nearestMidi ?? detectedMidi;
			const diffCents = Math.abs((detectedMidi - targetMidi) * 100);

			setContour((prev) => [
				...prev.slice(-28),
				{
					timeSec: nextT,
					midi: detectedMidi,
					cents: detection.cents,
					onTarget: diffCents <= 30,
				},
			]);
		}
	};

	const handleToggleMic = async (): Promise<void> => {
		if (micActive) {
			activeStreamRef.current?.stop();
			activeStreamRef.current = null;
			setMicActive(false);

			return;
		}

		setMicError(null);
		const source = pitchStream ?? createMicPitchStream();
		activeStreamRef.current = source;

		try {
			await source.start((buffer, sampleRate) => {
				ingestAudioFrame(buffer, sampleRate);
			});

			setMicActive(true);
		} catch {
			activeStreamRef.current = null;
			setMicActive(false);
			setMicError("Microphone unavailable — use Test Tone to verify pitch contour");
		}
	};

	const handleInjectTestTone = (): void => {
		const targetMidi = shiftedTargets[1]?.midi ?? 60;
		const hz = midiToHz(targetMidi) * 2 ** (4 / 1200); // +4 cents sharp on target
		const frame = generateSineFrame(hz, 44100, 2048);
		ingestAudioFrame(frame, 44100);
	};

	const handleBarJump = (target: BarBeatTarget): void => {
		setCurrentTimeSec(target.timeSec);
		mixer.seek(target.timeSec);
	};

	const handleLoopSelect = (selection: BarLoopSelection): void => {
		setActiveClip(null);
		setLoopRange({ startBar: selection.startBar, endBar: selection.endBar });
		mixer.setLoopBounds({ startSec: selection.startSec, endSec: selection.endSec });
	};

	const activeLine =
		preset.lyricLines.find((line) => currentTimeSec >= line.startSec && currentTimeSec < line.endSec) ??
		preset.lyricLines[0];

	// Pitch contour SVG geometry
	const svgW = 760;
	const svgH = 92;
	const minMidi = Math.min(...shiftedTargets.map((t) => t.midi), ...contour.map((p) => p.midi)) - 2;
	const maxMidi = Math.max(...shiftedTargets.map((t) => t.midi), ...contour.map((p) => p.midi)) + 2;
	const midiSpan = Math.max(4, maxMidi - minMidi);
	const maxTime = 6.6;

	const xForTime = (t: number): number => 54 + (Math.min(maxTime, Math.max(0, t)) / maxTime) * (svgW - 72);
	const yForMidi = (m: number): number => 14 + ((maxMidi - m) / midiSpan) * (svgH - 28);

	const pathD = contour
		.map((pt, idx) => `${idx === 0 ? "M" : "L"} ${xForTime(pt.timeSec).toFixed(1)} ${yForMidi(pt.midi).toFixed(1)}`)
		.join(" ");

	const lastPoint = contour[contour.length - 1];

	return (
		<div style={{ display: "flex", flexDirection: "column", gap: "12px" }} data-tom-vocal-stage="true">
			<div className="tom-stage-toolbar" data-name="Vocal stem and formant-safe transpose bar">
				<div className="tom-stage-toolbar-group">
					<strong>Vocals stem:</strong>
					<div className="tom-segment" data-tom-vocal-preset-bar="true">
						{VOCAL_PRESET_BTNS.map(([presetId, label]) => (
							<button
								key={presetId}
								type="button"
								aria-pressed={mixerSnap.vocalPreset === presetId}
								data-tom-vocal-quick-preset={presetId}
								onClick={() => {
									mixer.applyVocalPreset(presetId);
								}}
							>
								{label}
							</button>
						))}
					</div>
				</div>

				<div className="tom-stage-toolbar-group">
					<div style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
						<span>Key:</span>
						<button
							type="button"
							className="tom-mini-btn"
							aria-label="Transpose down"
							data-tom-vocal-transpose-dec="true"
							onClick={() => {
								mixer.setTranspose(mixerSnap.semitones - 1);
							}}
						>
							-
						</button>
						<span className="tom-status good tom-mono" data-tom-vocal-transpose-label="true">
							{mixerSnap.semitones > 0 ? `+${String(mixerSnap.semitones)}` : String(mixerSnap.semitones)} st (
							{transposedKey})
						</span>
						<button
							type="button"
							className="tom-mini-btn"
							aria-label="Transpose up"
							data-tom-vocal-transpose-inc="true"
							onClick={() => {
								mixer.setTranspose(mixerSnap.semitones + 1);
							}}
						>
							+
						</button>
					</div>

					<button
						type="button"
						className="tom-layer-btn"
						aria-pressed={mixerSnap.formantSafe}
						data-tom-vocal-formant-toggle="true"
						onClick={() => {
							mixer.setFormantSafe(!mixerSnap.formantSafe);
						}}
					>
						Formant-safe: {mixerSnap.formantSafe ? "ON" : "OFF"}
					</button>

					<span
						className={comfortEval.status === "comfortable" ? "tom-status good" : "tom-status warn"}
						data-tom-comfort-badge="true"
						data-tom-comfort-status={comfortEval.status}
					>
						{comfortEval.status === "comfortable"
							? `Comfort ${comfortEval.comfortRangeLabel} · OK (${comfortEval.melodyRangeLabel})`
							: `Range warning: ${comfortEval.warning ?? comfortEval.melodyRangeLabel}`}
					</span>
				</div>
			</div>

			<ScoreCanvas
				source={preset.scoreSource}
				format={preset.format}
				mode="melody"
				i18n={i18n}
				currentTimeSec={currentTimeSec}
				loopRange={loopRange}
				focusClip={activeClip}
				theme={theme}
				heading={`Shared Sheet Music Engine (Melody Staff · ${transposedKey})`}
				onBarJump={handleBarJump}
				onLoopSelect={handleLoopSelect}
			/>

			<div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 310px", gap: "12px" }}>
				<section className="tom-lyrics-panel" data-tom-karaoke-lyrics="true" data-name="Synced karaoke lyrics">
					{preset.lyricLines.map((line) => {
						const isCurrent = activeLine?.id === line.id;
						const localizedChords = transposeChordLine(line.chords, mixerSnap.semitones, i18n);

						return (
							<button
								key={line.id}
								type="button"
								className="tom-lyric-line"
								data-tom-lyric-line={line.id}
								data-active={isCurrent ? "true" : "false"}
								onClick={() => {
									setCurrentTimeSec(line.startSec + 0.15);
									mixer.seek(line.startSec);
								}}
							>
								<span className="tom-lyric-chords" data-tom-lyric-chords="true">
									{localizedChords}
								</span>
								<span>
									{line.words.map((word) => {
										const wordActive =
											isCurrent && currentTimeSec >= word.startSec && currentTimeSec < word.endSec;

										return (
											<span
												key={`${line.id}-${word.text}`}
												className="tom-lyric-word"
												data-active={wordActive ? "true" : "false"}
											>
												{word.text}{" "}
											</span>
										);
									})}
								</span>
							</button>
						);
					})}
				</section>

				<StemMixerBar
					mixer={mixer}
					speedRamp={speedRamp}
					title="Karaoke Stems"
					loopLabel={loopRange !== null ? `${String(loopRange.startBar)}–${String(loopRange.endBar)}` : "Off"}
				/>
			</div>

			<section className="tom-stage-card" data-tom-pitch-monitor="true" data-name="Live pitch contour monitor">
				<div className="tom-stage-card-head">
					<div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
						<strong>Live Pitch Contour (YIN autocorrelation)</strong>
						<button
							type="button"
							className="tom-btn small"
							data-tom-mic-toggle="true"
							aria-pressed={micActive}
							onClick={() => {
								void handleToggleMic();
							}}
						>
							{micActive ? "Stop Mic" : "Start Mic"}
						</button>
						<button
							type="button"
							className="tom-layer-btn"
							data-tom-pitch-test-tone="true"
							onClick={handleInjectTestTone}
						>
							Test Tone
						</button>
						{micError !== null ? <span className="tom-muted">{micError}</span> : null}
					</div>

					<span
						className={
							latestPitch !== null && Math.abs(latestPitch.cents) > 25 ? "tom-status warn" : "tom-status good"
						}
						data-tom-pitch-readout="true"
					>
						{(() => {
							if (latestPitch === null || latestPitch.noteName === null) {
								return `${formatMidiNoteName(shiftedTargets[1]?.midi ?? 60, i18n, { preferFlats: true })} · +4 cents (ready)`;
							}

							let tuningHint = "on target";

							if (latestPitch.cents > 20) {
								tuningHint = "sharp";
							} else if (latestPitch.cents < -20) {
								tuningHint = "flat";
							}

							return `${latestPitch.noteName} · ${formatCents(latestPitch.cents)} (${tuningHint})`;
						})()}
					</span>
				</div>

				<div className="tom-pitch-svg-wrap">
					<svg
						viewBox={`0 0 ${String(svgW)} ${String(svgH)}`}
						width="100%"
						height={svgH}
						data-tom-pitch-contour-svg="true"
						role="img"
						aria-label="Scrolling vocal pitch contour"
					>
						<rect x="0" y="0" width={svgW} height={svgH} rx="6" fill="var(--tom-sunken)" />

						{[Math.round(maxMidi - 1), Math.round((minMidi + maxMidi) / 2), Math.round(minMidi + 1)].map(
							(midiTick) => (
								<g key={midiTick}>
									<line
										x1="48"
										y1={yForMidi(midiTick)}
										x2={svgW - 12}
										y2={yForMidi(midiTick)}
										stroke="var(--tom-line)"
										strokeDasharray="3 3"
									/>
									<text
										x="8"
										y={yForMidi(midiTick) + 4}
										fontSize="10.5"
										fontFamily="var(--tom-font-mono)"
										fill="var(--tom-ink-3)"
									>
										{formatMidiNoteName(midiTick, i18n, { includeOctave: true, preferFlats: true })}
									</text>
								</g>
							),
						)}

						{/* Target melody blocks */}
						{shiftedTargets.map((target) => {
							const x = xForTime(target.startSec);
							const w = Math.max(18, xForTime(target.endSec) - x - 6);
							const y = yForMidi(target.midi) - 7;

							return (
								<rect
									key={`${target.syllable}-${String(target.startSec)}`}
									x={x}
									y={y}
									width={w}
									height="14"
									rx="4"
									fill="var(--tom-warn-soft)"
									stroke="var(--tom-warn)"
									strokeWidth="1"
								/>
							);
						})}

						{/* Sung pitch contour trace */}
						{pathD.length > 0 ? (
							<path
								d={pathD}
								fill="none"
								stroke="var(--tom-good)"
								strokeWidth="3"
								strokeLinecap="round"
								strokeLinejoin="round"
								data-tom-pitch-path="true"
							/>
						) : null}

						{lastPoint !== undefined ? (
							<circle
								cx={xForTime(lastPoint.timeSec)}
								cy={yForMidi(lastPoint.midi)}
								r="5"
								fill={lastPoint.onTarget ? "var(--tom-good)" : "var(--tom-warn)"}
							/>
						) : null}
					</svg>
				</div>
			</section>
		</div>
	);
}
