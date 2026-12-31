import { type JSX, type ReactNode, type SyntheticEvent, useState } from "react";
import type { StageChatMessage, StageKind } from "../../stages/index.ts";
import type { TomTranslator } from "../i18n.ts";
import "../theme/tokens.css";
import "./stage.css";

export interface StageShellProps {
	readonly activeStage: StageKind;
	readonly onSelectStage: (stage: StageKind) => void;
	readonly title: string;
	readonly subtitle: string;
	readonly metaItems: readonly string[];
	readonly headerActions?: ReactNode;
	readonly initialMessages: readonly StageChatMessage[];
	readonly chatPlaceholder: string;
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
	initialMessages,
	chatPlaceholder,
	translator,
	onBack,
	backLabel,
	children,
}: StageShellProps): JSX.Element {
	const [chatCollapsed, setChatCollapsed] = useState<boolean>(false);
	const [messages, setMessages] = useState<readonly StageChatMessage[]>(initialMessages);
	const [draft, setDraft] = useState<string>("");

	const labelFor = (key: string, fallback: string): string =>
		translator !== undefined ? translator.t(key) : fallback;

	const handleSubmitNote = (event: SyntheticEvent<HTMLFormElement>): void => {
		event.preventDefault();
		const trimmed = draft.trim();

		if (trimmed.length === 0) {
			return;
		}

		setMessages((prev) => [
			...prev,
			{
				id: `note-${String(Date.now())}`,
				sender: "you",
				text: trimmed,
			},
		]);

		setDraft("");
	};

	return (
		<div
			className="tom-stage-shell"
			data-tom-stage-shell="true"
			data-tom-stage-kind={activeStage}
			data-chat-collapsed={chatCollapsed ? "true" : "false"}
		>
			<div className="tom-stage-main">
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

			{!chatCollapsed ? (
				<aside className="tom-stage-chat" data-tom-stage-chat="true" data-name="Tom stage coaching chat">
					<div className="tom-stage-chat-head">
						<span>{labelFor("stageCoachNotes", "Tom Session Coach & Notes")}</span>
						<span className="tom-tag">{activeStage}</span>
					</div>

					<div className="tom-stage-chat-msgs">
						{messages.map((msg) => (
							<div key={msg.id} className="tom-stage-msg" data-sender={msg.sender}>
								<span className="tom-stage-msg-who">{msg.sender === "you" ? "You" : "Tom"}</span>
								<div className="tom-stage-msg-bub">{msg.text}</div>
							</div>
						))}
					</div>

					<form className="tom-stage-chat-form" onSubmit={handleSubmitNote}>
						<input
							type="text"
							value={draft}
							placeholder={chatPlaceholder}
							aria-label={chatPlaceholder}
							data-tom-stage-chat-input="true"
							onChange={(event) => {
								setDraft(event.target.value);
							}}
						/>
						<button type="submit" className="tom-btn main small" data-tom-stage-chat-send="true">
							{labelFor("stageSendNote", "Send")}
						</button>
					</form>
				</aside>
			) : null}
		</div>
	);
}
