// Learn from a recording in tom.app: the Ask Tom home and the song library start a run, show its stages live and land
// a song. EN and PT-BR, light and dark. yt-dlp, demucs and allin1 are fakes on PATH (test/learn-fixture.ts).
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { TomApp, TomStudio } from "../contract.ts";
import { createDefaultTomConfig, saveTomConfig } from "../src/config/index.ts";
import { FFMPEG_SKIP, fakeToolBins } from "./learn-fixture.ts";

const TOM_ROOT = fileURLToPath(new URL("../", import.meta.url));
const TOM_AUDIO_ROOT = fileURLToPath(new URL("../../tom-audio/", import.meta.url));
const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];
const PREV_PATH = process.env["PATH"];

const shows = (text: string): string => `document.body.innerText.includes(${JSON.stringify(text)})`;
const count = (selector: string): string => `document.querySelectorAll(${JSON.stringify(selector)}).length`;
const EDITOR = `[data-tom-chat-session] [contenteditable="true"]`;

// A one-second 440 Hz WAV made in the page, dropped on the drop zone the way a person drops a file.
const DROP_TONE = `(() => {
	const rate = 8000;
	const samples = rate;
	const view = new DataView(new ArrayBuffer(44 + samples * 2));
	const text = (at, value) => { for (let i = 0; i < value.length; i += 1) view.setUint8(at + i, value.charCodeAt(i)); };
	text(0, "RIFF"); view.setUint32(4, 36 + samples * 2, true); text(8, "WAVEfmt "); view.setUint32(16, 16, true);
	view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
	view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, samples * 2, true);
	for (let i = 0; i < samples; i += 1) view.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 12000), true);
	const transfer = new DataTransfer();
	transfer.items.add(new File([view.buffer], "Morning Tone.wav", { type: "audio/wav" }));
	const zone = document.querySelector('[data-tom-learn="library"] [data-tom-learn-drop]');
	zone.dispatchEvent(new DragEvent("dragover", { dataTransfer: transfer, bubbles: true, cancelable: true }));
	zone.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
	return true;
})()`;

