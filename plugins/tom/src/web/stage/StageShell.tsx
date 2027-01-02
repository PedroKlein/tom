import { type JSX, type ReactNode, useState } from "react";
import type { StageKind } from "../../stages/index.ts";
import type { TomTranslator } from "../i18n.ts";
import { ResizablePane } from "../pane/ResizablePane.tsx";
import "../theme/tokens.css";
import "./stage.css";

export interface StageShellProps {
	readonly activeStage: StageKind;
	readonly onSelectStage: (stage: StageKind) => void;
	readonly title: string;
	readonly subtitle: string;
	readonly metaItems: readonly string[];
	readonly headerActions?: ReactNode;
	readonly chatSlot?: ReactNode;
	readonly translator?: TomTranslator;
	readonly onBack?: () => void;
	readonly backLabel?: string;
	readonly children: ReactNode;
}

const STAGE_TABS: readonly (readonly [StageKind, string, string])[] = [
	["guitar", "stageGuitar", "Guitar"],
	["piano", "stagePiano", "Piano"],
	["vocal", "stageVocal", "Vocal / Karaoke"],
];

export function StageShell({
	activeStage,
	onSelectStage,
	title,
	subtitle,
	metaItems,
	headerActions,
	chatSlot,
	translator,
	onBack,
	backLabel,
	children,
}: StageShellProps): JSX.Element {
	const [chatCollapsed, setChatCollapsed] = useState<boolean>(false);

	const labelFor = (key: string, fallback: string): string =>
		translator !== undefined ? translator.t(key) : fallback;

	return (
		<div
			className="tom-stage-shell"
			data-tom-stage-shell="true"
			data-tom-stage-kind={activeStage}
			data-chat-collapsed={chatCollapsed ? "true" : "false"}
		>
			<div className="tom-stage-main" data-name="Stage scroll area">
				<header className="tom-stage-header" data-name="Stage header">
					<div className="tom-stage-title">
						<div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
							<h1>{title}</h1>
							<span className="tom-muted" style={{ fontSize: "13px" }}>
								{subtitle}
							</span>
						</div>
						<div className="tom-stage-meta">
							{metaItems.map((item) => (
								<span key={item}>{item}</span>
							))}
						</div>
					</div>

					<div className="tom-stage-actions">
						<div
							className="tom-stage-switcher"
							role="tablist"
							aria-label={labelFor("stageTitle", "Practice Stage")}
						>
							{STAGE_TABS.map(([kind, msgKey, fallback]) => (
								<button
									key={kind}
									type="button"
									role="tab"
									className="tom-stage-tab"
									data-tom-stage-tab={kind}
									aria-selected={activeStage === kind}
									onClick={() => {
										onSelectStage(kind);
									}}
								>
									{labelFor(msgKey, fallback)}
								</button>
							))}
						</div>

						{headerActions}

						{onBack !== undefined ? (
							<button type="button" className="tom-btn quiet small" data-tom-stage-back="true" onClick={onBack}>
								← {backLabel ?? labelFor("repertoire", "Library")}
							</button>
						) : null}

						<button
							disabled={chatSlot === undefined}
							type="button"
							className="tom-btn small"
							data-tom-stage-chat-toggle="true"
							aria-expanded={!chatCollapsed}
							onClick={() => {
								setChatCollapsed((prev) => !prev);
							}}
						>
							{chatCollapsed ? labelFor("stageShowChat", "Show Coach") : labelFor("stageHideChat", "Hide Coach")}
						</button>
					</div>
				</header>

				{children}
			</div>

			{!chatCollapsed && chatSlot !== undefined ? (
				<ResizablePane
					id="stage-coach"
					label={labelFor("stageCoachResize", "Resize the Coach")}
					defaultWidth={380}
					minWidth={320}
					maxWidth={720}
				>
					<aside className="tom-stage-chat" data-tom-stage-chat="true" data-name="Tom agent session chat">
						{chatSlot}
					</aside>
				</ResizablePane>
			) : null}
		</div>
	);
}
