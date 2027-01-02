import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { HostedView } from "@earendil-works/pi-roam/v1/web";
import type { SessionComposerHandle } from "@earendil-works/pi-roam/v1/web/transcript";
import { type JSX, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import type { StudioSnapshot } from "../../../contract.ts";
import { TomConversation } from "../chat/TomConversation.tsx";
import type { TomSessionState, TomTopicRef } from "../chat/useTomSession.ts";
import type { TomTranslator } from "../i18n.ts";
import { LearnFromRecording } from "../learn/LearnFromRecording.tsx";
import { ResizablePane } from "../pane/ResizablePane.tsx";
import { ProposalList } from "../session/ProposalList.tsx";
import { TomLogo } from "../theme/TomLogo.tsx";
import type { StudioActions } from "../types.ts";
import "./ask-tom.css";

interface AskTomViewProps {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
	readonly topic?: TomTopicRef | undefined;
	readonly session: TomSessionState;
	readonly draft?: string | undefined;
	readonly onDraftUsed?: () => void;
}

const DAY_MS = 86_400_000;
const A_MONDAY = Date.UTC(2024, 0, 1);

function dayLabels(locale: string): readonly string[] {
	const format = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });

	return Array.from({ length: 7 }, (_, index) => format.format(new Date(A_MONDAY + index * DAY_MS)));
}

function weeklyMinutes(snapshot: StudioSnapshot, now: Date): readonly number[] {
	const totals = [0, 0, 0, 0, 0, 0, 0];
	const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
	const weekStart = today - ((now.getUTCDay() + 6) % 7) * DAY_MS;

	for (const entry of snapshot.practiceLogs) {
		const at = new Date(entry.date).getTime();

		if (Number.isNaN(at) || at < weekStart || at >= weekStart + 7 * DAY_MS) {
			continue;
		}

		const index = Math.floor((at - weekStart) / DAY_MS);
		totals[index] = (totals[index] ?? 0) + Math.round(entry.durationMin);
	}

	return totals;
}

function formatDuration(totalMin: number): string {
	const hours = Math.floor(totalMin / 60);
	const mins = totalMin % 60;

	return hours === 0 ? `${String(mins)}m` : `${String(hours)}h ${String(mins).padStart(2, "0")}m`;
}

function isLibraryEmpty(snapshot: StudioSnapshot): boolean {
	return (
		snapshot.songs.length === 0 &&
		snapshot.compositions.length === 0 &&
		snapshot.references.length === 0 &&
		snapshot.practiceLogs.length === 0 &&
		snapshot.mixReports.length === 0 &&
		snapshot.topics.length === 0
	);
}

function EmptyIntro({ translator }: { readonly translator: TomTranslator }): JSX.Element {
	const { t } = translator;

	return (
		<header className="tom-chat-hero" data-name="Empty library message" data-tom-home-empty="true">
			<TomLogo variant="app-icon" />
			<h1 className="tom-display">{t("chatEmptyTitle")}</h1>
			<p>{t("chatEmptyBody")}</p>
		</header>
	);
}

