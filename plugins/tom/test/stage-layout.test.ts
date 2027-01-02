import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	BROWSER_SKIP,
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { TomApp } from "../contract.ts";
import { seedLearnedSong } from "./song-media-fixture.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];
const SHOTS = process.env["TOM_STAGE_SHOTS"];

const KEYS = {
	" ": { key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " },
	ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 },
	ArrowRight: { key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 },
	Home: { key: "Home", code: "Home", windowsVirtualKeyCode: 36 },
} as const;

interface Box {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

describe("The Stage keeps one transport at its bottom and a resizable Coach beside it", { skip: BROWSER_SKIP }, () => {
	let tempRoot = "";
	let page: OpenedPage;

	const press = async (name: keyof typeof KEYS): Promise<void> => {
		await page.browser.call("Input.dispatchKeyEvent", { type: "keyDown", ...KEYS[name] });
		await page.browser.call("Input.dispatchKeyEvent", { type: "keyUp", ...KEYS[name] });
	};

	const time = async (): Promise<string> =>
		page.browser.evaluate<string>(`document.querySelector('[data-tom-stage-time]').textContent`);

	const coachWidth = async (): Promise<number> =>
		page.browser.evaluate<number>(
			`Math.round(document.querySelector('[data-tom-pane="stage-coach"]').getBoundingClientRect().width)`,
		);

	const shot = async (name: string): Promise<void> => {
		if (SHOTS !== undefined) {
			await page.browser.screenshot(join(SHOTS, `${name}.png`));
		}
	};

	const openStage = async (): Promise<void> => {
		await page.open(`/?app=${TomApp}`);
		await page.browser.wait(`document.querySelector('[data-tom-nav="stage"]') !== null`);
		await page.browser.click('[data-tom-nav="stage"]');
		await page.browser.wait(`document.querySelector('[data-tom-stage-pick-song="learned"]') !== null`);
		await page.browser.click('[data-tom-stage-pick-song="learned"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-media-kind="audio"][data-tom-media-loaded="true"]') !== null`,
		);

		await page.browser.wait(`document.querySelector('[data-tom-stage-chat] [data-composer-footer]') !== null`);
	};

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-stage-layout-")));
		process.env["TOM_LIBRARY_DIR"] = (await seedLearnedSong(tempRoot, { score: true })).libraryDir;
		page = await openPage({ plugins: [ROOT, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
		const pi = await page.server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		await testModelProvider(page.server, { workspace: pi, by: page.as }, context);

		await page.browser.call("Emulation.setDeviceMetricsOverride", {
			width: DESKTOP.width,
			height: 640,
			deviceScaleFactor: 1,
			mobile: false,
		});

		await openStage();
	});

	after(async () => {
		await page.close(context);

		if (PREV_LIBRARY_DIR === undefined) {
			delete process.env["TOM_LIBRARY_DIR"];
		} else {
			process.env["TOM_LIBRARY_DIR"] = PREV_LIBRARY_DIR;
		}

		await rm(tempRoot, { recursive: true, force: true });
	});

	it("holds every transport control in one bar that stays at the bottom while the Stage scrolls", async () => {
		const layout = await page.browser.evaluate<{
			readonly plays: number;
			readonly inBar: boolean;
			readonly inMixer: number;
			readonly scrolls: boolean;
		}>(`(() => {
			const main = document.querySelector('.tom-stage-main');
			return {
				plays: document.querySelectorAll('[data-tom-transport-play]').length,
				inBar: document.querySelector('[data-tom-transport] [data-tom-transport-play]') !== null,
				inMixer: document.querySelectorAll('[data-tom-stem-mixer] :is([data-tom-transport-play], [data-tom-speed-dec], [data-tom-transpose-inc], [data-tom-ramp-toggle], [data-tom-loop-label])').length,
				scrolls: main.scrollHeight > main.clientHeight + 40,
			};
		})()`);

		assert.deepEqual(layout, { plays: 1, inBar: true, inMixer: 0, scrolls: true });

		const bottoms = async (): Promise<readonly number[]> =>
			page.browser.evaluate<number[]>(
				`[document.querySelector('[data-tom-transport]'), document.querySelector('.tom-stage-main')].map((element) => Math.round(element.getBoundingClientRect().bottom))`,
			);

		const [atTop, mainBottom] = await bottoms();
		assert.equal(atTop, mainBottom);
		await shot("stage-top");

		await page.browser.evaluate(`document.querySelector('.tom-stage-main').scrollTop = 100000`);
		await page.browser.wait(`document.querySelector('.tom-stage-main').scrollTop > 0`);
		const [scrolled, stillBottom] = await bottoms();
		assert.equal(scrolled, stillBottom);
		assert.equal(scrolled, mainBottom);
		await shot("stage-scrolled");
		await page.browser.evaluate(`document.querySelector('.tom-stage-main').scrollTop = 0`);
	});

	it("plays and pauses with Space, seeks with the arrows and the seek bar, and loops the section under the playhead", async () => {
		await page.browser.click(".tom-stage-title h1");
		await press(" ");
		await page.browser.wait(`document.querySelector('[data-tom-transport-playing="true"]') !== null`);
		await page.browser.wait(`!document.querySelector('[data-tom-stage-time]').textContent.startsWith("0:00")`);
		await press(" ");
		await page.browser.wait(`document.querySelector('[data-tom-transport-playing="false"]') !== null`);
		assert.equal(await page.browser.text("[data-tom-transport-play]"), "Play");

		await page.browser.click(".tom-stage-title h1");
		await press("ArrowLeft");
		await press("ArrowLeft");
		await page.browser.wait(`document.querySelector('[data-tom-stage-time]').textContent === "0:00 / 0:12"`);
		await press("ArrowRight");
		await page.browser.wait(`document.querySelector('[data-tom-stage-time]').textContent === "0:05 / 0:12"`);
		await page.browser.wait(`document.querySelector('[data-tom-bar="2"]').dataset.active === "true"`);

		const seek = await page.browser.box("[data-tom-transport-seek]");
		await page.browser.drag("[data-tom-transport-seek]", seek.x + seek.width * 0.8, seek.y + seek.height / 2);
		await page.browser.wait(`document.querySelector('[data-tom-bar="4"]').dataset.active === "true"`);
		assert.match(await time(), /^0:(09|1[01]) \/ 0:12$/u);

		await page.browser.click("[data-tom-transport-loop]");
		await page.browser.wait(`document.querySelector('[data-tom-loop-label]').textContent === "Verse"`);

		assert.equal(
			await page.browser.evaluate<string | null>(
				`document.querySelector('[data-tom-transport-section="verse"]').getAttribute("aria-pressed")`,
			),
			"true",
		);

		assert.equal(await time(), "0:02 / 0:12");
		await page.browser.click("[data-tom-transport-loop]");
		await page.browser.wait(`document.querySelector('[data-tom-loop-label]').textContent === "Off"`);

		await page.browser.click('[data-tom-transport-section="intro"]');
		await page.browser.wait(`document.querySelector('[data-tom-loop-label]').textContent === "Intro"`);
		await page.browser.click('[data-tom-transport-play="true"]');
		await page.browser.wait(`document.querySelector('[data-tom-bar="2"]').dataset.active === "true"`);
		await page.browser.wait(`document.querySelector('[data-tom-bar="1"]').dataset.active === "true"`);
		await page.browser.click('[data-tom-transport-play="true"]');
		await page.browser.wait(`document.querySelector('[data-tom-transport-playing="false"]') !== null`);
	});

	it("resizes the Coach with the mouse and the keyboard, within its bounds, and keeps the width", async () => {
		const start = await coachWidth();
		assert.equal(start, 380);
		const handle = await page.browser.box('[data-tom-pane-handle="stage-coach"]');

		await page.browser.drag(
			'[data-tom-pane-handle="stage-coach"]',
			handle.x + handle.width / 2 - 96,
			handle.y + handle.height / 2,
		);

		await page.browser.wait(
			`document.querySelector('[data-tom-pane="stage-coach"]').getBoundingClientRect().width > 470`,
		);

		assert.ok(Math.abs((await coachWidth()) - 476) <= 2);

		assert.equal(
			await page.browser.evaluate<string | undefined>(`document.activeElement?.dataset.tomPaneHandle`),
			"stage-coach",
		);

		await press("ArrowRight");

		await page.browser.wait(
			`document.querySelector('[data-tom-pane-handle="stage-coach"]').getAttribute("aria-valuenow") !== "476"`,
		);

		assert.ok(Math.abs((await coachWidth()) - 460) <= 2);

		await press("Home");

		await page.browser.wait(
			`document.querySelector('[data-tom-pane-handle="stage-coach"]').getAttribute("aria-valuenow") === "320"`,
		);

		assert.equal(await coachWidth(), 320);
		await press("ArrowRight");
		assert.equal(await coachWidth(), 320);

		await page.browser.reload();
		await page.browser.wait(`document.querySelector('[data-tom-media-loaded="true"]') !== null`);
		await page.browser.wait(`document.querySelector('[data-tom-stage-chat] [data-composer-footer]') !== null`);
		assert.equal(await coachWidth(), 320);
	});

	it("lays the Coach's chat out whole at its least width: full height, no clipped composer or wrapped footer", async () => {
		assert.equal(await coachWidth(), 320);
		await page.browser.click("[data-tom-stage-chat] [data-providers-model-trigger]");
		await page.browser.click('[role="option"][data-providers-model="faux-1"]');

		await page.browser.wait(
			`document.querySelector("[data-tom-stage-chat] [data-providers-model-trigger]").textContent.includes("faux-1")`,
		);

		await shot("coach-min");

		const coach = await page.browser.evaluate<{
			readonly pane: Box;
			readonly chat: Box;
			readonly clipped: readonly string[];
			readonly footerLines: number;
		}>(`(() => {
			const box = (element) => { const r = element.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }; };
			const pane = document.querySelector('[data-tom-pane="stage-coach"]');
			const chat = pane.querySelector('[data-tom-chat-session]');
			const paneBox = pane.getBoundingClientRect();
			const clipped = [...pane.querySelectorAll('button, [data-composer-footer] *')]
				.filter((element) => element.getClientRects().length > 0 && element.closest('[aria-hidden="true"], [role="presentation"]') === null)
				.filter((element) => {
					const r = element.getBoundingClientRect();
					const overflows = element.scrollWidth > element.clientWidth + 1 && getComputedStyle(element).textOverflow !== 'ellipsis';
					return overflows || r.left < paneBox.left - 1 || r.right > paneBox.right + 1;
				})
				.map((element) => element.outerHTML.slice(0, 120));
			const footer = pane.querySelector('[data-composer-footer]');
			const kids = [...footer.children].filter((element) => element.getClientRects().length > 0);
			const middles = kids.map((element) => { const r = element.getBoundingClientRect(); return (r.top + r.bottom) / 2; });
			const footerLines = middles.length === 0 ? 0 : Math.max(...middles) - Math.min(...middles) < 8 ? 1 : 2;
			return { pane: box(pane), chat: box(chat), clipped, footerLines };
		})()`);

		assert.deepEqual(coach.clipped, []);

		// Other plugins add composer buttons too (Pi's own, a "Later" one): Tom's record button keeps to its dot here.
		assert.ok(
			(await page.browser.box('[data-tom-stage-chat] [data-tom-record-riff="true"]')).width < 48,
			"the record button should shrink to its dot in a narrow Coach",
		);

		assert.equal(coach.footerLines, 1);
		assert.ok(Math.abs(coach.chat.y + coach.chat.height - (coach.pane.y + coach.pane.height)) <= 1);
		assert.ok(coach.chat.width >= coach.pane.width - 1);
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("gives Ask Tom's side pane its own handle and its own kept width", async () => {
		await page.browser.click('[data-tom-nav="home"]');
		await page.browser.wait(`document.querySelector('[data-tom-pane-handle="chat-today"]') !== null`);

		const width = async (): Promise<number> =>
			page.browser.evaluate<number>(
				`Math.round(document.querySelector('[data-tom-pane="chat-today"]').getBoundingClientRect().width)`,
			);

		assert.equal(await width(), 340);
		await page.browser.evaluate(`document.querySelector('[data-tom-pane-handle="chat-today"]').focus()`);
		await press("ArrowLeft");

		await page.browser.wait(
			`document.querySelector('[data-tom-pane="chat-today"]').getBoundingClientRect().width > 350`,
		);

		assert.equal(await width(), 356);

		await page.browser.click('[data-tom-nav="stage"]');
		await page.browser.wait(`document.querySelector('[data-tom-stage-pick-song="learned"]') !== null`);
		await page.browser.click('[data-tom-stage-pick-song="learned"]');
		await page.browser.wait(`document.querySelector('[data-tom-pane="stage-coach"]') !== null`);
		assert.equal(await coachWidth(), 320);
	});
});
