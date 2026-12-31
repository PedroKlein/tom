import { type JSX, type SyntheticEvent, useMemo, useState } from "react";
import type { StudioSnapshot } from "../../../contract.ts";
import type { MetricProvenance, MixReport, MixReportCallout, SpectrumBandMetric } from "../../domain/index.ts";
import type { TomTranslator } from "../i18n.ts";
import type { StudioActions } from "../types.ts";

export interface MixLabViewProps {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
}

const CHART_WIDTH = 620;
const CHART_HEIGHT = 230;
const PAD_LEFT = 44;
const PAD_RIGHT = 16;
const PAD_TOP = 16;
const PAD_BOTTOM = 30;
const PLOT_W = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
const PLOT_H = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;
const MIN_FREQ_HZ = 20;
const MAX_FREQ_HZ = 20000;

const X_TICKS: readonly { readonly hz: number; readonly label: string }[] = [
	{ hz: 31.5, label: "31" },
	{ hz: 63, label: "63" },
	{ hz: 125, label: "125" },
	{ hz: 250, label: "250" },
	{ hz: 500, label: "500" },
	{ hz: 1000, label: "1k" },
	{ hz: 2000, label: "2k" },
	{ hz: 4000, label: "4k" },
	{ hz: 8000, label: "8k" },
	{ hz: 16000, label: "16k" },
];

function fileLabel(filePath: string): string {
	const parts = filePath.split(/[/\\]/u);

	return parts[parts.length - 1] ?? filePath;
}

function formatFreq(hz: number): string {
	return hz >= 1000 ? `${String(Math.round((hz / 1000) * 10) / 10)} kHz` : `${String(hz)} Hz`;
}

function formatSigned(value: number, decimals = 1): string {
	const fixed = value.toFixed(decimals);

	return value >= 0 ? `+${fixed}` : fixed;
}

function freqToX(hz: number): number {
	const clamped = Math.max(MIN_FREQ_HZ, Math.min(MAX_FREQ_HZ, hz));
	const ratio = (Math.log10(clamped) - Math.log10(MIN_FREQ_HZ)) / (Math.log10(MAX_FREQ_HZ) - Math.log10(MIN_FREQ_HZ));

	return PAD_LEFT + ratio * PLOT_W;
}

const PROVENANCE_CLASS: Readonly<Record<MetricProvenance, string>> = {
	measured: "tom-mx-tag tom-mx-tag-m",
	derived: "tom-mx-tag tom-mx-tag-d",
	estimate: "tom-mx-tag tom-mx-tag-e",
};

const PROVENANCE_KEY: Readonly<Record<MetricProvenance, string>> = {
	measured: "mixTagMeasured",
	derived: "mixTagDerived",
	estimate: "mixTagEstimate",
};

function ProvenancePill({
	provenance,
	translator,
}: {
	readonly provenance: MetricProvenance;
	readonly translator: TomTranslator;
}): JSX.Element {
	return (
		<span className={PROVENANCE_CLASS[provenance]} data-tom-provenance={provenance}>
			{translator.t(PROVENANCE_KEY[provenance])}
		</span>
	);
}

function mapDbToY(db: number, bounds: { readonly minDb: number; readonly maxDb: number }): number {
	const clamped = Math.max(bounds.minDb, Math.min(bounds.maxDb, db));
	const ratio = (clamped - bounds.minDb) / (bounds.maxDb - bounds.minDb);

	return PAD_TOP + (1 - ratio) * PLOT_H;
}

function formatDcOffsetValue(report: MixReport): string {
	if (report.metrics.dcOffsetDbfs !== undefined) {
		return `${report.metrics.dcOffsetDbfs.value.toFixed(1)} dBFS`;
	}

	if (report.metrics.dcOffsetDetected?.value === true) {
		return "Detected";
	}

	return "-120.0 dBFS";
}