function StartFrom({
	snapshot,
	actions,
	translator,
	composer,
	onLearn,
}: {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
	readonly composer: RefObject<SessionComposerHandle | null>;
	readonly onLearn: () => void;
}): JSX.Element {
	const { t } = translator;
	const audioReady = snapshot.toolHealth.readyCount > 0;
	const hasInstruments = snapshot.instruments.length > 0;

	return (
		<div className="tom-chat-start">
			<p className="tom-chat-hint">{t("chatAuthorshipHint")}</p>
			<div className="tom-chat-ways" data-name="Ways to start">
				<span className="tom-chat-hint">{t("chatStartFrom")}</span>
				<div className="tom-chat-chips">
					<button
						type="button"
						className="tom-chat-chip"
						data-tom-start="obsidian"
						onClick={() => {
							actions.navigate("onboarding");
						}}
					>
						{t("chatStartObsidian")}
					</button>
					<button type="button" className="tom-chat-chip" data-tom-start="youtube" onClick={onLearn}>
						{t("chatStartYoutube")}
					</button>
					<button
						type="button"
						className="tom-chat-chip"
						data-tom-start="probe"
						onClick={() => {
							composer.current?.fill(t("chatStartProbePrompt"));
						}}
					>
						{t("chatStartProbe")}
					</button>
				</div>
			</div>
			<div className="tom-chat-setup" data-name="Setup status">
				<div className="tom-chat-step">
					<b>
						<span className="tom-status good">{t("setupDone")}</span> {t("setupLibrary")}
					</b>
					<span className="tom-mono">{snapshot.config.storage.libraryDir}</span>
					<span>{t("setupLibraryNote")}</span>
				</div>
				<button
					type="button"
					className="tom-chat-step"
					onClick={() => {
						actions.navigate("settings");
					}}
				>
					<b>
						<span className={hasInstruments ? "tom-status good" : "tom-status warn"}>
							{hasInstruments ? t("setupDone") : t("setupNotYet")}
						</span>{" "}
						{t("setupInstruments")}
					</b>
					<span>{t("setupInstrumentsNote")}</span>
				</button>
				<button
					type="button"
					className="tom-chat-step"
					onClick={() => {
						actions.navigate("settings");
					}}
				>
					<b>
						<span className={audioReady ? "tom-status good" : "tom-status warn"}>
							{audioReady ? t("setupDone") : t("setupNotYet")}
						</span>{" "}
						{t("setupAudio")}
					</b>
					<span>{t("setupAudioNote")}</span>
				</button>
			</div>
		</div>
	);
}

function TodayPane({
	snapshot,
	actions,
	translator,
	onLearn,
}: {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
	readonly onLearn: () => void;
}): JSX.Element {
	const { t } = translator;
	const pending = snapshot.studies.filter((study) => study.pendingRevision !== undefined);
	const study = actions.study;

	const songs = [...snapshot.songs]
		.sort((a, b) => (b.lastPracticedAt ?? b.updatedAt).localeCompare(a.lastPracticedAt ?? a.updatedAt))
		.slice(0, 3);

	const minutes = weeklyMinutes(snapshot, new Date());
	const days = dayLabels(translator.locale);
	const total = minutes.reduce((sum, value) => sum + value, 0);
	const maxBar = Math.max(40, ...minutes);

	return (
		<aside className="tom-chat-pane" data-name="Today side pane">
			<button type="button" className="tom-btn small" data-tom-learn-open="home" onClick={onLearn}>
				{t("learnTitle")}
			</button>
			<div>
				<div className="tom-chat-pane-head">
					<span>{t("todayWaiting")}</span>
					{pending.length > 0 ? <span className="tom-mono tom-chat-hint">{String(pending.length)}</span> : null}
				</div>
				{pending.length === 0 || study === undefined ? (
					<p className="tom-chat-hint">{t("todayWaitingEmpty")}</p>
				) : (
					<ProposalList
						studies={pending}
						snapshot={snapshot}
						actions={study}
						decideStudies={actions.decideStudies}
						tr={translator}
					/>
				)}
			</div>
			<div>
				<div className="tom-chat-pane-head">
					<span>{t("todayPickUp")}</span>
				</div>
				{songs.length === 0 ? <p className="tom-chat-hint">{t("todayPickUpEmpty")}</p> : null}
				{songs.map((song) => (
					<button
						type="button"
						className="tom-chat-row"
						data-tom-pick-up={song.id}
						key={song.id}
						onClick={() => {
							if (actions.openStage !== undefined) {
								actions.openStage(undefined, song.id);
							} else {
								actions.navigate("stage");
							}
						}}
					>
						<span>{song.title}</span>
						<span className="tom-chat-sub">
							{song.artist} · {translator.keyLabel(song.key)}
							{song.bpmCurrent === undefined ? "" : ` · ${String(song.bpmCurrent)} BPM`}
						</span>
					</button>
				))}
			</div>
			{snapshot.config.modules.practiceLogs ? (
				<div data-name="Practice minutes chart">
					<div className="tom-chat-pane-head">
						<span>{t("todayThisWeek")}</span>
						<span className="tom-mono tom-chat-hint">{formatDuration(total)}</span>
					</div>
					<svg viewBox="0 0 270 110" width="100%" height="110" role="img" aria-label={t("todayThisWeek")}>
						{minutes.map((mins, index) => {
							const x = 6 + index * 38;
							const height = Math.max(4, Math.round((mins / maxBar) * 76));

							return (
								<g key={days[index]}>
									<rect
										x={x}
										y={88 - height}
										width="24"
										height={height}
										rx="5"
										fill={mins > 0 ? "var(--tom-main)" : "var(--tom-sunken-2)"}
									/>
									<text
										x={x + 12}
										y="104"
										textAnchor="middle"
										fontSize="10"
										fill="var(--tom-ink-3)"
										fontFamily="var(--tom-font-mono)"
									>
										{days[index]}
									</text>
								</g>
							);
						})}
					</svg>
				</div>
			) : null}
		</aside>
	);
}

