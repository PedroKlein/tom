import { type JSX, useCallback, useMemo, useRef, useState } from "react";
import { SpeedRampController, StemMixer } from "../../audio/index.ts";
import type { SongFocusClip } from "../../domain/index.ts";
import type { MusicI18nPreferences } from "../../i18n/index.ts";
import {
	type BarBeatTarget,
	type BarLoopSelection,
	mergeNotationLayers,
	type NotationLayers,
	type ScoreTheme,
	scoreNoteEvents,
} from "../../notation/index.ts";
import {
	clampCapo,
	computeFretboardNote,
	GUITAR_TUNINGS,
	type GuitarChordVoicing,
	type GuitarTuning,
	type GuitarTuningId,
	getActiveVideoCallout,
	type PracticeSource,
	parseGuitarTuning,
	resolveGuitarVoicing,
} from "../../stages/index.ts";
import { barAt } from "../../stages/stage-control.ts";
import type { TomTranslator } from "../i18n.ts";
import { FretboardNeck, type FretDot, fretCountFor, LiveFretboard } from "./Fretboard.tsx";
import { ScoreCanvas } from "./ScoreCanvas.tsx";
import { StageTransport } from "./StageTransport.tsx";
import { StemMixerBar } from "./StemMixerBar.tsx";
import { type StageControl, useStageControl } from "./useStageControl.ts";
import { useStageLoop } from "./useStageLoop.ts";
import { useStageMedia } from "./useStageMedia.ts";

export interface GuitarStageProps {
	readonly source: PracticeSource;
	readonly control?: StageControl;
	readonly translator: TomTranslator;
	readonly i18n?: MusicI18nPreferences;
	readonly theme?: ScoreTheme;
}

const FRET_COUNT = 12;
const NO_EVENTS = { tempo: 120, beatsPerBar: 4, barCount: 0, stringCount: 0, events: [] } as const;

function ChordDiagramCard({
	voicing,
	capo,
}: {
	readonly voicing: GuitarChordVoicing;
	readonly capo: number;
}): JSX.Element {
	const fretSpan = 4;
	const startFret = voicing.baseFret;
	const leftPad = 24;
	const topPad = 24;
	const colW = 22;
	const rowH = 22;
	const gridW = colW * 5;
	const gridH = rowH * fretSpan;

	return (
		<div className="tom-chord-diagram-card" data-tom-chord-diagram="true">
			<span className="tom-chord-diagram-title" data-tom-chord-diagram-name="true">
				{voicing.formattedChord}
			</span>

			<svg
				viewBox="0 0 160 132"
				width="160"
				height="132"
				role="img"
				aria-label={`Chord diagram for ${voicing.formattedChord}`}
			>
				{startFret <= Math.max(1, capo + 1) ? (
					<line
						x1={leftPad}
						y1={topPad}
						x2={leftPad + gridW}
						y2={topPad}
						stroke="var(--tom-ink)"
						strokeWidth="3.5"
					/>
				) : (
					<text
						x="6"
						y={topPad + 14}
						fontSize="10"
						fontWeight="700"
						fontFamily="var(--tom-font-mono)"
						fill="var(--tom-main-strong)"
					>
						{startFret}fr
					</text>
				)}

				{Array.from({ length: fretSpan + 1 }, (_, row) => (
					<line
						key={`row-${String(row)}`}
						x1={leftPad}
						y1={topPad + row * rowH}
						x2={leftPad + gridW}
						y2={topPad + row * rowH}
						stroke="var(--tom-line-2)"
						strokeWidth="1"
					/>
				))}

				{Array.from({ length: 6 }, (_, s) => {
					const x = leftPad + s * colW;
					const fret = voicing.frets[s] ?? null;
					const finger = voicing.fingers[s] ?? null;
					const isRoot = voicing.intervals[s] === "R";

					let mark: JSX.Element;

					if (fret === null) {
						mark = (
							<text
								x={x}
								y={topPad - 7}
								textAnchor="middle"
								fontSize="10"
								fontFamily="var(--tom-font-mono)"
								fill="var(--tom-ink-3)"
							>
								×
							</text>
						);
					} else if (fret === capo) {
						mark = <circle cx={x} cy={topPad - 10} r="4" fill="none" stroke="var(--tom-ink)" strokeWidth="1.3" />;
					} else {
						const relRow = Math.max(1, Math.min(fretSpan, fret - startFret + 1));
						const cy = topPad + (relRow - 0.5) * rowH;

						mark = (
							<g>
								<circle cx={x} cy={cy} r="7.5" fill={isRoot ? "var(--tom-main)" : "var(--tom-ink)"} />
								{finger !== null ? (
									<text
										x={x}
										y={cy + 3.5}
										textAnchor="middle"
										fontSize="9"
										fontWeight="700"
										fill="var(--tom-on-main)"
									>
										{finger}
									</text>
								) : null}
							</g>
						);
					}

					return (
						<g key={`str-${String(s)}`}>
							<line
								x1={x}
								y1={topPad}
								x2={x}
								y2={topPad + gridH}
								stroke="var(--tom-line-3)"
								strokeWidth={s < 2 ? "1.6" : "1.1"}
							/>
							{mark}
						</g>
					);
				})}
			</svg>

			<span className="tom-chord-diagram-code" data-tom-chord-diagram-code="true">
				{voicing.voicingCode}
				{capo > 0 ? ` · Capo ${String(capo)}` : ""}
			</span>
		</div>
	);
}

