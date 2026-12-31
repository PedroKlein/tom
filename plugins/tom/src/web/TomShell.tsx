import { type JSX, useMemo, useState } from "react";
import type { StudioSnapshot } from "../../contract.ts";
import type { ThemePreference } from "../config/index.ts";
import type { StageKind } from "../stages/index.ts";
import type { TomTopicRef } from "./chat/useTomSession.ts";
import { createTomTranslator, resolveBilingualMode } from "./i18n.ts";
import { useMetronome } from "./metronome.ts";
import type { TomViewId } from "./route.ts";
import { StageView } from "./stage/index.ts";
import { TomLogo } from "./theme/TomLogo.tsx";
import type { StudioActions } from "./types.ts";
import { AskTomView } from "./views/AskTomView.tsx";
import { AsyncCollabView } from "./views/AsyncCollabView.tsx";
import { CompositionView } from "./views/CompositionView.tsx";
import { DrillsEarLabView } from "./views/DrillsEarLabView.tsx";
import { GenreLensView } from "./views/GenreLensView.tsx";
import { LevelProbeView } from "./views/LevelProbeView.tsx";
import { MixLabView } from "./views/MixLabView.tsx";
import { OnboardingView } from "./views/OnboardingView.tsx";
import { RepertoireView } from "./views/RepertoireView.tsx";
import { RhythmLabView } from "./views/RhythmLabView.tsx";
import { SettingsView } from "./views/SettingsView.tsx";
import { SkillsMapView } from "./views/SkillsMapView.tsx";
import "./theme/tokens.css";

export interface TomShellProps {
	readonly snapshot: StudioSnapshot;
	readonly activeView: TomViewId;
	readonly actions: StudioActions;
	readonly topic?: TomTopicRef | undefined;
}

function nextThemePreference(current: ThemePreference): ThemePreference {
	return current === "dark" ? "light" : "dark";
}