function TopicPane({
	snapshot,
	actions,
	translator,
	topicId,
}: {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
	readonly topicId: string;
}): JSX.Element {
	const { t } = translator;
	const ids = snapshot.topics.find((entry) => entry.id === topicId)?.studyIds ?? [];
	const items = snapshot.studies.filter((study) => ids.includes(study.id));
	const pending = items.filter((study) => study.pendingRevision !== undefined);
	const accepted = items.filter((study) => study.pendingRevision === undefined && study.status === "accepted");
	const study = actions.study;

	return (
		<aside className="tom-chat-pane" data-name="Proposal details" data-tom-topic-pane={topicId}>
			<div className="tom-chat-pane-head">
				<span>{t("topicDetailsTitle")}</span>
			</div>
			{pending.length === 0 ? <p className="tom-chat-hint">{t("topicDetailsEmpty")}</p> : null}
			{study !== undefined && pending.length > 0 ? (
				<ProposalList
					studies={pending}
					snapshot={snapshot}
					actions={study}
					decideStudies={actions.decideStudies}
					tr={translator}
				/>
			) : null}
			{accepted.length > 0 ? (
				<div data-tom-topic-accepted="true">
					<div className="tom-chat-pane-head">
						<span>{t("topicDetailsAccepted")}</span>
					</div>
					<ul className="tom-chat-hint">
						{accepted.map((item) => (
							<li key={item.id}>{item.title}</li>
						))}
					</ul>
				</div>
			) : null}
		</aside>
	);
}

function OpenedPane({
	workspace,
	thing,
	translator,
	onClose,
}: {
	readonly workspace: WorkspaceId;
	readonly thing: ThingId;
	readonly translator: TomTranslator;
	readonly onClose: () => void;
}): JSX.Element {
	const [piece, setPiece] = useState<readonly string[]>([]);

	return (
		<aside className="tom-chat-pane tom-chat-opened" data-tom-chat-opened={thing}>
			<div className="tom-chat-pane-head">
				<span />
				<button type="button" className="tom-btn small quiet" onClick={onClose}>
					{translator.t("chatOpenedClose")}
				</button>
			</div>
			<div className="tom-chat-opened-view">
				<HostedView onPiece={setPiece} piece={piece} target={{ kind: "thing", workspace, thing }} />
			</div>
		</aside>
	);
}

