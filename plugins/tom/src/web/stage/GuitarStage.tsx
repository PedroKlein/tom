import { type JSX, useMemo, useRef, useState } from "react";
import { SpeedRampController, StemMixer } from "../../audio/index.ts";
import type { SongFocusClip } from "../../domain/index.ts";
import type { MusicI18nPreferences } from "../../i18n/index.ts";
import type { BarBeatTarget, BarLoopSelection, FocusBarRange, ScoreTheme } from "../../notation/index.ts";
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
import type { TomTranslator } from "../i18n.ts";
import { ScoreCanvas } from "./ScoreCanvas.tsx";
import { StemMixerBar } from "./StemMixerBar.tsx";
import { useStageMedia } from "./useStageMedia.ts";

export interface GuitarStageProps {
	readonly source: PracticeSource;
	readonly translator: TomTranslator;
	readonly i18n?: MusicI18nPreferences;
	readonly theme?: ScoreTheme;
}

const FRET_COUNT = 12;

function formatTimecode(sec: number): string {
	const safe = Math.max(0, Math.floor(sec));
	const mins = Math.floor(safe / 60);
	const rem = safe % 60;

	return `${String(mins)}:${String(rem).padStart(2, "0")}`;
}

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

function InteractiveFretboardSvg({
	tuning,
	capo,
	voicing,
	i18n,
}: {
	readonly tuning: GuitarTuning;
	readonly capo: number;
	readonly voicing: GuitarChordVoicing;
	readonly i18n?: MusicI18nPreferences;
}): JSX.Element {
	const leftPad = 42;
	const fretW = 54;
	const topPad = 24;
	const rowH = 22;
	const width = leftPad + FRET_COUNT * fretW + 18;
	const height = topPad + 6 * rowH + 14;
	const inlayFrets = [3, 5, 7, 9, 12];

	// Visual order: high e (string index 5) at top, low E (string index 0) at bottom.
	const visualStrings = [5, 4, 3, 2, 1, 0];

	return (
		<div className="tom-fretboard-svg-wrap">
			<svg
				viewBox={`0 0 ${String(width)} ${String(height)}`}
				width="100%"
				height={height}
				role="img"
				aria-label={`Interactive guitar fretboard (${tuning.label}, Capo ${String(capo)})`}
				data-tom-guitar-fretboard="true"
				data-tom-tuning={tuning.id}
				data-tom-capo={capo}
			>
				<rect
					x={leftPad}
					y={topPad - 8}
					width={FRET_COUNT * fretW}
					height={6 * rowH}
					rx="6"
					fill="var(--tom-sunken)"
					stroke="var(--tom-line-2)"
				/>

				{/* Fret wires & numbers */}
				{Array.from({ length: FRET_COUNT }, (_, idx) => {
					const fretNum = idx + 1;
					const x = leftPad + fretNum * fretW;

					return (
						<g key={`fret-${String(fretNum)}`}>
							<line
								x1={x}
								y1={topPad - 8}
								x2={x}
								y2={topPad - 8 + 6 * rowH}
								stroke="var(--tom-line-2)"
								strokeWidth="1.2"
							/>
							<text
								x={x - fretW / 2}
								y="12"
								textAnchor="middle"
								fontSize="10.5"
								fontFamily="var(--tom-font-mono)"
								fill="var(--tom-ink-3)"
							>
								{fretNum}
							</text>
							{inlayFrets.includes(fretNum) ? (
								<circle
									cx={x - fretW / 2}
									cy={topPad - 8 + 3 * rowH}
									r="4"
									fill="var(--tom-line-2)"
									opacity="0.55"
								/>
							) : null}
						</g>
					);
				})}

				{/* Nut or Capo bar */}
				<line
					x1={leftPad}
					y1={topPad - 8}
					x2={leftPad}
					y2={topPad - 8 + 6 * rowH}
					stroke="var(--tom-ink)"
					strokeWidth="3"
				/>
				{capo > 0 ? (
					<g data-tom-capo-bar="true">
						<rect
							x={leftPad + (capo - 0.65) * fretW}
							y={topPad - 11}
							width="10"
							height={6 * rowH + 6}
							rx="4"
							fill="var(--tom-main)"
						/>
						<text
							x={leftPad + (capo - 0.65) * fretW + 5}
							y={height - 2}
							textAnchor="middle"
							fontSize="9.5"
							fontWeight="700"
							fontFamily="var(--tom-font-mono)"
							fill="var(--tom-main-strong)"
						>
							CAPO {capo}
						</text>
					</g>
				) : null}

				{/* Strings & active voicing dots */}
				{visualStrings.map((stringIndex, visualRow) => {
					const y = topPad + visualRow * rowH + 3;
					const stringLabel = tuning.stringLabels[stringIndex] ?? "E";
					const activeFret = voicing.frets[stringIndex] ?? null;
					const intervalLabel = voicing.intervals[stringIndex] ?? null;
					const isRoot = intervalLabel === "R";

					return (
						<g key={`str-row-${String(stringIndex)}`}>
							<text
								x="18"
								y={y + 4}
								textAnchor="middle"
								fontSize="11"
								fontWeight="600"
								fontFamily="var(--tom-font-mono)"
								fill="var(--tom-ink-2)"
							>
								{stringLabel}
							</text>
							<line
								x1={leftPad}
								y1={y}
								x2={leftPad + FRET_COUNT * fretW}
								y2={y}
								stroke="var(--tom-line-3)"
								strokeWidth={stringIndex < 2 ? "1.8" : "1.1"}
							/>

							{activeFret !== null && activeFret <= FRET_COUNT
								? (() => {
										const cx = activeFret === 0 ? leftPad - 10 : leftPad + (activeFret - 0.5) * fretW;

										const info = computeFretboardNote(
											stringIndex,
											Math.max(0, activeFret - capo),
											tuning,
											capo,
											{
												rootPitchClass: voicing.rootPitchClass,
												...(i18n !== undefined ? { i18n } : {}),
											},
										);

										const badge = intervalLabel ?? info.noteLabel;
										const summary = `String ${String(6 - stringIndex)} · Fret ${String(activeFret)} · ${info.noteLabel}${intervalLabel !== null ? ` (${intervalLabel})` : ""}`;

										return (
											<g data-tom-fret-dot={`${String(6 - stringIndex)}-${String(activeFret)}`}>
												<title>{summary}</title>
												<rect
													x={cx - 14}
													y={y - 9}
													width="28"
													height="18"
													rx="9"
													fill={isRoot ? "var(--tom-main)" : "var(--tom-ink)"}
												/>
												<text
													x={cx}
													y={y + 3.5}
													textAnchor="middle"
													fontSize="10"
													fontWeight="700"
													fill="var(--tom-on-main)"
													fontFamily="var(--tom-font-mono)"
												>
													{badge}
												</text>
											</g>
										);
									})()
								: null}
						</g>
					);
				})}
			</svg>
		</div>
	);
}

