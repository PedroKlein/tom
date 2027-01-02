// Transcribing a take or a learned song's media for the person and their agent: only files in the recordings' takes
// folder or inside a song's own media folder, never a path the agent names elsewhere. uv is a fake on PATH that answers
// like Tom Audio's basic-pitch script.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type Host,
	type PiRoamPrincipal,
	type Static,
} from "@earendil-works/pi-roam/v1";
import {
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { TomStudio, type TranscribeRecordingInputSchema, type TranscribeRecordingResultSchema } from "../contract.ts";
import { FFMPEG_SKIP, fakeToolBins } from "./learn-fixture.ts";
import { seedLearnedSong, toneWav } from "./song-media-fixture.ts";

type Input = Static<typeof TranscribeRecordingInputSchema>;
type Result = Static<typeof TranscribeRecordingResultSchema>;

const TOM_ROOT = fileURLToPath(new URL("../", import.meta.url));
const TOM_AUDIO_ROOT = fileURLToPath(new URL("../../tom-audio/", import.meta.url));

const MENTIONS_PLUGIN = fileURLToPath(
	new URL("../../../node_modules/@earendil-works/pi-roam/plugins/mentions/", import.meta.url),
);

const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];
const PREV_PATH = process.env["PATH"];

describe("Transcribing a take or a learned song", { skip: FFMPEG_SKIP }, () => {
	let server: TestServer;
	let h: TestHarness;
	let person: Extract<PiRoamPrincipal, { kind: "person" }>;
	let root = "";
	let takes = "";
	let secretPath = "";

	const transcribe = async (host: Host<PiRoamPrincipal>, input: Input): Promise<Result> =>
		host.root(async (ctx) => {
			const studio = await ctx.get(TomStudio, {});

			try {
				return await studio.transcribeRecording(input, ctx);
			} finally {
				studio.release();
			}
		}, context);

	const asPerson = async (input: Input): Promise<Result> => transcribe(await server.client(person, context), input);

	before(async () => {
		root = await realpath(await mkdtemp(join(tmpdir(), "tom-transcribe-")));
		process.env["TOM_LIBRARY_DIR"] = join(root, "library");
		({ secretPath } = await seedLearnedSong(root, { linkedStem: true }));
		takes = join(root, "recordings", "takes");
		await mkdir(takes, { recursive: true });
		await writeFile(join(takes, "2026-05-14-riff.wav"), toneWav(2, 262));
		await writeFile(join(takes, "2026-05-14-riff.json"), "{}\n");
		await symlink(secretPath, join(takes, "linked.wav"));
		process.env["PATH"] = fakeToolBins(root).full;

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
		await rm(root, { recursive: true, force: true });

		if (PREV_LIBRARY_DIR === undefined) {
			delete process.env["TOM_LIBRARY_DIR"];
		} else {
			process.env["TOM_LIBRARY_DIR"] = PREV_LIBRARY_DIR;
		}
	});

	it("charts a sent take at the tempo the person gave, overtones dropped", async () => {
		const result = await asPerson({ take: join(takes, "2026-05-14-riff.wav"), bpm: 120, instrument: "guitar" });

		assert.equal(result.source, "take");
		assert.equal(result.engine, "basic-pitch 0.4.0");
		assert.equal(result.beatSource, "stated");
		assert.equal(result.noteCount, 4);

		assert.deepEqual(
			result.notes.map(({ at, pitch }) => [at, pitch]),
			[
				[0, "C4"],
				[0.5, "E4"],
				[1, "G4"],
				[1.5, "C5"],
			],
		);

		assert.match(
			result.alphaTex,
			/\\tempo 120 \\ts 4 4 \\instrument 24 \\staff \{score\} \.\nC4\.4 E4\.4 G4\.4 C5\.4 \|/u,
		);

		assert.match(result.caveat, /never use it to write or suggest lyrics, melodies or harmonies/u);
	});

	it("takes the take's path as the agent sees it, under ~", async () => {
		const home = process.env["HOME"];
		process.env["HOME"] = root;

		try {
			const result = await asPerson({ take: "~/recordings/takes/2026-05-14-riff.wav", bpm: 120 });

			assert.equal(result.source, "take");
		} finally {
			process.env["HOME"] = home;
		}

		await assert.rejects(asPerson({ take: "~/secret.wav" }), /only takes/u);
	});

	it("lets the agent transcribe a learned song's stem from its media folder", async () => {
		const result = await transcribe(h.host, { songId: "learned", part: "guitar" });

		assert.equal(result.source, "learned: guitar stem");
		assert.equal(result.noteCount, 4);
	});

	it("refuses anything outside the takes folder or a song's media", async () => {
		const refused: readonly [Input, RegExp][] = [
			[{ take: secretPath }, /only takes saved in the recordings' takes folder/u],
			[{ take: join(takes, "..", "..", "secret.wav") }, /only takes/u],
			[{ take: join(takes, "linked.wav") }, /only takes/u],
			[{ take: join(takes, "2026-05-14-riff.json") }, /only takes/u],
			[{ take: join(takes, "missing.wav") }, /only takes/u],
			[{ take: takes }, /only takes/u],
			[{ songId: "escape" }, /no audio file inside its media folder/u],
			[{ songId: "learned", part: "bass" }, /no bass file inside its media folder/u],
			[{ songId: "learned", part: "piano" }, /no piano file/u],
			[{ songId: "nope" }, /has no learned recording/u],
			[{ take: join(takes, "2026-05-14-riff.wav"), songId: "learned" }, /either a take .* or a song/u],
			[{}, /either a take .* or a song/u],
		];

		for (const [input, reason] of refused) {
			await assert.rejects(transcribe(h.host, input), reason, JSON.stringify(input));
		}
	});
});
