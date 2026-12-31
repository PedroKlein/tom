import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { type EntryRendererProps, entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { type JSX, useEffect, useMemo, useRef, useState } from "react";
import type { TomMusicI18nConfig } from "../../config/index.ts";
import type { MetricProvenance } from "../../domain/index.ts";
import type { MusicI18nPreferences } from "../../i18n/index.ts";
import { renderScoreSvg } from "../../notation/index.ts";
import {
	buildDefaultAlphaTexForChords,
	type ChordProgressionCardData,
	ChordProgressionEntry,
	type ChordProgressionEntryData,
	gradeLearnHarnessCheck,
	type LearnHarnessCheckCardData,
	LearnHarnessCheckEntry,
	type LearnHarnessCheckEntryData,
	type LearnHarnessGradeResult,
	type MixDiagnosticCardData,
	MixDiagnosticEntry,
	type MixDiagnosticEntryData,
} from "../../session/index.ts";
import { VisualSynth } from "../../visual-sdk/synth.ts";
import { createTomTranslator } from "../i18n.ts";
import "./music-session.css";

const DEFAULT_I18N: TomMusicI18nConfig = {
	locale: "en",
	noteConvention: "letter",
	chordConvention: "international",
	bilingualMode: { enabled: false },
};

function toMusicI18nPreferences(config: TomMusicI18nConfig): MusicI18nPreferences {
	let bilingualMode: MusicI18nPreferences["bilingualMode"] = "off";

	if (config.bilingualMode.enabled) {
		bilingualMode = config.locale.toLowerCase().startsWith("pt") ? "pt-BR-en" : "en-pt-BR";
	}

	return {
		noteNaming: config.noteConvention,
		chordStyle: config.chordConvention,
		bilingualMode,
	};
}

function provenanceLabel(provenance: MetricProvenance, t: (key: string) => string): string {
	if (provenance === "measured") {
		return t("mixTagMeasured");
	}

	if (provenance === "derived") {
		return t("mixTagDerived");
	}

	return t("mixTagEstimate");
}

export interface ChordProgressionCardProps {
	readonly data: ChordProgressionCardData;
	readonly i18n?: TomMusicI18nConfig;
	readonly theme?: "light" | "dark";
	readonly onPlayChord?: (symbol: string) => void;
}

export function ChordProgressionCard({
	data,
	i18n = DEFAULT_I18N,
	theme = "light",
	onPlayChord,
}: ChordProgressionCardProps): JSX.Element {
	const tr = useMemo(() => createTomTranslator(i18n), [i18n]);
	const synthRef = useRef<VisualSynth | null>(null);

	const [activeIdx, setActiveIdx] = useState<number>(() => {
		const preset = data.chords.findIndex((item) => item.active === true);

		return preset >= 0 ? preset : 0;
	});

	const [isPlaying, setIsPlaying] = useState<boolean>(false);
	const [playCount, setPlayCount] = useState<number>(0);

	useEffect(() => {
		const synth = new VisualSynth();
		synthRef.current = synth;

		return () => {
			synth.dispose();
			synthRef.current = null;
		};
	}, []);

	const renderedScore = useMemo(() => {
		const source = data.alphaTex ?? buildDefaultAlphaTexForChords(data.chords, data.tempoBpm ?? 92);

		try {
			return renderScoreSvg(source, "alphatex", {
				mode: "standard",
				layers: {
					standardStaff: true,
					tab: false,
					chordSymbols: true,
					romanNumerals: false,
					fingerings: false,
					lyrics: false,
				},
				width: 640,
				scale: 0.78,
				theme,
				i18n: toMusicI18nPreferences(i18n),
			});
		} catch {
			return null;
		}
	}, [data.alphaTex, data.chords, data.tempoBpm, theme, i18n]);

	const handlePlaySingle = async (idx: number): Promise<void> => {
		const item = data.chords[idx];

		if (item === undefined) {
			return;
		}

		setActiveIdx(idx);
		setPlayCount((prev) => prev + 1);
		onPlayChord?.(item.symbol);

		try {
			await synthRef.current?.playChord(item.symbol, { durationSec: 1.0, octave: 4 });
		} catch {
			// Fallback gracefully if a non-standard symbol cannot be synthesized.
		}
	};

	const handlePlayProgression = async (): Promise<void> => {
		if (data.chords.length === 0) {
			return;
		}

		setIsPlaying(true);
		setPlayCount((prev) => prev + 1);

		const stepSec = 60 / Math.max(40, data.tempoBpm ?? 92);

		try {
			await Promise.all(
				data.chords.map(async (item, idx) => {
					onPlayChord?.(item.symbol);

					await synthRef.current?.playChord(item.symbol, {
						durationSec: Math.min(1.4, stepSec * 1.4),
						octave: 4,
						strumSec: 0.025,
					});

					if (idx === 0) {
						setActiveIdx(0);
					}
				}),
			);
		} catch {
			// Web Audio may be restricted in headless mode.
		} finally {
			setIsPlaying(false);
		}
	};

	let playButtonLabel = tr.t("sessionPlay");

	if (isPlaying) {
		playButtonLabel = tr.t("sessionPlaying");
	} else if (data.speedPercent !== undefined) {
		playButtonLabel = tr.t("sessionPlayPercent", data.speedPercent);
	}

	return (
		<article
			className="tom-session-surface tom-s-card"
			data-tom-chord-card={data.id}
			data-tom-play-count={String(playCount)}
			data-tom-theme={theme}
		>
			<div className="tom-s-card-head">
				<div>
					<span>{data.title}</span>
					{data.subtitle !== undefined ? <div className="tom-s-card-meta">{data.subtitle}</div> : null}
				</div>

				<div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
					<button
						type="button"
						className="tom-s-btn"
						data-tom-chord-play="true"
						aria-pressed={isPlaying}
						onClick={() => void handlePlayProgression()}
					>
						{playButtonLabel}
					</button>
					{data.loopBars !== undefined ? (
						<span className="tom-s-hdr-key">
							{tr.t("sessionBarsRange", data.loopBars.startBar, data.loopBars.endBar)}
						</span>
					) : null}
				</div>
			</div>

			<div className="tom-s-chords-row" data-tom-chord-tiles="true">
				{data.chords.map((chordItem, idx) => {
					const formatted = tr.chord(chordItem.symbol);

					return (
						<button
							key={`${chordItem.symbol}-${String(idx)}`}
							type="button"
							className="tom-s-chord-tile"
							data-tom-chord-tile={String(idx)}
							data-tom-chord-symbol={formatted}
							data-active={idx === activeIdx ? "true" : "false"}
							onClick={() => void handlePlaySingle(idx)}
						>
							<strong>{formatted}</strong>
							{chordItem.fingering !== undefined ? <code>{chordItem.fingering}</code> : null}
							{chordItem.note !== undefined ? <span className="tom-s-chord-note">{chordItem.note}</span> : null}
						</button>
					);
				})}
			</div>

			{renderedScore !== null && renderedScore.chunks.length > 0 ? (
				<div className="tom-s-staff-box" data-tom-chord-staff="true">
					{renderedScore.chunks.map((chunk, idx) => (
						<div
							key={`${String(chunk.x)}-${String(chunk.y)}-${String(idx)}`}
							// biome-ignore lint/security/noDangerouslySetInnerHtml: alphaTab renders trusted local engraving SVG
							dangerouslySetInnerHTML={{ __html: chunk.svg }}
						/>
					))}
				</div>
			) : null}
		</article>
	);
}

export interface LearnHarnessCheckCardProps {
	readonly data: LearnHarnessCheckCardData;
	readonly i18n?: TomMusicI18nConfig;
	readonly theme?: "light" | "dark";
	readonly onMarkHeld?: (skillId: string | undefined, cardId: string) => void;
}

export function LearnHarnessCheckCard({
	data,
	i18n = DEFAULT_I18N,
	theme = "light",
	onMarkHeld,
}: LearnHarnessCheckCardProps): JSX.Element {
	const tr = useMemo(() => createTomTranslator(i18n), [i18n]);
	const synthRef = useRef<VisualSynth | null>(null);
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [grade, setGrade] = useState<LearnHarnessGradeResult | null>(null);
	const [held, setHeld] = useState<boolean>(data.heldByDefault === true);
	const [listenCount, setListenCount] = useState<number>(0);

	useEffect(() => {
		const synth = new VisualSynth();
		synthRef.current = synth;

		return () => {
			synth.dispose();
			synthRef.current = null;
		};
	}, []);

	const handleListen = async (): Promise<void> => {
		setListenCount((prev) => prev + 1);
		const chords = data.audioChords ?? ["Dm7", "A7", "Dm6"];

		try {
			await Promise.all(
				chords.map(async (symbol) => {
					await synthRef.current?.playChord(symbol, { durationSec: 0.9, octave: 4 });
				}),
			);
		} catch {
			// Web Audio may be restricted in headless mode.
		}
	};

	const handlePick = (optionId: string): void => {
		setSelectedId(optionId);
		setGrade(gradeLearnHarnessCheck(data, optionId));
	};

	const handleMarkHeld = (): void => {
		setHeld(true);
		onMarkHeld?.(data.skillId, data.id);
	};

	return (
		<article
			className="tom-session-surface tom-s-card"
			data-tom-check-card={data.id}
			data-tom-check-held={held ? "true" : "false"}
			data-tom-listen-count={String(listenCount)}
			data-tom-theme={theme}
		>
			<div className="tom-s-card-head">
				<span>{data.title}</span>
				<button
					type="button"
					className="tom-s-btn"
					data-tom-check-listen="true"
					onClick={() => void handleListen()}
				>
					{data.audioLabel ?? tr.t("sessionListen")}
				</button>
			</div>

			<div className="tom-s-check-prompt">{data.prompt}</div>

			<div className="tom-s-check-opts" data-tom-check-options="true">
				{data.options.map((opt) => {
					const isPicked = selectedId === opt.id;

					let resultAttr: "correct" | "wrong" | undefined;

					if (grade !== null && isPicked) {
						resultAttr = grade.correct ? "correct" : "wrong";
					}

					return (
						<button
							key={opt.id}
							type="button"
							className="tom-s-opt"
							data-tom-check-option={opt.id}
							data-picked={isPicked ? "true" : "false"}
							{...(resultAttr !== undefined ? { "data-result": resultAttr } : {})}
							onClick={() => {
								handlePick(opt.id);
							}}
						>
							{opt.label}
						</button>
					);
				})}
			</div>

			<div className="tom-s-check-foot">
				{grade !== null ? (
					<span
						className="tom-s-feedback"
						data-tom-check-feedback="true"
						data-correct={grade.correct ? "true" : "false"}
					>
						{grade.feedback}
					</span>
				) : (
					<span className="tom-s-feedback">{tr.t("sessionChooseOptionHint")}</span>
				)}

				{held ? (
					<span className="tom-s-held-badge" data-tom-held-badge="true">
						{tr.t("sessionMarkedHeld")}
					</span>
				) : (
					<button
						type="button"
						className="tom-s-btn main"
						data-tom-mark-held="true"
						disabled={grade?.canMarkHeld !== true}
						onClick={handleMarkHeld}
					>
						{tr.t("sessionMarkHeld")}
					</button>
				)}
			</div>
		</article>
	);
}

export interface MixDiagnosticCardProps {
	readonly data: MixDiagnosticCardData;
	readonly i18n?: TomMusicI18nConfig;
	readonly theme?: "light" | "dark";
}

export function MixDiagnosticCard({ data, i18n = DEFAULT_I18N, theme = "light" }: MixDiagnosticCardProps): JSX.Element {
	const tr = useMemo(() => createTomTranslator(i18n), [i18n]);

	return (
		<article className="tom-session-surface tom-s-card" data-tom-mix-card={data.id} data-tom-theme={theme}>
			<div className="tom-s-card-head">
				<div>
					<span>{data.title ?? tr.t("sessionMixDiagnosticTitle")}</span>
					<div className="tom-s-card-meta">
						<span>{data.bouncePath}</span>
						{data.referencePath !== undefined ? <span>{tr.t("sessionMixVsRef", data.referencePath)}</span> : null}
					</div>
				</div>
				<span className="tom-s-prov" data-provenance="measured">
					{tr.t("sessionMixMeasuredOnly")}
				</span>
			</div>

			<div className="tom-s-mix-grid">
				<div className="tom-s-mix-kpi" data-tom-mix-metric="integratedLufs">
					<div className="tom-s-mix-kpi-top">
						<span>{tr.t("mixIntegratedLufs")}</span>
						<span className="tom-s-prov" data-provenance={data.integratedLufs.provenance}>
							{provenanceLabel(data.integratedLufs.provenance, tr.t)}
						</span>
					</div>
					<div className="tom-s-mix-val">
						{data.integratedLufs.value.toFixed(1)} {data.integratedLufs.unit ?? "LUFS"}
					</div>
				</div>

				<div className="tom-s-mix-kpi" data-tom-mix-metric="truePeakDbtp">
					<div className="tom-s-mix-kpi-top">
						<span>{tr.t("mixTruePeak")}</span>
						<span className="tom-s-prov" data-provenance={data.truePeakDbtp.provenance}>
							{provenanceLabel(data.truePeakDbtp.provenance, tr.t)}
						</span>
					</div>
					<div className="tom-s-mix-val">
						{data.truePeakDbtp.value.toFixed(1)} {data.truePeakDbtp.unit ?? "dBTP"}
					</div>
				</div>

				<div className="tom-s-mix-kpi" data-tom-mix-metric="stereoCorrelation">
					<div className="tom-s-mix-kpi-top">
						<span>{tr.t("sessionMixStereoCorrelation")}</span>
						<span className="tom-s-prov" data-provenance={data.stereoCorrelation.provenance}>
							{provenanceLabel(data.stereoCorrelation.provenance, tr.t)}
						</span>
					</div>
					<div className="tom-s-mix-val">
						{data.stereoCorrelation.value >= 0 ? "+" : ""}
						{data.stereoCorrelation.value.toFixed(2)}
					</div>
				</div>
			</div>

			{data.topCallout !== undefined ? (
				<div className="tom-s-mix-callout" data-tom-mix-callout="true">
					<div>
						<strong>{data.topCallout.title}</strong>
						<div className="tom-s-card-meta">{data.topCallout.detail}</div>
					</div>
					<span className="tom-s-prov" data-provenance={data.topCallout.provenance}>
						{provenanceLabel(data.topCallout.provenance, tr.t)}
					</span>
				</div>
			) : null}
		</article>
	);
}

export function ChordProgressionEntryCard({ entry }: EntryRendererProps<ChordProgressionEntryData>): JSX.Element {
	return <ChordProgressionCard data={entry.data} />;
}

export function LearnHarnessCheckEntryCard({ entry }: EntryRendererProps<LearnHarnessCheckEntryData>): JSX.Element {
	return <LearnHarnessCheckCard data={entry.data} />;
}

export function MixDiagnosticEntryCard({ entry }: EntryRendererProps<MixDiagnosticEntryData>): JSX.Element {
	return <MixDiagnosticCard data={entry.data} />;
}

export function registerMusicEntryRenderers(self: FacetSelf): void {
	entryRenderer(self, ChordProgressionEntry, ChordProgressionEntryCard);
	entryRenderer(self, LearnHarnessCheckEntry, LearnHarnessCheckEntryCard);
	entryRenderer(self, MixDiagnosticEntry, MixDiagnosticEntryCard);
}
