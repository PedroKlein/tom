import { BACKGROUND_CONTEXT, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	type AppProps,
	appView,
	type Command,
	command,
	homePath,
	MenuBookIcon,
	navigate,
	pageHold,
	thingPage,
	useCommand,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { homePart } from "@earendil-works/pi-roam/v1/web/home";
import { SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { type JSX, useMemo } from "react";
import { MusicSessionKind, TomApp, TomStudio } from "./contract.ts";
import { messages } from "./messages.ts";
import { tomPlugin } from "./plugin.ts";
import { TomTile } from "./src/web/HomeTile.tsx";
import { TOPIC_CHAT, type TomViewId, tomRoute } from "./src/web/route.ts";
import {
	registerCoverPipelineToolCard,
	registerMusicComposerParts,
	registerMusicEntryRenderers,
	registerStudyEntryRenderers,
	SessionMusicTransportHeader,
} from "./src/web/session/index.ts";
import { TomShell } from "./src/web/TomShell.tsx";
import type { StudioActions } from "./src/web/types.ts";

export { TomApp };

function TomAppView({ route }: AppProps<TomViewId | undefined>): JSX.Element {
	const { t } = useMessages(messages);
	const hold = useHeld(TomStudio, {}, ["snapshot"]);

	const actions = useMemo<StudioActions | null>(() => {
		if (hold.kind !== "ready") {
			return null;
		}

		const { plain } = hold.held;

		return {
			navigate: (view) => {
				route.go(view);
			},
			openTopic: (topicId) => {
				route.go("topic", [topicId]);
			},
			openStage: (stage, songId) => {
				route.go(
					"stage",
					songId === undefined || songId === null ? [stage ?? "guitar"] : [stage ?? "guitar", "song", songId],
				);
			},
			openStudyPractice: (stage, studyId, revision) => {
				route.go("stage", [stage, "study", studyId, revision]);
			},
			openRhythmLab: (studyId) => {
				route.go("rhythm", studyId === undefined ? [] : [studyId]);
			},
			openTopicChat: (topicId) => {
				route.go("topic", [topicId, TOPIC_CHAT]);
			},
			readTopicSpace: async (topic) => plain.readTopicSpace({ topic }, BACKGROUND_CONTEXT),
			readLibraryIndex: async () => plain.readLibraryIndex({}, BACKGROUND_CONTEXT),
			readPracticeSource: async (input) => plain.readPracticeSource(input, BACKGROUND_CONTEXT),
			readRhythmLibrary: async () => plain.readRhythmLibrary({}, BACKGROUND_CONTEXT),
			logPracticeRun: async (input) => plain.logPracticeRun(structuredClone(input), BACKGROUND_CONTEXT),
			proposeWeeklyPlan: async () => plain.proposeWeeklyPlan({}, BACKGROUND_CONTEXT),
			readRoutines: async () => plain.readRoutines({}, BACKGROUND_CONTEXT),
			setRoutines: async (weeklyPlan) => plain.setRoutines({ weeklyPlan }, BACKGROUND_CONTEXT),
			savePracticePattern: async (input) => plain.savePracticePattern(input, BACKGROUND_CONTEXT),
			answerStudyCheck: async (input) => plain.answerStudyCheck(input, BACKGROUND_CONTEXT),
			saveConfig: async (config) => plain.saveConfig(config, BACKGROUND_CONTEXT),
			saveInstrument: async (input) => plain.saveInstrument(input, BACKGROUND_CONTEXT),
			createSong: async (input) => plain.createSong(input, BACKGROUND_CONTEXT),
			createReference: async (input) => plain.createReference(input, BACKGROUND_CONTEXT),
			createComposition: async (input) =>
				plain.createComposition({ ...input, instrumentIds: [...input.instrumentIds] }, BACKGROUND_CONTEXT),
			saveCompositionVersion: async (input) => plain.saveCompositionVersion(input, BACKGROUND_CONTEXT),
			addCompositionTake: async (input) => plain.addCompositionTake(input, BACKGROUND_CONTEXT),
			addStudyQuestion: async (input) => plain.addStudyQuestion(input, BACKGROUND_CONTEXT),
			toggleStudyQuestion: async (input) => plain.toggleStudyQuestion(input, BACKGROUND_CONTEXT),
			saveMixReport: async (report) =>
				plain.saveMixReport(
					structuredClone(report) as Parameters<typeof plain.saveMixReport>[0],
					BACKGROUND_CONTEXT,
				),
			analyzeMixBounce: async (input) => plain.analyzeMixBounce(input, BACKGROUND_CONTEXT),
			linkMixStudy: async (input) => plain.linkMixStudy(input, BACKGROUND_CONTEXT),
			recordPracticeLog: async (input) =>
				plain.recordPracticeLog({ ...input, blocks: [...input.blocks] }, BACKGROUND_CONTEXT),
			updateSkillStatus: async (input) => plain.updateSkillStatus(input, BACKGROUND_CONTEXT),
			addPinnedComment: async (input) => plain.addPinnedComment(input, BACKGROUND_CONTEXT),
			proposeTabEdit: async (input) => plain.proposeTabEdit(input, BACKGROUND_CONTEXT),
			resolveTabEdit: async (input) => plain.resolveTabEdit(input, BACKGROUND_CONTEXT),
			assignPracticeItem: async (input) => plain.assignPracticeItem(input, BACKGROUND_CONTEXT),
			verifySkillAsTeacher: async (input) => plain.verifySkillAsTeacher(input, BACKGROUND_CONTEXT),
			shareBandBundle: async (input) => plain.shareBandBundle(input, BACKGROUND_CONTEXT),
			scanObsidian: async (vaultDir) => plain.scanObsidian({ vaultDir }, BACKGROUND_CONTEXT),
			importObsidian: async (vaultDir) => plain.importObsidian({ vaultDir }, BACKGROUND_CONTEXT),
			runHealthCheck: async () => plain.runHealthCheck({}, BACKGROUND_CONTEXT),
			refresh: async () => plain.refresh({}, BACKGROUND_CONTEXT),
			decideStudies: async (input) => plain.decideStudies(input, BACKGROUND_CONTEXT),
			study: {
				accept: async (input) => plain.acceptStudy(input, BACKGROUND_CONTEXT),
				drop: async (input) => plain.dropStudy(input, BACKGROUND_CONTEXT),
				edit: async (input) => plain.editStudy(input, BACKGROUND_CONTEXT),
				read: async (input) => plain.readStudyRevision(input, BACKGROUND_CONTEXT),
			},
		};
	}, [hold, route]);

	if (hold.kind === "loading") {
		return (
			<div className="tom-root" data-tom-theme="light" style={{ padding: "24px" }}>
				<p>{t("loading")}</p>
			</div>
		);
	}

	if (hold.kind !== "ready" || actions === null) {
		const message = hold.kind === "failed" ? hold.error : t("emptyState");

		return (
			<div className="tom-root" data-tom-theme="light" style={{ padding: "24px" }}>
				<p role="alert">{message}</p>
			</div>
		);
	}

	const snapshot = hold.held.data.snapshot;
	const topicId = route.value === "topic" ? route.inner[0] : undefined;
	const topic = snapshot.topics.find(({ id }) => id === topicId);
	const activeView: TomViewId = route.value === "topic" && topic === undefined ? "home" : (route.value ?? "home");

	return (
		<TomShell
			snapshot={snapshot}
			activeView={activeView}
			actions={actions}
			topic={topic}
			topicMode={route.inner[1] === TOPIC_CHAT ? "chat" : "study"}
			routeInner={route.inner}
			missingTopic={topicId !== undefined && topic === undefined ? topicId : undefined}
		/>
	);
}

const OpenTom: Command = {
	id: tomPlugin.id("open"),
	title: messages.message("openTom"),
	icon: MenuBookIcon,
};

function OpenTomCommand(): null {
	useCommand(OpenTom, () => {
		navigate(homePath([], TomApp));
	});

	return null;
}

export default defineFacet((_host, self) => {
	appView(self, {
		id: TomApp,
		title: messages.message("app"),
		icon: MenuBookIcon,
		component: TomAppView,
		route: tomRoute,
	});

	command(self, OpenTom);
	pageHold(self, OpenTomCommand);
	homePart(self, { slot: "tile", part: tomPlugin.id("tile"), component: TomTile });

	thingPage(self, MusicSessionKind, {
		title: messages.message("musicSessionThing"),
		icon: MenuBookIcon,
		views: [],
	});

	self.contribute(SessionParts, [
		{
			slot: "header",
			part: tomPlugin.id("music-transport-header"),
			component: SessionMusicTransportHeader,
		},
	]);

	registerCoverPipelineToolCard(self);
	registerMusicEntryRenderers(self);
	registerStudyEntryRenderers(self);
	registerMusicComposerParts(self);

	self.contribute(Translations, messages.translations);
});
