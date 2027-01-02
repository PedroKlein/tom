import { type Ctx, forbidden, invalid, type PiRoamPrincipal, type Reference } from "@earendil-works/pi-roam/v1";
import type { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { type DeskScope, openPractice } from "../agent/desk.ts";
import type { TomConfig } from "../config/index.ts";
import { parseDrill, parseMotif, parseRhythmPattern } from "../domain/index.ts";
import { StudyConflictError, StudyStateError, StudyStore, StudyValidationError, TopicStore } from "../library/index.ts";
import { extractScoreSummary, loadAlphaTabScore, scoreNoteEvents } from "../notation/index.ts";
import type { PracticeSource } from "../stages/practice-source.ts";
import { TomLibraryStore } from "../store/library-store.ts";
import { songMediaUrls } from "./song-media.ts";

const STAGE_FAMILIES: Readonly<Record<SourceInput["stage"], readonly string[]>> = {
	guitar: ["guitar", "bass", "strings"],
	piano: ["piano"],
	vocal: ["vocal"],
};

interface SourceInput {
	readonly studyId?: string;
	readonly revision?: string;
	readonly songId?: string;
	readonly instrumentId?: string;
	readonly stage: "guitar" | "piano" | "vocal";
}

function person(ctx: Ctx<PiRoamPrincipal>): string {
	if (ctx.principal?.kind !== "person") {
		throw forbidden("Tom practice opens for a person, never an agent");
	}

	return ctx.principal.person;
}

async function readSource(
	config: TomConfig,
	input: SourceInput,
	signIns: Reference<typeof SignIns>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<PracticeSource> {
	const library = new TomLibraryStore(config.storage.libraryDir);
	const studies = new StudyStore(config.storage.libraryDir);

	if (input.songId !== undefined) {
		const song = await library.getSong(input.songId);

		if (song === undefined) {
			throw new StudyStateError(`song "${input.songId}" is not in the library`);
		}

		const guitars = (await library.listInstruments()).filter(
			(inst) => STAGE_FAMILIES.guitar.includes(inst.family) && inst.tuning !== undefined,
		);

		const tuning =
			song.tuning ?? (guitars.find((inst) => song.instrumentIds.includes(inst.id)) ?? guitars[0])?.tuning;

		const format = song.score?.format;
		const scoreSource = format === undefined ? undefined : await library.readSongScore(song.id, format);
		const bpm = song.bpmCurrent ?? song.bpmTarget;

		return {
			songId: song.id,
			title: song.title,
			artist: song.artist,
			sourcePath: `songs/${song.id}/${song.score?.fileName ?? "song.json"}`,
			key: song.key,
			...(bpm !== undefined ? { bpm } : {}),
			...(format !== undefined ? { format } : {}),
			...(scoreSource !== undefined && song.score !== undefined
				? {
						scoreSource,
						syncPoints: song.score.syncPoints,
						...(song.media === undefined ? {} : { scoreDraft: true }),
					}
				: {}),
			...(tuning !== undefined ? { tuning } : {}),
			...(song.capo !== undefined ? { capo: song.capo } : {}),
			focusClips: song.focusClips,
			sections: song.sections,
			...(song.analysis !== undefined ? { analysis: song.analysis } : {}),
			...(await songMediaUrls(song, signIns, ctx)),
		};
	}

	if (input.studyId === undefined || input.revision === undefined) {
		throw new StudyValidationError("choose a song or an accepted study revision");
	}

	const item = await studies.getStudy(input.studyId);
	const instruments = await library.listInstruments();

	const instrumentId =
		input.instrumentId ??
		instruments.find(
			(inst) =>
				STAGE_FAMILIES[input.stage].includes(inst.family) &&
				(item === undefined || item.instrumentIds.length === 0 || item.instrumentIds.includes(inst.id)),
		)?.id;

	if (instrumentId === undefined) {
		throw new StudyValidationError(`add an instrument for the ${input.stage} stage in Settings`);
	}

	const scope: DeskScope = { config, agentRef: "human-practice" };

	await openPractice(scope, {
		studyId: input.studyId,
		revision: input.revision,
		instrumentId,
		target: `${input.stage}-stage`,
	});

	const content = await studies.readRevision(input.studyId, input.revision);
	const score = content.files.find((file) => file.name.endsWith(".alphatex") || file.name.endsWith(".musicxml"));
	const format = score?.name.endsWith(".musicxml") === true ? "musicxml" : "alphatex";

	const topic = (await new TopicStore(config.storage.libraryDir).listTopics()).find((entry) =>
		entry.studyIds.includes(input.studyId ?? ""),
	);

	const drillFile = content.files.find((file) => file.name === "drill.json");
	const motifFile = content.files.find((file) => file.name === "motif.json");
	const drill = drillFile === undefined ? undefined : parseDrill(JSON.parse(drillFile.content));
	const motif = motifFile === undefined ? undefined : parseMotif(JSON.parse(motifFile.content));

	const summary =
		score === undefined ? undefined : extractScoreSummary(loadAlphaTabScore(score.content, format), format);

	const notes = score === undefined ? undefined : scoreNoteEvents(score.content, format);

	return {
		studyId: input.studyId,
		revision: input.revision,
		instrumentId,
		...(topic !== undefined ? { topicId: topic.id } : {}),
		title: item?.title ?? input.studyId,
		sourcePath: `studies/${input.studyId}/${input.revision}/${score?.name ?? "item.json"}`,
		...(score !== undefined ? { scoreSource: score.content, format } : {}),
		...(summary !== undefined
			? {
					bpm: drill?.tempoLadder?.startBpm ?? summary.tempo,
					barChords: Object.fromEntries(summary.bars.map((bar) => [bar.barNumber, bar.rawChords[0] ?? ""])),
				}
			: {}),
		...(motif !== undefined ? { key: motif.originalKey } : {}),
		...(notes !== undefined && summary !== undefined ? derivedTargets(notes, summary.beatsPerBar, input.stage) : {}),
		...(notes !== undefined
			? { durationSec: Math.max(0, ...notes.events.map((event) => event.timeSec + event.durationSec)) }
			: {}),
	};
}

function derivedTargets(
	notes: ReturnType<typeof scoreNoteEvents>,
	beatsPerBar: number,
	stage: SourceInput["stage"],
): Pick<PracticeSource, "waitSteps" | "melodyTargets"> {
	const beatSec = 60 / notes.tempo;

	if (stage === "piano") {
		return {
			waitSteps: notes.events.map((event, index) => {
				const beatIndex = Math.round(event.timeSec / beatSec);
				const midis = event.notes.map((note) => note.midi);

				return {
					id: `step-${String(index + 1)}`,
					bar: Math.floor(beatIndex / beatsPerBar) + 1,
					beat: (beatIndex % beatsPerBar) + 1,
					timeSec: event.timeSec,
					lhNotes: midis.filter((midi) => midi < 60),
					rhNotes: midis.filter((midi) => midi >= 60),
				};
			}),
		};
	}

	if (stage === "vocal") {
		return {
			melodyTargets: notes.events.map((event) => ({
				startSec: event.timeSec,
				endSec: event.timeSec + event.durationSec,
				midi: Math.max(...event.notes.map((note) => note.midi)),
				syllable: "",
			})),
		};
	}

	return {};
}

interface PracticeRpc {
	readonly readPracticeSource: (input: SourceInput, ctx: Ctx<PiRoamPrincipal>) => Promise<string>;
	readonly readRhythmLibrary: (input: unknown, ctx: Ctx<PiRoamPrincipal>) => Promise<string>;
	readonly savePracticePattern: (
		input: { readonly studyId: string; readonly revision: string; readonly pattern: string },
		ctx: Ctx<PiRoamPrincipal>,
	) => Promise<null>;
}

export function livePracticeRpc(
	config: () => TomConfig,
	refresh: (ctx: Ctx<PiRoamPrincipal>) => Promise<unknown>,
	signIns: Reference<typeof SignIns>,
): PracticeRpc {
	return {
		readPracticeSource: async (input, ctx) => {
			person(ctx);

			try {
				return JSON.stringify(await readSource(config(), input, signIns, ctx));
			} catch (error) {
				if (error instanceof StudyStateError || error instanceof StudyValidationError) {
					throw invalid("args", error.message);
				}

				throw error;
			}
		},
		readRhythmLibrary: async (_input, ctx) => {
			person(ctx);
			const root = config().storage.libraryDir;
			const studies = new StudyStore(root);
			const listing = await studies.listStudies();
			const topics = await new TopicStore(root).listTopics();
			const patterns = [];

			for (const item of listing.items) {
				if (item.kind !== "rhythm" || item.acceptedRevision === undefined) {
					continue;
				}

				const content = await studies.readRevision(item.id, item.acceptedRevision);
				const file = content.files.find((entry) => entry.name === "rhythm-pattern.json");

				if (file !== undefined) {
					const topic = topics.find((entry) => entry.studyIds.includes(item.id));

					patterns.push({
						studyId: item.id,
						revision: item.acceptedRevision,
						title: item.title,
						...(topic !== undefined ? { topicId: topic.id } : {}),
						pattern: parseRhythmPattern(JSON.parse(file.content)),
					});
				}
			}

			return JSON.stringify(patterns);
		},
		savePracticePattern: async (input, ctx) => {
			const by = person(ctx);
			const store = new StudyStore(config().storage.libraryDir);
			const item = await store.getStudy(input.studyId);

			if (item?.kind !== "rhythm" || item.acceptedRevision !== input.revision) {
				throw invalid("args", "the rhythm study changed; reload before saving your edit");
			}

			const content = await store.readRevision(item.id, input.revision);
			const pattern = parseRhythmPattern(JSON.parse(input.pattern));

			try {
				await store.editStudy({
					id: item.id,
					expectedRevision: input.revision,
					actor: { kind: "person", person: by },
					files: content.files.map((file) =>
						file.name === "rhythm-pattern.json" ? { ...file, content: JSON.stringify(pattern, null, 2) } : file,
					),
					blocks: content.revision.blocks,
					sourceIds: content.revision.sourceIds,
					evidenceRefs: content.revision.evidenceRefs,
				});
			} catch (error) {
				if (error instanceof StudyConflictError) {
					throw invalid("args", error.message);
				}

				throw error;
			}

			await refresh(ctx);

			return null;
		},
	};
}
