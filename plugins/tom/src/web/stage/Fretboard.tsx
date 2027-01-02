import type { JSX } from "react";
import type { ScoreSyncPoint } from "../../domain/index.ts";
import { type ScoreNote, type ScoreNoteEvents, soundingAt } from "../../notation/index.ts";
import type { GuitarTuning } from "../../stages/index.ts";
import type { TomTranslator } from "../i18n.ts";

export type FretDotTone = "now" | "next" | "root" | "tone";

export interface FretDot {
	/** 1 is the highest string. */
	readonly string: number;
	/** The fret on the neck, counted from the nut. */
	readonly fret: number;
	readonly label: string;
	readonly tone: FretDotTone;
	readonly title?: string;
}

const LEFT_PAD = 42;
const FIRST_FRET_W = 54;
// Frets narrow up the neck as on a guitar (each is 2^(-1/12) of the one before), so 19 frets fit where 12 even ones did.
const SCALE = FIRST_FRET_W / (1 - 2 ** (-1 / 12));

function wireX(fret: number): number {
	return LEFT_PAD + SCALE * (1 - 2 ** (-fret / 12));
}

function fretMidX(fret: number): number {
	return (wireX(fret - 1) + wireX(fret)) / 2;
}

const TOP_PAD = 24;
const ROW_H = 22;
const INLAYS = [3, 5, 7, 9, 12, 15, 17, 19];

const DOT_FILL: Readonly<Record<FretDotTone, string>> = {
	now: "var(--tom-main)",
	root: "var(--tom-main)",
	tone: "var(--tom-ink)",
	next: "var(--tom-surface)",
};

