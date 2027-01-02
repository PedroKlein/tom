// Learn from a recording: a person pastes a link or drops a file and Tom's server runs Tom Audio's pipeline on it.
// yt-dlp, demucs and allin1 are fakes on PATH that write ffmpeg-generated media; nothing is downloaded.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, followMembers, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import {
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { TomAudioCovers } from "tom-audio/contract.ts";
import { type LearnRun, TomLearn } from "../contract.ts";
import { createDefaultTomConfig, saveTomConfig } from "../src/config/index.ts";
import { scoreNoteEvents } from "../src/notation/index.ts";
import { FFMPEG, FFMPEG_SKIP, fakeToolBins } from "./learn-fixture.ts";

const TOM_ROOT = fileURLToPath(new URL("../", import.meta.url));
const TOM_AUDIO_ROOT = fileURLToPath(new URL("../../tom-audio/", import.meta.url));

const MENTIONS_PLUGIN = fileURLToPath(
	new URL("../../../node_modules/@earendil-works/pi-roam/plugins/mentions/", import.meta.url),
);

describe("Tom's copy of Tom Audio's contract", () => {
	it("matches plugins/tom-audio/contract.ts (run npm run setup after changing it)", async () => {
		assert.equal(
			await readFile(join(TOM_ROOT, "node_modules", "tom-audio", "contract.ts"), "utf8"),
			await readFile(join(TOM_AUDIO_ROOT, "contract.ts"), "utf8"),
		);
	});
});

const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];
const PREV_PATH = process.env["PATH"];

