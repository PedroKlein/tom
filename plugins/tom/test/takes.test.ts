// A take recorded in the composer lives only in Tom's memory until the message carrying its chip is sent: the send's
// expansion on the session's worker saves it under the recordings folder's takes/ and hands the agent its path. Generated audio only.
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type EpochMs, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	BROWSER_SKIP,
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { Expansion } from "@earendil-works/pi-roam/v1/worker/mentions";
import { TomApp, TomTakes } from "../contract.ts";
import { createDefaultTomConfig, saveTomConfig } from "../src/config/index.ts";
import { TakeMention, type TakeSubject } from "../src/session/take-mention.ts";

const TOM_ROOT = fileURLToPath(new URL("../", import.meta.url));

const MENTIONS_PLUGIN = fileURLToPath(
	new URL("../../../node_modules/@earendil-works/pi-roam/plugins/mentions/", import.meta.url),
);

const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];

function sineWav(seconds: number): Buffer {
	const rate = 8000;
	const samples = Math.round(rate * seconds);
	const wav = Buffer.alloc(44 + samples * 2);

	wav.write("RIFF", 0);
	wav.writeUInt32LE(36 + samples * 2, 4);
	wav.write("WAVEfmt ", 8);
	wav.writeUInt32LE(16, 16);
	wav.writeUInt16LE(1, 20);
	wav.writeUInt16LE(1, 22);
	wav.writeUInt32LE(rate, 24);
	wav.writeUInt32LE(rate * 2, 28);
	wav.writeUInt16LE(2, 32);
	wav.writeUInt16LE(16, 34);
	wav.write("data", 36);
	wav.writeUInt32LE(samples * 2, 40);

	for (let i = 0; i < samples; i += 1) {
		wav.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 12_000), 44 + i * 2);
	}

	return wav;
}

async function takesIn(recordingsDir: string): Promise<readonly string[]> {
	return readdir(join(recordingsDir, "takes")).catch(() => []);
}