export function FretboardNeck({
	tuning,
	capo,
	fretCount,
	dots,
	label,
}: {
	readonly tuning: GuitarTuning;
	readonly capo: number;
	readonly fretCount: number;
	readonly dots: readonly FretDot[];
	readonly label: string;
}): JSX.Element {
	const neckEnd = wireX(fretCount);
	const width = neckEnd + 18;
	const height = TOP_PAD + 6 * ROW_H + 14;
	const yOf = (string: number): number => TOP_PAD + (string - 1) * ROW_H + 3;
	const ordered = [...dots].sort((a, b) => Number(a.tone !== "next") - Number(b.tone !== "next"));

	return (
		<div className="tom-fretboard-svg-wrap">
			<svg
				viewBox={`0 0 ${String(width)} ${String(height)}`}
				width="100%"
				style={{ maxWidth: `${String(Math.ceil(width))}px` }}
				role="img"
				aria-label={label}
				data-tom-guitar-fretboard="true"
				data-tom-tuning={tuning.id}
				data-tom-capo={capo}
			>
				<rect
					x={LEFT_PAD}
					y={TOP_PAD - 8}
					width={neckEnd - LEFT_PAD}
					height={6 * ROW_H}
					rx="6"
					fill="var(--tom-sunken)"
					stroke="var(--tom-line-2)"
				/>

				{Array.from({ length: fretCount }, (_, idx) => {
					const fretNum = idx + 1;
					const x = wireX(fretNum);

					return (
						<g key={`fret-${String(fretNum)}`}>
							<line
								x1={x}
								y1={TOP_PAD - 8}
								x2={x}
								y2={TOP_PAD - 8 + 6 * ROW_H}
								stroke="var(--tom-line-2)"
								strokeWidth="1.2"
							/>
							<text
								x={fretMidX(fretNum)}
								y="12"
								textAnchor="middle"
								fontSize="10.5"
								fontFamily="var(--tom-font-mono)"
								fill="var(--tom-ink-3)"
							>
								{fretNum}
							</text>
							{INLAYS.includes(fretNum) ? (
								<circle
									cx={fretMidX(fretNum)}
									cy={TOP_PAD - 8 + 3 * ROW_H}
									r="4"
									fill="var(--tom-line-2)"
									opacity="0.55"
								/>
							) : null}
						</g>
					);
				})}

				<line
					x1={LEFT_PAD}
					y1={TOP_PAD - 8}
					x2={LEFT_PAD}
					y2={TOP_PAD - 8 + 6 * ROW_H}
					stroke="var(--tom-ink)"
					strokeWidth="3"
				/>
				{capo > 0 ? (
					<g data-tom-capo-bar="true">
						<rect
							x={wireX(capo) - 0.35 * (wireX(capo) - wireX(capo - 1)) - 5}
							y={TOP_PAD - 11}
							width="10"
							height={6 * ROW_H + 6}
							rx="4"
							fill="var(--tom-main)"
						/>
						<text
							x={wireX(capo) - 0.35 * (wireX(capo) - wireX(capo - 1))}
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

				{tuning.stringLabels.map((_, index) => {
					const string = 6 - index;
					const y = yOf(string);

					return (
						<g key={`string-${String(string)}`}>
							<text
								x="10"
								y={y + 4}
								textAnchor="middle"
								fontSize="11"
								fontWeight="600"
								fontFamily="var(--tom-font-mono)"
								fill="var(--tom-ink-2)"
							>
								{tuning.stringLabels[index]}
							</text>
							<line
								x1={LEFT_PAD}
								y1={y}
								x2={neckEnd}
								y2={y}
								stroke="var(--tom-line-3)"
								strokeWidth={string > 4 ? "1.8" : "1.1"}
							/>
						</g>
					);
				})}

				{ordered
					.filter((dot) => dot.fret <= fretCount)
					.map((dot) => {
						const y = yOf(dot.string);
						const open = dot.fret <= capo;
						const cx = open ? wireX(capo) - 12 : fretMidX(dot.fret);
						const w = open ? 20 : Math.min(28, Math.max(20, wireX(dot.fret) - wireX(dot.fret - 1) - 2));
						const next = dot.tone === "next";

						return (
							<g
								key={`${dot.tone}-${String(dot.string)}-${String(dot.fret)}`}
								data-tom-fret-dot={`${String(dot.string)}-${String(dot.fret)}`}
								data-tom-fret-tone={dot.tone}
								opacity={next ? 0.55 : 1}
							>
								{dot.title !== undefined ? <title>{dot.title}</title> : null}
								<rect
									x={cx - w / 2}
									y={y - 9}
									width={w}
									height="18"
									rx="9"
									fill={DOT_FILL[dot.tone]}
									stroke={next ? "var(--tom-ink-2)" : "none"}
									strokeWidth="1.5"
									strokeDasharray={next ? "3 2" : undefined}
								/>
								<text
									x={cx}
									y={y + 3.5}
									textAnchor="middle"
									fontSize="10"
									fontWeight="700"
									fill={next ? "var(--tom-ink-2)" : "var(--tom-on-main)"}
									fontFamily="var(--tom-font-mono)"
								>
									{dot.label}
								</text>
							</g>
						);
					})}
			</svg>
		</div>
	);
}

const MIN_FRETS = 12;
const MAX_FRETS = 19;

function dotsOf(notes: readonly ScoreNote[], capo: number, tone: FretDotTone): FretDot[] {
	return notes.flatMap((note) =>
		note.string === undefined || note.fret === undefined
			? []
			: [{ string: note.string, fret: note.fret + capo, label: String(note.fret + capo), tone }],
	);
}

function spoken(dots: readonly FretDot[], translator: TomTranslator): string {
	return dots.map((dot) => translator.t("fretboardString", dot.string, dot.fret)).join(", ");
}

export function fretCountFor(events: ScoreNoteEvents, capo: number): number {
	const highest = Math.max(0, ...events.events.flatMap((event) => event.notes.map((note) => (note.fret ?? 0) + capo)));

	return Math.min(MAX_FRETS, Math.max(MIN_FRETS, highest));
}

/** The score's notes on the neck at the playback clock: those sounding now, and the next ones faintly. */
export function LiveFretboard({
	events,
	timeSec,
	syncPoints,
	tuning,
	capo,
	fretCount,
	translator,
}: {
	readonly events: ScoreNoteEvents;
	readonly timeSec: number;
	readonly syncPoints?: readonly ScoreSyncPoint[] | undefined;
	readonly tuning: GuitarTuning;
	readonly capo: number;
	readonly fretCount: number;
	readonly translator: TomTranslator;
}): JSX.Element {
	const sounding = soundingAt(events, timeSec, syncPoints);
	const now = dotsOf(sounding.now, capo, "now");
	const next = dotsOf(sounding.next, capo, "next");

	return (
		<div data-tom-live-fretboard="true" data-tom-fretboard-bar={sounding.bar} data-tom-fretboard-beat={sounding.beat}>
			<FretboardNeck
				tuning={tuning}
				capo={capo}
				fretCount={fretCount}
				dots={[...next, ...now]}
				label={translator.t("fretboardLabel", spoken(now, translator), spoken(next, translator))}
			/>
		</div>
	);
}