describe("Learn from a recording", { skip: FFMPEG_SKIP }, () => {
	let server: TestServer;
	let h: TestHarness;
	let person: Extract<PiRoamPrincipal, { kind: "person" }>;
	let tempRoot = "";
	let libraryDir = "";
	let recordingsDir = "";
	let cacheDir = "";
	let fullBin = "";
	let noAllin1Bin = "";
	let noUvBin = "";
	let scoreless = "";

	interface Learn {
		readonly runs: { readonly value: readonly LearnRun[] };
		readonly start: (input: {
			readonly url?: string;
			readonly upload?: string;
			readonly songId?: string;
		}) => Promise<{ readonly run: string }>;
		readonly cancel: (run: string) => Promise<null>;
		readonly upload: (input: {
			readonly upload?: string;
			readonly chunk: string;
			readonly fileName: string;
		}) => Promise<{ readonly upload: string; readonly bytes: number }>;
	}

	const asPerson = async <T>(fn: (learn: Learn) => Promise<T>): Promise<T> => {
		const client = await server.client(person, context);

		return client.root(async (ctx) => {
			const learn = await ctx.get(TomLearn, {});
			const unfollow = followMembers(learn, ["runs"]);

			try {
				return await fn({
					runs: learn.runs,
					start: async (input) => learn.start(input, ctx),
					cancel: async (run) => learn.cancel({ run }, ctx),
					upload: async (input) => learn.upload(input, ctx),
				});
			} finally {
				unfollow();
				learn.release();
			}
		}, context);
	};

	const settled = async (
		learn: Learn,
		run: string,
		until: (entry: LearnRun) => boolean = (entry) => entry.status !== "running",
	): Promise<LearnRun> => {
		for (let i = 0; i < 600; i += 1) {
			const entry = learn.runs.value.find(({ id }) => id === run);

			if (entry !== undefined && until(entry)) {
				return entry;
			}

			await new Promise((resolve) => {
				setTimeout(resolve, 50);
			});
		}

		throw new Error(`run ${run} did not settle: ${JSON.stringify(learn.runs.value)}`);
	};

	const songsIn = async (): Promise<readonly string[]> => readdir(join(libraryDir, "songs")).catch(() => []);

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-learn-")));
		libraryDir = join(tempRoot, "library");
		recordingsDir = join(tempRoot, "recordings");
		cacheDir = join(tempRoot, "cache");
		({ full: fullBin, withoutAllin1: noAllin1Bin, withoutUv: noUvBin } = fakeToolBins(tempRoot));
		process.env["PATH"] = fullBin;
		process.env["TOM_LIBRARY_DIR"] = libraryDir;
		await saveTomConfig(createDefaultTomConfig({ storage: { libraryDir, recordingsDir, cacheDir } }));

		server = await testServer(
			{ plugins: [TOM_ROOT, TOM_AUDIO_ROOT, TEST_MODEL_PROVIDER], bases: "installed" },
			context,
		);

		const me = await owner(server, context);
		person = { kind: "person", person: me.person, name: me.name };
		h = await testHarness(server, { plugins: [TOM_ROOT, MENTIONS_PLUGIN] }, context);
	});

	after(async () => {
		process.env["PATH"] = PREV_PATH;
		await h.close(context);
		await server.close(context);
		await rm(tempRoot, { recursive: true, force: true });

		if (PREV_LIBRARY_DIR === undefined) {
			delete process.env["TOM_LIBRARY_DIR"];
		} else {
			process.env["TOM_LIBRARY_DIR"] = PREV_LIBRARY_DIR;
		}
	});

	it("runs download, stems, beats and sections in order and adds a song with its files", async () => {
		process.env["PATH"] = fullBin;

		const run = await asPerson(async (learn) => {
			const { run: id } = await learn.start({ url: "https://www.youtube.com/watch?v=abcDEF12345" });
			const running = await settled(learn, id, (entry) => entry.stages[0]?.status !== "pending");

			assert.equal(running.person, person.person);

			assert.deepEqual(
				running.stages.map(({ stage }) => stage),
				["download", "stems", "beats", "structure", "transcription"],
			);

			return settled(learn, id);
		});

		assert.equal(run.status, "done", JSON.stringify(run));

		assert.deepEqual(
			run.stages.map(({ status }) => status),
			["done", "done", "done", "done", "done"],
		);

		const times = run.stages.map(({ startedAt }) => startedAt ?? "");
		assert.deepEqual([...times].sort(), times);

		assert.match(
			run.stages[4]?.message ?? "",
			/^notes: 4, bars: 1, from the mix \(basic-pitch 0\.4\.0, [\d.]+ s\)$/u,
		);

		assert.equal(run.songTitle, "Fake Cover");

		const stored = JSON.parse(await readFile(join(libraryDir, "songs", run.songId ?? "", "song.json"), "utf8")) as {
			readonly title: string;
			readonly artist: string;
			readonly bpmTarget: number;
			readonly key: string;
			readonly tuning?: string;
			readonly sourceUrl: string;
			readonly sections: readonly { readonly label: string; readonly startBar?: number; readonly endBar?: number }[];
			readonly media: Readonly<Record<string, unknown>> & { readonly stems: Readonly<Record<string, string>> };
			readonly score: {
				readonly format: string;
				readonly fileName: string;
				readonly syncPoints: readonly unknown[];
			};
		};

		assert.deepEqual(stored.score, {
			format: "alphatex",
			fileName: "score.alphatex",
			syncPoints: [{ bar: 1, timeSec: 0 }],
		});

		const score = await readFile(join(libraryDir, "songs", run.songId ?? "", "score.alphatex"), "utf8");

		assert.equal(
			score,
			'\\title "Fake Cover" \\tempo 120 \\ts 4 4 \\instrument 0 \\staff {score} .\nC4.4 E4.4 G4.4 C5.4 |\n',
		);

		assert.deepEqual(
			scoreNoteEvents(score, "alphatex").events.map(({ timeSec, notes }) => [
				timeSec,
				notes.map(({ midi }) => midi),
			]),
			[
				[0, [60]],
				[0.5, [64]],
				[1, [67]],
				[1.5, [72]],
			],
		);

		assert.equal(stored.title, "Fake Cover");
		assert.equal(stored.artist, "Fake Artist");
		assert.equal(stored.bpmTarget, 120);
		assert.equal(stored.sourceUrl, "https://www.youtube.com/watch?v=abcDEF12345");

		assert.deepEqual(
			stored.sections.map(({ label, startBar, endBar }) => [label, startBar, endBar]),
			[
				["Intro", 1, 1],
				["Verse", 1, 1],
			],
		);

		const media = join(cacheDir, "media", "yt-abcDEF12345");
		assert.equal(stored.media["audioPath"], join(media, "source.wav"));
		assert.equal(stored.media["videoPath"], join(media, "source.mp4"));
		assert.equal(stored.media["beatsPath"], join(media, "beat-grid.json"));
		assert.equal(stored.key, "C");
		assert.equal(stored.tuning, "E4 B3 G3 D3 A2 E2");
		assert.equal(stored.media["tuningUncertain"], true);
		assert.equal(stored.media.stems["guitar"], join(media, "stems", "guitar.wav"));
		assert.equal(stored.media["transcriptionUnavailable"], undefined);
		assert.ok(existsSync(join(media, "stems", "vocals.wav")));
		assert.ok(!existsSync(join(libraryDir, "media")));
	});

	it("learns from a dropped file, keeping a video in the recordings folder", async () => {
		process.env["PATH"] = fullBin;

		const clip = join(tempRoot, "my-clip.mp4");

		execFileSync(FFMPEG ?? "", [
			"-loglevel",
			"error",
			"-y",
			"-f",
			"lavfi",
			"-i",
			"testsrc=size=160x120:rate=10",
			"-f",
			"lavfi",
			"-i",
			"sine=frequency=330",
			"-t",
			"2",
			"-c:v",
			"mpeg4",
			"-c:a",
			"aac",
			clip,
		]);

		const bytes = await readFile(clip);

		const run = await asPerson(async (learn) => {
			const half = Math.ceil(bytes.length / 2);

			const first = await learn.upload({
				chunk: bytes.subarray(0, half).toString("base64"),
				fileName: "My Clip.mp4",
			});

			const second = await learn.upload({
				upload: first.upload,
				chunk: bytes.subarray(half).toString("base64"),
				fileName: "My Clip.mp4",
			});

			assert.equal(second.bytes, bytes.length);

			const { run: id } = await learn.start({ upload: first.upload });

			return settled(learn, id);
		});

		assert.equal(run.status, "done", JSON.stringify(run));
		assert.equal(run.stages[0]?.stage, "import");
		assert.equal(run.songTitle, "My Clip");

		const stored = JSON.parse(await readFile(join(libraryDir, "songs", run.songId ?? "", "song.json"), "utf8")) as {
			readonly media: { readonly videoPath: string; readonly audioPath: string; readonly sourceKey: string };
		};

		assert.ok(stored.media.videoPath.startsWith(join(recordingsDir, "imports")), stored.media.videoPath);
		assert.deepEqual(await readFile(stored.media.videoPath), bytes);
		assert.ok(stored.media.audioPath.startsWith(join(cacheDir, "media", stored.media.sourceKey)));
		assert.deepEqual(await readdir(join(cacheDir, "incoming")), []);
	});

	it("learns from a dropped audio file and keeps no copy of the upload", async () => {
		process.env["PATH"] = fullBin;

		const tone = join(tempRoot, "tone.mp3");

		execFileSync(FFMPEG ?? "", [
			"-loglevel",
			"error",
			"-y",
			"-f",
			"lavfi",
			"-i",
			"sine=frequency=220",
			"-t",
			"2",
			tone,
		]);

		const run = await asPerson(async (learn) => {
			const { upload } = await learn.upload({
				chunk: (await readFile(tone)).toString("base64"),
				fileName: "tone.mp3",
			});

			const { run: id } = await learn.start({ upload });

			return settled(learn, id);
		});

		assert.equal(run.status, "done", JSON.stringify(run));

		const stored = JSON.parse(await readFile(join(libraryDir, "songs", run.songId ?? "", "song.json"), "utf8")) as {
			readonly media: { readonly videoPath?: string; readonly audioPath: string };
		};

		assert.equal(stored.media.videoPath, undefined);
		assert.ok(existsSync(stored.media.audioPath));
		assert.deepEqual(await readdir(join(cacheDir, "incoming")), []);
	});

	it("says which tool is missing, with its install hint, at the stage that needs it", async () => {
		process.env["PATH"] = noAllin1Bin;

		const run = await asPerson(async (learn) => {
			const { run: id } = await learn.start({ url: "https://www.youtube.com/watch?v=noAllin1xyz" });

			return settled(learn, id);
		});

		process.env["PATH"] = fullBin;

		assert.equal(run.status, "failed");

		assert.deepEqual(
			run.stages.map(({ status }) => status),
			["done", "done", "done", "failed", "pending"],
		);

		const failed = run.stages[3];
		assert.equal(failed?.tool, "allin1");
		assert.match(failed.message ?? "", /allin1 was not found/);
		assert.match(failed.installHint ?? "", /uv tool install allin1/);
		assert.equal(run.songId, undefined);
	});

	it("keeps the song without a score when the transcriber's uv is missing, saying how to install it", async () => {
		process.env["PATH"] = noUvBin;

		const run = await asPerson(async (learn) => {
			const { run: id } = await learn.start({ url: "https://www.youtube.com/watch?v=noUvNOUV123" });

			return settled(learn, id);
		});

		process.env["PATH"] = fullBin;

		assert.equal(run.status, "done", JSON.stringify(run));

		assert.deepEqual(
			run.stages.map(({ status }) => status),
			["done", "done", "unavailable", "done", "unavailable"],
		);

		assert.equal(run.stages[2]?.tool, "uv");

		const transcription = run.stages[4];
		assert.equal(transcription?.tool, "uv");
		assert.match(transcription.message ?? "", /uv was not found/);
		assert.match(transcription.installHint ?? "", /install.* uv/u);

		const stored = JSON.parse(await readFile(join(libraryDir, "songs", run.songId ?? "", "song.json"), "utf8")) as {
			readonly score?: unknown;
			readonly media: { readonly transcriptionUnavailable?: string };
		};

		assert.equal(stored.score, undefined);
		scoreless = run.songId ?? "";

		assert.match(
			stored.media.transcriptionUnavailable ?? "",
			/^uv was not found on this machine's PATH \(install: .*uv\)$/u,
		);
	});

	it("transcribes a learned song that has no score, failing clearly while the transcriber is missing", async () => {
		const songFile = join(libraryDir, "songs", scoreless, "song.json");
		const original = await readFile(songFile, "utf8");

		process.env["PATH"] = noUvBin;

		const failed = await asPerson(async (learn) => settled(learn, (await learn.start({ songId: scoreless })).run));

		process.env["PATH"] = fullBin;

		assert.equal(failed.status, "failed", JSON.stringify(failed));
		assert.deepEqual(failed.source, { kind: "song", label: "Fake Cover" });

		assert.deepEqual(
			failed.stages.map(({ stage, status }) => [stage, status]),
			[["transcription", "failed"]],
		);

		assert.equal(failed.stages[0]?.tool, "uv");
		assert.match(failed.stages[0].installHint ?? "", /install.* uv/u);
		assert.equal(await readFile(songFile, "utf8"), original);

		const run = await asPerson(async (learn) => settled(learn, (await learn.start({ songId: scoreless })).run));

		assert.equal(run.status, "done", JSON.stringify(run));
		assert.equal(run.songId, scoreless);

		assert.deepEqual(
			run.stages.map(({ stage, status }) => [stage, status]),
			[["transcription", "done"]],
		);

		const was = JSON.parse(original) as Readonly<Record<string, unknown>> & {
			readonly media: Readonly<Record<string, unknown>>;
		};

		const now = JSON.parse(await readFile(songFile, "utf8")) as typeof was;
		const { transcriptionUnavailable, ...media } = was.media;

		assert.match(String(transcriptionUnavailable), /uv was not found/u);

		assert.deepEqual(now, {
			...was,
			key: "C",
			tuning: "E4 B3 G3 D3 A2 E2",
			media: { ...media, tuningUncertain: true },
			score: { format: "alphatex", fileName: "score.alphatex", syncPoints: [{ bar: 1, timeSec: 0 }] },
			updatedAt: now["updatedAt"],
		});

		assert.match(
			await readFile(join(libraryDir, "songs", scoreless, "score.alphatex"), "utf8"),
			/C4\.4 E4\.4 G4\.4 C5\.4/u,
		);

		await assert.rejects(
			asPerson(async (learn) => learn.start({ songId: scoreless })),
			/already has a score/u,
		);

		await assert.rejects(
			asPerson(async (learn) => learn.start({ songId: "no-such-song" })),
			/no learned recording to transcribe/u,
		);
	});

	it("reports a failing download with its message", async () => {
		const run = await asPerson(async (learn) => {
			const { run: id } = await learn.start({ url: "https://www.youtube.com/watch?v=goneGONE123" });

			return settled(learn, id);
		});

		assert.equal(run.status, "failed");
		assert.equal(run.stages[0]?.status, "failed");
		assert.match(run.stages[0].message ?? "", /Video unavailable/);
	});

	it("writes nothing for a cancelled run", async () => {
		const songsBefore = await songsIn();

		const run = await asPerson(async (learn) => {
			const { run: id } = await learn.start({ url: "https://example.com/slow-video" });

			await settled(learn, id, (entry) => entry.stages[0]?.status === "running");
			await learn.cancel(id);

			return settled(learn, id);
		});

		assert.equal(run.status, "cancelled");

		assert.deepEqual(
			run.stages.map(({ status }) => status),
			["cancelled", "cancelled", "cancelled", "cancelled", "cancelled"],
		);

		assert.deepEqual(await songsIn(), songsBefore);

		const media = await readdir(join(cacheDir, "media"));

		assert.deepEqual(
			media.filter((key) => key.startsWith("src-")),
			[],
		);
	});

	it("lets only a person start a run: an agent's worker can't reach the pipeline", async () => {
		await assert.rejects(
			h.host.root(async (ctx) => {
				const learn = await ctx.get(TomLearn, {});

				try {
					return await learn.start({ url: "https://www.youtube.com/watch?v=agentTry123" }, ctx);
				} finally {
					learn.release();
				}
			}, context),
			/started by a person/,
		);

		await assert.rejects(
			h.host.root(async (ctx) => {
				const learn = await ctx.get(TomLearn, {});

				try {
					return await learn.start({ songId: scoreless }, ctx);
				} finally {
					learn.release();
				}
			}, context),
			/started by a person/,
		);

		await assert.rejects(
			h.host.root(async (ctx) => {
				const audio = await ctx.get(TomAudioCovers, {});

				try {
					return await audio.run(
						{
							job: "agent",
							step: "download",
							cacheDir,
							sourceKey: "yt-agentTry123",
							sourceUrl: "https://x.test/v",
						},
						ctx,
					);
				} finally {
					audio.release();
				}
			}, context),
			/started by Tom's server/,
		);

		assert.ok(!existsSync(join(cacheDir, "media", "yt-agentTry123")));
	});
});
