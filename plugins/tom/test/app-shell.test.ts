// Full-page Chromium tests for tom.app: theme tokens, 4-step Onboarding + read-only Obsidian import,
// Studio Home, Repertoire/References filtering, human-only Composition Room (immutable v1), and Settings/i18n.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, type OpenedPage, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { TomApp } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];

const shows = (text: string): string => `document.body.innerText.includes(${JSON.stringify(text)})`;

async function clickButtonByText(page: OpenedPage, text: string): Promise<void> {
	const clicked = await page.browser.evaluate<boolean>(
		`(() => {
			const btn = [...document.querySelectorAll("button")].find((el) => el.textContent?.trim().includes(${JSON.stringify(text)}));
			if (!btn) { return false; }
			btn.click();
			return true;
		})()`,
	);

	assert.equal(clicked, true, `expected button containing "${text}"`);
}

describe("tom.app full-page shell & Phase 1 views", { skip: BROWSER_SKIP }, () => {
	let tempRoot = "";
	let libraryDir = "";
	let vaultDir = "";
	let page: OpenedPage;

	before(async () => {
		tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-app-shell-")));
		libraryDir = join(tempRoot, "library");
		vaultDir = join(tempRoot, "obsidian-vault");

		await mkdir(join(vaultDir, "Bossa Nova"), { recursive: true });

		await writeFile(
			join(vaultDir, "Bossa Nova", "Chega de Saudade.md"),
			[
				"---",
				"title: Chega de Saudade",
				"artist: João Gilberto",
				"key: Dm",
				"bpm: 118",
				"state: practicing",
				"---",
				"",
				"```chordgrid",
				"4/4",
				"[A] | Dm6 | E7 | A7(b9) | Dm6 |",
				"```",
				"",
			].join("\n"),
			"utf8",
		);

		process.env["TOM_LIBRARY_DIR"] = libraryDir;
		page = await openPage({ plugins: [ROOT], as: owner, viewport: DESKTOP }, context);
		await page.open(`/?app=${TomApp}`);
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

	it("opens on the empty Ask Tom home, then runs 4-step Guided Setup with Papel Pólen light tokens, Roseta & Onda logo, and read-only Obsidian import", async () => {
		await page.browser.wait(`document.querySelector('[data-tom-home-empty="true"]') !== null`);
		await page.browser.click('[data-tom-start="obsidian"]');
		await page.browser.wait(`document.querySelector('[data-tom-view="onboarding"]') !== null`);

		const logoPresent = await page.browser.evaluate<boolean>(
			`document.querySelector('[data-tom-logo="lockup"] svg') !== null`,
		);

		assert.equal(logoPresent, true, "expected Roseta & Onda SVG lockup");

		// Step 1: 3-tier storage paths visible
		await page.browser.wait(`document.querySelector('[data-tom-onboarding-step="1"]') !== null`);
		await clickButtonByText(page, "Next");

		// Step 2: Instruments, opt-in modules & hardware check
		await page.browser.wait(`document.querySelector('[data-tom-onboarding-step="2"]') !== null`);
		await page.browser.wait(shows("Web MIDI"));
		await page.browser.click('[data-tom-onboarding-step="2"] input[aria-label="References"]');
		await clickButtonByText(page, "Next");

		// Step 3: Goals & music-aware i18n
		await page.browser.wait(`document.querySelector('[data-tom-onboarding-step="3"]') !== null`);
		await clickButtonByText(page, "C7M · Cø · C°");
		await page.browser.wait(shows("C7M · Cø · C°"));
		await clickButtonByText(page, "Next");

		// Step 4: Read-only Obsidian vault scan + import
		await page.browser.wait(`document.querySelector('[data-tom-onboarding-step="4"]') !== null`);
		await page.browser.type('[data-tom-onboarding-step="4"] input', vaultDir);
		await clickButtonByText(page, "Scan Vault (Read-only)");
		await page.browser.wait(`document.querySelector('[data-tom-obsidian-preview="true"]') !== null`);
		await page.browser.wait(shows("1 songs"));
		await page.browser.wait(shows("1 chordgrid blocks"));
		await clickButtonByText(page, "Import into Library");
		await page.browser.wait(`document.querySelector('[data-tom-obsidian-imported="true"]') !== null`);

		// Finish onboarding -> lands on Studio Home
		await clickButtonByText(page, "Open Studio");
		await page.browser.wait(`document.querySelector('[data-tom-view="home"]') !== null`);
		await page.browser.wait(shows("Chega de Saudade"));
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("renders Studio Home, interactive Metronome/Tuner, and switches Papel Pólen light <-> Jacarandá Night dark tokens", async () => {
		await page.browser.wait(`document.querySelector('[data-tom-view="home"]') !== null`);

		// Metronome play/stop + BPM increment
		await page.browser.click('[data-tom-metronome-toggle="true"]');
		await page.browser.wait(`document.querySelector('[data-tom-metronome-toggle="true"]')?.textContent === "Stop"`);
		await page.browser.click('button[aria-label="+BPM"]');
		await page.browser.wait(`document.querySelector('[data-tom-metronome-bpm="true"]')?.textContent === "94 BPM"`);
		await page.browser.click('[data-tom-metronome-toggle="true"]');

		// Tuner toggle
		await page.browser.click('[data-tom-tuner-pill="true"]');

		await page.browser.wait(
			`document.querySelector('[data-tom-tuner-pill="true"]')?.getAttribute("aria-pressed") === "true"`,
		);

		// Switch to Dark theme (Jacarandá Night #141210 / rgb(20, 18, 16))
		await page.browser.click('[data-tom-theme-toggle="true"]');
		await page.browser.wait(`document.querySelector('.tom-root')?.getAttribute("data-tom-theme") === "dark"`);

		const darkBg = await page.browser.evaluate<string>(
			`getComputedStyle(document.querySelector('.tom-root')).backgroundColor`,
		);

		assert.equal(darkBg, "rgb(20, 18, 16)");

		// Switch back to Light theme (Papel Pólen #f8f4ec / rgb(248, 244, 236))
		await page.browser.click('[data-tom-theme-toggle="true"]');
		await page.browser.wait(`document.querySelector('.tom-root')?.getAttribute("data-tom-theme") === "light"`);

		const lightBg = await page.browser.evaluate<string>(
			`getComputedStyle(document.querySelector('.tom-root')).backgroundColor`,
		);

		assert.equal(lightBg, "rgb(248, 244, 236)");
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("filters Repertoire songs, adds a song, and manages Listening & References", async () => {
		await page.browser.click('[data-tom-nav="repertoire"]');
		await page.browser.wait(`document.querySelector('[data-tom-view="repertoire"]') !== null`);
		await page.browser.wait(shows("Chega de Saudade"));

		// Add a second song
		await clickButtonByText(page, "Add Song");
		await page.browser.wait(`document.querySelector('[data-tom-add-song-form="true"]') !== null`);
		await page.browser.type('[data-tom-add-song-form="true"] input[placeholder="Title"]', "Wave");
		await page.browser.type('[data-tom-add-song-form="true"] input[placeholder="Artist"]', "Tom Jobim");

		await page.browser.evaluate(
			`(() => {
				const sel = document.querySelector('[data-tom-add-song-form="true"] select');
				if (sel) {
					const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
					setter.call(sel, "rusty");
					sel.dispatchEvent(new Event("change", { bubbles: true }));
				}
			})()`,
		);

		await clickButtonByText(page, "Save");
		await page.browser.wait(shows("Wave"));

		// Filter by state = rusty
		await page.browser.evaluate(
			`(() => {
				const sel = document.querySelector('select[aria-label="State"]');
				if (sel) {
					const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
					setter.call(sel, "rusty");
					sel.dispatchEvent(new Event("change", { bubbles: true }));
				}
			})()`,
		);

		await page.browser.wait(shows("Showing 1 of 2"));

		// Switch to Listening & References tab and add a reference
		await clickButtonByText(page, "Listening & References");
		await clickButtonByText(page, "Add Reference");
		await page.browser.wait(`document.querySelector('[data-tom-add-ref-form="true"]') !== null`);
		await page.browser.type('[data-tom-add-ref-form="true"] input[placeholder="Title"]', "Waltz for Debby");
		await page.browser.type('[data-tom-add-ref-form="true"] input[placeholder="Artist"]', "Bill Evans");
		await clickButtonByText(page, "Save");
		await page.browser.wait(shows("Waltz for Debby"));
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("enforces human-only Composition Room with immutable Original v1 and zero AI generation actions", async () => {
		await page.browser.click('[data-tom-nav="compositions"]');
		await page.browser.wait(`document.querySelector('[data-tom-view="compositions"]') !== null`);
		await page.browser.wait(`document.querySelector('[data-tom-human-guardrail="true"]') !== null`);
		await page.browser.wait(shows("Human-authored · AI read-only"));

		// Create a new composition (v1)
		await clickButtonByText(page, "New Composition");
		await page.browser.wait(`document.querySelector('[data-tom-new-composition-form="true"]') !== null`);
		await page.browser.type('[data-tom-new-composition-form="true"] input[placeholder="Title"]', "Sem Perdão");

		await page.browser.type('[data-tom-new-composition-form="true"] textarea', "Na rua calma o violão parou");

		await clickButtonByText(page, "Save");
		await page.browser.wait(`document.querySelector('[data-tom-original-v1="true"]') !== null`);
		await page.browser.wait(shows("Na rua calma o violão parou"));

		// Formatted chords reflect Brazilian convention (Cmaj7 -> C7M)
		const formattedChords = await page.browser.evaluate<string>(
			`document.querySelector('[data-tom-formatted-chords="true"]')?.textContent ?? ""`,
		);

		assert.match(formattedChords, /C7M/);

		// Edit working draft and save v2; verify Original v1 stays immutable in UI and on disk
		await page.browser.evaluate(
			`(() => {
				const area = document.querySelector('[data-tom-working-draft="true"] textarea');
				if (area) {
					const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
					setter.call(area, "Na esquina quieta o violão calou");
					area.dispatchEvent(new Event("input", { bubbles: true }));
				}
			})()`,
		);

		await clickButtonByText(page, "Save v2");
		await page.browser.wait(shows("Working Draft · v2"));

		const v1UiText = await page.browser.evaluate<string>(
			`document.querySelector('[data-tom-original-v1="true"] pre')?.textContent ?? ""`,
		);

		assert.equal(v1UiText, "Na rua calma o violão parou");

		const v1DiskText = await readFile(join(libraryDir, "compositions", "sem-perdao", "lyrics-v1.md"), "utf8");
		assert.equal(v1DiskText, "Na rua calma o violão parou");

		// Add a study question (dúvida de estudo)
		await page.browser.type('input[placeholder*="study question"]', "Why B7(b9) pulls deceptively to C7M");

		await clickButtonByText(page, "Add");
		await page.browser.wait(shows("Why B7(b9) pulls deceptively to C7M"));

		// Verify zero AI generation/suggestion buttons exist
		const forbiddenButton = await page.browser.evaluate<string | null>(
			`(() => {
				const forbidden = /generate|suggest|rewrite|ai lyrics|ai melody|ai chord/i;
				const match = [...document.querySelectorAll("button")].find((btn) => forbidden.test(btn.textContent ?? ""));
				return match ? match.textContent : null;
			})()`,
		);

		assert.equal(forbiddenButton, null);
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});

	it("persists Settings opt-in module toggles, switches EN -> PT-BR + C7M/Cø live, and runs Tool Health Check", async () => {
		await page.browser.click('[data-tom-nav="settings"]');
		await page.browser.wait(`document.querySelector('[data-tom-view="settings"]') !== null`);

		// Toggle compositions module OFF -> disappears from sidebar
		await page.browser.click('input[data-tom-module-toggle="compositions"]');
		await page.browser.wait(`document.querySelector('[data-tom-nav="compositions"]') === null`);

		// Toggle compositions module back ON -> reappears in sidebar
		await page.browser.click('input[data-tom-module-toggle="compositions"]');
		await page.browser.wait(`document.querySelector('[data-tom-nav="compositions"]') !== null`);

		// Switch UI language to PT-BR
		await clickButtonByText(page, "PT-BR");
		await page.browser.wait(shows("Configurações do Estúdio"));
		await page.browser.wait(shows("Repertório"));
		await page.browser.wait(shows("Composições"));

		// Verify Brazilian chord preview (C7M · Cø · C°)
		const chordPreview = await page.browser.evaluate<string>(
			`document.querySelector('[data-tom-chord-preview="true"]')?.textContent ?? ""`,
		);

		assert.equal(chordPreview, "C7M · Cø · C°");

		// Run Tool Health Check
		await clickButtonByText(page, "Verificar Ferramentas");
		await page.browser.wait(shows("uv / uvx"));
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	});
});
