import { ConfirmPopover } from "@earendil-works/pi-roam/v1/web";
import { type JSX, useCallback, useMemo, useState } from "react";
import type { StudioSnapshot } from "../../contract.ts";
import type { ThemePreference } from "../config/index.ts";
import { type TomTopicRef, useTomSession } from "./chat/useTomSession.ts";
import { createTomTranslator, resolveBilingualMode } from "./i18n.ts";
import { useMetronome } from "./metronome.ts";
import { parseStageRoute, RhythmPage, StagePage } from "./practice/LivePractice.tsx";
import { PracticeLogView } from "./practice/PracticeLogView.tsx";
import type { TomViewId } from "./route.ts";
import { LibraryView } from "./study/LibraryView.tsx";
import { TopicStudyView } from "./study/TopicStudyView.tsx";
import { TomLogo } from "./theme/TomLogo.tsx";
import type { StudioActions } from "./types.ts";
import { AskTomView } from "./views/AskTomView.tsx";
import { AsyncCollabView } from "./views/AsyncCollabView.tsx";
import { CompositionView } from "./views/CompositionView.tsx";
import { MixLabView } from "./views/MixLabView.tsx";
import { OnboardingView } from "./views/OnboardingView.tsx";
import { RepertoireView } from "./views/RepertoireView.tsx";
import { SettingsView } from "./views/SettingsView.tsx";
import "./theme/tokens.css";

export interface TomShellProps {
	readonly snapshot: StudioSnapshot;
	readonly activeView: TomViewId;
	readonly actions: StudioActions;
	readonly topic?: TomTopicRef | undefined;
	readonly topicMode?: "study" | "chat";
	readonly routeInner?: readonly string[];
	readonly missingTopic?: string | undefined;
}

function nextThemePreference(current: ThemePreference): ThemePreference {
	return current === "dark" ? "light" : "dark";
}