function deriveCalloutsFromReport(report: MixReport, showReference: boolean): readonly MixReportCallout[] {
	const explicit = report.metrics.callouts;

	if (explicit !== undefined && explicit.length > 0) {
		if (showReference) {
			return explicit;
		}

		return explicit.filter((c) => c.kind === "clipping" || c.kind === "dc-offset" || c.kind === "mono-compatibility");
	}

	const derived: MixReportCallout[] = [];

	for (const band of report.metrics.spectrumBands) {
		if (band.kind === "neutral") {
			continue;
		}

		const delta = showReference ? band.deltaDb : undefined;

		derived.push({
			id: `band-${String(band.frequencyHz)}-${band.kind}`,
			kind: band.kind === "resonance" ? "resonance" : "dip",
			frequencyHz: band.frequencyHz,
			title: `${formatFreq(band.frequencyHz)} · ${band.kind}`,
			detail: `${band.levelDb.toFixed(1)} dB`,
			...(delta !== undefined ? { deltaDb: delta } : {}),
			severity: "warn",
			provenance: "derived",
		});
	}

	if (report.metrics.clippingDetected.value) {
		derived.push({
			id: "integrity-clipping",
			kind: "clipping",
			title: "Digital clipping",
			detail: `${String(report.metrics.clippingSampleCount?.value ?? 1)} samples >= 0 dBFS`,
			severity: "bad",
			provenance: report.metrics.clippingDetected.provenance,
		});
	}

	if (report.metrics.dcOffsetDetected?.value === true) {
		derived.push({
			id: "integrity-dc",
			kind: "dc-offset",
			title: "DC Offset",
			detail: `${String(report.metrics.dcOffsetDbfs?.value ?? -40)} dBFS`,
			severity: "warn",
			provenance: report.metrics.dcOffsetDetected.provenance,
		});
	}

	if (
		report.metrics.monoCompatibilityWarning?.value === true ||
		(report.metrics.stereoCorrelation !== undefined && report.metrics.stereoCorrelation.value < 0)
	) {
		derived.push({
			id: "integrity-mono",
			kind: "mono-compatibility",
			title: "Mono-compatibility",
			detail: `Corr ${String(report.metrics.stereoCorrelation?.value ?? -1)}`,
			severity: "bad",
			provenance: "derived",
		});
	}

	return derived;
}

