import { type JSX, useMemo, useState } from "react";
import type { Drill, DrillRepEntry, EarDrillAttempt } from "../../domain/index.ts";
import {
	advanceBackingLoopKey,
	type ByEarSnippet,
	createBackingLoopState,
	createChordQualityPrompt,
	createEqFrequencyPrompt,
	createFunctionalDegreePrompt,
	createInitialEarStats,
	createTempoLadderState,
	type EarAnswerResult,
	type EarPrompt,
	type EarTrainingMode,
	type EqSourceType,
	evaluateKeyCycle,
	generate12KeyCycle,
	getTempoLadderSteps,
	gradeEarAnswer,
	KEY_CYCLE_MODES,
	type KeyCycleMode,
	markMotifKeyPracticed,
	markSnippetHeld,
	nextUncompletedKey,
	playEarPromptAudio,
	recordTempoLadderRep,
	resetTempoLadderState,
	setBackingLoopKey,
	tempoLadderOptionsFromConfig,
	toDrillTempoLadderConfig,
	toEarDrillAttempt,
	toggleBackingLoop,
	toggleCompletedKey,
	transposeMotif,
	type VocabularyMotif,
} from "../../drills/index.ts";
import type { ChordSymbolStyle, MusicI18nPreferences } from "../../i18n/index.ts";
import "./drills-ear-lab.css";

export interface DrillsEarLabViewProps {
	readonly i18n?: MusicI18nPreferences;
	readonly initialDrill?: Drill;
	readonly initialMotifs?: readonly VocabularyMotif[];
	readonly initialSnippets?: readonly ByEarSnippet[];
	readonly onDrillChange?: (drill: Drill) => void;
	readonly onEarAttempt?: (attempt: EarDrillAttempt, mode: EarTrainingMode) => void;
	readonly onOpenSkillsMap?: () => void;
	readonly onOpenSnippet?: (snippet: ByEarSnippet) => void;
}

const DEFAULT_I18N: MusicI18nPreferences = {
	noteNaming: "letter",
	chordStyle: "brazilian",
	bilingualMode: "off",
	accidentalStyle: "ascii",
};

const KEY_CYCLE_MODE_LABELS: Readonly<Record<KeyCycleMode, string>> = {
	"circle-of-fifths": "Circle of 5ths",
	"circle-of-fourths": "Circle of 4ths",
	chromatic: "Chromatic",
	random: "Random",
};

const EAR_MODE_LABELS: Readonly<Record<EarTrainingMode, string>> = {
	"chord-qualities": "Chord Qualities",
	"scale-degrees": "Functional Degrees",
	"eq-frequency": "EQ Frequency",
};

function createBlankTechniqueDrill(): Drill {
	const now = new Date().toISOString();

	return {
		id: "technique-session",
		title: "12-Key Tempo Ladder",
		category: "etude",
		instrumentIds: [],
		cycle12Keys: true,
		completedKeys: [],
		tempoLadder: {
			startBpm: 76,
			targetBpm: 108,
			stepBpm: 8,
			repsPerStep: 5,
		},
		repHistory: [],
		createdAt: now,
		updatedAt: now,
	};
}