export function TomShell({
	snapshot,
	activeView,
	actions,
	topic,
	topicMode = "study",
	routeInner = [],
	missingTopic,
}: TomShellProps): JSX.Element {
	const translator = useMemo(() => createTomTranslator(snapshot.config.i18n), [snapshot.config.i18n]);
	const { t } = translator;
	const metronome = useMetronome(92);
	const [tunerActive, setTunerActive] = useState<boolean>(false);
	const [draft, setDraft] = useState<string>();

	const clearDraft = useCallback(() => {
		setDraft(undefined);
	}, []);

	const effectiveTheme = snapshot.config.theme;
	const modules = snapshot.config.modules;
	const collabCount = snapshot.collabThreads.reduce((sum, thread) => sum + thread.comments.length, 0);
	const studyView = activeView === "topic" && topic !== undefined && topicMode === "study";
	const chatView = activeView === "home" || (activeView === "topic" && !studyView);
	const chat = useTomSession(topic === undefined ? {} : { topic: topic.id }, chatView);
	const stageOpen = activeView === "stage" && parseStageRoute(routeInner).target !== undefined;

	const music = useMemo(
		() => ({
			noteNaming: snapshot.config.i18n.noteConvention,
			chordStyle: snapshot.config.i18n.chordConvention,
			bilingualMode: resolveBilingualMode(snapshot.config.i18n),
		}),
		[snapshot.config.i18n],
	);

	if (activeView === "onboarding") {
		return (
			<div className="tom-root" data-tom-theme={effectiveTheme}>
				<OnboardingView snapshot={snapshot} actions={actions} translator={translator} />
			</div>
		);
	}

	const repertoireTotal = snapshot.songs.length + (modules.references ? snapshot.references.length : 0);

	const handleToggleTheme = (): void => {
		const nextTheme = nextThemePreference(effectiveTheme);

		void actions.saveConfig({
			...snapshot.config,
			theme: nextTheme,
		});
	};

	const quickConventionLabel = `${translator.locale === "pt-BR" ? "PT-BR" : "EN"} · ${translator.chord("Cmaj7")} / ${translator.chord("Cm7(b5)")}`;

	return (
		<div className="tom-root" data-tom-theme={effectiveTheme}>
			<div className="tom-app">
				<aside className="tom-side" data-name="Tom sidebar">
					<div>
						<div className="tom-brand">
							<TomLogo variant="lockup" label={t("app")} />
							<span className="tom-tag">App</span>
						</div>

						<nav className="tom-nav" aria-label={t("app")}>
							<button
								type="button"
								className="tom-nav-item"
								data-tom-nav="home"
								data-name="Ask Tom nav"
								aria-current={activeView === "home" ? "page" : undefined}
								onClick={() => {
									actions.navigate("home");
								}}
							>
								<span className="tom-nav-left">{t("askTom")}</span>
							</button>

							<button
								type="button"
								className="tom-nav-item"
								data-tom-nav="practice"
								data-name="Practice log nav"
								aria-current={activeView === "practice" ? "page" : undefined}
								onClick={() => {
									actions.navigate("practice");
								}}
							>
								<span className="tom-nav-left">{t("practiceLogNav")}</span>
							</button>

							<div className="tom-nav-label">{t("yourTopics")}</div>
							{snapshot.topics.length === 0 ? (
								<div className="tom-nav-hint" data-tom-topics-empty="true">
									{t("topicsEmptyHint")}
								</div>
							) : null}
							{snapshot.topics.map((item) => (
								<button
									type="button"
									className="tom-nav-item"
									data-tom-nav-topic={item.id}
									data-name={`${item.title} nav`}
									key={item.id}
									aria-current={activeView === "topic" && topic?.id === item.id ? "page" : undefined}
									onClick={() => {
										actions.openTopic(item.id);
									}}
								>
									<span className="tom-nav-left">{item.title}</span>
									{item.studyCount > 0 ? (
										<span className="tom-nav-count">{String(item.studyCount)}</span>
									) : null}
								</button>
							))}

							<div className="tom-nav-label">{t("yourMusic")}</div>

							{modules.repertoire || modules.references ? (
								<button
									type="button"
									className="tom-nav-item"
									data-tom-nav="repertoire"
									data-name="Repertoire nav"
									aria-current={activeView === "repertoire" ? "page" : undefined}
									onClick={() => {
										actions.navigate("repertoire");
									}}
								>
									<span className="tom-nav-left">{t("repertoire")}</span>
									<span className="tom-nav-count">{String(repertoireTotal)}</span>
								</button>
							) : null}

							{modules.compositions ? (
								<button
									type="button"
									className="tom-nav-item"
									data-tom-nav="compositions"
									data-name="Compositions nav"
									aria-current={activeView === "compositions" ? "page" : undefined}
									onClick={() => {
										actions.navigate("compositions");
									}}
								>
									<span className="tom-nav-left">{t("compositions")}</span>
									<span className="tom-nav-count">{String(snapshot.compositions.length)}</span>
								</button>
							) : null}

							<button
								type="button"
								className="tom-nav-item"
								data-tom-nav="stage"
								aria-current={activeView === "stage" ? "page" : undefined}
								onClick={() => {
									actions.navigate("stage");
								}}
							>
								<span className="tom-nav-left">{t("stageTitle")}</span>
							</button>

							{modules.rhythm ? (
								<button
									type="button"
									className="tom-nav-item"
									data-tom-nav="rhythm"
									data-name="Rhythm Lab nav"
									aria-current={activeView === "rhythm" ? "page" : undefined}
									onClick={() => {
										actions.navigate("rhythm");
									}}
								>
									<span className="tom-nav-left">{t("rhythmLab")}</span>
								</button>
							) : null}

							{modules.mixReports ? (
								<button
									type="button"
									className="tom-nav-item"
									data-tom-nav="mix-lab"
									aria-current={activeView === "mix-lab" ? "page" : undefined}
									onClick={() => {
										actions.navigate("mix-lab");
									}}
								>
									<span className="tom-nav-left">{t("mixLabNav")}</span>
									{snapshot.mixReports.length > 0 ? (
										<span className="tom-nav-count">{String(snapshot.mixReports.length)}</span>
									) : null}
								</button>
							) : null}

							<button
								type="button"
								className="tom-nav-item"
								data-tom-nav="collab"
								aria-current={activeView === "collab" ? "page" : undefined}
								onClick={() => {
									actions.navigate("collab");
								}}
							>
								<span className="tom-nav-left">{t("collabNavLabel")}</span>
								{collabCount > 0 ? <span className="tom-nav-count">{String(collabCount)}</span> : null}
							</button>

							<div className="tom-nav-gap" />

							<button
								type="button"
								className="tom-nav-item"
								data-tom-nav="library"
								data-name="Library files nav"
								aria-current={activeView === "library" ? "page" : undefined}
								onClick={() => {
									actions.navigate("library");
								}}
							>
								<span className="tom-nav-left">{t("libraryNav")}</span>
							</button>

							<button
								type="button"
								className="tom-nav-item"
								data-tom-nav="settings"
								data-name="Settings nav"
								aria-current={activeView === "settings" ? "page" : undefined}
								onClick={() => {
									actions.navigate("settings");
								}}
							>
								<span className="tom-nav-left">{t("settings")}</span>
							</button>
						</nav>
					</div>

					<div className="tom-week" data-name="Library location">
						<span className="tom-mono" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
							{snapshot.config.storage.libraryDir}
						</span>
						<span className="tom-muted">{t("libraryLocationNote")}</span>
					</div>
				</aside>

				<div className="tom-main">
					<header className="tom-top" data-name="Top bar">
						{chatView ? (
							<div className="tom-crumb" data-tom-chat-header="true">
								<b>{topic === undefined ? t("askTom") : topic.title}</b>
								<span>· {topic === undefined ? t("chatHomeCrumb") : t("chatTopicCrumb")}</span>
							</div>
						) : null}
						{studyView ? (
							<div className="tom-crumb" data-tom-study-header="true">
								<span>{t("studyCrumbTopics")}</span>
								<span aria-hidden="true">›</span>
								<b>{topic.title}</b>
							</div>
						) : null}
						{activeView === "library" ? (
							<div className="tom-crumb">
								<b>{t("libraryNav")}</b>
								<span className="tom-mono">{snapshot.config.storage.libraryDir}</span>
							</div>
						) : null}
						{studyView || activeView === "library" ? null : (
							<div className="tom-tools">
								{stageOpen && !metronome.playing ? null : (
									<div className="tom-pill" data-tom-metronome="true">
										<span
											className="tom-beat-dot"
											data-active={metronome.playing && metronome.beat === 1 ? "true" : "false"}
										/>
										<button
											type="button"
											className="tom-pill-btn"
											data-tom-metronome-toggle="true"
											aria-label={metronome.playing ? t("transportStop") : t("transportPlay")}
											onClick={metronome.toggle}
										>
											{metronome.playing ? t("transportStop") : t("transportPlay")}
										</button>
										<button
											type="button"
											className="tom-pill-btn"
											aria-label="-BPM"
											onClick={() => {
												metronome.setBpm(metronome.bpm - 2);
											}}
										>
											−
										</button>
										<span data-tom-metronome-bpm="true">{t("transportBpm", metronome.bpm)}</span>
										<button
											type="button"
											className="tom-pill-btn"
											aria-label="+BPM"
											onClick={() => {
												metronome.setBpm(metronome.bpm + 2);
											}}
										>
											+
										</button>
										<button
											type="button"
											className="tom-pill-btn"
											data-tom-metronome-tap="true"
											onClick={metronome.tap}
										>
											· {t("transportTapTempo")}
										</button>
									</div>
								)}

								<button
									type="button"
									className="tom-pill"
									style={{ cursor: "pointer" }}
									data-tom-tuner-pill="true"
									aria-pressed={tunerActive}
									onClick={() => {
										setTunerActive((prev) => !prev);
									}}
								>
									<span>
										{t("transportTuner")}:{" "}
										{tunerActive ? `E2 (${t("transportTunerCents", 0)})` : t("transportTunerInTune")}
									</span>
								</button>
							</div>
						)}

						<div className="tom-tools">
							{chatView && chat.reset !== undefined ? (
								<ConfirmPopover
									trigger={
										<button type="button" className="tom-btn small quiet" data-tom-chat-reset="true">
											{t("chatReset")}
										</button>
									}
									title={t("chatResetTitle")}
									text={topic === undefined ? t("chatResetHome") : t("chatResetTopic", topic.title)}
									act={t("chatResetAct")}
									data={{ "data-tom-chat-reset-confirm": "true" }}
									onConfirm={chat.reset}
								/>
							) : null}
							{chatView ? (
								<button
									type="button"
									className="tom-btn small"
									data-tom-chat-open-stage="true"
									onClick={() => {
										actions.openStage?.();
									}}
								>
									{t("openStage")}
								</button>
							) : null}
							{studyView ? (
								<button
									type="button"
									className="tom-btn small"
									data-name="Ask Tom about this topic button"
									data-tom-ask-topic={topic.id}
									onClick={() => {
										actions.openTopicChat(topic.id);
									}}
								>
									{t("studyAskAboutTopic")}
								</button>
							) : null}
							{activeView === "library" ? (
								<button
									type="button"
									className="tom-btn small"
									onClick={() => {
										actions.navigate("settings");
									}}
								>
									{t("libraryStorageSettings")}
								</button>
							) : null}
							{chatView || studyView || activeView === "library" ? null : (
								<button
									type="button"
									className="tom-tag tom-mono"
									style={{ border: "1px solid var(--tom-line-2)", cursor: "pointer" }}
									data-tom-quick-i18n="true"
									onClick={() => {
										actions.navigate("settings");
									}}
								>
									{quickConventionLabel}
								</button>
							)}

							<button
								type="button"
								className="tom-btn small"
								data-tom-theme-toggle="true"
								onClick={handleToggleTheme}
							>
								{effectiveTheme === "dark" ? t("themeLight") : t("themeDark")}
							</button>
						</div>
					</header>

					{missingTopic === undefined ? null : (
						<output className="tom-notice warn" data-tom-topic-missing={missingTopic}>
							{t("topicMissing", missingTopic, snapshot.config.storage.libraryDir)}
						</output>
					)}
					{chatView ? (
						<main className="tom-chat-main">
							<AskTomView
								key={`${topic?.id ?? ""}:${chat.state.kind === "ready" ? chat.state.workspace : ""}`}
								snapshot={snapshot}
								actions={actions}
								translator={translator}
								topic={topic}
								session={chat.state}
								draft={topic === undefined ? draft : undefined}
								onDraftUsed={clearDraft}
							/>
						</main>
					) : null}
					<main className="tom-scroll" hidden={chatView} data-tom-frame={stageOpen ? "fill" : undefined}>
						{activeView === "repertoire" ? (
							<RepertoireView
								snapshot={snapshot}
								actions={actions}
								translator={translator}
								onAsk={(prompt) => {
									setDraft(prompt);
									actions.navigate("home");
								}}
							/>
						) : null}
						{activeView === "stage" ? (
							<StagePage snapshot={snapshot} actions={actions} translator={translator} inner={routeInner} />
						) : null}
						{activeView === "compositions" ? (
							<CompositionView snapshot={snapshot} actions={actions} translator={translator} />
						) : null}
						{activeView === "rhythm" && modules.rhythm ? (
							<RhythmPage
								snapshot={snapshot}
								actions={actions}
								translator={translator}
								studyId={routeInner[0]}
							/>
						) : null}
						{studyView ? (
							<TopicStudyView
								key={topic.id}
								snapshot={snapshot}
								actions={actions}
								translator={translator}
								music={music}
								topicId={topic.id}
							/>
						) : null}
						{activeView === "practice" ? (
							<PracticeLogView snapshot={snapshot} actions={actions} translator={translator} />
						) : null}
						{activeView === "library" ? (
							<LibraryView snapshot={snapshot} actions={actions} translator={translator} />
						) : null}
						{activeView === "mix-lab" ? (
							<MixLabView snapshot={snapshot} actions={actions} translator={translator} />
						) : null}
						{activeView === "collab" ? (
							<AsyncCollabView snapshot={snapshot} actions={actions} translator={translator} />
						) : null}
						{activeView === "settings" ? (
							<SettingsView snapshot={snapshot} actions={actions} translator={translator} />
						) : null}
					</main>
				</div>
			</div>
		</div>
	);
}
