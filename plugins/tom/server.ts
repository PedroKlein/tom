import { access } from "node:fs/promises";
import path from "node:path";
import {
	allow,
	type Ctx,
	constant,
	defineFacet,
	deny,
	forbidden,
	invalid,
	method,
	obj,
	type PiRoamPrincipal,
	str,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import {
	AddCompositionTakeInputSchema,
	AddPinnedCommentInputSchema,
	AddStudyQuestionInputSchema,
	AnalyzeMixBounceInputSchema,
	AssignPracticeItemInputSchema,
	CreateCompositionInputSchema,
	CreateReferenceInputSchema,
	CreateSongInputSchema,
	InstrumentFamilySchema,
	LinkMixStudyInputSchema,
	MixReportSchema,
	MusicSessionContextSchema,
	MusicSessionKind,
	ObsidianImportSummarySchema,
	ObsidianPreviewSchema,
	ProposeTabEditInputSchema,
	RecordPracticeLogInputSchema,
	ResolveTabEditInputSchema,
	SaveCompositionVersionInputSchema,
	ShareBandBundleInputSchema,
	type StudioSnapshot,
	StudioSnapshotSchema,
	ToggleStudyQuestionInputSchema,
	TomConfigSchema,
	TomStudio,
	type ToolHealthReport,
	ToolHealthReportSchema,
	UpdateSkillStatusInputSchema,
	VerifySkillAsTeacherInputSchema,
} from "./contract.ts";
import { tomPlugin } from "./plugin.ts";
import { serveTomChat } from "./src/chat/server.ts";
import {
	addPinnedCommentToThread,
	assignPracticeItemInThread,
	CollabModeError,
	CollabPermissionError,
	CollabStore,
	type CollabThread,
	CollabValidationError,
	proposeTabEditInThread,
	resolveTabEditInThread,
	shareBandBundleInThread,
	verifySkillAsTeacherInThread,
} from "./src/collab/index.ts";
import {
	CONFIG_FILE_NAME,
	createDefaultTomConfig,
	expandHomePath,
	loadTomConfig,
	saveTomConfig,
	type TomConfig,
	type TomStorageConfig,
} from "./src/config/index.ts";
import {
	type Composition,
	HumanAuthorshipError,
	type Instrument,
	type MixReport,
	type Reference,
	type Skill,
	type Song,
} from "./src/domain/index.ts";
import { importObsidianVault, scanObsidianVault } from "./src/importer/index.ts";
import {
	applySkillTransition,
	buildWeeklyRoutineSummary,
	recomputeSkillStatuses,
	recordPracticeSession,
	SkillTransitionError,
	type WeeklyRoutineSummary,
} from "./src/learnharness/index.ts";
import { LearnerStore, type LearnerUpdate, type StudyItem, StudyStore, TopicStore } from "./src/library/index.ts";
import { initialLibraryDir, serveActiveLibrary, TomActiveLibrary } from "./src/server/active-library.ts";
import { adaptationRpc, runScheduledRoutines } from "./src/server/adaptation.ts";
import { coachRpc, serveCoach } from "./src/server/coach.ts";
import { serveLearn } from "./src/server/learn.ts";
import { livePracticeRpc } from "./src/server/live-practice.ts";
import { analyzeLocalWavMix } from "./src/server/mix-analyzer.ts";
import { serveSongMedia } from "./src/server/song-media.ts";
import { studyRpc } from "./src/server/study-rpc.ts";
import { studySpaceRpc } from "./src/server/study-space.ts";
import { serveTakes } from "./src/server/takes.ts";
import { checkTomAudioToolHealth } from "./src/server/tool-health.ts";
import { transcribeRpc } from "./src/server/transcribe.ts";
import { resolveInsideDir, sanitizeSlug, TomLibraryStore } from "./src/store/index.ts";

async function hasSavedConfigFile(libraryDir: string): Promise<boolean> {
	try {
		const resolved = expandHomePath(libraryDir);
		const configPath = resolveInsideDir(resolved, CONFIG_FILE_NAME);

		await access(configPath);

		return true;
	} catch {
		return false;
	}
}

function emptyHealthReport(): ToolHealthReport {
	return {
		checkedAt: new Date(0).toISOString(),
		readyCount: 0,
		totalCount: 6,
		recommendedCommand: "curl -LsSf https://astral.sh/uv/install.sh | sh",
		items: [],
	};
}

function createInitialSnapshot(libraryDir: string): StudioSnapshot {
	const weeklyPlan = buildWeeklyRoutineSummary({ songs: [], skills: [] });

	return {
		config: createDefaultTomConfig({ storage: { libraryDir } }),
		onboardingCompleted: false,
		weeklyKey: weeklyPlan.weeklyKey.key,
		weeklyPlan: structuredClone(weeklyPlan) as StudioSnapshot["weeklyPlan"],
		instruments: [],
		songs: [],
		compositions: [],
		references: [],
		skills: [],
		practiceLogs: [],
		mixReports: [],
		collabThreads: [],
		studies: [],
		topics: [],
		learnerUpdates: [],
		toolHealth: emptyHealthReport(),
	};
}

function defaultLayersForFamily(family: Instrument["family"]): Instrument["defaultStageLayers"] {
	if (family === "guitar") {
		return ["standard", "tab", "chords", "fingerings"];
	}

	if (family === "piano") {
		return ["standard", "chords"];
	}

	return ["standard", "chords", "lyrics"];
}

function toMutableSnapshot(value: {
	readonly config: TomConfig;
	readonly onboardingCompleted: boolean;
	readonly weeklyKey: string;
	readonly weeklyPlan: WeeklyRoutineSummary;
	readonly instruments: readonly Instrument[];
	readonly songs: readonly Song[];
	readonly compositions: readonly Composition[];
	readonly references: readonly Reference[];
	readonly skills: readonly Skill[];
	readonly practiceLogs: readonly unknown[];
	readonly mixReports: readonly MixReport[];
	readonly collabThreads: readonly CollabThread[];
	readonly studies: readonly StudyItem[];
	readonly topics: StudioSnapshot["topics"];
	readonly learnerUpdates: readonly LearnerUpdate[];
	readonly toolHealth: ToolHealthReport;
}): StudioSnapshot {
	return structuredClone(value) as StudioSnapshot;
}

async function loadStudioSnapshot(
	libraryDir: string,
	cachedHealth: ToolHealthReport | undefined,
): Promise<StudioSnapshot> {
	const [config, onboardingCompleted, toolHealth] = await Promise.all([
		loadTomConfig(libraryDir),
		hasSavedConfigFile(libraryDir),
		cachedHealth !== undefined && cachedHealth.items.length > 0
			? Promise.resolve(cachedHealth)
			: checkTomAudioToolHealth(),
	]);

	await runScheduledRoutines(config, new Date());

	const store = new TomLibraryStore(config.storage.libraryDir);
	const learnerStore = new LearnerStore(config.storage.libraryDir);
	const collabStore = new CollabStore(config.storage.libraryDir);

	const studyStore = new StudyStore(config.storage.libraryDir);
	await studyStore.reconcileExternalEdits();

	const [
		instruments,
		songs,
		compositions,
		references,
		learnerSkills,
		practiceLogs,
		mixReports,
		storedCollabThreads,
		studyListing,
		topics,
		learnerUpdates,
	] = await Promise.all([
		store.listInstruments(),
		store.listSongs(),
		store.listCompositions(),
		store.listReferences(),
		learnerStore.readSkills(),
		store.listPracticeLogs(),
		store.listMixReports(),
		collabStore.listThreads(),
		studyStore.listStudies({ includeDropped: true }),
		new TopicStore(config.storage.libraryDir).listTopics(),
		learnerStore.listUpdates(),
	]);

	const skills = recomputeSkillStatuses(learnerSkills.skills);
	const collabThreads = storedCollabThreads;
	const weeklyPlan = buildWeeklyRoutineSummary({ songs, skills });

	return toMutableSnapshot({
		config,
		onboardingCompleted,
		weeklyKey: weeklyPlan.weeklyKey.key,
		weeklyPlan,
		instruments,
		songs,
		compositions,
		references,
		skills,
		practiceLogs,
		mixReports,
		collabThreads,
		studies: studyListing.items,
		topics: topics.map(({ id, title, studyIds }) => ({
			id,
			title,
			studyCount: studyIds.length,
			studyIds: [...studyIds],
		})),
		learnerUpdates,
		toolHealth,
	});
}

async function personOnly<T>(ctx: { readonly principal?: PiRoamPrincipal }, fn: () => Promise<T>): Promise<T> {
	if (ctx.principal?.kind !== "person") {
		throw forbidden("Tom: only a person writes compositions, practice logs and skill evidence here");
	}

	return fn();
}

const MusicSessionValue = tomPlugin.thingValue(MusicSessionKind, "context", {
	version: 1,
	schema: MusicSessionContextSchema,
	empty: {},
});

const StudioLocal = tomPlugin.local("studio-local", {
	version: 1,
	params: {},
	members: {
		snapshot: StudioSnapshotSchema,
		saveConfig: method(TomConfigSchema, StudioSnapshotSchema),
		saveInstrument: method(
			obj({
				id: str({ min: 0, max: 120 }),
				name: str({ min: 1, max: 160 }),
				family: InstrumentFamilySchema,
				tuning: str({ max: 120 }),
			}),
			StudioSnapshotSchema,
		),
		createSong: method(CreateSongInputSchema, StudioSnapshotSchema),
		createReference: method(CreateReferenceInputSchema, StudioSnapshotSchema),
		createComposition: method(CreateCompositionInputSchema, StudioSnapshotSchema),
		saveCompositionVersion: method(SaveCompositionVersionInputSchema, StudioSnapshotSchema),
		addCompositionTake: method(AddCompositionTakeInputSchema, StudioSnapshotSchema),
		addStudyQuestion: method(AddStudyQuestionInputSchema, StudioSnapshotSchema),
		toggleStudyQuestion: method(ToggleStudyQuestionInputSchema, StudioSnapshotSchema),
		saveMixReport: method(MixReportSchema, StudioSnapshotSchema),
		analyzeMixBounce: method(AnalyzeMixBounceInputSchema, StudioSnapshotSchema),
		linkMixStudy: method(LinkMixStudyInputSchema, StudioSnapshotSchema),
		recordPracticeLog: method(RecordPracticeLogInputSchema, StudioSnapshotSchema),
		updateSkillStatus: method(UpdateSkillStatusInputSchema, StudioSnapshotSchema),
		addPinnedComment: method(AddPinnedCommentInputSchema, StudioSnapshotSchema),
		proposeTabEdit: method(ProposeTabEditInputSchema, StudioSnapshotSchema),
		resolveTabEdit: method(ResolveTabEditInputSchema, StudioSnapshotSchema),
		assignPracticeItem: method(AssignPracticeItemInputSchema, StudioSnapshotSchema),
		verifySkillAsTeacher: method(VerifySkillAsTeacherInputSchema, StudioSnapshotSchema),
		shareBandBundle: method(ShareBandBundleInputSchema, StudioSnapshotSchema),
		scanObsidian: method(obj({ vaultDir: str({ min: 1, max: 1000 }) }), ObsidianPreviewSchema),
		importObsidian: method(obj({ vaultDir: str({ min: 1, max: 1000 }) }), ObsidianImportSummarySchema),
		runHealthCheck: method(obj({}), ToolHealthReportSchema),
		refresh: method(obj({}), StudioSnapshotSchema),
	},
});

export default defineFacet((host) => {
	serveActiveLibrary(host);

	const activeStorage = async (ctx: Ctx<PiRoamPrincipal>): Promise<TomStorageConfig> => {
		const active = await ctx.get(TomActiveLibrary, {});

		try {
			return (await loadTomConfig(await active.libraryDir({}, ctx))).storage;
		} finally {
			active.release();
		}
	};

	serveTomChat(host, async (ctx) => (await activeStorage(ctx)).libraryDir);
	serveTakes(host, async (ctx) => (await activeStorage(ctx)).recordingsDir);
	serveLearn(host, activeStorage);
	serveSongMedia(host, activeStorage);
	serveCoach(host);

	thingServer(host, MusicSessionKind, {
		values: [MusicSessionValue],
		making: async ({ thing, input }, ctx) => {
			await MusicSessionValue.start(thing, input, ctx);
		},
		implement: ({ thing, self }) => {
			const stored = MusicSessionValue.at(self, thing);

			return {
				context: () => stored.value,
				update: async (next, ctx) => stored.update((current) => ({ ...current, ...next }), ctx),
			};
		},
	});

	host.serve(StudioLocal, (_params, self) => {
		let activeLibraryDir = initialLibraryDir();
		const active = self.get(TomActiveLibrary, {});
		let cachedHealth: ToolHealthReport | undefined;
		let reloadSeq = 0;
		let mutationQueue: Promise<unknown> = Promise.resolve();
		const snapshot = self.writable<StudioSnapshot>(createInitialSnapshot(activeLibraryDir));

		const runSerialized = async <T>(fn: () => Promise<T>): Promise<T> => {
			const next = mutationQueue.then(fn, fn);

			mutationQueue = next.then(
				() => undefined,
				() => undefined,
			);

			return next;
		};

		const reload = async (): Promise<StudioSnapshot> => {
			const seq = ++reloadSeq;
			const next = await loadStudioSnapshot(activeLibraryDir, cachedHealth);
			cachedHealth = next.toolHealth;

			if (seq === reloadSeq) {
				snapshot.set(next);
			}

			return next;
		};

		const getStore = (): TomLibraryStore => new TomLibraryStore(snapshot.value.config.storage.libraryDir);
		const getLearnerStore = (): LearnerStore => new LearnerStore(snapshot.value.config.storage.libraryDir);
		const getCollabStore = (): CollabStore => new CollabStore(snapshot.value.config.storage.libraryDir);

		const loadOrInitCollabThread = async (itemId: string): Promise<CollabThread> => {
			const collabStore = getCollabStore();
			const stored = await collabStore.getThread(itemId);

			if (stored !== undefined) {
				return stored;
			}

			const fallback = snapshot.value.collabThreads.find((t) => t.itemId === itemId);

			if (fallback === undefined) {
				throw invalid("args", `Collab thread "${itemId}" not found.`);
			}

			return fallback;
		};

		const mapCollabError = (error: unknown): never => {
			if (
				error instanceof CollabPermissionError ||
				error instanceof CollabValidationError ||
				error instanceof CollabModeError ||
				error instanceof HumanAuthorshipError ||
				error instanceof SkillTransitionError
			) {
				throw invalid("args", error.message);
			}

			throw error;
		};

		self.onLive(async (ctx) => {
			activeLibraryDir = await active.libraryDir({}, ctx);
			await reload();
		});

		return {
			snapshot: self.derive([snapshot], ([current]) => current),
			saveConfig: async (nextConfig: TomConfig, ctx) =>
				runSerialized(async () => {
					const saved = await saveTomConfig(nextConfig);
					await active.choose({ libraryDir: saved.storage.libraryDir }, ctx);
					activeLibraryDir = saved.storage.libraryDir;

					return reload();
				}),
			saveInstrument: async ({ id, name, family, tuning }) => {
				const store = getStore();
				const now = new Date().toISOString();
				const slug = id.trim().length > 0 ? sanitizeSlug(id) : sanitizeSlug(name);
				const existing = await store.getInstrument(slug);
				const defaultLayers = defaultLayersForFamily(family);

				const instrument: Instrument = {
					id: slug,
					name: name.trim(),
					family,
					...(tuning.trim().length > 0 ? { tuning: tuning.trim() } : {}),
					bindings: existing?.bindings ?? {},
					defaultStageLayers: existing?.defaultStageLayers ?? defaultLayers,
					createdAt: existing?.createdAt ?? now,
					updatedAt: now,
				};

				await store.saveInstrument(instrument);

				return reload();
			},
			createSong: async (input) => {
				const store = getStore();
				const now = new Date().toISOString();
				const id = sanitizeSlug(`${input.title}-${input.artist}`);

				const song: Song = {
					id,
					title: input.title.trim(),
					artist: input.artist.trim(),
					instrumentIds:
						input.instrumentId !== undefined && input.instrumentId.length > 0 ? [input.instrumentId] : [],
					genreIds: input.genreId !== undefined && input.genreId.length > 0 ? [input.genreId] : [],
					state: input.state,
					key: input.key.trim(),
					...(input.bpmCurrent !== undefined ? { bpmCurrent: input.bpmCurrent } : {}),
					...(input.bpmTarget !== undefined ? { bpmTarget: input.bpmTarget } : {}),
					bpmHistory: input.bpmCurrent !== undefined ? [{ date: now, bpm: input.bpmCurrent }] : [],
					...(input.sourceUrl !== undefined && input.sourceUrl.trim().length > 0
						? { sourceUrl: input.sourceUrl.trim() }
						: {}),
					sections: [],
					focusClips: [],
					verifiedBars: [],
					...(input.notes !== undefined && input.notes.trim().length > 0 ? { notes: input.notes.trim() } : {}),
					lastPracticedAt: now,
					createdAt: now,
					updatedAt: now,
				};

				await store.saveSong(song);

				return reload();
			},
			createReference: async (input) => {
				const store = getStore();
				const now = new Date().toISOString();
				const id = sanitizeSlug(`${input.title}-${input.artist}`);

				const reference: Reference = {
					id,
					title: input.title.trim(),
					artist: input.artist.trim(),
					purpose: input.purpose,
					genreIds: input.genreId !== undefined && input.genreId.length > 0 ? [input.genreId] : [],
					...(input.sourceUrl !== undefined && input.sourceUrl.trim().length > 0
						? { sourceUrl: input.sourceUrl.trim() }
						: {}),
					...(input.notes !== undefined && input.notes.trim().length > 0 ? { notes: input.notes.trim() } : {}),
					createdAt: now,
					updatedAt: now,
				};

				await store.saveReference(reference);

				return reload();
			},
			createComposition: async (input) => {
				const store = getStore();
				const now = new Date().toISOString();
				const id = sanitizeSlug(input.title);

				const composition: Composition = {
					id,
					title: input.title.trim(),
					intention: input.intention.trim(),
					instrumentIds: [...input.instrumentIds],
					key: input.key.trim(),
					meter: input.meter.trim(),
					bpm: input.bpm,
					originalVersion: {
						version: 1,
						createdAt: now,
						authorship: { author: "human", source: "human-written" },
						lyrics: input.lyrics,
						lyricsFile: "lyrics-v1.md",
						...(input.chordNotes !== undefined ? { chordNotes: input.chordNotes } : {}),
					},
					versions: [],
					takes: [],
					mixBounces: [],
					studyQuestions: [],
					createdAt: now,
					updatedAt: now,
				};

				await store.saveComposition(composition);

				return reload();
			},
			saveCompositionVersion: async (input) => {
				const store = getStore();
				const existing = await store.getComposition(input.compositionId);

				if (existing === undefined) {
					throw invalid("args", `Composition "${input.compositionId}" not found.`);
				}

				const now = new Date().toISOString();
				const maxVersion = existing.versions.reduce((max, item) => Math.max(max, item.version), 1);
				const nextVersion = maxVersion + 1;

				const updated: Composition = {
					...existing,
					versions: [
						...existing.versions,
						{
							version: nextVersion,
							createdAt: now,
							authorship: { author: "human", source: "human-written" },
							lyrics: input.lyrics,
							lyricsFile: `lyrics-v${String(nextVersion)}.md`,
							...(input.chordNotes !== undefined ? { chordNotes: input.chordNotes } : {}),
							...(input.melodyNotes !== undefined ? { melodyNotes: input.melodyNotes } : {}),
							...(input.notes !== undefined ? { notes: input.notes } : {}),
						},
					],
					updatedAt: now,
				};

				await store.saveComposition(updated);

				return reload();
			},
			addCompositionTake: async (input) => {
				const store = getStore();
				const existing = await store.getComposition(input.compositionId);

				if (existing === undefined) {
					throw invalid("args", `Composition "${input.compositionId}" not found.`);
				}

				const now = new Date().toISOString();
				const takeNum = existing.takes.length + 1;
				const recordingsDir = snapshot.value.config.storage.recordingsDir;
				const cleanFile = input.fileName.trim().replace(/^[/\\]+/u, "");

				const updated: Composition = {
					...existing,
					takes: [
						...existing.takes,
						{
							id: `take-${String(takeNum).padStart(2, "0")}-${String(Date.now())}`,
							recordedAt: now,
							recordingPath: `${recordingsDir}/${existing.id}/${cleanFile}`,
							...(input.durationSec !== undefined ? { durationSec: input.durationSec } : {}),
							...(input.notes !== undefined && input.notes.trim().length > 0
								? { notes: input.notes.trim() }
								: {}),
						},
					],
					updatedAt: now,
				};

				await store.saveComposition(updated);

				return reload();
			},
			addStudyQuestion: async (input) => {
				const store = getStore();
				const existing = await store.getComposition(input.compositionId);

				if (existing === undefined) {
					throw invalid("args", `Composition "${input.compositionId}" not found.`);
				}

				const now = new Date().toISOString();

				const updated: Composition = {
					...existing,
					studyQuestions: [
						...existing.studyQuestions,
						{
							id: `sq-${String(Date.now())}`,
							question: input.question.trim(),
							resolved: false,
							createdAt: now,
						},
					],
					updatedAt: now,
				};

				await store.saveComposition(updated);

				return reload();
			},
			toggleStudyQuestion: async (input) => {
				const store = getStore();
				const existing = await store.getComposition(input.compositionId);

				if (existing === undefined) {
					throw invalid("args", `Composition "${input.compositionId}" not found.`);
				}

				const now = new Date().toISOString();

				const updated: Composition = {
					...existing,
					studyQuestions: existing.studyQuestions.map((sq) =>
						sq.id === input.questionId ? { ...sq, resolved: !sq.resolved } : sq,
					),
					updatedAt: now,
				};

				await store.saveComposition(updated);

				return reload();
			},
			saveMixReport: async (report) => {
				const store = getStore();
				await store.saveMixReport(report);

				return reload();
			},
			analyzeMixBounce: async (input) => {
				const store = getStore();
				const cleanBounce = input.bouncePath.trim();

				const cleanRef =
					input.referencePath !== undefined && input.referencePath.trim().length > 0
						? input.referencePath.trim()
						: undefined;

				let metrics: MixReport["metrics"];

				try {
					metrics = await analyzeLocalWavMix(cleanBounce, cleanRef);
				} catch (error) {
					throw invalid("args", error instanceof Error ? error.message : String(error));
				}

				const now = new Date().toISOString();
				const baseName = path.basename(cleanBounce, path.extname(cleanBounce));
				const id = sanitizeSlug(`${baseName}-${String(Date.now())}`);

				const report: MixReport = {
					id,
					bouncePath: cleanBounce,
					...(cleanRef !== undefined ? { referencePath: cleanRef } : {}),
					metrics,
					...(input.notes !== undefined && input.notes.trim().length > 0 ? { notes: input.notes.trim() } : {}),
					createdAt: now,
					updatedAt: now,
				};

				await store.saveMixReport(report);

				return reload();
			},
			linkMixStudy: async (input) => {
				const store = getStore();
				const existing = await store.getMixReport(input.reportId);

				if (existing === undefined) {
					throw invalid("args", `MixReport "${input.reportId}" not found.`);
				}

				const updated: MixReport = {
					...existing,
					linkedStudyId: input.studyId.trim(),
					updatedAt: new Date().toISOString(),
				};

				await store.saveMixReport(updated);

				return reload();
			},
			recordPracticeLog: async (input) => {
				const store = getStore();
				const entry = await recordPracticeSession(store, input);

				for (const block of entry.blocks) {
					if (block.kind === "song" && block.itemId !== undefined) {
						const existingSong = await store.getSong(block.itemId);

						if (existingSong !== undefined) {
							const nextHistory =
								block.bpmAchieved !== undefined
									? [...existingSong.bpmHistory, { date: entry.date, bpm: block.bpmAchieved }]
									: existingSong.bpmHistory;

							await store.saveSong({
								...existingSong,
								lastPracticedAt: entry.date,
								...(block.bpmAchieved !== undefined ? { bpmCurrent: block.bpmAchieved } : {}),
								bpmHistory: nextHistory,
								state: existingSong.state === "rusty" ? "practicing" : existingSong.state,
								updatedAt: entry.date,
							});
						}
					}
				}

				return reload();
			},
			updateSkillStatus: async (input) => {
				const learner = getLearnerStore();
				const { skills: existing, revision } = await learner.readSkills();

				let nextSkills: readonly Skill[];

				try {
					nextSkills = applySkillTransition(existing, input);
				} catch (error) {
					if (error instanceof SkillTransitionError) {
						throw invalid("args", error.message);
					}

					throw error;
				}

				await learner.saveSkills(nextSkills, revision);

				return reload();
			},
			addPinnedComment: async (input) =>
				runSerialized(async () => {
					const collabStore = getCollabStore();
					const thread = await loadOrInitCollabThread(input.itemId);

					try {
						const updated = addPinnedCommentToThread(thread, input);
						await collabStore.saveThread(updated);
					} catch (error) {
						mapCollabError(error);
					}

					return reload();
				}),
			proposeTabEdit: async (input) =>
				runSerialized(async () => {
					const collabStore = getCollabStore();
					const thread = await loadOrInitCollabThread(input.itemId);

					try {
						const updated = proposeTabEditInThread(thread, input);
						await collabStore.saveThread(updated);
					} catch (error) {
						mapCollabError(error);
					}

					return reload();
				}),
			resolveTabEdit: async (input) =>
				runSerialized(async () => {
					const collabStore = getCollabStore();
					const thread = await loadOrInitCollabThread(input.itemId);

					try {
						const updated = resolveTabEditInThread(thread, input);
						await collabStore.saveThread(updated);
					} catch (error) {
						mapCollabError(error);
					}

					return reload();
				}),
			assignPracticeItem: async (input) =>
				runSerialized(async () => {
					const collabStore = getCollabStore();
					const thread = await loadOrInitCollabThread(input.itemId);

					try {
						const updated = assignPracticeItemInThread(thread, input);
						await collabStore.saveThread(updated);
					} catch (error) {
						mapCollabError(error);
					}

					return reload();
				}),
			verifySkillAsTeacher: async (input) =>
				runSerialized(async () => {
					const learner = getLearnerStore();
					const collabStore = getCollabStore();
					const thread = await loadOrInitCollabThread(input.itemId);
					const { skills: existingSkills, revision } = await learner.readSkills();

					try {
						const result = verifySkillAsTeacherInThread(thread, existingSkills, input);

						await learner.saveSkills(result.skills, revision);

						await collabStore.saveThread(result.thread);
					} catch (error) {
						mapCollabError(error);
					}

					return reload();
				}),
			shareBandBundle: async (input) =>
				runSerialized(async () => {
					const collabStore = getCollabStore();
					const thread = await loadOrInitCollabThread(input.itemId);

					try {
						const updated = shareBandBundleInThread(thread, input);
						await collabStore.saveThread(updated);
					} catch (error) {
						mapCollabError(error);
					}

					return reload();
				}),
			scanObsidian: async ({ vaultDir }) => {
				const preview = await scanObsidianVault(vaultDir);

				const chordGridBlocks = [
					...preview.songs,
					...preview.compositions,
					...preview.references,
					...preview.rhythmPatterns,
				].reduce((sum, item) => sum + item.chordGrids.length, 0);

				const totalFiles =
					preview.counts.songs +
					preview.counts.compositions +
					preview.counts.references +
					preview.counts.rhythmPatterns +
					preview.counts.skippedFiles;

				return {
					vaultDir: preview.vaultDir,
					counts: {
						totalFiles,
						songs: preview.counts.songs,
						compositions: preview.counts.compositions,
						references: preview.counts.references,
						drills: 0,
						motifs: 0,
						skills: 0,
						genres: preview.counts.genres,
						rhythmPatterns: preview.counts.rhythmPatterns,
						chordGridBlocks,
					},
					genreNames: preview.genres.map((genre) => genre.name),
					warningsCount: preview.warnings.length,
					warningSamples: preview.warnings
						.slice(0, 10)
						.map((warning) => `${warning.relativePath}: ${warning.message}`),
				};
			},
			importObsidian: async ({ vaultDir }) => {
				const store = getStore();
				const result = await importObsidianVault(vaultDir, store);
				const nextSnapshot = await reload();

				return {
					vaultDir: result.preview.vaultDir,
					createdTotal: result.totalCreated,
					updatedTotal: result.totalUpdated,
					warningsCount: result.warnings.length,
					snapshot: nextSnapshot,
				};
			},
			runHealthCheck: async () => {
				cachedHealth = await checkTomAudioToolHealth();
				snapshot.set({ ...snapshot.value, toolHealth: cachedHealth });

				return cachedHealth;
			},
			refresh: async () => reload(),
		};
	});

	host.serve(
		TomStudio,
		(_params, _principal, _admitted, self) => {
			const local = self.get(StudioLocal, {});

			const study = studyRpc({
				runtime: self.registry(ServerRuntime),
				config: () => local.snapshot.value.config,
				refresh: async (ctx) => local.refresh({}, ctx),
			});

			return {
				...study,
				...studySpaceRpc(() => local.snapshot.value.config.storage.libraryDir),
				...livePracticeRpc(
					() => local.snapshot.value.config,
					async (ctx) => local.refresh({}, ctx),
					self.get(SignIns, {}),
				),
				...adaptationRpc(
					() => local.snapshot.value.config,
					async (ctx) => local.refresh({}, ctx),
				),
				...transcribeRpc(() => local.snapshot.value.config, self.registry(ServerRuntime)),
				...coachRpc({
					config: () => local.snapshot.value.config,
					runtime: self.registry(ServerRuntime),
					refresh: async (ctx) => local.refresh({}, ctx),
				}),
				snapshot: self.derive([local.snapshot], ([current]) => current),
				saveConfig: async (config, ctx) => local.saveConfig(config, ctx),
				saveInstrument: async ({ id, name, family, tuning }, ctx) =>
					local.saveInstrument({ id: id ?? "", name, family, tuning: tuning ?? "" }, ctx),
				createSong: async (input, ctx) => local.createSong(input, ctx),
				createReference: async (input, ctx) => local.createReference(input, ctx),
				createComposition: async (input, ctx) => personOnly(ctx, async () => local.createComposition(input, ctx)),
				saveCompositionVersion: async (input, ctx) =>
					personOnly(ctx, async () => local.saveCompositionVersion(input, ctx)),
				addCompositionTake: async (input, ctx) => personOnly(ctx, async () => local.addCompositionTake(input, ctx)),
				addStudyQuestion: async (input, ctx) => local.addStudyQuestion(input, ctx),
				toggleStudyQuestion: async (input, ctx) => local.toggleStudyQuestion(input, ctx),
				saveMixReport: async (input, ctx) => local.saveMixReport(input, ctx),
				analyzeMixBounce: async (input, ctx) => local.analyzeMixBounce(input, ctx),
				linkMixStudy: async (input, ctx) => local.linkMixStudy(input, ctx),
				recordPracticeLog: async (input, ctx) => personOnly(ctx, async () => local.recordPracticeLog(input, ctx)),
				updateSkillStatus: async (input, ctx) => personOnly(ctx, async () => local.updateSkillStatus(input, ctx)),
				addPinnedComment: async (input, ctx) => local.addPinnedComment(input, ctx),
				proposeTabEdit: async (input, ctx) => local.proposeTabEdit(input, ctx),
				resolveTabEdit: async (input, ctx) => local.resolveTabEdit(input, ctx),
				assignPracticeItem: async (input, ctx) => local.assignPracticeItem(input, ctx),
				verifySkillAsTeacher: async (input, ctx) =>
					personOnly(ctx, async () => local.verifySkillAsTeacher(input, ctx)),
				shareBandBundle: async (input, ctx) => local.shareBandBundle(input, ctx),
				scanObsidian: async (input, ctx) => local.scanObsidian(input, ctx),
				importObsidian: async (input, ctx) => local.importObsidian(input, ctx),
				runHealthCheck: async (input, ctx) => local.runHealthCheck(input, ctx),
				refresh: async (input, ctx) => local.refresh(input, ctx),
			};
		},
		{
			admit: (_params, principal) => {
				if (principal.kind === "person") {
					return constant(allow({ person: principal.person }));
				}

				return constant(
					principal.kind === "worker" ? allow({}) : deny("Tom Studio is for people and their agents."),
				);
			},
		},
	);
});