export function GuitarStage({ source, translator, i18n, theme = "light" }: GuitarStageProps): JSX.Element {
	const initialTuning = parseGuitarTuning(source.tuning ?? "standard");

	const [tuningId, setTuningId] = useState<GuitarTuningId>(
		initialTuning.id === "custom" ? "standard" : initialTuning.id,
	);

	const [capo, setCapo] = useState<number>(() => clampCapo(source.capo ?? 0));
	const [activeBar, setActiveBar] = useState<number>(1);
	const [currentTimeSec, setCurrentTimeSec] = useState<number>(0);
	const [loopRange, setLoopRange] = useState<FocusBarRange | null>(null);
	const [activeClip, setActiveClip] = useState<SongFocusClip | null>(source.focusClips?.[0] ?? null);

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

	const media = useStageMedia(mixer, source, videoRef, setCurrentTimeSec);
	const mixerDurationSec = source.durationSec ?? mixer.getSnapshot().durationSec;

	const tuning = GUITAR_TUNINGS[tuningId];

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
		setCurrentTimeSec(target.timeSec);
		mixer.seek(target.timeSec);
	};

	const handleLoopSelect = (selection: BarLoopSelection): void => {
		setActiveClip(null);
		setLoopRange({ startBar: selection.startBar, endBar: selection.endBar });
		mixer.setLoopBounds({ startSec: selection.startSec, endSec: selection.endSec });
	};

	const handleSelectFocusClip = (clip: SongFocusClip): void => {
		setActiveClip(clip);
		setLoopRange({ startBar: clip.startBar, endBar: clip.endBar });
		setActiveBar(clip.startBar);
	};

	const loopLabel = loopRange !== null ? `${String(loopRange.startBar)}–${String(loopRange.endBar)}` : "Off";

	return (
		<div style={{ display: "flex", flexDirection: "column", gap: "12px" }} data-tom-guitar-stage="true">
			<div className="tom-guitar-top">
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
								{(activeCallout?.fingers ?? []).map((dot) => {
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
						</div>

						<div className="tom-video-bar">
							<div className="tom-sec-pills" data-name="Section loop pills">
								{(source.sections ?? []).map((section) => {
									const isSelected =
										loopRange !== null &&
										section.startBar === loopRange.startBar &&
										section.endBar === loopRange.endBar;

									return (
										<button
											key={section.id}
											type="button"
											className="tom-sec-pill"
											data-tom-guitar-section={section.id}
											aria-pressed={isSelected}
											onClick={() => {
												if (section.startBar !== undefined && section.endBar !== undefined) {
													setLoopRange({ startBar: section.startBar, endBar: section.endBar });
													setActiveBar(section.startBar);
												}

												setCurrentTimeSec(section.startSec);
												mixer.seek(section.startSec);
											}}
										>
											{section.label}
										</button>
									);
								})}
							</div>
							<span className="tom-mono" style={{ color: "#9ca3af" }}>
								{formatTimecode(currentTimeSec)} / {formatTimecode(mixerDurationSec)}
							</span>
						</div>
					</section>
				) : (
					<section className="tom-stage-card tom-media-card" data-tom-media-card={media} data-name="Stage media">
						<div className="tom-media-card-head">
							<strong data-tom-media-unavailable={media === "none" ? "true" : undefined}>
								{media === "synth" ? translator.t("stageSynthScore") : translator.t("stageMediaUnavailable")}
							</strong>
							<span className="tom-mono" data-tom-stage-time="true">
								{formatTimecode(currentTimeSec)} / {formatTimecode(mixerDurationSec)}
							</span>
						</div>

						<div className="tom-sec-pills" data-name="Section loop pills">
							{(source.sections ?? []).map((section) => {
								const isSelected =
									loopRange !== null &&
									section.startBar === loopRange.startBar &&
									section.endBar === loopRange.endBar;

								return (
									<button
										key={section.id}
										type="button"
										className="tom-sec-pill"
										data-tom-guitar-section={section.id}
										aria-pressed={isSelected}
										onClick={() => {
											if (section.startBar !== undefined && section.endBar !== undefined) {
												setLoopRange({ startBar: section.startBar, endBar: section.endBar });
												setActiveBar(section.startBar);
											}

											setCurrentTimeSec(section.startSec);
											mixer.seek(section.startSec);
										}}
									>
										{section.label}
									</button>
								);
							})}
						</div>
					</section>
				)}

				<StemMixerBar
					translator={translator}
					media={media}
					mixer={mixer}
					speedRamp={speedRamp}
					loopLabel={loopLabel}
					title="Stems"
				/>
			</div>

			{source.scoreSource !== undefined && source.format !== undefined ? (
				<ScoreCanvas
					source={source.scoreSource}
					format={source.format}
					mode="classical-guitar"
					i18n={i18n}
					analysis={source.analysis}
					currentTimeSec={currentTimeSec}
					loopRange={loopRange}
					focusClip={activeClip}
					theme={theme}
					heading="Shared Sheet Music + Tab Engine · Classical p-i-m-a"
					onBarJump={handleBarJump}
					onLoopSelect={handleLoopSelect}
				/>
			) : (
				<p data-tom-score-unavailable="true">{translator.t("stageScoreUnavailable")}</p>
			)}

			<div className="tom-guitar-bottom">
				<section className="tom-stage-card" data-name="Interactive guitar fretboard">
					<div className="tom-stage-card-head">
						<div>
							<strong>
								{activeVoicing === null
									? translator.t("stageTargetsUnavailable")
									: `Live Voicing: ${activeVoicing.formattedChord} (${activeVoicing.voicingCode})`}
							</strong>
						</div>

						<div className="tom-fretboard-controls">
							<label style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
								<span>Tuning</span>
								<select
									className="tom-select"
									style={{ height: "26px", fontSize: "12px" }}
									aria-label="Guitar tuning"
									data-tom-guitar-tuning="true"
									value={tuningId}
									onChange={(event) => {
										setTuningId(event.target.value as GuitarTuningId);
									}}
								>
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

					{activeVoicing !== null ? (
						<InteractiveFretboardSvg tuning={tuning} capo={capo} voicing={activeVoicing} i18n={i18n} />
					) : null}
				</section>

				{activeVoicing !== null ? <ChordDiagramCard voicing={activeVoicing} capo={capo} /> : null}
			</div>
		</div>
	);
}