export function AskTomView({
	snapshot,
	actions,
	translator,
	topic,
	session,
	draft,
	onDraftUsed,
}: AskTomViewProps): JSX.Element {
	const { t } = translator;
	const composer = useRef<SessionComposerHandle>(null);
	const [answered, setAnswered] = useState<boolean>(false);
	const [learning, setLearning] = useState<boolean>(false);
	const ready = session.kind === "ready";

	useEffect(() => {
		if (draft === undefined || !ready) {
			return;
		}

		const fill = setInterval(() => {
			if (composer.current !== null) {
				composer.current.fill(draft);
				onDraftUsed?.();
				clearInterval(fill);
			}
		}, 100);

		return () => {
			clearInterval(fill);
		};
	}, [draft, ready, onDraftUsed]);

	const openLearn = useCallback(() => {
		setLearning(true);
	}, []);

	const [opened, setOpened] = useState<{ readonly workspace: WorkspaceId; readonly thing: ThingId }>();
	const workspace = session.kind === "ready" ? session.workspace : undefined;

	const onAnswered = useCallback(() => {
		setAnswered(true);
	}, []);

	const onOpen = useCallback(
		(thing: ThingId) => {
			if (workspace !== undefined) {
				setOpened({ workspace, thing });
			}
		},
		[workspace],
	);

	const intro = topic === undefined && !answered && isLibraryEmpty(snapshot);
	const shownOpened = opened !== undefined && opened.workspace === workspace ? opened : undefined;

	let pane: JSX.Element | null;
	let paneId = "today";

	if (learning && topic === undefined) {
		paneId = "learn";

		pane = (
			<aside className="tom-chat-pane" data-name="Learn side pane">
				<LearnFromRecording
					translator={translator}
					where="home"
					onClose={() => {
						setLearning(false);
					}}
					onOpenStage={(songId) => {
						actions.openStage?.("guitar", songId);
					}}
					onAsk={(prompt) => {
						composer.current?.fill(prompt);
					}}
					onSong={() => {
						void actions.refresh();
					}}
				/>
			</aside>
		);
	} else if (shownOpened !== undefined) {
		paneId = "opened";

		pane = (
			<OpenedPane
				workspace={shownOpened.workspace}
				thing={shownOpened.thing}
				translator={translator}
				onClose={() => {
					setOpened(undefined);
				}}
			/>
		);
	} else if (intro) {
		pane = null;
	} else if (topic === undefined) {
		pane = <TodayPane snapshot={snapshot} actions={actions} translator={translator} onLearn={openLearn} />;
	} else {
		paneId = "topic";
		pane = <TopicPane snapshot={snapshot} actions={actions} translator={translator} topicId={topic.id} />;
	}

	return (
		<div
			className="tom-chat"
			data-tom-view={topic === undefined ? "home" : "topic"}
			data-tom-topic={topic?.id}
			data-tom-chat-pane={pane === null ? "none" : "shown"}
		>
			{session.kind === "ready" ? (
				<TomConversation
					key={session.workspace}
					workspace={session.workspace}
					composer={composer}
					intro={intro ? <EmptyIntro translator={translator} /> : undefined}
					belowComposer={
						intro ? (
							<StartFrom
								snapshot={snapshot}
								actions={actions}
								translator={translator}
								composer={composer}
								onLearn={openLearn}
							/>
						) : undefined
					}
					onOpen={onOpen}
					onAnswered={onAnswered}
				/>
			) : (
				<section className="tom-chat-col tom-chat-wait">
					{session.kind === "failed" ? (
						<p role="alert">{session.error === "" ? t("chatOwnerOnly") : session.error}</p>
					) : (
						<p className="tom-muted">{t("chatOpening")}</p>
					)}
				</section>
			)}
			{pane === null ? null : (
				<ResizablePane
					id={`chat-${paneId}`}
					label={t("paneResize")}
					defaultWidth={paneId === "opened" ? 440 : 340}
					minWidth={280}
					maxWidth={760}
				>
					{pane}
				</ResizablePane>
			)}
		</div>
	);
}