function voicingDots(
	voicing: GuitarChordVoicing,
	tuning: GuitarTuning,
	capo: number,
	i18n?: MusicI18nPreferences,
): FretDot[] {
	return voicing.frets.flatMap((fret, stringIndex) => {
		if (fret === null) {
			return [];
		}

		const interval = voicing.intervals[stringIndex] ?? null;

		const info = computeFretboardNote(stringIndex, Math.max(0, fret - capo), tuning, capo, {
			rootPitchClass: voicing.rootPitchClass,
			...(i18n !== undefined ? { i18n } : {}),
		});

		return [
			{
				string: 6 - stringIndex,
				fret,
				label: interval ?? info.noteLabel,
				tone: interval === "R" ? "root" : "tone",
				title: `String ${String(6 - stringIndex)} · Fret ${String(fret)} · ${info.noteLabel}${interval !== null ? ` (${interval})` : ""}`,
			} satisfies FretDot,
		];
	});
}

export function GuitarStage({ source, control, translator, i18n, theme = "light" }: GuitarStageProps): JSX.Element {
	const songTuning = useMemo(() => parseGuitarTuning(source.tuning ?? "standard"), [source.tuning]);
	const [tuningId, setTuningId] = useState<GuitarTuningId | "custom">(songTuning.id);

	const [capo, setCapo] = useState<number>(() => clampCapo(source.capo ?? 0));
	const [activeBar, setActiveBar] = useState<number>(1);
	const [currentTimeSec, setCurrentTimeSec] = useState<number>(0);
	const [activeClip, setActiveClip] = useState<SongFocusClip | null>(source.focusClips?.[0] ?? null);
	const [layers, setLayers] = useState<NotationLayers>(() => mergeNotationLayers("classical-guitar"));

	const videoRef = useRef<HTMLVideoElement | null>(null);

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
				targetPercent: 95,
				stepPercent: 5,
				passesPerStep: 3,
			}),
		[],
	);

	const { kind: media, stems, loaded } = useStageMedia(mixer, source, videoRef, setCurrentTimeSec);
	const mixerDurationSec = source.durationSec ?? mixer.getSnapshot().durationSec;

	const seek = useCallback(
		(timeSec: number): void => {
			setCurrentTimeSec(timeSec);
			mixer.seek(timeSec);
		},
		[mixer],
	);

	const loop = useStageLoop(mixer, source.sections ?? [], seek, (startBar) => {
		setActiveClip(null);

		if (startBar !== undefined) {
			setActiveBar(startBar);
		}
	});

	const tuning = tuningId === "custom" ? songTuning : GUITAR_TUNINGS[tuningId];
	const fingeringTuning = useMemo(() => tuning.midiNotes.map((midi) => midi + capo), [tuning, capo]);

	const scoreEvents = useMemo(() => {
		if (source.scoreSource === undefined || source.format === undefined) {
			return NO_EVENTS;
		}

		try {
			return scoreNoteEvents(source.scoreSource, source.format, fingeringTuning);
		} catch {
			return NO_EVENTS;
		}
	}, [source.scoreSource, source.format, fingeringTuning]);

	const liveFretboard = scoreEvents.events.some((event) => event.notes.some((note) => note.fret !== undefined));

	const activeCallout = useMemo(
		() => getActiveVideoCallout(source.callouts ?? [], activeBar, currentTimeSec),
		[source.callouts, activeBar, currentTimeSec],
	);

	const activeChordRaw = source.barChords?.[activeBar] ?? activeCallout?.chord;

	const activeVoicing = useMemo(
		() => (activeChordRaw === undefined ? null : resolveGuitarVoicing(activeChordRaw, tuning, capo, i18n)),
		[activeChordRaw, tuning, capo, i18n],
	);

	const handleBarJump = (target: BarBeatTarget): void => {
		setActiveBar(target.bar);
		seek(target.timeSec);
	};

	const handleLoopSelect = (selection: BarLoopSelection): void => {
		setActiveClip(null);
		loop.loopBars(selection);
	};

	const handleSelectFocusClip = (clip: SongFocusClip): void => {
		setActiveClip(clip);
		loop.focusBars({ startBar: clip.startBar, endBar: clip.endBar });
		setActiveBar(clip.startBar);
	};

	useStageControl(control, {
		stage: "guitar",
		mixer,
		source,
		media,
		loaded,
		loop: loop.looped,
		layers,
		setLayers,
		seek: (timeSec) => {
			const bar = barAt(source, timeSec);

			if (bar !== undefined) {
				setActiveBar(bar);
			}

			seek(timeSec);
		},
		setLoop: loop.set,
	});

	return (
		<div className="tom-stage-body" data-tom-guitar-stage="true">
			<div className="tom-guitar-top" data-tom-has-video={media === "video" ? "true" : "false"}>
				{media === "video" ? (
					<section className="tom-video-box" data-tom-guitar-video="true" data-name="Synced cover video">
						<div className="tom-video-frame">
							<video
								ref={videoRef}
								className="tom-video-el"
								src={source.videoUrl}
								onTimeUpdate={(event) => {
									setCurrentTimeSec(event.currentTarget.currentTime);
								}}
								playsInline
								muted
							/>

							{activeCallout !== null ? (
								<div className="tom-hand-callout" data-tom-video-callout="true">
									<strong>{activeCallout.title}</strong>
									<span>{activeCallout.detail}</span>
								</div>
							) : null}

							{activeCallout !== null ? (
								<svg
									className="tom-video-neck"
									viewBox="0 0 380 96"
									role="img"
									aria-label="Cover video hand position overlay"
								>
									<line x1="0" y1="6" x2="380" y2="6" stroke="#78716c" strokeWidth="2" />
									<line x1="0" y1="90" x2="380" y2="90" stroke="#78716c" strokeWidth="2" />
									{[76, 171, 266].map((fx) => (
										<line
											key={fx}
											x1={fx}
											y1="6"
											x2={fx}
											y2="90"
											stroke="rgb(255 255 255 / 0.22)"
											strokeWidth="2"
										/>
									))}
									{[14, 28, 42, 56, 70, 84].map((sy) => (
										<line
											key={sy}
											x1="0"
											y1={sy}
											x2="380"
											y2={sy}
											stroke="rgb(255 255 255 / 0.34)"
											strokeWidth="1"
										/>
									))}
									{activeCallout.fingers.map((dot) => {
										const y = 14 + (dot.stringNumber - 1) * 14;
										const x = 110 + ((dot.fret - 4) % 4) * 58;

										return (
											<g key={`${String(dot.stringNumber)}-${String(dot.fret)}`}>
												<circle
													cx={x}
													cy={y}
													r="10.5"
													fill="var(--tom-main)"
													stroke="rgb(255 255 255 / 0.3)"
													strokeWidth="2"
												/>
												<text
													x={x}
													y={y + 4}
													textAnchor="middle"
													fontSize="11"
													fontWeight="700"
													fill="#ffffff"
												>
													{dot.finger}
												</text>
											</g>
										);
									})}
								</svg>
							) : null}
						</div>
					</section>
				) : null}

				<StemMixerBar translator={translator} stemsAvailable={stems.length > 0} mixer={mixer} title="Stems" />
			</div>

			{source.scoreSource !== undefined && source.format !== undefined ? (
				<ScoreCanvas
					source={source.scoreSource}
					format={source.format}
					mode="classical-guitar"
					tuning={fingeringTuning}
					translator={translator}
					layers={layers}
					onLayersChange={setLayers}
					i18n={i18n}
					analysis={source.analysis}
					syncPoints={source.syncPoints}
					currentTimeSec={currentTimeSec}
					loopRange={loop.range}
					focusClip={activeClip}
					theme={theme}
					onBarJump={handleBarJump}
					onLoopSelect={handleLoopSelect}
				/>
			) : (
				<p data-tom-score-unavailable="true">{translator.t("stageScoreUnavailable")}</p>
			)}

			<div className="tom-guitar-bottom" data-single={activeVoicing === null ? "true" : undefined}>
				<section className="tom-stage-card" data-name="Interactive guitar fretboard">
					<div className="tom-stage-card-head">
						<div>
							{liveFretboard ? (
								<strong>{translator.t("fretboardTitle")}</strong>
							) : (
								<strong>
									{activeVoicing === null
										? translator.t("stageTargetsUnavailable")
										: `Live Voicing: ${activeVoicing.formattedChord} (${activeVoicing.voicingCode})`}
								</strong>
							)}
							{liveFretboard ? (
								<span className="tom-fretboard-legend">
									<span data-tone="now">{translator.t("fretboardNow")}</span>
									<span data-tone="next">{translator.t("fretboardNext")}</span>
								</span>
							) : null}
						</div>

						<div className="tom-fretboard-controls">
							<label style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
								<span>Tuning</span>
								<select
									className="tom-select small"
									aria-label="Guitar tuning"
									data-tom-guitar-tuning="true"
									value={tuningId}
									onChange={(event) => {
										setTuningId(event.target.value as GuitarTuningId | "custom");
									}}
								>
									{songTuning.id === "custom" ? <option value="custom">{songTuning.label}</option> : null}
									{(Object.keys(GUITAR_TUNINGS) as GuitarTuningId[]).map((id) => (
										<option key={id} value={id}>
											{GUITAR_TUNINGS[id].label}
										</option>
									))}
								</select>
							</label>

							<div style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
								<span>Capo</span>
								<button
									type="button"
									className="tom-mini-btn"
									aria-label="Decrease capo"
									data-tom-capo-dec="true"
									onClick={() => {
										setCapo((prev) => clampCapo(prev - 1));
									}}
								>
									-
								</button>
								<strong className="tom-mono" data-tom-capo-value="true">
									{capo}
								</strong>
								<button
									type="button"
									className="tom-mini-btn"
									aria-label="Increase capo"
									data-tom-capo-inc="true"
									onClick={() => {
										setCapo((prev) => clampCapo(prev + 1));
									}}
								>
									+
								</button>
							</div>

							{(source.focusClips ?? []).map((clip) => (
								<button
									key={clip.id}
									type="button"
									className="tom-layer-btn"
									aria-pressed={activeClip?.id === clip.id}
									onClick={() => {
										handleSelectFocusClip(clip);
									}}
								>
									{clip.label}
								</button>
							))}
						</div>
					</div>

					{liveFretboard ? (
						<LiveFretboard
							events={scoreEvents}
							timeSec={currentTimeSec}
							syncPoints={source.syncPoints}
							tuning={tuning}
							capo={capo}
							fretCount={fretCountFor(scoreEvents, capo)}
							translator={translator}
						/>
					) : null}
					{!liveFretboard && activeVoicing !== null ? (
						<FretboardNeck
							tuning={tuning}
							capo={capo}
							fretCount={FRET_COUNT}
							dots={voicingDots(activeVoicing, tuning, capo, i18n)}
							label={`Interactive guitar fretboard (${tuning.label}, Capo ${String(capo)})`}
						/>
					) : null}
				</section>

				{activeVoicing !== null ? <ChordDiagramCard voicing={activeVoicing} capo={capo} /> : null}
			</div>

			<StageTransport
				mixer={mixer}
				translator={translator}
				media={media}
				loaded={loaded}
				currentTimeSec={currentTimeSec}
				durationSec={mixerDurationSec}
				sections={source.sections ?? []}
				loop={loop}
				speedRamp={speedRamp}
				onSeek={seek}
			/>
		</div>
	);
}
