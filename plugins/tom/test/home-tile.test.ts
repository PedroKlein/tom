import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { TomApp } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];

describe("tom Home tile and Open Tom command", { skip: BROWSER_SKIP }, () => {
	let tempRoot = "";
	let page: OpenedPage;

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-home-tile-")));
		process.env["TOM_LIBRARY_DIR"] = join(tempRoot, "library");
		page = await openPage({ plugins: [ROOT], as: owner, viewport: DESKTOP }, context);
	});

	after(async () => {
		await page.close(context);

		if (PREV_LIBRARY_DIR === undefined) {
			delete process.env["TOM_LIBRARY_DIR"];
		} else {
			process.env["TOM_LIBRARY_DIR"] = PREV_LIBRARY_DIR;
		}

		if (tempRoot.length > 0) {
			await rm(tempRoot, { recursive: true, force: true });
		}
	});

	it("renders the Tom tile on Home and navigates to TomApp on click", async () => {
		await page.open("/");

		const findTile = `[...document.querySelectorAll("button")].find((el) => el.innerText.trim() === "Tom")`;
		await page.browser.wait(findTile);

		const glyphCells = await page.browser.evaluate<number>(
			`(${findTile})?.querySelectorAll("[data-glyph] i").length ?? 0`,
		);

		assert.ok(glyphCells > 0, "expected pixel glyph cells inside Tom Home tile");

		await page.browser.evaluate(`(${findTile}).click()`);
		await page.browser.wait(`document.querySelector(".tom-root") !== null`);

		const url = await page.browser.evaluate<string>(`window.location.href`);
		assert.match(url, new RegExp(`app=${TomApp}`));
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("opens Tom from the command palette on another app page", async () => {
		await page.open("/?app=pi.coding.app");
		await page.browser.wait(`document.querySelector("[data-coding-sidebar]") !== null`);

		await page.browser.evaluate(
			`(() => {
				const isMac = /Mac/i.test(navigator.platform);
				document.dispatchEvent(
					new KeyboardEvent("keydown", {
						key: "k",
						code: "KeyK",
						metaKey: isMac,
						ctrlKey: !isMac,
						bubbles: true,
					}),
				);
			})()`,
		);

		await page.browser.wait(`document.querySelector('[role="dialog"] input') !== null`);
		await page.browser.type('[role="dialog"] input', "open tom");
		await page.browser.wait(`document.querySelector('[role="option"]')?.innerText.includes("Open Tom")`);
		await page.browser.enter();
		await page.browser.wait(`document.querySelector(".tom-root") !== null`);

		const url = await page.browser.evaluate<string>(`window.location.href`);
		assert.match(url, new RegExp(`app=${TomApp}`));
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});
});