function RepHistoryBarChart({
	history,
	targetBpm,
}: {
	readonly history: readonly DrillRepEntry[];
	readonly targetBpm: number;
}): JSX.Element {
	const cleanHistory = history.filter((entry) => entry.clean).slice(-10);
	const chartWidth = 460;
	const chartHeight = 112;
	const padLeft = 42;
	const padRight = 10;
	const padTop = 10;
	const padBottom = 22;
	const plotW = chartWidth - padLeft - padRight;
	const plotH = chartHeight - padTop - padBottom;

	const maxBpm = Math.max(100, Math.ceil(Math.max(targetBpm, ...cleanHistory.map((e) => e.bpm)) / 25) * 25);

	const ticks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => Math.round(maxBpm * ratio));
	const barCount = Math.max(1, cleanHistory.length);
	const slotW = plotW / barCount;
	const barW = Math.min(28, Math.max(10, slotW * 0.56));

	return (
		<div className="tom-dr-chart-wrap" data-tom-rep-chart="true">
			<svg
				className="tom-dr-chart-svg"
				viewBox={`0 0 ${String(chartWidth)} ${String(chartHeight)}`}
				role="img"
				aria-label="Clean BPM rep history bar chart"
			>
				{ticks.map((tick) => {
					const y = padTop + plotH - (tick / maxBpm) * plotH;

					return (
						<g key={tick}>
							<line
								x1={padLeft}
								y1={y}
								x2={chartWidth - padRight}
								y2={y}
								stroke="var(--tom-line)"
								strokeWidth="1"
							/>
							<text
								x={padLeft - 6}
								y={y + 3.5}
								textAnchor="end"
								fill="var(--tom-ink-3)"
								fontSize="9.5"
								fontFamily="var(--tom-font-mono)"
							>
								{tick}
							</text>
						</g>
					);
				})}

				{cleanHistory.length === 0 ? (
					<text
						x={padLeft + plotW / 2}
						y={padTop + plotH / 2 + 4}
						textAnchor="middle"
						fill="var(--tom-ink-3)"
						fontSize="11"
						fontFamily="var(--tom-font)"
						data-tom-rep-chart-empty="true"
					>
						No clean reps logged yet. Log clean reps to plot your BPM progress.
					</text>
				) : null}

				{cleanHistory.map((entry, idx) => {
					const barH = Math.max(2, (entry.bpm / maxBpm) * plotH);
					const x = padLeft + idx * slotW + (slotW - barW) / 2;
					const y = padTop + plotH - barH;
					const label = `S${String(idx + 1)}`;

					return (
						<g key={`${entry.date}-${String(idx)}`} data-tom-rep-bar={String(entry.bpm)}>
							<rect x={x} y={y} width={barW} height={barH} rx="3" fill="var(--tom-main)" />
							<text
								x={x + barW / 2}
								y={chartHeight - 6}
								textAnchor="middle"
								fill="var(--tom-ink-2)"
								fontSize="10"
								fontFamily="var(--tom-font-mono)"
							>
								{label}
							</text>
						</g>
					);
				})}
			</svg>
		</div>
	);
}

function buildEarPrompt(
	mode: EarTrainingMode,
	key: string,
	promptIndex: number,
	i18n: MusicI18nPreferences,
	eqSource: EqSourceType,
): EarPrompt {
	if (mode === "scale-degrees") {
		return createFunctionalDegreePrompt(key, { promptIndex, i18n });
	}

	if (mode === "eq-frequency") {
		return createEqFrequencyPrompt({ promptIndex, sourceType: eqSource });
	}

	return createChordQualityPrompt(key, { promptIndex, i18n });
}