export function MixLabView({ snapshot, actions, translator }: MixLabViewProps): JSX.Element {
	const { t } = translator;
	const reports = snapshot.mixReports;

	const [selectedReportId, setSelectedReportId] = useState<string>(reports[0]?.id ?? "");
	const [refEnabled, setRefEnabled] = useState<boolean>(true);
	const [abFocus, setAbFocus] = useState<"bounce" | "reference">("bounce");
	const [selectedBandHz, setSelectedBandHz] = useState<number | null>(null);
	const [showAnalyzeForm, setShowAnalyzeForm] = useState<boolean>(reports.length === 0);
	const [bouncePathInput, setBouncePathInput] = useState<string>("");
	const [refPathInput, setRefPathInput] = useState<string>("");
	const [analyzing, setAnalyzing] = useState<boolean>(false);
	const [analyzeError, setAnalyzeError] = useState<string | null>(null);
	const [launchedStudyId, setLaunchedStudyId] = useState<string | null>(null);

	const activeReport = useMemo<MixReport | undefined>(() => {
		if (reports.length === 0) {
			return undefined;
		}

		return reports.find((item) => item.id === selectedReportId) ?? reports[0];
	}, [reports, selectedReportId]);

	const hasReferenceData = useMemo(() => {
		if (activeReport === undefined) {
			return false;
		}

		return (
			activeReport.referencePath !== undefined ||
			activeReport.metrics.spectrumBands.some((band) => band.referenceLevelDb !== undefined)
		);
	}, [activeReport]);

	const showReferenceOverlay = hasReferenceData && refEnabled;

	const callouts = useMemo(
		() => (activeReport !== undefined ? deriveCalloutsFromReport(activeReport, showReferenceOverlay) : []),
		[activeReport, showReferenceOverlay],
	);

	const activeBand = useMemo<SpectrumBandMetric | undefined>(() => {
		if (activeReport === undefined) {
			return undefined;
		}

		if (selectedBandHz !== null) {
			return activeReport.metrics.spectrumBands.find((b) => b.frequencyHz === selectedBandHz);
		}

		return (
			activeReport.metrics.spectrumBands.find((b) => b.kind !== "neutral") ??
			activeReport.metrics.spectrumBands.find((b) => b.frequencyHz === 1000) ??
			activeReport.metrics.spectrumBands[0]
		);
	}, [activeReport, selectedBandHz]);

	const chartBounds = useMemo(() => {
		if (activeReport === undefined || activeReport.metrics.spectrumBands.length === 0) {
			return { minDb: -90, maxDb: 0 };
		}

		const values: number[] = [];

		for (const band of activeReport.metrics.spectrumBands) {
			if (band.levelDb > -115) {
				values.push(band.levelDb);
			}

			if (showReferenceOverlay && band.referenceLevelDb !== undefined && band.referenceLevelDb > -115) {
				values.push(band.referenceLevelDb);
			}
		}

		if (values.length === 0) {
			return { minDb: -90, maxDb: 0 };
		}

		const rawMin = Math.min(...values);
		const rawMax = Math.max(...values);
		const minDb = Math.floor((rawMin - 6) / 10) * 10;
		const maxDb = Math.ceil((rawMax + 6) / 10) * 10;

		return { minDb, maxDb: Math.max(minDb + 20, maxDb) };
	}, [activeReport, showReferenceOverlay]);

	const yTicks = useMemo(() => {
		const steps = 4;
		const result: number[] = [];

		for (let i = 0; i <= steps; i += 1) {
			result.push(Math.round(chartBounds.minDb + ((chartBounds.maxDb - chartBounds.minDb) * i) / steps));
		}

		return result;
	}, [chartBounds]);

	const handleAnalyzeSubmit = async (event: SyntheticEvent<HTMLFormElement>): Promise<void> => {
		event.preventDefault();

		if (bouncePathInput.trim().length === 0) {
			return;
		}

		setAnalyzing(true);
		setAnalyzeError(null);

		try {
			const nextSnapshot = await actions.analyzeMixBounce({
				bouncePath: bouncePathInput.trim(),
				...(refPathInput.trim().length > 0 ? { referencePath: refPathInput.trim() } : {}),
			});

			const newest = nextSnapshot.mixReports[nextSnapshot.mixReports.length - 1];

			if (newest !== undefined) {
				setSelectedReportId(newest.id);
			}

			setShowAnalyzeForm(false);
		} catch (error) {
			setAnalyzeError(error instanceof Error ? error.message : String(error));
		} finally {
			setAnalyzing(false);
		}
	};

	const handleLaunchMixingStudy = async (): Promise<void> => {
		if (activeReport === undefined) {
			return;
		}

		const studyId = activeReport.linkedStudyId ?? `mix-study-${activeReport.id}`;
		await actions.linkMixStudy({ reportId: activeReport.id, studyId });
		setLaunchedStudyId(studyId);
	};

	const bouncePolyline = useMemo(() => {
		if (activeReport === undefined) {
			return "";
		}

		return activeReport.metrics.spectrumBands
			.map((band) => `${freqToX(band.frequencyHz).toFixed(1)},${mapDbToY(band.levelDb, chartBounds).toFixed(1)}`)
			.join(" ");
	}, [activeReport, chartBounds]);

	const referencePolyline = useMemo(() => {
		if (activeReport === undefined || !showReferenceOverlay) {
			return "";
		}

		return activeReport.metrics.spectrumBands
			.filter((band) => band.referenceLevelDb !== undefined)
			.map(
				(band) =>
					`${freqToX(band.frequencyHz).toFixed(1)},${mapDbToY(band.referenceLevelDb ?? chartBounds.minDb, chartBounds).toFixed(1)}`,
			)
			.join(" ");
	}, [activeReport, showReferenceOverlay, chartBounds]);

	const hasIntegrityIssue =
		activeReport !== undefined &&
		(activeReport.metrics.clippingDetected.value ||
			activeReport.metrics.dcOffsetDetected?.value === true ||
			activeReport.metrics.monoCompatibilityWarning?.value === true ||
			(activeReport.metrics.stereoCorrelation !== undefined && activeReport.metrics.stereoCorrelation.value < 0));

	const activeStudyId = launchedStudyId ?? activeReport?.linkedStudyId ?? null;

	return (
		<div className="tom-mx-body" data-tom-view="mix-lab">
			<div className="tom-mx-header" data-name="Mix Lab top bar">
				<div className="tom-tools">
					<strong className="tom-display" style={{ fontSize: "19px" }}>
						{t("mixLabTitle")}
					</strong>
					<span className="tom-tag">{t("mixMeasuredOnlyTag")}</span>
				</div>
				<div className="tom-tools">
					{snapshot.config.modules.compositions ? (
						<button
							type="button"
							className="tom-btn small"
							onClick={() => {
								actions.navigate("compositions");
							}}
						>
							{t("mixBackToCompositions")}
						</button>
					) : null}
					<button
						type="button"
						className="tom-btn small"
						data-tom-mix-toggle-analyze="true"
						onClick={() => {
							setShowAnalyzeForm((prev) => !prev);
						}}
					>
						{t("mixDropBounce")}
					</button>
					<button
						type="button"
						className="tom-btn main small"
						data-tom-launch-mixing-study="true"
						disabled={activeReport === undefined}
						onClick={() => {
							void handleLaunchMixingStudy();
						}}
					>
						{t("mixLaunchStudy")}
					</button>
				</div>
			</div>

			{activeStudyId !== null ? (
				<output className="tom-notice" data-tom-mix-study-launched="true">
					<strong>{t("mixStudyLaunched", activeStudyId)}</strong>
				</output>
			) : null}

			{showAnalyzeForm ? (
				<form className="tom-box" data-tom-mix-analyze-form="true" onSubmit={(e) => void handleAnalyzeSubmit(e)}>
					<div className="tom-box-head">
						<span>{t("mixDropBounce")}</span>
						<span className="tom-muted">{t("mixMeasuredOnlyNotice")}</span>
					</div>
					<div className="tom-box-body">
						<div className="tom-grid-2">
							<label style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
								<span className="tom-muted">{t("mixBounceLabel")}</span>
								<input
									type="text"
									className="tom-input tom-mono"
									data-tom-mix-bounce-input="true"
									placeholder={t("mixBouncePathPlaceholder")}
									value={bouncePathInput}
									onChange={(e) => {
										setBouncePathInput(e.target.value);
									}}
									required
								/>
							</label>
							<label style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
								<span className="tom-muted">{t("mixReferenceTrack")}</span>
								<input
									type="text"
									className="tom-input tom-mono"
									data-tom-mix-ref-input="true"
									placeholder={t("mixRefPathPlaceholder")}
									value={refPathInput}
									onChange={(e) => {
										setRefPathInput(e.target.value);
									}}
								/>
							</label>
						</div>
						{analyzeError !== null ? (
							<div role="alert" style={{ color: "var(--tom-bad-text)", fontSize: "var(--tom-text-xs)" }}>
								{analyzeError}
							</div>
						) : null}
						<div className="tom-tools">
							<button type="submit" className="tom-btn main small" disabled={analyzing}>
								{analyzing ? t("mixAnalyzing") : t("mixAnalyzeNow")}
							</button>
						</div>
					</div>
				</form>
			) : null}

			{activeReport === undefined ? (
				<div className="tom-box" data-tom-mix-empty="true">
					<div className="tom-box-body">
						<strong>{t("mixEmptyTitle")}</strong>
						<p className="tom-muted" style={{ margin: 0 }}>
							{t("mixEmptyHint")}
						</p>
					</div>
				</div>
			) : (
				<>
					<div className="tom-mx-bar" data-name="Bounce and reference A/B selector">
						<div className="tom-mx-sel">
							<strong>{t("mixBounceLabel")}</strong>
							<select
								aria-label={t("mixBounceLabel")}
								data-tom-mix-bounce-select="true"
								value={activeReport.id}
								onChange={(e) => {
									setSelectedReportId(e.target.value);
									setSelectedBandHz(null);
									setLaunchedStudyId(null);
								}}
							>
								{reports.map((report) => (
									<option key={report.id} value={report.id}>
										{fileLabel(report.bouncePath)}
									</option>
								))}
							</select>

							<strong style={{ marginLeft: "4px" }}>{t("mixRefLabel")}</strong>
							<select
								aria-label={t("mixReferenceTrack")}
								data-tom-mix-ref-select="true"
								value={showReferenceOverlay ? "reference" : "none"}
								onChange={(e) => {
									setRefEnabled(e.target.value === "reference");
								}}
							>
								{hasReferenceData ? (
									<option value="reference">
										{activeReport.referencePath !== undefined
											? fileLabel(activeReport.referencePath)
											: t("mixReferenceTrack")}
									</option>
								) : null}
								<option value="none">{t("mixRefNone")}</option>
							</select>
						</div>

						<div className="tom-tools">
							<div className="tom-segment" data-tom-mix-ab-segment="true">
								<button
									type="button"
									aria-pressed={abFocus === "bounce"}
									onClick={() => {
										setAbFocus("bounce");
									}}
								>
									{t("mixAbBounceA")}
								</button>
								<button
									type="button"
									aria-pressed={abFocus === "reference"}
									disabled={!showReferenceOverlay}
									onClick={() => {
										setAbFocus("reference");
									}}
								>
									{t("mixAbRefB")}
								</button>
							</div>
						</div>
					</div>

					<div className="tom-mx-kpis" data-name="ITU-R BS.1770-4 loudness and peak KPIs">
						<div className="tom-mx-kpi" data-tom-kpi="integrated-lufs">
							<div className="tom-mx-kpi-top">
								<span>{t("mixIntegratedLufs")}</span>
								<ProvenancePill
									provenance={activeReport.metrics.integratedLufs.provenance}
									translator={translator}
								/>
							</div>
							<div className="tom-mx-val">{activeReport.metrics.integratedLufs.value.toFixed(1)} LUFS</div>
							<div className="tom-mx-sub">
								{showReferenceOverlay &&
								activeReport.metrics.referenceIntegratedLufs !== undefined &&
								activeReport.metrics.loudnessDeltaDb !== undefined
									? t(
											"mixRefDeltaLabel",
											activeReport.metrics.referenceIntegratedLufs.value.toFixed(1),
											formatSigned(activeReport.metrics.loudnessDeltaDb.value),
										)
									: "ITU-R BS.1770-4"}
							</div>
						</div>

						<div className="tom-mx-kpi" data-tom-kpi="short-term-lufs">
							<div className="tom-mx-kpi-top">
								<span>{t("mixShortTermLufs")}</span>
								<ProvenancePill
									provenance={activeReport.metrics.shortTermMaxLufs?.provenance ?? "measured"}
									translator={translator}
								/>
							</div>
							<div className="tom-mx-val">
								{(
									activeReport.metrics.shortTermMaxLufs?.value ?? activeReport.metrics.integratedLufs.value
								).toFixed(1)}{" "}
								LUFS
							</div>
							<div className="tom-mx-sub">
								{t("mixRangeLabel", (activeReport.metrics.loudnessRangeLu?.value ?? 0).toFixed(1))}
							</div>
						</div>

						<div className="tom-mx-kpi" data-tom-kpi="true-peak">
							<div className="tom-mx-kpi-top">
								<span>{t("mixTruePeak")}</span>
								<ProvenancePill
									provenance={activeReport.metrics.truePeakDbtp.provenance}
									translator={translator}
								/>
							</div>
							<div className="tom-mx-val">{activeReport.metrics.truePeakDbtp.value.toFixed(1)} dBTP</div>
							<div className="tom-mx-sub">
								{activeReport.metrics.truePeakDbtp.value < -1.0 ? t("mixHeadroomOk") : t("mixHeadroomWarn")}
							</div>
						</div>

						<div className="tom-mx-kpi" data-tom-kpi="stereo-imaging">
							<div className="tom-mx-kpi-top">
								<span>{t("mixStereoCorrelation")}</span>
								<ProvenancePill
									provenance={activeReport.metrics.stereoWidth?.provenance ?? "derived"}
									translator={translator}
								/>
							</div>
							<div className="tom-mx-val">
								{formatSigned(activeReport.metrics.stereoCorrelation?.value ?? 1, 2)} ·{" "}
								{String(Math.round((activeReport.metrics.stereoWidth?.value ?? 0) * 100))}%
							</div>
							<div className="tom-mx-sub">
								{(activeReport.metrics.stereoCorrelation?.value ?? 1) < 0
									? t("mixMonoWarning")
									: t("mixMonoSafe")}
							</div>
						</div>
					</div>

					<div className="tom-mx-grid">
						<div className="tom-box" data-name="1/3-octave overlaid spectrum chart" data-tom-mix-spectrum="true">
							<div className="tom-box-head">
								<span>{showReferenceOverlay ? t("mixSpectrumWithRef") : t("mixSpectrum")}</span>
								<span className="tom-mx-tag tom-mx-tag-m" data-tom-provenance="measured">
									{t("mixSpectrumFftBadge")}
								</span>
							</div>

							<div style={{ padding: "12px 14px 6px" }}>
								<svg
									viewBox={`0 0 ${String(CHART_WIDTH)} ${String(CHART_HEIGHT)}`}
									width="100%"
									role="img"
									aria-label={t("mixSpectrum")}
									style={{ display: "block", overflow: "visible" }}
								>
									{yTicks.map((db) => {
										const y = mapDbToY(db, chartBounds);

										return (
											<g key={db}>
												<line
													x1={PAD_LEFT}
													y1={y}
													x2={CHART_WIDTH - PAD_RIGHT}
													y2={y}
													stroke="var(--tom-line)"
													strokeWidth="1"
												/>
												<text
													x={PAD_LEFT - 8}
													y={y + 4}
													textAnchor="end"
													fill="var(--tom-ink-3)"
													fontSize="11"
													fontFamily="var(--tom-font-mono)"
												>
													{String(db)}dB
												</text>
											</g>
										);
									})}

									{X_TICKS.map((tick) => {
										const x = freqToX(tick.hz);

										return (
											<text
												key={tick.hz}
												x={x}
												y={CHART_HEIGHT - 8}
												textAnchor="middle"
												fill="var(--tom-ink-3)"
												fontSize="11"
												fontFamily="var(--tom-font-mono)"
											>
												{tick.label}
											</text>
										);
									})}

									{showReferenceOverlay && referencePolyline.length > 0 ? (
										<polyline
											data-tom-spectrum-series="reference"
											fill="none"
											stroke="var(--tom-chart-2)"
											strokeWidth={abFocus === "reference" ? "2.6" : "2"}
											strokeLinejoin="round"
											strokeLinecap="round"
											points={referencePolyline}
										/>
									) : null}

									{bouncePolyline.length > 0 ? (
										<polyline
											data-tom-spectrum-series="bounce"
											fill="none"
											stroke="var(--tom-chart-1)"
											strokeWidth={abFocus === "bounce" ? "2.4" : "1.8"}
											strokeLinejoin="round"
											strokeLinecap="round"
											points={bouncePolyline}
										/>
									) : null}

									<g role="listbox" aria-label={t("mixSpectrum")}>
										{activeReport.metrics.spectrumBands.map((band) => {
											const cx = freqToX(band.frequencyHz);
											const cy = mapDbToY(band.levelDb, chartBounds);
											const isSelected = activeBand?.frequencyHz === band.frequencyHz;
											const isFlagged = band.kind !== "neutral";

											return (
												<g
													key={band.frequencyHz}
													role="option"
													aria-selected={isSelected}
													tabIndex={0}
													aria-label={`${formatFreq(band.frequencyHz)} ${band.levelDb.toFixed(1)} dB`}
													style={{ cursor: "pointer" }}
													data-tom-band-hz={String(band.frequencyHz)}
													onMouseEnter={() => {
														setSelectedBandHz(band.frequencyHz);
													}}
													onClick={() => {
														setSelectedBandHz(band.frequencyHz);
													}}
													onKeyDown={(e) => {
														if (e.key === "Enter" || e.key === " ") {
															e.preventDefault();
															setSelectedBandHz(band.frequencyHz);
														}
													}}
												>
													<circle cx={cx} cy={cy} r={8} fill="transparent" />
													{isFlagged || isSelected ? (
														<circle
															cx={cx}
															cy={cy}
															r={isSelected ? 5 : 3.5}
															fill={band.kind === "resonance" ? "var(--tom-warn)" : "var(--tom-chart-1)"}
															stroke="var(--tom-surface)"
															strokeWidth="1.5"
														/>
													) : null}
												</g>
											);
										})}
									</g>
								</svg>
							</div>

							<div className="tom-mx-legend">
								<span>
									<span className="tom-mx-sw" style={{ background: "var(--tom-chart-1)" }} />
									{fileLabel(activeReport.bouncePath)}
								</span>
								{showReferenceOverlay ? (
									<span data-tom-mix-ref-legend="true">
										<span className="tom-mx-sw" style={{ background: "var(--tom-chart-2)" }} />
										{t(
											"mixLegendRefMatched",
											activeReport.referencePath !== undefined
												? fileLabel(activeReport.referencePath)
												: t("mixReferenceTrack"),
										)}
									</span>
								) : null}
							</div>

							{activeBand !== undefined ? (
								<div className="tom-mx-readout" data-tom-mix-band-readout="true">
									<span>
										<strong>{formatFreq(activeBand.frequencyHz)}</strong> · {activeBand.levelDb.toFixed(1)} dB
										{showReferenceOverlay && activeBand.referenceLevelDb !== undefined
											? ` · Ref ${activeBand.referenceLevelDb.toFixed(1)} dB`
											: ""}
										{showReferenceOverlay && activeBand.deltaDb !== undefined
											? ` · Δ ${formatSigned(activeBand.deltaDb)} dB`
											: ""}
									</span>
									<ProvenancePill provenance={activeBand.provenance} translator={translator} />
								</div>
							) : null}
						</div>

						<div className="tom-col">
							<div className="tom-box" data-name="Resonance and dip callouts" data-tom-mix-callouts="true">
								<div className="tom-box-head">
									<span>{showReferenceOverlay ? t("mixCalloutsVsRefTitle") : t("mixCalloutsTitle")}</span>
									<span className="tom-muted">{t("mixFlaggedBandsCount", callouts.length)}</span>
								</div>
								{callouts.length === 0 ? (
									<div className="tom-row">
										<span className="tom-muted">{t("mixNoCallouts")}</span>
									</div>
								) : (
									callouts.map((callout) => (
										<button
											key={callout.id}
											type="button"
											className="tom-row tom-mx-callout-btn"
											data-tom-callout-kind={callout.kind}
											aria-pressed={
												callout.frequencyHz !== undefined && activeBand?.frequencyHz === callout.frequencyHz
											}
											onClick={() => {
												if (callout.frequencyHz !== undefined) {
													setSelectedBandHz(callout.frequencyHz);
												}
											}}
										>
											<div>
												<strong>{callout.title}</strong>
												<div className="tom-muted">{callout.detail}</div>
											</div>
											<div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
												{callout.deltaDb !== undefined ? (
													<span className={`tom-status ${callout.severity === "bad" ? "bad" : "warn"}`}>
														{formatSigned(callout.deltaDb)} dB
													</span>
												) : null}
												<ProvenancePill provenance={callout.provenance} translator={translator} />
											</div>
										</button>
									))
								)}
							</div>

							<div className="tom-box" data-name="Signal integrity checks" data-tom-mix-integrity="true">
								<div className="tom-box-head">
									<span>{t("mixClippingCheck")}</span>
									<span className={`tom-status ${hasIntegrityIssue ? "warn" : "good"}`}>
										{hasIntegrityIssue ? t("mixNeedsAttention") : t("mixAllClear")}
									</span>
								</div>

								<div className="tom-row">
									<span>{t("mixDigitalClippingRow")}</span>
									<div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
										<span className="tom-mono">
											{t("mixSamplesCount", activeReport.metrics.clippingSampleCount?.value ?? 0)}
										</span>
										<ProvenancePill
											provenance={activeReport.metrics.clippingDetected.provenance}
											translator={translator}
										/>
									</div>
								</div>

								<div className="tom-row">
									<span>{t("mixDcOffsetRow")}</span>
									<div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
										<span className="tom-mono">{formatDcOffsetValue(activeReport)}</span>
										<ProvenancePill
											provenance={
												activeReport.metrics.dcOffsetDbfs?.provenance ??
												activeReport.metrics.dcOffsetDetected?.provenance ??
												"measured"
											}
											translator={translator}
										/>
									</div>
								</div>

								<div className="tom-row">
									<span>{t("mixCrestFactorRow")}</span>
									<div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
										<span className="tom-mono">
											{(activeReport.metrics.crestFactorDb?.value ?? 0).toFixed(1)} dB
										</span>
										<ProvenancePill
											provenance={activeReport.metrics.crestFactorDb?.provenance ?? "derived"}
											translator={translator}
										/>
									</div>
								</div>
							</div>
						</div>
					</div>
				</>
			)}
		</div>
	);
}