describe("Learn from a recording in Chromium", { skip: BROWSER_SKIP === false ? FFMPEG_SKIP : BROWSER_SKIP }, () => {
	let tempRoot = "";
	let page: OpenedPage;
	let bins: ReturnType<typeof fakeToolBins>;

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-learn-browser-")));
		const libraryDir = join(tempRoot, "library");

		bins = fakeToolBins(tempRoot);
		process.env["PATH"] = bins.full;
		process.env["TOM_LIBRARY_DIR"] = libraryDir;

		await saveTomConfig(
			createDefaultTomConfig({
				storage: { libraryDir, recordingsDir: join(tempRoot, "recordings"), cacheDir: join(tempRoot, "cache") },
				theme: "light",
			}),
		);

		page = await openPage({ plugins: [TOM_ROOT, TOM_AUDIO_ROOT], as: owner, viewport: DESKTOP }, context);
		await page.open(`/?app=${TomApp}`);
		await page.browser.wait(`document.querySelector('[data-tom-view="home"]') !== null`);
	});

	after(async () => {
		await page.close(context);
		process.env["PATH"] = PREV_PATH;

		if (PREV_LIBRARY_DIR === undefined) {
			delete process.env["TOM_LIBRARY_DIR"];
		} else {
			process.env["TOM_LIBRARY_DIR"] = PREV_LIBRARY_DIR;
		}

		if (tempRoot.length > 0) {
			await rm(tempRoot, { recursive: true, force: true });
		}
	});

	it("learns from a pasted link on the Ask Tom home, then hands the song to the chat (EN, light)", async () => {
		await page.browser.wait(`document.querySelector('[data-tom-start="youtube"]') !== null`);
		await page.browser.wait(shows("Learn from a recording"));
		await page.browser.click('[data-tom-start="youtube"]');
		await page.browser.wait(`document.querySelector('[data-tom-learn="home"]') !== null`);
		await page.browser.wait(shows("Tom's agent can't download anything"));

		await page.browser.type(
			'[data-tom-learn="home"] [data-tom-learn-url]',
			"https://www.youtube.com/watch?v=abcDEF12345",
		);

		await page.browser.click('[data-tom-learn="home"] [data-tom-learn-start]');
		await page.browser.wait(`document.querySelector('[data-tom-learn-status="done"]') !== null`);

		assert.equal(await page.browser.evaluate<number>(count("[data-tom-learn-run] [data-tom-learn-stage]")), 4);

		assert.equal(
			await page.browser.evaluate<string>(
				`Array.from(document.querySelectorAll('[data-tom-learn-stage]')).map((el) => el.getAttribute('data-tom-learn-stage') + ':' + el.getAttribute('data-stage-status')).join(' ')`,
			),
			"download:done stems:done structure:done transcription:done",
		);

		await page.browser.wait(shows("Fake Cover"));
		await page.browser.wait(shows("Beats & sections"));
		await page.browser.wait(`document.querySelector('[data-tom-learn-transcription="done"]') !== null`);

		const theme = await page.browser.evaluate<string>(
			`document.querySelector('.tom-root')?.getAttribute("data-tom-theme")`,
		);

		assert.equal(theme, "light");

		await page.browser.wait(`document.querySelector('${EDITOR}') !== null`);
		await page.browser.click("[data-tom-learn-ask]");
		await page.browser.wait(`(document.querySelector('${EDITOR}')?.textContent ?? '').includes('Fake Cover')`);

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("learns from a dropped file in the song library (EN, dark)", async () => {
		await page.browser.click('[data-tom-theme-toggle="true"]');
		await page.browser.wait(`document.querySelector('.tom-root')?.getAttribute("data-tom-theme") === "dark"`);
		await page.browser.click('[data-tom-nav="repertoire"]');
		await page.browser.wait(`document.querySelector('[data-tom-view="repertoire"]') !== null`);
		await page.browser.wait(shows("Fake Cover"));

		await page.browser.click('[data-tom-learn-open="library"]');
		await page.browser.wait(`document.querySelector('[data-tom-learn="library"] [data-tom-learn-drop]') !== null`);
		await page.browser.evaluate<boolean>(DROP_TONE);

		await page.browser.wait(
			`document.querySelector('[data-tom-learn="library"] [data-tom-learn-run] [data-tom-learn-stage="import"]') !== null`,
		);

		await page.browser.wait(
			`Array.from(document.querySelectorAll('[data-tom-learn="library"] [data-tom-learn-status="done"]')).some((el) => el.textContent.includes('Morning Tone'))`,
		);

		await page.browser.wait(
			`document.querySelector('[data-tom-view="repertoire"]').innerText.includes('Morning Tone')`,
		);

		const box = await page.browser.evaluate<string>(
			`getComputedStyle(document.querySelector('[data-tom-learn="library"]')).backgroundColor`,
		);

		assert.notEqual(box, "rgb(255, 255, 255)");

		assert.equal(
			await page.browser.evaluate<string>(`getComputedStyle(document.querySelector('.tom-root')).backgroundColor`),
			"rgb(20, 18, 16)",
		);

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("speaks PT-BR on both entry points (PT-BR, dark then light)", async () => {
		const me = await owner(page.server, context);
		const client = await page.server.client({ kind: "person", person: me.person, name: me.name }, context);

		await client.root(async (ctx) => {
			const studio = await ctx.get(TomStudio, {});

			try {
				const { config } = await studio.refresh({}, ctx);

				await studio.saveConfig({ ...config, i18n: { ...config.i18n, locale: "pt-BR" } }, ctx);
			} finally {
				studio.release();
			}
		}, context);

		await page.browser.wait(shows("Aprender com uma gravação"));
		await page.browser.wait(shows("Tempos e seções"));
		await page.browser.wait(shows("Nas suas músicas"));

		await page.browser.click('[data-tom-theme-toggle="true"]');
		await page.browser.wait(`document.querySelector('.tom-root')?.getAttribute("data-tom-theme") === "light"`);
		await page.browser.click('[data-tom-nav="home"]');
		await page.browser.wait(`document.querySelector('[data-tom-learn-open="home"]') !== null`);
		await page.browser.click('[data-tom-learn-open="home"]');
		await page.browser.wait(`document.querySelector('[data-tom-learn="home"]') !== null`);
		await page.browser.wait(shows("Só você inicia isto"));
		await page.browser.wait(shows("Transcrição"));
		await page.browser.wait(shows("rascunho automático"));

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("transcribes a learned song without a score from its Stage, then follows the recording with it", async () => {
		process.env["PATH"] = bins.withoutUv;
		await page.browser.click('[data-tom-nav="home"]');
		await page.browser.wait(`document.querySelector('[data-tom-learn="home"] [data-tom-learn-url]') !== null`);

		await page.browser.type(
			'[data-tom-learn="home"] [data-tom-learn-url]',
			"https://www.youtube.com/watch?v=noScore1234",
		);

		await page.browser.click('[data-tom-learn="home"] [data-tom-learn-start]');

		await page.browser.wait(
			`document.querySelector('[data-tom-learn-run] [data-tom-learn-transcription="unavailable"]') !== null`,
		);

		process.env["PATH"] = bins.full;

		await page.browser.click("[data-tom-learn-run] [data-tom-learn-open-stage]");
		await page.browser.wait(`document.querySelector('[data-tom-transcribe-start]') !== null`);
		assert.equal(await page.browser.evaluate<number>(count("[data-tom-score-unavailable]")), 1);
		assert.equal(await page.browser.evaluate<number>(count("[data-tom-score-draft]")), 0);

		await page.browser.click("[data-tom-transcribe-start]");
		await page.browser.wait(`document.querySelector('[data-tom-score-canvas]') !== null`);
		await page.browser.wait(`document.querySelector('[data-tom-score-draft]') !== null`);
		assert.equal(await page.browser.evaluate<number>(count("[data-tom-transcribe-start]")), 0);
		assert.equal(await page.browser.evaluate<number>(count("[data-tom-bar]")), 1);

		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});
});