export function DrillsEarLabView({
	i18n,
	initialDrill,
	initialMotifs,
	initialSnippets,
	onDrillChange,
	onEarAttempt,
	onOpenSkillsMap,
	onOpenSnippet,
}: DrillsEarLabViewProps): JSX.Element {
	const baseI18n = i18n ?? DEFAULT_I18N;
	const [chordStyleOverride, setChordStyleOverride] = useState<ChordSymbolStyle>(baseI18n.chordStyle);

	const effectiveI18n = useMemo<MusicI18nPreferences>(
		() => ({ ...baseI18n, chordStyle: chordStyleOverride }),
		[baseI18n, chordStyleOverride],
	);

	// 1. Technique Drill & 12-Key Cycle + Auto BPM Tempo Ladder
	const [drill, setDrill] = useState<Drill>(() => initialDrill ?? createBlankTechniqueDrill());
	const [cycleMode, setCycleMode] = useState<KeyCycleMode>("circle-of-fifths");
	const [activeDrillKey, setActiveDrillKey] = useState<string | undefined>(undefined);
	const [blockRunning, setBlockRunning] = useState(false);

	const [ladder, setLadder] = useState(() => {
		const cfg = drill.tempoLadder ?? { startBpm: 76, targetBpm: 108, stepBpm: 8, repsPerStep: 5 };
		const latestBpm = drill.repHistory[drill.repHistory.length - 1]?.bpm ?? cfg.startBpm;

		return createTempoLadderState(
			tempoLadderOptionsFromConfig(cfg, {
				initialBpm: latestBpm,
				initialCleanStreak:
					initialDrill !== undefined && drill.repHistory.length > 0 ? Math.max(0, cfg.repsPerStep - 1) : 0,
				initialHistory: drill.repHistory,
			}),
		);
	});

	const keyCycle = useMemo(() => generate12KeyCycle(cycleMode, { i18n: effectiveI18n }), [cycleMode, effectiveI18n]);

	const keyCycleSummary = useMemo(
		() => evaluateKeyCycle(keyCycle, drill.completedKeys, activeDrillKey),
		[keyCycle, drill.completedKeys, activeDrillKey],
	);

	const ladderSteps = useMemo(() => getTempoLadderSteps(ladder), [ladder]);

	const emitDrillUpdate = (nextCompletedKeys: readonly string[], nextHistory: readonly DrillRepEntry[]): void => {
		const updated: Drill = {
			...drill,
			completedKeys: nextCompletedKeys,
			tempoLadder: toDrillTempoLadderConfig(ladder),
			repHistory: nextHistory,
			updatedAt: new Date().toISOString(),
		};

		setDrill(updated);
		onDrillChange?.(updated);
	};

	const handleLogRep = (clean: boolean): void => {
		const res = recordTempoLadderRep(ladder, {
			clean,
			key: keyCycleSummary.activeKey,
		});

		setLadder(res.state);
		emitDrillUpdate(drill.completedKeys, res.state.repHistory);
	};

	const handleResetLadder = (): void => {
		const reset = resetTempoLadderState(ladder, false);
		setLadder(reset);
	};

	const handleToggleActiveKeyHeld = (): void => {
		const nextCompleted = toggleCompletedKey(drill.completedKeys, keyCycleSummary.activeKey);
		const nextActive = nextUncompletedKey(keyCycle, nextCompleted, keyCycleSummary.activeKey);
		if (nextActive !== null) {
			setActiveDrillKey(nextActive);
		}

		emitDrillUpdate(nextCompleted, ladder.repHistory);
	};

	// 2. Functional & EQ Ear Training + By-Ear Snippets
	const [earMode, setEarMode] = useState<EarTrainingMode>("chord-qualities");
	const [earPromptIndex, setEarPromptIndex] = useState<number>(0);
	const [eqSource, setEqSource] = useState<EqSourceType>("pink-noise");
	const [earStats, setEarStats] = useState(createInitialEarStats);
	const [lastAnswer, setLastAnswer] = useState<EarAnswerResult | null>(null);
	const [audioStatus, setAudioStatus] = useState<string>("idle");

	const currentPrompt = useMemo(
		() => buildEarPrompt(earMode, keyCycleSummary.activeKey, earPromptIndex, effectiveI18n, eqSource),
		[earMode, keyCycleSummary.activeKey, earPromptIndex, effectiveI18n, eqSource],
	);

	const handleSwitchEarMode = (mode: EarTrainingMode): void => {
		setEarMode(mode);
		setEarPromptIndex(0);
		setLastAnswer(null);
		setAudioStatus("idle");
	};

	const handlePlayEarPrompt = (eqFlatOnly = false): void => {
		const result = playEarPromptAudio(currentPrompt, { eqFlatOnly });
		setAudioStatus(result.played ? "played" : (result.reason ?? "audio-unavailable"));
	};

	const handleAnswerEar = (optionId: string): void => {
		if (lastAnswer !== null) {
			return;
		}

		const result = gradeEarAnswer(earStats, currentPrompt, optionId);
		setEarStats(result.stats);
		setLastAnswer(result);

		const attempt = toEarDrillAttempt(result.stats);
		if (attempt !== null) {
			onEarAttempt?.(attempt, earMode);
		}
	};

	const handleNextEarPrompt = (): void => {
		setEarPromptIndex((prev) => prev + 1);
		setLastAnswer(null);
		setAudioStatus("idle");
	};

	const [snippets, setSnippets] = useState<readonly ByEarSnippet[]>(() => initialSnippets ?? []);

	const handleMarkSnippetHeld = (snippetId: string): void => {
		setSnippets((prev) => prev.map((item) => (item.id === snippetId ? markSnippetHeld(item) : item)));
	};

	// 3. Improvisation Vocabulary (Motifs & Licks)
	const [motifs, setMotifs] = useState<readonly VocabularyMotif[]>(() => initialMotifs ?? []);

	const [vocabKey, setVocabKey] = useState<string>("D");
	const [selectedMotifId, setSelectedMotifId] = useState<string>(motifs[0]?.id ?? "");

	const [loopState, setLoopState] = useState(() =>
		createBackingLoopState({ cycleMode: "circle-of-fifths", startKey: "D", bpm: 104 }),
	);

	const transposedMotifs = useMemo(
		() => motifs.map((motif) => transposeMotif(motif, vocabKey, effectiveI18n)),
		[motifs, vocabKey, effectiveI18n],
	);

	const selectedMotifView =
		transposedMotifs.find((view) => view.motif.id === selectedMotifId) ?? transposedMotifs[0] ?? null;

	const handleVocabKeyChange = (nextKey: string): void => {
		setVocabKey(nextKey);
		setLoopState((prev) => setBackingLoopKey(prev, nextKey));
	};

	const handleToggleMotifLoop = (motif: VocabularyMotif): void => {
		setSelectedMotifId(motif.id);
		setLoopState((prev) => toggleBackingLoop(prev, motif, vocabKey));
	};

	const handleAdvanceLoopKey = (): void => {
		const next = advanceBackingLoopKey(loopState);
		setLoopState(next);
		setVocabKey(next.currentKey);
	};

	const handleMarkMotifKeyPracticed = (motifId: string): void => {
		setMotifs((prev) => prev.map((m) => (m.id === motifId ? markMotifKeyPracticed(m, vocabKey) : m)));
	};

	const activeLoopMotif = motifs.find((m) => m.id === loopState.activeMotifId) ?? null;

	return (
		<div className="tom-dr-wrap" data-tom-view="drills-ear-lab">
			<header className="tom-dr-top">
				<div className="tom-dr-title-group">
					<h2 className="tom-dr-title">Drills, Ear Training &amp; Improvisation Vocabulary</h2>
					<span className="tom-tag">Opt-in modules</span>
				</div>
				<div className="tom-tools">
					<button type="button" className="tom-btn small" onClick={onOpenSkillsMap}>
						Skills Map
					</button>
					<button
						type="button"
						className="tom-btn main small"
						data-tom-drill-block-btn="true"
						aria-pressed={blockRunning}
						onClick={() => {
							setBlockRunning((prev) => !prev);
						}}
					>
						{blockRunning ? "Pause 12m Drill Block" : "Start 12m Drill Block"}
					</button>
				</div>
			</header>

			<div className="tom-dr-body">
				<div className="tom-dr-col">
					<section className="tom-box" data-tom-panel="technique-drill">
						<div className="tom-box-head">
							<span>Technique Drill — {drill.title}</span>
							<span className="tom-status good">{ladder.completed ? "Target BPM Held" : "Auto BPM Ramp"}</span>
						</div>

						<div className="tom-dr-pad">
							<div>
								<div className="tom-dr-subhead">
									<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
										<span>12-Key Cycle</span>
										<select
											aria-label="12-key cycle mode"
											className="tom-dr-inline-select"
											data-tom-key-cycle-mode="true"
											value={cycleMode}
											onChange={(e) => {
												setCycleMode(e.target.value as KeyCycleMode);
											}}
										>
											{KEY_CYCLE_MODES.map((mode) => (
												<option key={mode} value={mode}>
													{KEY_CYCLE_MODE_LABELS[mode]}
												</option>
											))}
										</select>
									</div>
									<span className="tom-mono" data-tom-key-cycle-summary="true">
										{keyCycleSummary.heldCount}/{keyCycleSummary.totalCount} held · Now in{" "}
										{keyCycleSummary.activeLabel}
									</span>
								</div>

								<div className="tom-dr-keys12" data-tom-key-cycle-grid="true">
									{keyCycleSummary.entries.map((entry) => (
										<button
											key={entry.key}
											type="button"
											className={`tom-dr-k-pill ${entry.status === "upcoming" ? "" : entry.status}`}
											data-tom-key-pill={entry.key}
											data-tom-key-status={entry.status}
											aria-pressed={entry.status === "now"}
											onClick={() => {
												setActiveDrillKey(entry.key);
											}}
										>
											{entry.label}
										</button>
									))}
								</div>
							</div>

							<div>
								<div className="tom-dr-subhead">
									<span>
										Tempo Ladder (auto +{ladder.stepBpm} BPM after {ladder.cleanRepsToAdvance} clean reps)
									</span>
									<span className="tom-mono" data-tom-ladder-summary="true">
										{ladder.cleanStreak}/{ladder.cleanRepsToAdvance} clean at {ladder.currentBpm} BPM
									</span>
								</div>

								<div className="tom-dr-ladder" data-tom-ladder-steps="true">
									{ladderSteps.map((step) => (
										<div
											key={step.bpm}
											className={`tom-dr-lad-step ${step.status === "upcoming" ? "" : step.status}`}
											data-tom-ladder-bpm={String(step.bpm)}
											data-tom-ladder-status={step.status}
										>
											{step.bpm} BPM{step.status === "now" ? " ★" : ""}
										</div>
									))}
								</div>
							</div>

							<div className="tom-dr-actions">
								<button
									type="button"
									className="tom-btn main small"
									data-tom-drill-log-clean="true"
									onClick={() => {
										handleLogRep(true);
									}}
								>
									Log clean rep
								</button>
								<button
									type="button"
									className="tom-btn small"
									data-tom-drill-log-miss="true"
									onClick={() => {
										handleLogRep(false);
									}}
								>
									Missed rep
								</button>
								<button
									type="button"
									className="tom-btn small"
									data-tom-drill-toggle-key="true"
									onClick={handleToggleActiveKeyHeld}
								>
									{drill.completedKeys.includes(keyCycleSummary.activeKey)
										? `Unmark ${keyCycleSummary.activeLabel}`
										: `Mark ${keyCycleSummary.activeLabel} held`}
								</button>
								<button
									type="button"
									className="tom-btn quiet small"
									data-tom-drill-reset="true"
									onClick={handleResetLadder}
								>
									Reset
								</button>
							</div>

							<div>
								<div className="tom-dr-subhead">
									<span>Clean BPM rep history</span>
									<span className="tom-mono">
										{ladder.repHistory.filter((entry) => entry.clean).length} clean reps
									</span>
								</div>
								<RepHistoryBarChart history={ladder.repHistory} targetBpm={ladder.targetBpm} />
							</div>
						</div>
					</section>

					<section className="tom-box" data-tom-panel="vocabulary-motifs">
						<div className="tom-box-head">
							<span>Improvisation Vocabulary (Motifs &amp; Licks)</span>
							<div className="tom-tools">
								<select
									aria-label="Transpose motifs to key"
									className="tom-dr-inline-select"
									data-tom-vocab-key-select="true"
									value={vocabKey}
									onChange={(e) => {
										handleVocabKeyChange(e.target.value);
									}}
								>
									{keyCycle.map((entry) => (
										<option key={entry.key} value={entry.key}>
											Key: {entry.label}
										</option>
									))}
								</select>
								<button
									type="button"
									className="tom-btn quiet small"
									data-tom-vocab-chord-style="true"
									onClick={() => {
										setChordStyleOverride((prev) => (prev === "brazilian" ? "international" : "brazilian"));
									}}
								>
									{chordStyleOverride === "brazilian" ? "BR (7M/ø)" : "Intl (maj7)"}
								</button>
							</div>
						</div>

						{loopState.playing && activeLoopMotif !== null ? (
							<div className="tom-dr-loop-bar" data-tom-backing-loop-bar="true">
								<span className="tom-mono">
									Backing loop: {activeLoopMotif.title} · Key of {vocabKey} · {loopState.bpm} BPM
								</span>
								<button
									type="button"
									className="tom-btn small"
									data-tom-loop-next-key="true"
									onClick={handleAdvanceLoopKey}
								>
									Next Key
								</button>
							</div>
						) : null}

						<div>
							{transposedMotifs.length === 0 ? (
								<div className="tom-box-body" data-tom-motifs-empty="true">
									<span className="tom-muted">
										No motifs saved yet. Add a phrase or lick as you transcribe and practice.
									</span>
								</div>
							) : (
								transposedMotifs.map((view) => {
									const isLooping = loopState.playing && loopState.activeMotifId === view.motif.id;
									const isSelected = selectedMotifView?.motif.id === view.motif.id;

									return (
										<div
											key={view.motif.id}
											className={`tom-dr-row ${isSelected ? "selected" : ""}`}
											data-tom-motif-id={view.motif.id}
										>
											<div className="tom-dr-row-main">
												<button
													type="button"
													className="tom-pill-btn"
													style={{ padding: 0, textAlign: "left", fontWeight: 600 }}
													onClick={() => {
														setSelectedMotifId(view.motif.id);
													}}
												>
													{view.motif.title}
												</button>
												<div
													className="tom-dr-row-meta tom-mono"
													data-tom-motif-progression={view.motif.id}
												>
													{view.progressionText} · {view.motif.practicedKeys.length}/12 keys
												</div>
											</div>

											<div className="tom-tools">
												<button
													type="button"
													className="tom-btn quiet small"
													data-tom-motif-practice={view.motif.id}
													onClick={() => {
														handleMarkMotifKeyPracticed(view.motif.id);
													}}
												>
													{view.isPracticed
														? `Held (${view.targetKeyLabel})`
														: `Mark ${view.targetKeyLabel}`}
												</button>
												<button
													type="button"
													className={`tom-btn small ${isLooping ? "main" : ""}`}
													data-tom-motif-loop={view.motif.id}
													aria-pressed={isLooping}
													onClick={() => {
														handleToggleMotifLoop(view.motif);
													}}
												>
													{isLooping ? "Stop Loop" : `Loop ${String(view.motif.defaultBpm)} BPM`}
												</button>
											</div>
										</div>
									);
								})
							)}
						</div>

						{selectedMotifView !== null ? (
							<div className="tom-dr-alphatex" data-tom-motif-alphatex="true">
								<div className="tom-dr-subhead" style={{ marginBottom: 0 }}>
									<span>
										alphaTex preview · {selectedMotifView.motif.title} ({selectedMotifView.targetKeyLabel})
									</span>
									<span className="tom-mono">{selectedMotifView.motif.harmonicContext}</span>
								</div>
								<pre className="tom-dr-alphatex-code">{selectedMotifView.alphaTex}</pre>
							</div>
						) : null}
					</section>
				</div>

				<div className="tom-dr-col">
					<section className="tom-box" data-tom-panel="ear-training">
						<div className="tom-box-head">
							<span>Ear Training (Functional &amp; EQ)</span>
							<span
								className={`tom-status ${earStats.totalAttempts === 0 || earStats.accuracyPercent >= 70 ? "good" : "warn"}`}
								data-tom-ear-accuracy="true"
							>
								{earStats.totalAttempts === 0
									? "Ready"
									: `${String(earStats.accuracyPercent)}% accuracy · Streak ${String(earStats.currentStreak)}`}
							</span>
						</div>

						<div className="tom-dr-pad">
							<div className="tom-dr-ear-controls">
								<div className="tom-segment">
									{(["chord-qualities", "scale-degrees", "eq-frequency"] as const).map((mode) => (
										<button
											key={mode}
											type="button"
											data-tom-ear-mode={mode}
											aria-pressed={earMode === mode}
											onClick={() => {
												handleSwitchEarMode(mode);
											}}
										>
											{EAR_MODE_LABELS[mode]}
										</button>
									))}
								</div>

								<button
									type="button"
									className="tom-btn small"
									data-tom-ear-play="true"
									data-tom-ear-audio-status={audioStatus}
									onClick={() => {
										handlePlayEarPrompt(false);
									}}
								>
									{currentPrompt.mode === "eq-frequency" ? "Play A/B EQ" : "Play Cadence & Prompt"}
								</button>
							</div>

							<div className="tom-dr-ear-prompt" data-tom-ear-prompt="true">
								<strong>
									Prompt {String(earPromptIndex + 1)}
									{currentPrompt.mode === "eq-frequency"
										? " (ISO EQ):"
										: ` (Key of ${currentPrompt.keyLabel}):`}
								</strong>{" "}
								{currentPrompt.promptText}
							</div>

							<div className="tom-dr-ear-opts" data-tom-ear-options="true">
								{currentPrompt.options.map((opt) => {
									let stateClass = "";
									if (lastAnswer !== null) {
										if (opt.id === lastAnswer.correctOptionId) {
											stateClass = "correct";
										} else if (opt.id === lastAnswer.selectedOptionId && !lastAnswer.correct) {
											stateClass = "wrong";
										}
									}

									return (
										<button
											key={opt.id}
											type="button"
											className={`tom-dr-ear-opt ${stateClass}`}
											data-tom-ear-option={opt.id}
											data-tom-ear-correct={opt.id === currentPrompt.correctOptionId ? "true" : "false"}
											disabled={lastAnswer !== null}
											onClick={() => {
												handleAnswerEar(opt.id);
											}}
										>
											<span>
												{opt.label}
												{opt.detail !== undefined ? (
													<span className="tom-dr-ear-opt-detail">{opt.detail}</span>
												) : null}
											</span>
											<span className="tom-dr-ear-shortcut">{opt.shortcut}</span>
										</button>
									);
								})}
							</div>

							{lastAnswer !== null ? (
								<div
									className={`tom-dr-ear-feedback ${lastAnswer.correct ? "good" : "bad"}`}
									data-tom-ear-feedback="true"
									data-tom-ear-result={lastAnswer.correct ? "correct" : "wrong"}
								>
									<span>
										{lastAnswer.correct
											? `Correct! Streak ${String(lastAnswer.stats.currentStreak)} (${String(lastAnswer.stats.correctAttempts)}/${String(lastAnswer.stats.totalAttempts)})`
											: `Missed — expected ${currentPrompt.options.find((o) => o.id === lastAnswer.correctOptionId)?.label ?? lastAnswer.correctOptionId}`}
									</span>
									<button
										type="button"
										className="tom-btn small"
										data-tom-ear-next="true"
										onClick={handleNextEarPrompt}
									>
										Next Prompt
									</button>
								</div>
							) : null}

							<div className="tom-dr-ear-footer">
								{currentPrompt.mode === "eq-frequency" ? (
									<>
										<span>
											Source:{" "}
											<strong className="tom-mono">
												{eqSource === "pink-noise" ? "Pink noise" : "Harmonic chord"}
											</strong>{" "}
											· 7 ISO bands (125 Hz–8 kHz)
										</span>
										<div className="tom-tools">
											<button
												type="button"
												className="tom-btn quiet small"
												onClick={() => {
													setEqSource((prev) => (prev === "pink-noise" ? "harmonic-chord" : "pink-noise"));
												}}
											>
												Switch Source
											</button>
											<button
												type="button"
												className="tom-btn quiet small"
												onClick={() => {
													handlePlayEarPrompt(true);
												}}
											>
												Flat Ref
											</button>
										</div>
									</>
								) : (
									<>
										<span>Next EQ drill: Spot +6 dB peaking boost across 125 Hz–8 kHz</span>
										<button
											type="button"
											className="tom-btn quiet small"
											data-tom-ear-try-eq="true"
											onClick={() => {
												handleSwitchEarMode("eq-frequency");
											}}
										>
											Try EQ
										</button>
									</>
								)}
							</div>
						</div>
					</section>

					<section className="tom-box" data-tom-panel="by-ear-snippets">
						<div className="tom-box-head">
							<span>Short By-Ear Transcriptions (4-bar snippets)</span>
							<span className="tom-tag">No full chart</span>
						</div>

						<div>
							{snippets.length === 0 ? (
								<div className="tom-box-body" data-tom-snippets-empty="true">
									<span className="tom-muted">
										No by-ear snippets yet. Add a short passage from a song you are learning by ear.
									</span>
								</div>
							) : (
								snippets.map((snippet) => (
									<div key={snippet.id} className="tom-dr-row" data-tom-snippet-id={snippet.id}>
										<div className="tom-dr-row-main">
											<strong>{snippet.title}</strong>
											<div className="tom-dr-row-meta">
												{snippet.barRangeLabel !== undefined ? `${snippet.barRangeLabel} · ` : ""}
												{snippet.instrumentLabel} · {snippet.snippetBars} bars
												{snippet.notes !== undefined ? ` · ${snippet.notes}` : ""}
											</div>
										</div>

										{snippet.status === "held" ? (
											<span className="tom-status good" data-tom-snippet-status="held">
												Held
											</span>
										) : (
											<div className="tom-tools">
												<button
													type="button"
													className="tom-btn quiet small"
													data-tom-snippet-hold={snippet.id}
													onClick={() => {
														handleMarkSnippetHeld(snippet.id);
													}}
												>
													Mark Held
												</button>
												{onOpenSnippet !== undefined ? (
													<button
														type="button"
														className="tom-btn quiet small"
														onClick={() => {
															onOpenSnippet(snippet);
														}}
													>
														Open
													</button>
												) : null}
											</div>
										)}
									</div>
								))
							)}
						</div>
					</section>
				</div>
			</div>
		</div>
	);
}
