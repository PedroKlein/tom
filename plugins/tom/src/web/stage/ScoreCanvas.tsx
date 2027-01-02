import type { JSX, PointerEvent } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FormHarmonicAnalysis, ScoreFormat, ScoreSyncPoint, SongFocusClip } from "../../domain/index.ts";
import type { MusicI18nPreferences } from "../../i18n/index.ts";
import type {
	BarBeatTarget,
	BarBounds,
	BarLoopSelection,
	FocusBarRange,
	NotationLayers,
	NotationMode,
	ScoreTheme,
} from "../../notation/index.ts";
import {
	barBeatToTimeSec,
	barRangeToTimeRange,
	mergeNotationLayers,
	renderScoreSvg,
	timeSecToBarBeat,
} from "../../notation/index.ts";
import type { TomTranslator } from "../i18n.ts";
import "../theme/tokens.css";
import "./stage.css";

export interface ScoreCanvasProps {
	readonly source: string;
	readonly format: ScoreFormat;
	readonly translator: Pick<TomTranslator, "t">;
	readonly mode?: NotationMode;
	/** Open strings' MIDI pitches from the lowest: a pitch-only score gets a tab for them. */
	readonly tuning?: readonly number[];
	readonly initialLayers?: Partial<NotationLayers>;
	readonly layers?: NotationLayers;
	readonly onLayersChange?: (layers: NotationLayers) => void;
	readonly i18n?: MusicI18nPreferences;
	readonly analysis?: FormHarmonicAnalysis;
	readonly romanNumeralsByBar?: Readonly<Record<number, readonly string[]>>;
	readonly syncPoints?: readonly ScoreSyncPoint[];
	readonly currentTimeSec?: number;
	readonly loopRange?: FocusBarRange | null;
	readonly focusClip?: SongFocusClip | null;
	readonly sliceToFocus?: boolean;
	readonly speedRampSummary?: string;
	readonly theme?: ScoreTheme;
	readonly width?: number;
	readonly heading?: string;
	readonly compact?: boolean;
	readonly onBarJump?: (target: BarBeatTarget) => void;
	readonly onLoopSelect?: (selection: BarLoopSelection) => void;
}

type AnnotationLayer = "chordSymbols" | "romanNumerals" | "fingerings" | "lyrics";

const LAYER_CONTROLS: readonly (readonly [AnnotationLayer, string])[] = [
	["chordSymbols", "scoreLayerChords"],
	["romanNumerals", "scoreLayerRoman"],
	["fingerings", "scoreLayerFingerings"],
	["lyrics", "scoreLayerLyrics"],
];

type ScoreView = "staff" | "tab" | "both";

const VIEWS: readonly (readonly [ScoreView, string])[] = [
	["staff", "scoreViewStaff"],
	["tab", "scoreViewTab"],
	["both", "scoreViewBoth"],
];

function viewOf(layers: NotationLayers): ScoreView {
	if (layers.standardStaff && layers.tab) {
		return "both";
	}

	return layers.tab ? "tab" : "staff";
}

const NO_SYNC_POINTS: readonly ScoreSyncPoint[] = [];

interface DragState {
	readonly anchorBar: number;
	readonly anchorBeat: number;
	readonly currentBar: number;
}

function SvgChunk({
	x,
	y,
	width,
	height,
	svg,
}: {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
	readonly svg: string;
}): JSX.Element {
	const hostRef = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		const host = hostRef.current;
		if (host === null) {
			return;
		}

		const parser = new DOMParser();
		const parsed = parser.parseFromString(svg, "image/svg+xml");
		host.replaceChildren(document.importNode(parsed.documentElement, true));
	}, [svg]);

	return (
		<div
			ref={hostRef}
			className="tom-score-chunk"
			style={{
				left: `${String(x)}px`,
				top: `${String(y)}px`,
				width: `${String(width)}px`,
				height: `${String(height)}px`,
			}}
		/>
	);
}

