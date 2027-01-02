import { createHash, randomUUID } from "node:crypto";
import { createReadStream, rmSync } from "node:fs";
import { appendFile, mkdir, rename } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import {
	allow,
	arr,
	BACKGROUND_CONTEXT,
	type Ctx,
	constant,
	deny,
	type FacetHost,
	forbidden,
	int,
	invalid,
	method,
	nul,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { type LearnStepOutputSchema, TomAudioCovers } from "tom-audio/contract.ts";
import { type LearnRun, LearnRunSchema, type LearnStageSchema, TomLearn } from "../../contract.ts";
import { tomPlugin } from "../../plugin.ts";
import { expandHomePath, type TomStorageConfig } from "../config/index.ts";
import type { Song, SongSection } from "../domain/index.ts";
import { sanitizeSlug, TomLibraryStore } from "../store/index.ts";

type LearnStage = Static<typeof LearnStageSchema>;
type Step = LearnStage["stage"];
type StepOutput = Static<typeof LearnStepOutputSchema>;

// Uploads wait in the cache until a run takes them. A cancelled or failed run deletes its upload; a finished video moves
// into the recordings folder (personal media, outside the library's Git sync), an audio file's converted copy is enough.
const UPLOAD_MAX_BYTES = 4 * 1024 ** 3;
const FINISHED_KEPT = 20;

interface Upload {
	readonly path: string;
	readonly fileName: string;
	readonly person: PersonId;
	bytes: number;
}

const StorageSchema = obj({ libraryDir: str(), recordingsDir: str(), cacheDir: str() });

const LearnJobs = tomPlugin.local("learn-jobs", {
	version: 1,
	params: {},
	members: {
		runs: arr(LearnRunSchema),
		upload: method(
			obj({ person: PersonId, upload: opt(str()), chunk: str(), fileName: str(), cacheDir: str() }),
			obj({ upload: str(), bytes: int({ min: 0 }) }),
		),
		start: method(
			obj({
				person: PersonId,
				storage: StorageSchema,
				url: opt(str()),
				upload: opt(str()),
				songId: opt(str()),
				title: opt(str()),
			}),
			obj({ run: str() }),
		),
		cancel: method(obj({ person: PersonId, run: str() }), nul()),
		dismiss: method(obj({ person: PersonId, run: str() }), nul()),
	},
});

interface RunSpec {
	readonly run: string;
	readonly storage: Static<typeof StorageSchema>;
	readonly url?: string | undefined;
	readonly upload?: Upload | undefined;
	readonly song?: { readonly id: string; readonly sourceKey: string } | undefined;
	readonly title?: string | undefined;
}

function isWebUrl(value: string): boolean {
	try {
		const { protocol } = new URL(value);

		return protocol === "https:" || protocol === "http:";
	} catch {
		return false;
	}
}

function slugOr(value: string, fallback: string): string {
	try {
		return sanitizeSlug(value).slice(0, 80);
	} catch {
		return fallback;
	}
}

function safeFileName(fileName: string): string {
	const ext = extname(fileName)
		.toLowerCase()
		.replace(/[^a-z0-9.]/g, "")
		.slice(0, 10);

	return `${slugOr(basename(fileName, extname(fileName)), "recording").slice(0, 60)}${ext}`;
}

async function fileHash(path: string): Promise<string> {
	const hash = createHash("sha256");

	for await (const chunk of createReadStream(path)) {
		hash.update(chunk as Buffer);
	}

	return hash.digest("hex").slice(0, 16);
}

function barAt(barStarts: readonly number[], timeSec: number): number {
	const index = barStarts.findLastIndex((start) => start <= timeSec + 0.05);

	return Math.max(1, index + 1);
}

function nearest(times: readonly number[], timeSec: number): number {
	return times.reduce((best, time) => (Math.abs(time - timeSec) < Math.abs(best - timeSec) ? time : best), timeSec);
}

// allin1 names the sections; their edges move to beat_this's nearest downbeat, and their bars count from the score's
// first bar when there is a score (the bar grid starts where the music does, not at the recording's first beat).
function songSections(
	structure: StepOutput,
	downbeats: readonly number[],
	barStarts: readonly number[],
): SongSection[] {
	const seen = new Map<string, number>();

	const gaps = downbeats
		.slice(1)
		.map((time, index) => time - (downbeats[index] ?? 0))
		.sort((a, b) => a - b);

	const reach = (gaps[Math.floor(gaps.length / 2)] ?? 2) / 2;

	const snap = (timeSec: number): number => {
		const to = nearest(downbeats, timeSec);

		return Math.max(0, Number((Math.abs(to - timeSec) <= reach ? to : timeSec).toFixed(3)));
	};

	return (structure.sections ?? []).slice(0, 100).flatMap((section) => {
		const slug = slugOr(section.label, "section");
		const startSec = snap(section.startSec);
		const endSec = Math.max(startSec, snap(section.endSec));

		if (endSec <= startSec && section.endSec > section.startSec && downbeats.length > 0) {
			return [];
		}

		const n = (seen.get(slug) ?? 0) + 1;
		const startBar = barAt(barStarts, startSec);

		seen.set(slug, n);

		return [
			{
				id: n === 1 ? slug : `${slug}-${String(n)}`,
				label: section.label.slice(0, 120),
				startSec,
				endSec,
				...(barStarts.length === 0
					? {}
					: { startBar, endBar: Math.max(startBar, barAt(barStarts, Math.max(startSec, endSec - 0.1))) }),
			},
		];
	});
}

async function keepUpload(upload: Upload, recordingsDir: string, sourceKey: string): Promise<string> {
	const dir = join(expandHomePath(recordingsDir), "imports");
	const path = join(dir, `${sourceKey}-${safeFileName(upload.fileName)}`);

	await mkdir(dir, { recursive: true });
	await rename(upload.path, path);

	return path;
}

async function writeSong(
	spec: RunSpec,
	sourceKey: string,
	outputs: ReadonlyMap<Step, StepOutput>,
	transcriptionUnavailable: string | undefined,
): Promise<Song> {
	const media = outputs.get(spec.upload === undefined ? "download" : "import") ?? {};
	const stems = outputs.get("stems");
	const beats = outputs.get("beats");
	const structure = outputs.get("structure");
	const store = new TomLibraryStore(spec.storage.libraryDir);
	const now = new Date().toISOString();

	const named =
		spec.title ??
		media.title ??
		(spec.upload === undefined ? spec.url : basename(spec.upload.fileName, extname(spec.upload.fileName)));

	const title = (named ?? "").trim().slice(0, 200) || "Recording";
	const base = slugOr(title, "recording");
	let id = base;

	for (let n = 2; (await store.getSong(id)) !== undefined; n += 1) {
		id = `${base}-${String(n)}`;
	}

	const video =
		spec.upload === undefined || media.videoPath === undefined
			? media.videoPath
			: await keepUpload(spec.upload, spec.storage.recordingsDir, sourceKey);

	const transcription = outputs.get("transcription")?.transcription;
	const tempo = transcription?.bpm ?? beats?.bpm ?? structure?.bpm;
	const bpm = tempo === undefined ? undefined : Math.round(tempo);
	const downbeats = beats?.downbeats ?? structure?.downbeats ?? [];
	const barStarts = transcription?.syncPoints.map((point) => point.timeSec) ?? downbeats;
	const beatsPath = beats?.beatsPath ?? structure?.beatsPath;

	const score =
		transcription === undefined
			? undefined
			: {
					format: "alphatex" as const,
					fileName: await store.saveSongScore(id, "alphatex", transcription.alphaTex),
					syncPoints: transcription.syncPoints,
				};

	return store.saveSong({
		id,
		title,
		artist: (media.artist ?? "").trim().slice(0, 200) || "?",
		instrumentIds: [],
		genreIds: [],
		state: "want-to-learn",
		key: transcription?.key?.key ?? "?",
		...(transcription?.tuning === undefined ? {} : { tuning: transcription.tuning.tuning }),
		...(bpm !== undefined && bpm >= 1 && bpm <= 400 ? { bpmTarget: bpm } : {}),
		bpmHistory: [],
		...(spec.url === undefined ? {} : { sourceUrl: spec.url }),
		sections: structure === undefined ? [] : songSections(structure, downbeats, barStarts),
		...(score === undefined ? {} : { score }),
		media: {
			sourceKey,
			audioPath: media.audioPath ?? "",
			...(video === undefined ? {} : { videoPath: video }),
			...(stems?.stems === undefined ? {} : { stems: stems.stems }),
			...(stems?.backend === undefined ? {} : { stemBackend: stems.backend }),
			...(beatsPath === undefined ? {} : { beatsPath }),
			...(transcription?.tuning === undefined || transcription.tuning.heard ? {} : { tuningUncertain: true }),
			...(transcriptionUnavailable === undefined ? {} : { transcriptionUnavailable }),
			learnedAt: now,
		},
		focusClips: [],
		verifiedBars: [],
		createdAt: now,
		updatedAt: now,
	});
}

async function writeScore(spec: RunSpec, songId: string, outputs: ReadonlyMap<Step, StepOutput>): Promise<Song> {
	const store = new TomLibraryStore(spec.storage.libraryDir);
	const song = await store.getSong(songId);
	const transcription = outputs.get("transcription")?.transcription;

	if (song?.media === undefined || transcription === undefined) {
		throw new Error(`the song "${songId}" or its transcription is gone`);
	}

	const { media } = song;

	const tuning = song.tuning === undefined ? transcription.tuning : undefined;

	return store.saveSong({
		...song,
		...(song.key === "?" && transcription.key !== undefined ? { key: transcription.key.key } : {}),
		...(tuning === undefined ? {} : { tuning: tuning.tuning }),
		score: {
			format: "alphatex",
			fileName: await store.saveSongScore(song.id, "alphatex", transcription.alphaTex),
			syncPoints: transcription.syncPoints,
		},
		media: {
			sourceKey: media.sourceKey,
			audioPath: media.audioPath,
			...(media.videoPath === undefined ? {} : { videoPath: media.videoPath }),
			...(media.stems === undefined ? {} : { stems: media.stems }),
			...(media.stemBackend === undefined ? {} : { stemBackend: media.stemBackend }),
			...(media.beatsPath === undefined ? {} : { beatsPath: media.beatsPath }),
			...((tuning === undefined ? media.tuningUncertain === true : !tuning.heard) ? { tuningUncertain: true } : {}),
			learnedAt: media.learnedAt,
		},
		updatedAt: new Date().toISOString(),
	});
}

function personOf(ctx: Ctx<PiRoamPrincipal>): PersonId {
	if (ctx.principal?.kind !== "person") {
		throw forbidden("Tom: only a person starts learning from a recording");
	}

	return ctx.principal.person;
}

export function serveLearn(
	host: FacetHost<PiRoamPrincipal>,
	storage: (ctx: Ctx<PiRoamPrincipal>) => Promise<TomStorageConfig>,
): void {
	host.serve(LearnJobs, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		const runs = self.writable<LearnRun[]>([]);
		const uploads = new Map<string, Upload>();
		const cancelled = new Set<string>();

		const update = (id: string, fn: (run: LearnRun) => LearnRun): void => {
			runs.set(runs.value.map((run) => (run.id === id ? fn(run) : run)));
		};

		const setStage = (id: string, stage: Step, patch: Partial<LearnStage>): void => {
			update(id, (run) => ({
				...run,
				stages: run.stages.map((entry) => (entry.stage === stage ? { ...entry, ...patch } : entry)),
			}));
		};

		const finish = (id: string, patch: Partial<LearnRun>): void => {
			update(id, (run) => ({ ...run, ...patch, endedAt: new Date().toISOString() }));

			const settled = runs.value.filter((run) => run.status !== "running");

			if (settled.length > FINISHED_KEPT) {
				const drop = new Set(settled.slice(0, settled.length - FINISHED_KEPT).map((run) => run.id));
				runs.set(runs.value.filter((run) => !drop.has(run.id)));
			}
		};

		const execute = async (spec: RunSpec): Promise<void> => {
			const cacheDir = expandHomePath(spec.storage.cacheDir);
			const outputs = new Map<Step, StepOutput>();
			let transcriptionUnavailable: string | undefined;
			let sourceDir: string | undefined;
			let fresh = false;

			const discard = (cache: boolean): void => {
				if (spec.upload !== undefined) {
					rmSync(spec.upload.path, { force: true });
				}

				if (cache && fresh && sourceDir !== undefined) {
					rmSync(sourceDir, { recursive: true, force: true });
				}
			};

			const fail = (stage: Step, message: string, extra: Partial<LearnStage> = {}): void => {
				setStage(spec.run, stage, { ...extra, status: "failed", message, endedAt: new Date().toISOString() });
				finish(spec.run, { status: "failed" });
			};

			const stages = runs.value.find((run) => run.id === spec.run)?.stages.map(({ stage }) => stage) ?? [];
			const first = stages[0] ?? "download";

			try {
				await runtime.value.host.root(async (root) => {
					const audio = await root.get(TomAudioCovers, {}, { readyTimeout: 10_000 });

					try {
						const sourceKey =
							spec.song?.sourceKey ??
							(spec.upload === undefined ? undefined : `file-${await fileHash(spec.upload.path)}`);

						const layout = await audio.layout(
							{ cacheDir, ...(sourceKey === undefined ? { sourceUrl: spec.url ?? "" } : { sourceKey }) },
							root,
						);

						sourceDir = layout.sourceDir;
						fresh = !layout.exists;

						if (spec.song !== undefined && !layout.exists) {
							fail(
								first,
								`the song's recording is no longer in Tom's cache (${layout.sourceDir}); learn it again`,
							);

							return;
						}

						for (const stage of stages) {
							if (cancelled.has(spec.run)) {
								break;
							}

							setStage(spec.run, stage, { status: "running", startedAt: new Date().toISOString() });

							const result = await audio.run(
								{
									job: spec.run,
									step: stage,
									cacheDir,
									sourceKey: layout.sourceKey,
									...(spec.url === undefined ? {} : { sourceUrl: spec.url }),
									...(spec.upload === undefined ? {} : { filePath: spec.upload.path }),
								},
								root,
							);

							const endedAt = new Date().toISOString();

							if (cancelled.has(spec.run)) {
								setStage(spec.run, stage, { status: "cancelled", endedAt });
								break;
							}

							if (result.ok) {
								outputs.set(stage, result.output);

								const heard = result.output.transcription;

								setStage(spec.run, stage, {
									status: result.output.cached === true ? "cached" : "done",
									...(heard === undefined
										? {}
										: {
												message: `notes: ${String(heard.noteCount)}, bars: ${String(heard.barCount)}, from the ${heard.source} (${heard.engine}, ${String(heard.elapsedSec)} s)`,
											}),
									endedAt,
								});
							} else if (result.unavailable === true && spec.song === undefined) {
								if (stage === "transcription") {
									transcriptionUnavailable =
										result.installHint === undefined
											? result.message
											: `${result.message} (install: ${result.installHint})`;
								}

								setStage(spec.run, stage, {
									status: "unavailable",
									message: result.message,
									...(result.tool === undefined ? {} : { tool: result.tool }),
									...(result.installHint === undefined ? {} : { installHint: result.installHint }),
									endedAt,
								});
							} else {
								discard(false);

								fail(stage, result.message, {
									...(result.tool === undefined ? {} : { tool: result.tool }),
									...(result.installHint === undefined ? {} : { installHint: result.installHint }),
								});

								return;
							}
						}

						if (cancelled.has(spec.run)) {
							discard(true);

							update(spec.run, (run) => ({
								...run,
								stages: run.stages.map((entry) =>
									entry.status === "pending" || entry.status === "running"
										? { ...entry, status: "cancelled" }
										: entry,
								),
							}));

							finish(spec.run, { status: "cancelled" });

							return;
						}

						const song =
							spec.song === undefined
								? await writeSong(spec, layout.sourceKey, outputs, transcriptionUnavailable)
								: await writeScore(spec, spec.song.id, outputs);

						discard(false);

						finish(spec.run, { status: "done", songId: song.id, songTitle: song.title });
					} finally {
						audio.release();
					}
				}, BACKGROUND_CONTEXT);
			} catch (error) {
				const running = runs.value.find((run) => run.id === spec.run);

				if (running?.status === "running") {
					discard(cancelled.has(spec.run));

					fail(
						running.stages.find((entry) => entry.status === "running")?.stage ?? first,
						error instanceof Error ? error.message : String(error),
					);
				}
			} finally {
				cancelled.delete(spec.run);
			}
		};

		const ownRun = (person: PersonId, id: string): LearnRun => {
			const run = runs.value.find((entry) => entry.id === id && entry.person === person);

			if (run === undefined) {
				throw invalid("args", `Tom: no run ${id}`);
			}

			return run;
		};

		return {
			runs: self.derive([runs], ([value]) => value),
			upload: async ({ person, upload, chunk, fileName, cacheDir }) => {
				const bytes = Buffer.from(chunk, "base64");
				const id = upload ?? randomUUID();
				let staged = uploads.get(id);

				if (upload !== undefined && staged?.person !== person) {
					throw invalid("args", "Tom: that upload is gone; drop the file again");
				}

				if (staged === undefined) {
					const dir = join(expandHomePath(cacheDir), "incoming");

					await mkdir(dir, { recursive: true });
					staged = { path: join(dir, `${id}-${safeFileName(fileName)}`), fileName, person, bytes: 0 };
					uploads.set(id, staged);
				}

				if (staged.bytes + bytes.length > UPLOAD_MAX_BYTES) {
					throw invalid("args", "Tom: recordings up to 4 GB only");
				}

				await appendFile(staged.path, bytes);
				staged.bytes += bytes.length;

				return { upload: id, bytes: staged.bytes };
			},
			start: async ({ person, storage: dirs, url, upload, songId, title }) => {
				if (songId !== undefined) {
					if (url !== undefined || upload !== undefined) {
						throw invalid("args", "Tom: transcribe a song, or learn from a link or a file");
					}

					const song = await new TomLibraryStore(dirs.libraryDir).getSong(songId);

					if (song?.media === undefined) {
						throw invalid("args", `Tom: the song "${songId}" has no learned recording to transcribe`);
					}

					if (song.score !== undefined) {
						throw invalid("args", `Tom: "${song.title}" already has a score`);
					}

					if (runs.value.some((run) => run.status === "running" && run.songId === song.id)) {
						throw invalid("args", `Tom: "${song.title}" is already being transcribed`);
					}

					const id = randomUUID();

					runs.set([
						...runs.value,
						{
							id,
							person,
							source: { kind: "song", label: song.title },
							status: "running",
							stages: [{ stage: "transcription", status: "pending" }],
							startedAt: new Date().toISOString(),
							songId: song.id,
							songTitle: song.title,
						},
					]);

					void execute({ run: id, storage: dirs, song: { id: song.id, sourceKey: song.media.sourceKey } });

					return { run: id };
				}

				const link = url?.trim();

				if ((link === undefined) === (upload === undefined)) {
					throw invalid("args", "Tom: give either a link or a file");
				}

				if (link !== undefined && !isWebUrl(link)) {
					throw invalid("args", "Tom: the link must start with https:// or http://");
				}

				const staged = upload === undefined ? undefined : uploads.get(upload);

				if (upload !== undefined && (staged?.person !== person || staged.bytes === 0)) {
					throw invalid("args", "Tom: that upload is gone; drop the file again");
				}

				if (upload !== undefined) {
					uploads.delete(upload);
				}

				const id = randomUUID();
				const kind = staged === undefined ? "url" : "file";
				const label = staged?.fileName ?? link ?? "";
				const first: Step = kind === "url" ? "download" : "import";

				runs.set([
					...runs.value,
					{
						id,
						person,
						source: { kind, label: label.slice(0, 4000) },
						status: "running",
						stages: ([first, "stems", "beats", "structure", "transcription"] as const).map((stage) => ({
							stage,
							status: "pending" as const,
						})),
						startedAt: new Date().toISOString(),
					},
				]);

				void execute({
					run: id,
					storage: dirs,
					...(link === undefined ? {} : { url: link }),
					...(staged === undefined ? {} : { upload: staged }),
					...(title === undefined || title.trim().length === 0 ? {} : { title: title.trim() }),
				});

				return Promise.resolve({ run: id });
			},
			cancel: async ({ person, run }) => {
				if (ownRun(person, run).status === "running") {
					cancelled.add(run);

					await runtime.value.host.root(async (root) => {
						const audio = await root.get(TomAudioCovers, {}, { readyTimeout: 10_000 });

						try {
							await audio.cancel({ job: run }, root);
						} finally {
							audio.release();
						}
					}, BACKGROUND_CONTEXT);
				}

				return null;
			},
			dismiss: async ({ person, run }) => {
				if (ownRun(person, run).status !== "running") {
					runs.set(runs.value.filter((entry) => entry.id !== run));
				}

				return Promise.resolve(null);
			},
		};
	});

	host.serve(
		TomLearn,
		(_params, _principal, admitted, self) => {
			const jobs = self.get(LearnJobs, {});
			const person = admitted.person;

			return {
				runs: self.derive([jobs.runs], ([value]) => value.filter((run) => run.person === person)),
				upload: async (input, ctx) => {
					const { cacheDir } = await storage(ctx);

					return jobs.upload({ ...input, person: personOf(ctx), cacheDir }, ctx);
				},
				start: async (input, ctx) => {
					const { libraryDir, recordingsDir, cacheDir } = await storage(ctx);

					return jobs.start(
						{ ...input, person: personOf(ctx), storage: { libraryDir, recordingsDir, cacheDir } },
						ctx,
					);
				},
				cancel: async (input, ctx) => jobs.cancel({ ...input, person: personOf(ctx) }, ctx),
				dismiss: async (input, ctx) => jobs.dismiss({ ...input, person: personOf(ctx) }, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "person"
						? allow({ person: principal.person })
						: deny("Learning from a recording is started by a person, never by an agent."),
				),
		},
	);
}