describe("Tom takes: saved only when sent", () => {
	let server: TestServer;
	let h: TestHarness;
	let person: Extract<PiRoamPrincipal, { kind: "person" }>;
	let tempRoot = "";
	let libraryDir = "";
	let recordingsDir = "";

	const stage = async (audio: Buffer): Promise<string> => {
		const client = await server.client(person, context);

		return client.root(async (ctx) => {
			const takes = await ctx.get(TomTakes, {});

			try {
				return (await takes.stage({ audio: audio.toString("base64"), mimeType: "audio/wav" }, ctx)).audio;
			} finally {
				takes.release();
			}
		}, context);
	};

	const send = async (subject: TakeSubject) =>
		h.host.root(async (ctx) => {
			const expansion = await ctx.get(Expansion, {});

			try {
				return await expansion.expand(
					{
						conversation: "1" as ConversationKey,
						text: "Chart this @Take 1",
						mentions: [
							{
								type: TakeMention.name,
								subject,
								label: "Take 1",
								at: 11,
								end: 18,
							},
						],
						deadline: (Date.now() + 10_000) as EpochMs,
					},
					ctx,
				);
			} finally {
				expansion.release();
			}
		}, context);

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-takes-")));
		libraryDir = join(tempRoot, "library");
		recordingsDir = join(tempRoot, "recordings");
		process.env["TOM_LIBRARY_DIR"] = libraryDir;
		await saveTomConfig(createDefaultTomConfig({ storage: { libraryDir, recordingsDir } }));

		server = await testServer({ plugins: [TOM_ROOT, TEST_MODEL_PROVIDER], bases: "installed" }, context);
		const me = await owner(server, context);
		person = { kind: "person", person: me.person, name: me.name };
		h = await testHarness(server, { plugins: [TOM_ROOT, MENTIONS_PLUGIN] }, context);
	});

	after(async () => {
		await h.close(context);
		await server.close(context);
		await rm(tempRoot, { recursive: true, force: true });

		if (PREV_LIBRARY_DIR === undefined) {
			delete process.env["TOM_LIBRARY_DIR"];
		} else {
			process.env["TOM_LIBRARY_DIR"] = PREV_LIBRARY_DIR;
		}
	});

	it("writes nothing for a recorded take until its message is sent", async () => {
		await stage(sineWav(0.5));

		assert.deepEqual(await takesIn(recordingsDir), []);
		assert.deepEqual((await readdir(libraryDir)).includes("takes"), false);
	});

	it("saves a sent take in the library and gives the agent its path", async () => {
		const audio = sineWav(1.2);
		const staged = await stage(audio);

		assert.deepEqual(await takesIn(recordingsDir), []);

		const expanded = await send({
			take: "take-1",
			durationSec: 1.2,
			mimeType: "audio/wav",
			recordedAt: "2027-01-05T14:03:22.000Z",
			microphone: true,
			audio: staged,
		});

		const [mention] = expanded.mentions;
		assert.equal(mention?.mention.outcome, "expanded");

		const block = mention.content.map((part) => (part.type === "text" ? part.text : "")).join("");
		const path = /path="([^"]+)"/.exec(block)?.[1];

		assert.ok(path !== undefined, block);
		assert.ok(path.startsWith(join(recordingsDir, "takes")), path);
		assert.match(path, /take-1-[0-9a-f]{8}\.wav$/);
		assert.match(block, /durationSec="1\.2"/);
		assert.match(block, /mimeType="audio\/wav"/);
		assert.match(block, /Never use it to write or suggest lyrics, melodies or harmonies/);
		assert.deepEqual(await readFile(path), audio);

		const sidecar = JSON.parse(await readFile(path.replace(/\.wav$/, ".json"), "utf8")) as Record<string, unknown>;

		assert.equal(sidecar["session"], h.session);
		assert.equal(sidecar["conversation"], "1");
		assert.equal(sidecar["person"], person.person);
		assert.equal(sidecar["durationSec"], 1.2);
		assert.equal((await takesIn(recordingsDir)).length, 2);

		const again = await send({
			take: "take-1",
			durationSec: 1.2,
			mimeType: "audio/wav",
			recordedAt: "2027-01-05T14:03:22.000Z",
			microphone: true,
			audio: staged,
		});

		assert.match(JSON.stringify(again.mentions[0]?.content), new RegExp(path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
		assert.equal((await takesIn(recordingsDir)).length, 2);
	});

	it("tells the agent when a take's audio is gone, and writes nothing", async () => {
		const earlier = await takesIn(recordingsDir);

		const expanded = await send({
			take: "take-9",
			durationSec: 2,
			mimeType: "audio/wav",
			recordedAt: "2027-01-05T14:05:00.000Z",
			microphone: true,
			audio: "00000000-0000-4000-8000-000000000000",
		});

		assert.equal(expanded.mentions[0]?.mention.outcome, "failed");
		assert.deepEqual(await takesIn(recordingsDir), earlier);
	});

	it("lets only people stage a take and only a session's worker keep one", async () => {
		await assert.rejects(
			h.host.root(async (ctx) => {
				const takes = await ctx.get(TomTakes, {});

				try {
					return await takes.stage({ audio: sineWav(0.1).toString("base64"), mimeType: "audio/wav" }, ctx);
				} finally {
					takes.release();
				}
			}, context),
			/only the person/,
		);

		const staged = await stage(sineWav(0.1));
		const client = await server.client(person, context);

		await assert.rejects(
			client.root(async (ctx) => {
				const takes = await ctx.get(TomTakes, {});

				try {
					return await takes.keep(
						{ audio: staged, take: "take-2", conversation: "1", recordedAt: "x", durationSec: 0.1 },
						ctx,
					);
				} finally {
					takes.release();
				}
			}, context),
			/only when the message carrying it is sent/,
		);
	});
});

const CHAT = "[data-tom-chat-session]";
const EDITOR = `${CHAT} [contenteditable="true"]`;
const RECORD = `${CHAT} [data-tom-record-riff="true"]`;
const TAKE_CHIPS = `Array.from(document.querySelectorAll('${CHAT} [data-composer-field] [data-chip-kind="mention"]')).filter((chip) => /Take \\d/.test(chip.textContent)).length`;
const chatText = `(document.querySelector('${CHAT}')?.textContent ?? '')`;