export function TomShell({ snapshot, activeView, actions, topic }: TomShellProps): JSX.Element {
	const translator = useMemo(() => createTomTranslator(snapshot.config.i18n), [snapshot.config.i18n]);
	const { t } = translator;
	const metronome = useMetronome(92);
	const [tunerActive, setTunerActive] = useState<boolean>(false);
	const [stageKind, setStageKind] = useState<StageKind>("guitar");
	const [stageSongId, setStageSongId] = useState<string | null>(null);
	const [rhythmGrooveId, setRhythmGrooveId] = useState<string>("bossa-nova-batida");
	const [selectedGenreId, setSelectedGenreId] = useState<string | null>(null);

	const shellActions = useMemo<StudioActions>(
		() => ({
			...actions,
			openStage: (stage, songId) => {
				if (stage !== undefined) {
					setStageKind(stage);
				}

				if (songId !== undefined) {
					setStageSongId(songId);
				}

				actions.navigate("stage");
			},
			openRhythmLab: (grooveId) => {
				if (grooveId !== undefined) {
					setRhythmGrooveId(grooveId);
				}

				actions.navigate("rhythm");
			},
			openGenreLens: (genreId) => {
				if (genreId !== undefined) {
					setSelectedGenreId(genreId);
				}

				actions.navigate("genres");
			},
		}),
		[actions],
	);

	const effectiveTheme = snapshot.config.theme;
	const modules = snapshot.config.modules;
	const hasDrillsModule = modules.drills || modules.earTraining || modules.motifs;
	const collabCount = snapshot.collabThreads.reduce((sum, thread) => sum + thread.comments.length, 0);

	const drillsI18n = useMemo(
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

	const chatView = activeView === "home" || activeView === "topic";
	const repertoireTotal = snapshot.songs.length + (modules.references ? snapshot.references.length : 0);

	const handleToggleTheme = (): void => {
		const nextTheme = nextThemePreference(effectiveTheme);

		void actions.saveConfig({
			...snapshot.config,
			theme: nextTheme,
		});
	};

	const quickConventionLabel = `${translator.locale === "pt-BR" ? "PT-BR" : "EN"} · ${translator.chord("Cmaj7")} / ${translator.chord("Cm7(b5)")}`;

	let sidebarFooterCard: JSX.Element;

	if (activeView === "mix-lab") {
		sidebarFooterCard = (
			<div className="tom-week" data-name="Digital Ear engine status">
				<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
					<strong>{t("mixEngineCardTitle")}</strong>
					<span className="tom-status good">{t("mixTagMeasured")}</span>
				</div>
				<span className="tom-muted">{t("mixEngineCardNote")}</span>
			</div>
		);
	} else if (activeView === "collab") {
		sidebarFooterCard = (
			<div className="tom-week" data-name="Async collaboration note">
				<strong>{t("collabSideCardTitle")}</strong>
				<span className="tom-muted">{t("collabSideCardNote")}</span>
			</div>
		);
	} else {
		sidebarFooterCard = (
			<div className="tom-week" data-name="Weekly key focus card">
				<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
					<strong>{t("weeklyKeyLabel", translator.keyLabel(snapshot.weeklyKey))}</strong>
					<span className="tom-status good">{String(snapshot.practiceLogs.length)}d</span>
				</div>
				<div className="tom-week-bar">
					<div
						className="tom-week-fill"
						style={{
							width: `${String(Math.min(100, Math.max(15, snapshot.practiceLogs.length * 20)))}%`,
						}}
					/>
				</div>
				<span className="tom-muted tom-mono" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
					{snapshot.config.storage.libraryDir} · {t("syncGit")}
				</span>
			</div>
		);
	}

	return (
		<div className="tom-root" data-tom-theme={effectiveTheme}>
			<div className="tom-app">
				<aside className="tom-side" data-name="Tom App sidebar">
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
								aria-current={activeView === "home" ? "page" : undefined}
								onClick={() => {
									actions.navigate("home");
								}}
							>
								<span className="tom-nav-left">{t("askTom")}</span>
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
									aria-current={activeView === "repertoire" ? "page" : undefined}
									onClick={() => {
										actions.navigate("repertoire");
									}}
								>
									<span className="tom-nav-left">{t("repertoire")}</span>
									<span className="tom-nav-count">{String(repertoireTotal)}</span>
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

							{modules.compositions ? (
								<button
									type="button"
									className="tom-nav-item"
									data-tom-nav="compositions"
									aria-current={activeView === "compositions" ? "page" : undefined}
									onClick={() => {
										actions.navigate("compositions");
									}}
								>
									<span className="tom-nav-left">{t("compositions")}</span>
									<span className="tom-nav-count">{String(snapshot.compositions.length)}</span>
								</button>
							) : null}

							{hasDrillsModule || modules.rhythm || modules.skills || modules.genres || modules.mixReports ? (
								<div className="tom-nav-label">{t("mixLabStudiesSection")}</div>
							) : null}

							{hasDrillsModule ? (
								<button
									type="button"
									className="tom-nav-item"
									data-tom-nav="drills"
									aria-current={activeView === "drills" ? "page" : undefined}
									onClick={() => {
										actions.navigate("drills");
									}}
								>
									<span className="tom-nav-left">{t("drillsLab")}</span>
								</button>
							) : null}

							{modules.rhythm ? (
								<button
									type="button"
									className="tom-nav-item"
									data-tom-nav="rhythm"
									aria-current={activeView === "rhythm" ? "page" : undefined}
									onClick={() => {
										actions.navigate("rhythm");
									}}
								>
									<span className="tom-nav-left">{t("rhythmLab")}</span>
								</button>
							) : null}

							{modules.skills ? (
								<>
									<button
										type="button"
										className="tom-nav-item"
										data-tom-nav="skills"
										aria-current={activeView === "skills" ? "page" : undefined}
										onClick={() => {
											actions.navigate("skills");
										}}
									>
										<span className="tom-nav-left">{t("skillsMap")}</span>
										<span className="tom-nav-count">{String(snapshot.skills.length)}</span>
									</button>

									<button
										type="button"
										className="tom-nav-item"
										data-tom-nav="probe"
										aria-current={activeView === "probe" ? "page" : undefined}
										onClick={() => {
											actions.navigate("probe");
										}}
									>
										<span className="tom-nav-left">{t("skillLevelProbe")}</span>
									</button>
								</>
							) : null}

							{modules.genres ? (
								<button
									type="button"
									className="tom-nav-item"
									data-tom-nav="genres"
									aria-current={activeView === "genres" ? "page" : undefined}
									onClick={() => {
										actions.navigate("genres");
									}}
								>
									<span className="tom-nav-left">{t("genres")}</span>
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

							<div className="tom-nav-label">{t("collabNavSection")}</div>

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

							<button
								type="button"
								className="tom-nav-item"
								data-tom-nav="onboarding"
								onClick={() => {
									actions.navigate("onboarding");
								}}
							>
								<span className="tom-nav-left">{t("onboarding")}</span>
							</button>

							<button
								type="button"
								className="tom-nav-item"
								data-tom-nav="settings"
								aria-current={activeView === "settings" ? "page" : undefined}
								onClick={() => {
									actions.navigate("settings");
								}}
							>
								<span className="tom-nav-left">{t("settings")}</span>
							</button>
						</nav>
					</div>

					{sidebarFooterCard}
				</aside>

				<div className="tom-main">
					<header className="tom-top" data-name="Tom App global transport bar">
						{chatView ? (
							<div className="tom-crumb" data-tom-chat-header="true">
								<b>{topic === undefined ? t("askTom") : topic.title}</b>
								<span>· {topic === undefined ? t("chatHomeCrumb") : t("chatTopicCrumb")}</span>
							</div>
						) : null}
						<div className="tom-tools">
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

						<div className="tom-tools">
							{chatView ? (
								<button
									type="button"
									className="tom-btn small"
									data-tom-chat-open-stage="true"
									onClick={() => {
										shellActions.openStage?.();
									}}
								>
									{t("openStage")}
								</button>
							) : null}
							{chatView ? null : (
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

					{chatView ? (
						<main className="tom-chat-main">
							<AskTomView
								key={topic?.id ?? ""}
								snapshot={snapshot}
								actions={shellActions}
								translator={translator}
								topic={topic}
							/>
						</main>
					) : null}
					<main className="tom-scroll" hidden={chatView}>
						{activeView === "repertoire" ? (
							<RepertoireView snapshot={snapshot} actions={shellActions} translator={translator} />
						) : null}
						{activeView === "stage" ? (
							<StageView
								snapshot={snapshot}
								actions={shellActions}
								translator={translator}
								initialStage={stageKind}
								initialSongId={stageSongId}
							/>
						) : null}
						{activeView === "compositions" ? (
							<CompositionView snapshot={snapshot} actions={shellActions} translator={translator} />
						) : null}
						{activeView === "drills" && hasDrillsModule ? (
							<div data-tom-view="drills">
								<DrillsEarLabView
									i18n={drillsI18n}
									onOpenSkillsMap={() => {
										actions.navigate("skills");
									}}
								/>
							</div>
						) : null}
						{activeView === "rhythm" && modules.rhythm ? (
							<div data-tom-view="rhythm">
								<RhythmLabView
									initialGrooveId={rhythmGrooveId}
									onOpenGenreLens={(genreId) => {
										shellActions.openGenreLens?.(genreId);
									}}
								/>
							</div>
						) : null}
						{activeView === "probe" && modules.skills ? (
							<LevelProbeView snapshot={snapshot} actions={shellActions} translator={translator} />
						) : null}
						{activeView === "skills" && modules.skills ? (
							<SkillsMapView snapshot={snapshot} actions={shellActions} translator={translator} />
						) : null}
						{activeView === "genres" && modules.genres ? (
							<GenreLensView
								snapshot={snapshot}
								actions={shellActions}
								translator={translator}
								initialGenreId={selectedGenreId}
							/>
						) : null}
						{activeView === "mix-lab" ? (
							<MixLabView snapshot={snapshot} actions={shellActions} translator={translator} />
						) : null}
						{activeView === "collab" ? (
							<AsyncCollabView snapshot={snapshot} actions={shellActions} translator={translator} />
						) : null}
						{activeView === "settings" ? (
							<SettingsView snapshot={snapshot} actions={shellActions} translator={translator} />
						) : null}
					</main>
				</div>
			</div>
		</div>
	);
}
