import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { homePath, navigate } from "@earendil-works/pi-roam/v1/web";
import { type CardCall, type ItemCall, type ToolCall, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { type JSX, type ReactNode, useMemo } from "react";
import { TomApp } from "../../../contract.ts";
import { messages } from "../../../messages.ts";
import type { TomMusicI18nConfig } from "../../config/index.ts";
import {
	COVER_PIPELINE_TOOL_NAME,
	type CoverPipelinePayload,
	formatCoverPipelineStep,
	parseCoverPipelinePayload,
	type StageTarget,
	summarizeCoverPipeline,
} from "../../session/index.ts";
import { createTomTranslator } from "../i18n.ts";
import "./music-session.css";

const DEFAULT_I18N: TomMusicI18nConfig = {
	locale: "en",
	noteConvention: "letter",
	chordConvention: "international",
	bilingualMode: { enabled: false },
};

export interface CoverPipelineCardProps {
	readonly payload: CoverPipelinePayload;
	readonly i18n?: TomMusicI18nConfig;
	readonly theme?: "light" | "dark";
	readonly onOpenStage?: (target: StageTarget, payload: CoverPipelinePayload) => void;
}

export function CoverPipelineCard({
	payload,
	i18n = DEFAULT_I18N,
	theme,
	onOpenStage,
}: CoverPipelineCardProps): JSX.Element {
	const tr = useMemo(() => createTomTranslator(i18n), [i18n]);
	const summary = summarizeCoverPipeline(payload);
	const stageTarget: StageTarget = payload.stageTarget ?? "guitar";

	let statusLabel: string;

	if (payload.status === "done") {
		statusLabel = tr.t("sessionPipelineComplete");
	} else if (payload.status === "error") {
		statusLabel = tr.t("sessionPipelineError");
	} else {
		statusLabel = tr.t("sessionPipelineRunning", summary.completedSteps, summary.totalSteps);
	}

	return (
		<div
			className="tom-session-surface tom-s-card"
			data-tom-cover-pipeline-card={payload.jobId}
			data-tom-pipeline-status={payload.status}
			{...(theme !== undefined ? { "data-tom-theme": theme } : {})}
		>
			<div className="tom-s-card-head">
				<div>
					<span>tom-audio · {statusLabel}</span>
					<div className="tom-s-card-meta">
						<span>{payload.songTitle}</span>
						{payload.artist !== undefined ? <span>· {payload.artist}</span> : null}
						{payload.key !== undefined ? <span>· {payload.key}</span> : null}
						{payload.bpm !== undefined ? <span>· {tr.t("transportBpm", Math.round(payload.bpm))}</span> : null}
					</div>
				</div>

				<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
					<span
						className="tom-s-flagged"
						data-tom-flagged-bars="true"
						data-zero={summary.flaggedBarsCount === 0 ? "true" : "false"}
					>
						{summary.flaggedBarsCount === 0
							? tr.t("sessionFlaggedBarsZero")
							: tr.t("sessionFlaggedBars", summary.flaggedBarsCount)}
					</span>
					<button
						type="button"
						className="tom-s-btn main"
						data-tom-pipeline-open-stage="true"
						onClick={() => onOpenStage?.(stageTarget, payload)}
					>
						{tr.t("openStage")}
					</button>
				</div>
			</div>

			<div className="tom-s-steps" data-tom-pipeline-steps="true">
				{payload.steps.map((step) => (
					<span
						key={step.id}
						className="tom-s-step"
						data-tom-pipeline-step={step.id}
						data-step-status={step.status}
					>
						{formatCoverPipelineStep(step)}
					</span>
				))}
			</div>

			{payload.sectionScores.length > 0 ? (
				<div className="tom-s-sections" data-tom-pipeline-sections="true">
					{payload.sectionScores.map((section) => (
						<span key={`${section.label}-${String(section.startBar)}`} className="tom-s-section-pill">
							<span>{tr.t("sessionSectionBars", section.label, section.startBar, section.endBar)}</span>
							<strong>{String(Math.round(section.score * 100))}%</strong>
						</span>
					))}
				</div>
			) : null}
		</div>
	);
}

function payloadFromCall(call: ItemCall | ToolCall): CoverPipelinePayload | null {
	return (
		parseCoverPipelinePayload(call.details) ??
		parseCoverPipelinePayload(call.output) ??
		(call.args.kind === "object" ? parseCoverPipelinePayload(call.args.value) : null)
	);
}

function CoverPipelineItem({ call }: { readonly call: ItemCall }): ReactNode {
	const payload = payloadFromCall(call);

	if (payload === null) {
		return null;
	}

	return (
		<CoverPipelineCard
			payload={payload}
			onOpenStage={() => {
				navigate(homePath([], TomApp));
			}}
		/>
	);
}

function CoverPipelineResult({ call }: { readonly call: ToolCall }): ReactNode {
	const payload = payloadFromCall(call);

	if (payload === null) {
		return null;
	}

	return (
		<CoverPipelineCard
			payload={payload}
			onOpenStage={() => {
				navigate(homePath([], TomApp));
			}}
		/>
	);
}

export function registerCoverPipelineToolCard(self: FacetSelf): void {
	const label = (call: CardCall) => {
		const title =
			call.args.kind === "object" && typeof call.args.value["songTitle"] === "string"
				? call.args.value["songTitle"]
				: undefined;

		return {
			kind: "tool" as const,
			verb: messages.message("stageTitle"),
			...(title !== undefined ? { object: title } : {}),
		};
	};

	toolCard(self, COVER_PIPELINE_TOOL_NAME, {
		describe: label,
		running: label,
		standalone: true,
		item: CoverPipelineItem,
		hasResult: (call) => payloadFromCall(call) !== null,
		result: CoverPipelineResult,
	});
}