// A microphone made of a 440 Hz oscillator, so MediaRecorder records real, generated audio in headless Chromium.
const OSCILLATOR_MICROPHONE = `(() => {
	const getUserMedia = async () => {
		const audio = new AudioContext();
		const tone = audio.createOscillator();
		const out = audio.createMediaStreamDestination();
		tone.connect(out);
		tone.start();
		await audio.resume();
		return out.stream;
	};
	Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
	return typeof MediaRecorder;
})()`;

describe("Tom takes from the composer in tom.app", { skip: BROWSER_SKIP }, () => {
	let page: OpenedPage;
	let tempRoot = "";
	let libraryDir = "";
	let recordingsDir = "";

	const backspace = async (): Promise<void> => {
		for (const type of ["keyDown", "keyUp"]) {
			await page.browser.call("Input.dispatchKeyEvent", {
				type,
				key: "Backspace",
				code: "Backspace",
				windowsVirtualKeyCode: 8,
			});
		}
	};

	const recordTake = async (): Promise<void> => {
		const chips = await page.browser.evaluate<number>(TAKE_CHIPS);

		await page.browser.click(RECORD);
		await page.browser.wait(`document.querySelector('${RECORD}')?.getAttribute("data-recording") === "true"`);

		await new Promise((resolve) => {
			setTimeout(resolve, 700);
		});

		await page.browser.click(RECORD);
		await page.browser.wait(`${TAKE_CHIPS} === ${String(chips + 1)}`);
	};

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-takes-page-")));
		libraryDir = join(tempRoot, "library");
		recordingsDir = join(tempRoot, "recordings");
		process.env["TOM_LIBRARY_DIR"] = libraryDir;
		await saveTomConfig(createDefaultTomConfig({ storage: { libraryDir, recordingsDir } }));

		page = await openPage({ plugins: [TOM_ROOT, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);

		const pi = await page.server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);

		await testModelProvider(page.server, { workspace: pi, by: page.as, script: ["Heard it."] }, context);
	});

	after(async () => {
		await page.close(context);
		await rm(tempRoot, { recursive: true, force: true });

		if (PREV_LIBRARY_DIR === undefined) {
			delete process.env["TOM_LIBRARY_DIR"];
		} else {
			process.env["TOM_LIBRARY_DIR"] = PREV_LIBRARY_DIR;
		}
	});

	it("saves a take only once its message is sent, and never one removed before the send", async () => {
		await page.open(`/?app=${TomApp}`);
		await page.browser.wait(`document.querySelector('${EDITOR}') !== null`);
		await page.browser.wait(`document.querySelector('${RECORD}') !== null`);
		assert.equal(await page.browser.evaluate<string>(OSCILLATOR_MICROPHONE), "function");

		await page.browser.click(`${CHAT} [data-providers-model-trigger]`);
		await page.browser.click('[role="option"][data-providers-model="faux-1"]');

		const session = await page.browser.evaluate<string>(`document.querySelector('${CHAT}').dataset.tomChatSession`);

		await recordTake();

		for (let press = 0; press < 3 && (await page.browser.evaluate<number>(TAKE_CHIPS)) > 0; press += 1) {
			await backspace();
		}

		await page.browser.wait(`${TAKE_CHIPS} === 0`);

		await recordTake();
		assert.deepEqual(await takesIn(recordingsDir), []);

		await page.browser.type(EDITOR, " chart my riff");
		await page.browser.enter();
		await page.browser.wait(`${chatText}.includes('Heard it.')`);

		const files = await takesIn(recordingsDir);
		const audio = files.filter((name) => !name.endsWith(".json"));

		assert.equal(files.length, 2, files.join(", "));
		assert.equal(audio.length, 1);
		assert.match(audio[0] ?? "", /-take-2-[0-9a-f]{8}\.(webm|ogg|m4a)$/);

		const sidecar = JSON.parse(
			await readFile(join(recordingsDir, "takes", audio[0]?.replace(/\.[a-z0-9]+$/, ".json") ?? ""), "utf8"),
		) as Record<string, unknown>;

		assert.equal(sidecar["session"], session);
		assert.equal(sidecar["take"], "take-2");
		assert.ok((await readFile(join(recordingsDir, "takes", audio[0] ?? ""))).length > 0);
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});
});
