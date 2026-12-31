import { Component, type JSX, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { RenderBlockData, StudySpaceItem } from "../../../contract.ts";
import {
	type Drill,
	type EarDrill,
	type Motif,
	parseDrill,
	parseEarDrill,
	parseMotif,
	parseRhythmPattern,
	type RhythmPattern,
	type ScoreFormat,
} from "../../domain/index.ts";
import {
	createChordQualityPrompt,
	createEqFrequencyPrompt,
	createFunctionalDegreePrompt,
	createTempoLadderState,
	type EarPrompt,
	evaluateKeyCycle,
	generate12KeyCycle,
	getTempoLadderSteps,
	playEarPromptAudio,
	tempoLadderOptionsFromConfig,
	transposeChordSymbol,
} from "../../drills/index.ts";
import type { MusicI18nPreferences } from "../../i18n/index.ts";
import { type ScoreNote, type ScoreNoteEvents, scoreNoteEvents } from "../../notation/index.ts";
import { stepsPerBeat } from "../../rhythm/index.ts";
import { buildPianoKeyboardLayout } from "../../stages/index.ts";
import { TomVisualHost } from "../../visual-sdk/TomVisualHost.tsx";
import type { TomTranslator } from "../i18n.ts";
import { ScoreCanvas } from "../stage/ScoreCanvas.tsx";
import { Markdown } from "./Markdown.tsx";
import { type Playback, playRhythm, playScore } from "./playback.ts";

export interface StudyRung {
	readonly bpm: number;
	readonly state: "clean" | "now" | "next" | "target";
}

export interface CardState {
	readonly bpm: number | undefined;
	readonly setBpm: (bpm: number) => void;
	readonly step: number | undefined;
	readonly setStep: (step: number | undefined) => void;
	readonly earPrompt: EarPrompt | undefined;
	readonly nextEarPrompt: () => void;
}

export interface BlockContext {
	readonly item: StudySpaceItem;
	readonly files: ReadonlyMap<string, string>;
	readonly translator: TomTranslator;
	readonly music: MusicI18nPreferences;
	readonly theme: "light" | "dark";
	readonly card: CardState;
	readonly cleanBpms: readonly number[];
	readonly checkPassed: boolean | undefined;
	readonly onAnswer: (input: {
		readonly response: string;
		readonly choiceIndex?: number;
		readonly passed?: boolean;
	}) => Promise<{ readonly passed?: boolean; readonly answerIndex?: number }>;
	readonly onOpenLink: (entity: NonNullable<RenderBlockData["entity"]>) => void;
	readonly onLogRun?: (input: {
		readonly bpm: number;
		readonly clean: boolean;
		readonly durationMin: number;
		readonly reps: number;
	}) => Promise<{ readonly proposed: boolean }>;
}

export class BlockError extends Error {}

type Files = ReadonlyMap<string, string>;

function json(files: Files, name: string | undefined): unknown {
	const content = name === undefined ? undefined : files.get(name);

	if (content === undefined) {
		throw new BlockError(name ?? "");
	}

	return JSON.parse(content) as unknown;
}

function scoreFormat(name: string): ScoreFormat {
	return name.endsWith(".musicxml") ? "musicxml" : "alphatex";
}

export function rhythmOf(files: Files, name: string | undefined): RhythmPattern {
	return parseRhythmPattern(json(files, name));
}

export function drillOf(files: Files, name: string | undefined): Drill {
	return parseDrill(json(files, name));
}

export function earDrillOf(files: Files, name: string | undefined): EarDrill {
	return parseEarDrill(json(files, name));
}

export function earPromptFor(drill: EarDrill, index: number, music: MusicI18nPreferences): EarPrompt | undefined {
	const key = drill.key ?? "C";

	switch (drill.kind) {
		case "chord-qualities":
			return createChordQualityPrompt(key, { promptIndex: index, i18n: music });
		case "scale-degrees":
			return createFunctionalDegreePrompt(key, { promptIndex: index, i18n: music });
		case "eq-frequency":
			return createEqFrequencyPrompt({ promptIndex: index });
		case "intervals":
		case "inversions":
		case "progressions":
		case "rhythmic-dictation":
		case "by-ear-snippet":
			return undefined;
	}
}

export function ladderRungs(drill: Drill, cleanBpms: readonly number[]): StudyRung[] {
	if (drill.tempoLadder === undefined) {
		return [];
	}

	const steps = getTempoLadderSteps(createTempoLadderState(tempoLadderOptionsFromConfig(drill.tempoLadder)));
	let nowGiven = false;

	return steps.map(({ bpm }, index) => {
		if (cleanBpms.some((clean) => clean >= bpm)) {
			return { bpm, state: "clean" };
		}

		if (!nowGiven) {
			nowGiven = true;

			return { bpm, state: "now" };
		}

		return { bpm, state: index === steps.length - 1 ? "target" : "next" };
	});
}

function usePlayback(): {
	readonly playing: boolean;
	readonly start: (begin: (onEnd: () => void) => Playback) => void;
	readonly stop: () => void;
} {
	const current = useRef<Playback | null>(null);
	const [playing, setPlaying] = useState<boolean>(false);

	useEffect(
		() => () => {
			current.current?.stop();
		},
		[],
	);

	const stop = (): void => {
		current.current?.stop();
		current.current = null;
		setPlaying(false);
	};

	return {
		playing,
		stop,
		start: (begin) => {
			stop();

			current.current = begin(() => {
				current.current = null;
				setPlaying(false);
			});

			setPlaying(true);
		},
	};
}

function PlayButton({
	ctx,
	playing,
	onPlay,
	onStop,
	label,
}: {
	readonly ctx: BlockContext;
	readonly playing: boolean;
	readonly onPlay: () => void;
	readonly onStop: () => void;
	readonly label?: string;
}): JSX.Element {
	const { t } = ctx.translator;

	return (
		<button
			type="button"
			className="tom-btn small"
			data-tom-study-play={playing ? "playing" : "idle"}
			aria-pressed={playing}
			onClick={playing ? onStop : onPlay}
		>
			<span aria-hidden="true">{playing ? "■" : "▶"}</span>{" "}
			{playing ? t("transportStop") : (label ?? t("studyPlay"))}
		</button>
	);
}

const SUB_LABELS: Readonly<Record<number, readonly string[]>> = { 2: ["&"], 3: ["trip", "let"], 4: ["e", "&", "a"] };
const HIT_NAMES = ["rest", "hit", "accent"] as const;
const HIT_KEYS = { rest: "studyCellRest", hit: "studyCellHit", accent: "studyCellAccent" } as const;

function countLabels(pattern: RhythmPattern): string[] {
	const perBeat = stepsPerBeat(pattern.subdivision);
	const subs = SUB_LABELS[perBeat] ?? ["&"];
	const steps = Math.max(...pattern.lanes.map((lane) => lane.steps.length), 0);
	const beatsPerBar = Math.max(1, Math.round(steps / perBeat / Math.max(1, pattern.bars)));

	return Array.from({ length: steps }, (_, index) => {
		const sub = index % perBeat;

		return sub === 0 ? String((Math.floor(index / perBeat) % beatsPerBar) + 1) : (subs[sub - 1] ?? "");
	});
}

function RhythmGridBlock({ ctx, block }: { readonly ctx: BlockContext; readonly block: RenderBlockData }): JSX.Element {
	const { t } = ctx.translator;
	const pattern = rhythmOf(ctx.files, block.file);
	const labels = countLabels(pattern);
	const perBeat = stepsPerBeat(pattern.subdivision);
	const playback = usePlayback();
	const bpm = ctx.card.bpm ?? pattern.bpmRange.min;

	return (
		<div className="tom-study-grid" data-tom-rhythm-grid={pattern.id}>
			<div className="tom-study-grid-head">
				<span className="tom-mono tom-study-prov">
					{t("studyBpmRange", pattern.bpmRange.min, pattern.bpmRange.max)} · {pattern.meter}
				</span>
				<PlayButton
					ctx={ctx}
					playing={playback.playing}
					label={t("studyPlayAt", bpm)}
					onPlay={() => {
						playback.start((onEnd) =>
							playRhythm(pattern, {
								bpm,
								loops: 4,
								onStep: ctx.card.setStep,
								onEnd: () => {
									ctx.card.setStep(undefined);
									onEnd();
								},
							}),
						);
					}}
					onStop={() => {
						playback.stop();
						ctx.card.setStep(undefined);
					}}
				/>
			</div>
			<table className="tom-study-lanes" style={{ ["--tom-steps" as string]: String(labels.length) }}>
				<caption className="tom-sr">{t("studyGridCaption", pattern.name)}</caption>
				<thead>
					<tr>
						<th scope="col">
							<span className="tom-sr">{t("studyGridLane")}</span>
						</th>
						{labels.map((label, index) => (
							<th scope="col" key={String(index)} className="tom-mono">
								{label}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{pattern.lanes.map((lane) => (
						<tr key={lane.id} data-tom-lane={lane.id}>
							<th scope="row">{lane.label}</th>
							{lane.steps.map((hit, index) => (
								<td
									key={String(index)}
									className="tom-study-cell"
									data-hit={HIT_NAMES[hit]}
									data-beat={index % perBeat === 0 ? "true" : undefined}
									data-now={ctx.card.step === index ? "true" : undefined}
								>
									<span className="tom-sr">{t(HIT_KEYS[HIT_NAMES[hit]])}</span>
								</td>
							))}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

function ScoreBlock({ ctx, block }: { readonly ctx: BlockContext; readonly block: RenderBlockData }): JSX.Element {
	const name = block.file ?? "";
	const source = ctx.files.get(name);

	if (source === undefined) {
		throw new BlockError(name);
	}

	return (
		<div className="tom-study-score" data-tom-study-score={name}>
			<ScoreCanvas compact source={source} format={scoreFormat(name)} i18n={ctx.music} theme={ctx.theme} />
		</div>
	);
}

function noteEventsOf(ctx: BlockContext, name: string | undefined): ScoreNoteEvents {
	const source = name === undefined ? undefined : ctx.files.get(name);

	if (source === undefined || name === undefined) {
		throw new BlockError(name ?? "");
	}

	return scoreNoteEvents(source, scoreFormat(name));
}

function AudioBlock({ ctx, block }: { readonly ctx: BlockContext; readonly block: RenderBlockData }): JSX.Element {
	const { t } = ctx.translator;
	const playback = usePlayback();
	const name = block.file ?? "";

	if (name.endsWith(".json")) {
		if (ctx.item.kind === "ear") {
			return (
				<div className="tom-study-row">
					<button
						type="button"
						className="tom-btn small"
						data-tom-study-play="stimulus"
						disabled={ctx.card.earPrompt === undefined}
						onClick={() => {
							if (ctx.card.earPrompt !== undefined) {
								playEarPromptAudio(ctx.card.earPrompt);
							}
						}}
					>
						<span aria-hidden="true">▶</span> {t("studyPlayStimulus")}
					</button>
				</div>
			);
		}

		const pattern = rhythmOf(ctx.files, name);
		const bpm = ctx.card.bpm ?? pattern.bpmRange.min;

		return (
			<div className="tom-study-row">
				<PlayButton
					ctx={ctx}
					playing={playback.playing}
					label={t("studyPlayLoopAt", bpm)}
					onPlay={() => {
						playback.start((onEnd) =>
							playRhythm(pattern, {
								bpm,
								loops: 4,
								onStep: ctx.card.setStep,
								onEnd: () => {
									ctx.card.setStep(undefined);
									onEnd();
								},
							}),
						);
					}}
					onStop={() => {
						playback.stop();
						ctx.card.setStep(undefined);
					}}
				/>
			</div>
		);
	}

	const events = noteEventsOf(ctx, name);
	const bpm = ctx.card.bpm ?? events.tempo;

	return (
		<div className="tom-study-row">
			<PlayButton
				ctx={ctx}
				playing={playback.playing}
				label={t("studyPlayAt", Math.round(bpm))}
				onPlay={() => {
					playback.start((onEnd) => playScore(events, { bpm, onEnd }));
				}}
				onStop={playback.stop}
			/>
		</div>
	);
}

const STANDARD_TUNING = [40, 45, 50, 55, 59, 64];

function fretPosition(note: ScoreNote, stringCount: number): { readonly string: number; readonly fret: number } | null {
	if (note.string !== undefined && note.fret !== undefined && stringCount > 0) {
		return { string: note.string, fret: note.fret };
	}

	for (let index = STANDARD_TUNING.length - 1; index >= 0; index -= 1) {
		const fret = note.midi - (STANDARD_TUNING[index] ?? 0);

		if (fret >= 0 && fret <= 15) {
			return { string: index + 1, fret };
		}
	}

	return null;
}

function Fretboard({ events, ctx }: { readonly events: ScoreNoteEvents; readonly ctx: BlockContext }): JSX.Element {
	const strings = events.stringCount > 0 ? events.stringCount : 6;
	const positions = new Map<string, { string: number; fret: number }>();

	for (const event of events.events) {
		for (const note of event.notes) {
			const pos = fretPosition(note, events.stringCount);

			if (pos !== null) {
				positions.set(`${String(pos.string)}:${String(pos.fret)}`, pos);
			}
		}
	}

	const maxFret = Math.max(5, ...[...positions.values()].map((pos) => pos.fret + 1));
	const width = 40 + maxFret * 44;
	const height = 20 + (strings - 1) * 22 + 20;
	const yOf = (string: number): number => 20 + (strings - string) * 22;

	return (
		<svg
			className="tom-study-instrument"
			viewBox={`0 0 ${String(width)} ${String(height)}`}
			role="img"
			aria-label={ctx.translator.t("studyFretboardLabel", positions.size)}
			data-tom-fretboard="true"
		>
			{Array.from({ length: maxFret + 1 }, (_, fret) => (
				<line
					key={`f${String(fret)}`}
					x1={30 + fret * 44}
					x2={30 + fret * 44}
					y1={yOf(strings)}
					y2={yOf(1)}
					stroke={fret === 0 ? "var(--tom-ink-2)" : "var(--tom-line-2)"}
					strokeWidth={fret === 0 ? 3 : 1}
				/>
			))}
			{Array.from({ length: strings }, (_, index) => (
				<line
					key={`s${String(index)}`}
					x1={30}
					x2={30 + maxFret * 44}
					y1={yOf(index + 1)}
					y2={yOf(index + 1)}
					stroke="var(--tom-line-3)"
				/>
			))}
			{[...positions.values()].map((pos) => (
				<circle
					key={`${String(pos.string)}:${String(pos.fret)}`}
					cx={pos.fret === 0 ? 18 : 30 + pos.fret * 44 - 22}
					cy={yOf(pos.string)}
					r={8}
					fill={pos.fret === 0 ? "none" : "var(--tom-main)"}
					stroke="var(--tom-main)"
					strokeWidth={2}
					data-tom-fret={`${String(pos.string)}:${String(pos.fret)}`}
				/>
			))}
		</svg>
	);
}

function keyFill(marked: boolean, black: boolean): string {
	if (marked) {
		return "var(--tom-main)";
	}

	return black ? "var(--tom-ink)" : "var(--tom-surface)";
}

function Keyboard({ events, ctx }: { readonly events: ScoreNoteEvents; readonly ctx: BlockContext }): JSX.Element {
	const notes = new Set(events.events.flatMap((event) => event.notes.map((note) => note.midi)));
	const min = Math.min(60, ...notes);
	const max = Math.max(71, ...notes);
	const layout = buildPianoKeyboardLayout(min - (min % 12), max + (11 - (max % 12)), ctx.music);

	return (
		<svg
			className="tom-study-instrument"
			viewBox={`0 0 ${String(layout.width)} ${String(layout.height)}`}
			role="img"
			aria-label={ctx.translator.t("studyKeyboardLabel", notes.size)}
			data-tom-keyboard="true"
		>
			{[...layout.whiteKeys, ...layout.blackKeys].map((key) => (
				<rect
					key={key.midi}
					x={key.x}
					y={0}
					width={key.width}
					height={key.height}
					rx={3}
					fill={keyFill(notes.has(key.midi), key.isBlack)}
					stroke="var(--tom-line-3)"
					data-tom-key={notes.has(key.midi) ? key.midi : undefined}
				/>
			))}
		</svg>
	);
}

function InstrumentBlock({ ctx, block }: { readonly ctx: BlockContext; readonly block: RenderBlockData }): JSX.Element {
	const name = block.file;

	if (name === undefined || name.endsWith(".json")) {
		return <p className="tom-study-prov">{ctx.translator.t("studyInstrumentNoNotes")}</p>;
	}

	const events = noteEventsOf(ctx, name);

	return block.view === "keyboard" ? <Keyboard events={events} ctx={ctx} /> : <Fretboard events={events} ctx={ctx} />;
}

interface ProbePayload {
	readonly task: string;
	readonly responseKind: string;
	readonly choices?: readonly string[];
}

function choiceResult(index: number, chosen: number | undefined, correct: number | undefined): string | undefined {
	if (correct === undefined) {
		return undefined;
	}

	if (index === correct) {
		return "right";
	}

	return index === chosen ? "wrong" : undefined;
}

function Choices({
	ctx,
	question,
	options,
	disabled,
	chosen,
	correct,
	onChoose,
}: {
	readonly ctx: BlockContext;
	readonly question: string;
	readonly options: readonly string[];
	readonly disabled: boolean;
	readonly chosen: number | undefined;
	readonly correct: number | undefined;
	readonly onChoose: (index: number) => void;
}): JSX.Element {
	return (
		<fieldset className="tom-study-choices" disabled={disabled}>
			<legend>{question}</legend>
			{options.map((option, index) => {
				const result = choiceResult(index, chosen, correct);

				return (
					<label key={option} className="tom-study-choice" data-result={result}>
						<input
							type="radio"
							name={`check-${ctx.item.id}`}
							checked={chosen === index}
							onChange={() => {
								onChoose(index);
							}}
						/>
						<span>{option}</span>
					</label>
				);
			})}
		</fieldset>
	);
}

function ProbeCheck({ ctx, probe }: { readonly ctx: BlockContext; readonly probe: ProbePayload }): JSX.Element {
	const { t } = ctx.translator;
	const [chosen, setChosen] = useState<number>();
	const [result, setResult] = useState<{ readonly passed?: boolean; readonly answerIndex?: number }>();
	const [error, setError] = useState<string>();

	if (probe.responseKind !== "multiple-choice" || probe.choices === undefined) {
		return (
			<div className="tom-study-check" data-tom-check="open">
				<p className="tom-study-question">{probe.task}</p>
				<p className="tom-study-prov">{t("studyCheckOpen")}</p>
			</div>
		);
	}

	const choices = probe.choices;

	return (
		<div className="tom-study-check" data-tom-check="choice">
			<Choices
				ctx={ctx}
				question={probe.task}
				options={choices}
				disabled={result !== undefined}
				chosen={chosen}
				correct={result?.answerIndex}
				onChoose={(index) => {
					setChosen(index);
					setError(undefined);

					ctx.onAnswer({ response: choices[index] ?? "", choiceIndex: index }).then(
						setResult,
						(cause: unknown) => {
							setChosen(undefined);
							setError(cause instanceof Error ? cause.message : String(cause));
						},
					);
				}}
			/>
			{result !== undefined ? (
				<p className="tom-study-verdict" data-tom-check-result={result.passed === true ? "right" : "wrong"}>
					{result.passed === true ? t("studyCheckRight") : t("studyCheckWrong")}
				</p>
			) : null}
			{error !== undefined ? <p role="alert">{error}</p> : null}
		</div>
	);
}

function EarCheck({ ctx }: { readonly ctx: BlockContext }): JSX.Element {
	const { t } = ctx.translator;
	const prompt = ctx.card.earPrompt;
	const [chosen, setChosen] = useState<number>();
	const [error, setError] = useState<string>();

	if (prompt === undefined) {
		return <p className="tom-study-prov">{t("studyEarNoCheck")}</p>;
	}

	const correct = prompt.options.findIndex((option) => option.id === prompt.correctOptionId);

	return (
		<div className="tom-study-check" data-tom-check="ear">
			<Choices
				ctx={ctx}
				question={prompt.promptText}
				options={prompt.options.map((option) => option.label)}
				disabled={chosen !== undefined}
				chosen={chosen}
				correct={chosen === undefined ? undefined : correct}
				onChoose={(index) => {
					setChosen(index);
					setError(undefined);
					const option = prompt.options[index];

					ctx.onAnswer({ response: option?.label ?? "", passed: index === correct }).catch((cause: unknown) => {
						setError(cause instanceof Error ? cause.message : String(cause));
					});
				}}
			/>
			{chosen !== undefined ? (
				<div className="tom-study-row">
					<p className="tom-study-verdict" data-tom-check-result={chosen === correct ? "right" : "wrong"}>
						{chosen === correct ? t("studyCheckRight") : t("studyCheckWrong")}
					</p>
					<button type="button" className="tom-btn small" onClick={ctx.card.nextEarPrompt}>
						{t("studyCheckNext")}
					</button>
				</div>
			) : null}
			{error !== undefined ? <p role="alert">{error}</p> : null}
		</div>
	);
}

function CheckBlock({ ctx, block }: { readonly ctx: BlockContext; readonly block: RenderBlockData }): JSX.Element {
	if (ctx.item.kind === "ear") {
		return <EarCheck key={ctx.card.earPrompt?.id} ctx={ctx} />;
	}

	return <ProbeCheck ctx={ctx} probe={json(ctx.files, block.file) as ProbePayload} />;
}

function TempoLadder({ ctx, drill }: { readonly ctx: BlockContext; readonly drill: Drill }): JSX.Element | null {
	const { t } = ctx.translator;
	const rungs = ladderRungs(drill, ctx.cleanBpms);

	if (rungs.length === 0 || drill.tempoLadder === undefined) {
		return null;
	}

	const active = ctx.card.bpm ?? rungs.find((rung) => rung.state === "now")?.bpm;

	return (
		<div className="tom-study-ladder-wrap">
			<fieldset className="tom-study-ladder tom-study-fieldset">
				<legend className="tom-sr">{t("studyLadderLabel")}</legend>
				{rungs.map((rung) => (
					<button
						type="button"
						key={rung.bpm}
						className="tom-study-rung"
						data-state={rung.state}
						aria-pressed={active === rung.bpm}
						data-tom-rung={rung.bpm}
						onClick={() => {
							ctx.card.setBpm(rung.bpm);
						}}
					>
						<span className="tom-mono">{rung.bpm}</span>
						<span className="tom-study-prov">{t(`studyRung_${rung.state}`)}</span>
					</button>
				))}
			</fieldset>
			<p className="tom-study-prov">{t("studyLadderNote", drill.tempoLadder.repsPerStep)}</p>
			{ctx.onLogRun !== undefined && active !== undefined ? (
				<LadderLog ctx={ctx} bpm={active} reps={drill.tempoLadder.repsPerStep} />
			) : null}
		</div>
	);
}

function LadderLog({
	ctx,
	bpm,
	reps,
}: {
	readonly ctx: BlockContext;
	readonly bpm: number;
	readonly reps: number;
}): JSX.Element {
	const { t } = ctx.translator;
	const [minutes, setMinutes] = useState<string>("2");
	const [busy, setBusy] = useState<boolean>(false);
	const [note, setNote] = useState<string>();

	const log = (clean: boolean): void => {
		const durationMin = Number(minutes);

		if (ctx.onLogRun === undefined || !Number.isFinite(durationMin) || durationMin <= 0) {
			setNote(t("studyLogMinutesNeeded"));

			return;
		}

		setBusy(true);

		ctx.onLogRun({ bpm, clean, durationMin, reps }).then(
			({ proposed }) => {
				setBusy(false);
				setNote(proposed ? t("studyLogProposed") : t("studyLogged"));
			},
			(error: unknown) => {
				setBusy(false);
				setNote(error instanceof Error ? error.message : String(error));
			},
		);
	};

	return (
		<fieldset className="tom-study-log tom-study-fieldset" data-tom-ladder-log={bpm}>
			<legend>{t("studyLogTitle", bpm, reps)}</legend>
			<label className="tom-study-prov">
				{t("studyLogMinutes")}{" "}
				<input
					type="number"
					min={0.1}
					step={0.5}
					className="tom-input tom-study-minutes"
					value={minutes}
					onChange={(event) => {
						setMinutes(event.target.value);
					}}
				/>
			</label>
			<button
				type="button"
				className="tom-btn small"
				disabled={busy}
				data-tom-log-clean="true"
				onClick={() => {
					log(true);
				}}
			>
				{t("studyLogClean")}
			</button>
			<button
				type="button"
				className="tom-btn small quiet"
				disabled={busy}
				data-tom-log-missed="true"
				onClick={() => {
					log(false);
				}}
			>
				{t("studyLogMissed")}
			</button>
			{note !== undefined ? (
				<output className="tom-study-prov" data-tom-log-note="true">
					{note}
				</output>
			) : null}
		</fieldset>
	);
}

function KeyCycle({
	ctx,
	completed,
	originalKey,
	harmonicContext,
}: {
	readonly ctx: BlockContext;
	readonly completed: readonly string[];
	readonly originalKey?: string;
	readonly harmonicContext?: string;
}): JSX.Element {
	const { t } = ctx.translator;

	const cycle = useMemo(
		() =>
			generate12KeyCycle("circle-of-fifths", {
				...(originalKey !== undefined ? { startKey: originalKey } : {}),
				i18n: ctx.music,
			}),
		[ctx.music, originalKey],
	);

	const [picked, setPicked] = useState<string>();
	const summary = evaluateKeyCycle(cycle, completed, picked);

	const transposed =
		harmonicContext === undefined || originalKey === undefined
			? undefined
			: harmonicContext.replace(/[^\s|]+/gu, (symbol) =>
					transposeChordSymbol(symbol, originalKey, summary.activeKey, ctx.music),
				);

	return (
		<div className="tom-study-keys-wrap">
			<fieldset className="tom-study-keys tom-study-fieldset">
				<legend className="tom-sr">{t("studyKeyCycleLabel", summary.heldCount)}</legend>
				{summary.entries.map((entry) => (
					<button
						type="button"
						key={entry.key}
						className="tom-study-key"
						data-state={entry.status}
						aria-pressed={entry.key === summary.activeKey}
						onClick={() => {
							setPicked(entry.key);
						}}
					>
						{entry.label}
					</button>
				))}
			</fieldset>
			{transposed !== undefined ? (
				<p className="tom-mono tom-study-context" data-tom-key-context={summary.activeKey}>
					{transposed}
				</p>
			) : null}
		</div>
	);
}

function PracticeControlsBlock({
	ctx,
	block,
}: {
	readonly ctx: BlockContext;
	readonly block: RenderBlockData;
}): JSX.Element {
	const raw = json(ctx.files, block.file);
	const isMotif = ctx.item.kind === "vocabulary";
	const drill = isMotif ? undefined : parseDrill(raw);
	const motif: Motif | undefined = isMotif ? parseMotif(raw) : undefined;
	const controls = block.controls ?? [];

	return (
		<div className="tom-study-controls">
			{controls.includes("tempo-ladder") && drill !== undefined ? <TempoLadder ctx={ctx} drill={drill} /> : null}
			{controls.includes("key-cycle") ? (
				<KeyCycle
					ctx={ctx}
					completed={motif?.practicedKeys ?? drill?.completedKeys ?? []}
					{...(motif !== undefined
						? { originalKey: motif.originalKey, harmonicContext: motif.harmonicContext }
						: {})}
				/>
			) : null}
		</div>
	);
}

function VisualBlock({ ctx, block }: { readonly ctx: BlockContext; readonly block: RenderBlockData }): JSX.Element {
	const name = block.file ?? "";
	const html = ctx.files.get(name);

	if (html === undefined) {
		throw new BlockError(name);
	}

	return (
		<div className="tom-study-visual">
			<TomVisualHost
				bare
				title={block.title ?? ctx.item.title}
				html={html}
				visualId={name.replace(/\.html$/u, "")}
				entityKind="study"
				entityId={ctx.item.id}
				theme={ctx.theme}
				height={260}
				i18n={ctx.music}
			/>
		</div>
	);
}

function LinkBlock({
	ctx,
	block,
}: {
	readonly ctx: BlockContext;
	readonly block: RenderBlockData;
}): JSX.Element | null {
	const entity = block.entity;

	if (entity === undefined) {
		return null;
	}

	return (
		<button
			type="button"
			className="tom-study-link"
			data-tom-study-link={`${entity.collection}/${entity.id}`}
			onClick={() => {
				ctx.onOpenLink(entity);
			}}
		>
			<span>{block.title ?? entity.id}</span>
			<span className="tom-mono tom-study-prov">
				{entity.collection}/{entity.id}
			</span>
		</button>
	);
}

function TextBlock({ ctx, block }: { readonly ctx: BlockContext; readonly block: RenderBlockData }): JSX.Element {
	const source = block.file === undefined ? undefined : ctx.files.get(block.file);

	if (source === undefined) {
		throw new BlockError(block.file ?? "");
	}

	return <Markdown source={source} />;
}

const RENDERERS: Readonly<
	Record<
		RenderBlockData["type"],
		(props: { readonly ctx: BlockContext; readonly block: RenderBlockData }) => JSX.Element | null
	>
> = {
	score: ScoreBlock,
	"rhythm-grid": RhythmGridBlock,
	instrument: InstrumentBlock,
	audio: AudioBlock,
	check: CheckBlock,
	text: TextBlock,
	"practice-controls": PracticeControlsBlock,
	visual: VisualBlock,
	link: LinkBlock,
};

class BlockBoundary extends Component<
	{ readonly ctx: BlockContext; readonly block: RenderBlockData; readonly children: ReactNode },
	{ readonly error: unknown }
> {
	override state: { readonly error: unknown } = { error: null };

	static getDerivedStateFromError(error: unknown): { readonly error: unknown } {
		return { error };
	}

	override render(): ReactNode {
		const { error } = this.state;
		const { ctx, block, children } = this.props;

		if (error === null) {
			return children;
		}

		return (
			<p className="tom-study-prov" role="note" data-tom-block-error={block.type}>
				{ctx.translator.t("studyBlockUnreadable", block.file ?? block.type)}
				{error instanceof Error && !(error instanceof BlockError) ? ` (${error.message})` : ""}
			</p>
		);
	}
}

export function StudyBlock({
	ctx,
	block,
}: {
	readonly ctx: BlockContext;
	readonly block: RenderBlockData;
}): JSX.Element {
	const showTitle = block.title !== undefined && block.type !== "link" && block.title !== ctx.item.title;
	const Renderer = RENDERERS[block.type];

	return (
		<section className="tom-study-block" data-tom-block={block.type}>
			{showTitle ? <h4 className="tom-study-block-title">{block.title}</h4> : null}
			<BlockBoundary ctx={ctx} block={block}>
				<Renderer ctx={ctx} block={block} />
			</BlockBoundary>
		</section>
	);
}