export function ScoreCanvas({
	source,
	format,
	translator,
	mode = "standard",
	tuning,
	initialLayers,
	layers: controlledLayers,
	onLayersChange,
	i18n,
	analysis,
	romanNumeralsByBar,
	syncPoints = NO_SYNC_POINTS,
	currentTimeSec,
	loopRange = null,
	focusClip = null,
	sliceToFocus = false,
	speedRampSummary,
	theme = "light",
	width = 760,
	heading,
	compact = false,
	onBarJump,
	onLoopSelect,
}: ScoreCanvasProps): JSX.Element {
	const [internalLayers, setInternalLayers] = useState<NotationLayers>(() => mergeNotationLayers(mode, initialLayers));

	const [dragState, setDragState] = useState<DragState | null>(null);
	const dragRef = useRef<DragState | null>(null);
	const activeLayers = controlledLayers ?? internalLayers;

	const activeFocusRange: FocusBarRange | null = useMemo(() => {
		if (focusClip !== null) {
			return { startBar: focusClip.startBar, endBar: focusClip.endBar };
		}

		return loopRange;
	}, [focusClip, loopRange]);

	const rendered = useMemo(
		() =>
			renderScoreSvg(source, format, {
				mode,
				layers: activeLayers,
				...(i18n !== undefined ? { i18n } : {}),
				...(analysis !== undefined ? { analysis } : {}),
				...(romanNumeralsByBar !== undefined ? { romanNumeralsByBar } : {}),
				...(activeFocusRange !== null ? { focusRange: activeFocusRange } : {}),
				sliceToFocus,
				width,
				theme,
				syncPoints,
				...(tuning !== undefined ? { tuning } : {}),
			}),
		[
			tuning,
			source,
			format,
			mode,
			activeLayers,
			i18n,
			analysis,
			romanNumeralsByBar,
			activeFocusRange,
			sliceToFocus,
			width,
			theme,
			syncPoints,
		],
	);

	const playhead = useMemo(() => {
		if (currentTimeSec === undefined) {
			return null;
		}

		return timeSecToBarBeat(
			currentTimeSec,
			syncPoints,
			rendered.summary.tempo,
			rendered.summary.barCount,
			rendered.summary.beatsPerBar,
		);
	}, [currentTimeSec, syncPoints, rendered.summary.tempo, rendered.summary.barCount, rendered.summary.beatsPerBar]);

	const playheadCoords = useMemo(() => {
		if (playhead === null) {
			return null;
		}

		const barBound = rendered.barBounds.find((item) => item.barNumber === playhead.bar);
		if (barBound === undefined) {
			return null;
		}

		return {
			x: barBound.x + barBound.width * playhead.progressInBar,
			y: barBound.y,
			height: barBound.height,
		};
	}, [playhead, rendered.barBounds]);

	const applyLayers = (next: NotationLayers): void => {
		if (controlledLayers === undefined) {
			setInternalLayers(next);
		}

		onLayersChange?.(next);
	};

	const handleToggleLayer = (key: AnnotationLayer): void => {
		applyLayers({ ...activeLayers, [key]: !activeLayers[key] });
	};

	const handleView = (view: ScoreView): void => {
		applyLayers({ ...activeLayers, standardStaff: view !== "tab", tab: view !== "staff" });
	};

	const layerHasData: Readonly<Record<AnnotationLayer, boolean>> = {
		chordSymbols: rendered.summary.bars.some((bar) => bar.chords.length > 0),
		romanNumerals: rendered.summary.bars.some((bar) => bar.romanNumerals.length > 0),
		fingerings: rendered.summary.bars.some((bar) => bar.fingerings.length > 0),
		lyrics: rendered.summary.bars.some((bar) => bar.lyrics.length > 0),
	};

	const currentView = rendered.tabAvailable ? viewOf(activeLayers) : "staff";

	const resolveBeatForPointer = (bar: BarBounds, event: PointerEvent<HTMLButtonElement>): number => {
		if (bar.beats.length === 0) {
			return 1;
		}

		const rect = event.currentTarget.getBoundingClientRect();
		const localX = bar.x + (event.clientX - rect.left);

		for (const beat of bar.beats) {
			if (localX >= beat.x && localX <= beat.x + beat.width) {
				return beat.beatNumber;
			}
		}

		return 1;
	};

	const handleBarPointerDown = (bar: BarBounds, event: PointerEvent<HTMLButtonElement>): void => {
		const beatNumber = resolveBeatForPointer(bar, event);
		const next: DragState = { anchorBar: bar.barNumber, anchorBeat: beatNumber, currentBar: bar.barNumber };
		dragRef.current = next;
		setDragState(next);
	};

	const handleBarPointerEnter = (bar: BarBounds): void => {
		const current = dragRef.current;
		if (current === null) {
			return;
		}

		if (current.currentBar !== bar.barNumber) {
			const next: DragState = { ...current, currentBar: bar.barNumber };
			dragRef.current = next;
			setDragState(next);
		}
	};

	const finishInteraction = (endBarOverride?: number): void => {
		const current = dragRef.current;
		if (current === null) {
			return;
		}

		const finalBar = endBarOverride ?? current.currentBar;
		const { anchorBar, anchorBeat } = current;
		dragRef.current = null;
		setDragState(null);

		if (finalBar !== anchorBar) {
			const startBar = Math.min(anchorBar, finalBar);
			const endBar = Math.max(anchorBar, finalBar);

			const { startSec, endSec } = barRangeToTimeRange(
				startBar,
				endBar,
				syncPoints,
				rendered.summary.tempo,
				rendered.summary.beatsPerBar,
			);

			onLoopSelect?.({ startBar, endBar, startSec, endSec });

			return;
		}

		const timeSec = barBeatToTimeSec(
			anchorBar,
			anchorBeat,
			syncPoints,
			rendered.summary.tempo,
			rendered.summary.beatsPerBar,
		);

		onBarJump?.({ bar: anchorBar, beat: anchorBeat, timeSec });
	};

	const visibleAnnotations = useMemo(
		() =>
			rendered.summary.bars.filter(
				(bar) => bar.barNumber >= rendered.visibleStartBar && bar.barNumber <= rendered.visibleEndBar,
			),
		[rendered.summary.bars, rendered.visibleStartBar, rendered.visibleEndBar],
	);

	const showHarmonyStrip =
		(activeLayers.chordSymbols || activeLayers.romanNumerals) &&
		visibleAnnotations.some((bar) => bar.chords.length > 0 || bar.romanNumerals.length > 0);

	const dragLow = dragState !== null ? Math.min(dragState.anchorBar, dragState.currentBar) : null;
	const dragHigh = dragState !== null ? Math.max(dragState.anchorBar, dragState.currentBar) : null;

	return (
		<section
			className="tom-score-panel"
			data-tom-score-canvas="true"
			data-tom-score-format={format}
			data-tom-score-mode={mode}
			data-tom-score-shows={currentView}
			data-compact={compact ? "true" : undefined}
			onPointerUp={() => {
				finishInteraction();
			}}
		>
			{compact ? null : (
				<div className="tom-score-head">
					<div className="tom-score-title">
						<strong>{heading ?? translator.t("scoreTitle")}</strong>
						<span>{translator.t("scoreHint")}</span>
					</div>

					<div className="tom-layer-bar" data-tom-layer-toolbar="true">
						{rendered.tabAvailable ? (
							<fieldset className="tom-segment tom-score-views" data-tom-score-views="true">
								<legend className="tom-sr">{translator.t("scoreViewLabel")}</legend>
								{VIEWS.map(([view, label]) => (
									<button
										key={view}
										type="button"
										data-tom-score-view={view}
										aria-pressed={currentView === view}
										onClick={() => {
											handleView(view);
										}}
									>
										{translator.t(label)}
									</button>
								))}
							</fieldset>
						) : null}
						{LAYER_CONTROLS.filter(([key]) => layerHasData[key]).map(([key, label]) => (
							<button
								key={key}
								type="button"
								className="tom-layer-btn"
								data-tom-layer-toggle={key}
								aria-pressed={activeLayers[key]}
								onClick={() => {
									handleToggleLayer(key);
								}}
							>
								{translator.t(label)}
							</button>
						))}
					</div>
				</div>
			)}

			{activeFocusRange !== null ? (
				<div className="tom-focus-bracket" data-tom-focus-bracket="true">
					<span>
						Focus Loop{focusClip !== null ? ` · ${focusClip.label}` : ""} · Bars {activeFocusRange.startBar}–
						{activeFocusRange.endBar}
					</span>
					{speedRampSummary !== undefined && speedRampSummary !== "" ? <span>{speedRampSummary}</span> : null}
				</div>
			) : null}

			<div className="tom-score-viewport">
				<div
					className="tom-score-stage"
					data-tom-score-svg-host="true"
					style={{
						width: `${String(Math.max(rendered.totalWidth, width))}px`,
						height: `${String(Math.max(rendered.totalHeight, 120))}px`,
					}}
				>
					{rendered.chunks.map((chunk, idx) => (
						<SvgChunk
							key={`${String(chunk.x)}-${String(chunk.y)}-${String(idx)}`}
							x={chunk.x}
							y={chunk.y}
							width={chunk.width}
							height={chunk.height}
							svg={chunk.svg}
						/>
					))}

					<div className="tom-score-overlay">
						{rendered.barBounds.map((bar) => {
							const inLoop =
								activeFocusRange !== null &&
								bar.barNumber >= activeFocusRange.startBar &&
								bar.barNumber <= activeFocusRange.endBar;

							const isActive = playhead?.bar === bar.barNumber;

							const isDragging =
								dragLow !== null && dragHigh !== null && bar.barNumber >= dragLow && bar.barNumber <= dragHigh;

							return (
								<button
									key={bar.barNumber}
									type="button"
									className="tom-bar-hit"
									aria-label={`Bar ${String(bar.barNumber)}`}
									data-tom-bar={bar.barNumber}
									data-in-loop={inLoop ? "true" : "false"}
									data-active={isActive ? "true" : "false"}
									data-dragging={isDragging ? "true" : "false"}
									style={{
										left: `${String(bar.x)}px`,
										top: `${String(bar.y)}px`,
										width: `${String(bar.width)}px`,
										height: `${String(bar.height)}px`,
									}}
									onPointerDown={(event) => {
										handleBarPointerDown(bar, event);
									}}
									onPointerEnter={() => {
										handleBarPointerEnter(bar);
									}}
									onPointerUp={(event) => {
										event.stopPropagation();
										finishInteraction(bar.barNumber);
									}}
									onKeyDown={(event) => {
										if (event.key === "Enter" || event.key === " ") {
											event.preventDefault();

											const timeSec = barBeatToTimeSec(
												bar.barNumber,
												1,
												syncPoints,
												rendered.summary.tempo,
												rendered.summary.beatsPerBar,
											);

											onBarJump?.({ bar: bar.barNumber, beat: 1, timeSec });
										}
									}}
								/>
							);
						})}

						{playheadCoords !== null ? (
							<div
								className="tom-playhead"
								data-tom-playhead="true"
								style={{
									left: `${String(playheadCoords.x)}px`,
									top: `${String(playheadCoords.y)}px`,
									height: `${String(playheadCoords.height)}px`,
								}}
							/>
						) : null}
					</div>
				</div>
			</div>

			{showHarmonyStrip ? (
				<div className="tom-harmony-strip" data-tom-harmony-overlay="true">
					{visibleAnnotations.map((bar) => {
						const hasChords = activeLayers.chordSymbols && bar.chords.length > 0;
						const hasRoman = activeLayers.romanNumerals && bar.romanNumerals.length > 0;

						if (!hasChords && !hasRoman) {
							return null;
						}

						return (
							<span
								key={bar.barNumber}
								className="tom-harmony-cell"
								data-tom-harmony-bar={bar.barNumber}
								data-active={playhead?.bar === bar.barNumber ? "true" : "false"}
							>
								<span className="tom-harmony-bar">B{bar.barNumber}</span>
								{hasChords ? (
									<span className="tom-harmony-chord" data-tom-chord-symbol="true">
										{bar.chords.join(" · ")}
									</span>
								) : null}
								{hasRoman ? (
									<span className="tom-harmony-roman" data-tom-roman-numeral="true">
										{bar.romanNumerals.join(" · ")}
									</span>
								) : null}
							</span>
						);
					})}
				</div>
			) : null}
		</section>
	);
}
