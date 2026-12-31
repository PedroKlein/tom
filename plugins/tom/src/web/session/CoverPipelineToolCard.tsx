import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { homePath, navigate } from "@earendil-works/pi-roam/v1/web";
import { type CardCall, type ItemCall, type ToolCall, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import type { JSX, ReactNode } from "react";
import { TomApp } from "../../../contract.ts";
import { messages } from "../../../messages.ts";
import {
	COVER_PIPELINE_TOOL_NAME,
	type CoverPipelinePayload,
	formatCoverPipelineStep,
	parseCoverPipelinePayload,
	type StageTarget,
	summarizeCoverPipeline,
} from "../../session/index.ts";
import "./music-session.css";

export interface CoverPipelineCardProps {
	readonly payload: CoverPipelinePayload;
	readonly theme?: "light" | "dark";
	readonly onOpenStage?: (target: StageTarget, payload: CoverPipelinePayload) => void;
}

export function CoverPipelineCard({ payload, theme, onOpenStage }: CoverPipelineCardProps): JSX.Element {
	const summary = summarizeCoverPipeline(payload);
	const stageTarget: StageTarget = payload.stageTarget ?? "guitar";

	return (
		<div
			className="tom-session-surface tom-s-card"
			data-tom-cover-pipeline-card={payload.jobId}
			data-tom-pipeline-status={payload.status}
			{...(theme !== undefined ? { "data-tom-theme": theme } : {})}
		>
			<div className="tom-s-card-head">
				<div>
					<span>tom-audio · {summary.statusLabel}</span>
					<div className="tom-s-card-meta">
						<span>{payload.songTitle}</span>
						{payload.artist !== undefined ? <span>· {payload.artist}</span> : null}
						{payload.key !== undefined ? <span>· {payload.key}</span> : null}
						{payload.bpm !== undefined ? <span>· {String(Math.round(payload.bpm))} BPM</span> : null}
					</div>
				</div>

				<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
					<span
						className="tom-s-flagged"
						data-tom-flagged-bars="true"
						data-zero={summary.flaggedBarsCount === 0 ? "true" : "false"}
					>
						{summary.flaggedBarsCount === 0
							? "0 flagged bars"
							: `${String(summary.flaggedBarsCount)} flagged ${summary.flaggedBarsCount === 1 ? "bar" : "bars"}`}
					</span>
					<button
						type="button"
						className="tom-s-btn main"
						data-tom-pipeline-open-stage="true"
						onClick={() => onOpenStage?.(stageTarget, payload)}
					>
						Open Stage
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
							<span>
								{section.label} (bars {String(section.startBar)}–{String(section.endBar)})
							</span>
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
