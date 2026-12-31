// Throwaway spike (branch spike/embedded-session-chat): can Tom's own app make its chat sessions (home and per topic)
// below a Tom place carrying MusicSessionKind, and show each through Pi Roam's native transcript and composer, Tom's
// tool cards and composer parts inline? Not for main.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type SessionId } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { tomPlugin } from "../plugin.ts";
import { ChordProgressionEntry } from "../src/session/index.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

const PIPELINE = {
	jobId: "probe",
	songTitle: "User-owned take",
	status: "done",
	steps: [{ id: "ffmpeg", label: "ffmpeg", status: "done" }],
	sectionScores: [],
	flaggedBarsCount: 0,
};

const CARD = `[data-spike-chat] [data-tom-cover-pipeline-card]`;
const EDITOR = `[data-spike-chat] [contenteditable="true"]`;

it("Tom's app makes its home and topic sessions and embeds them with Tom's cards", { skip: BROWSER_SKIP }, async () => {
	const page = await openPage({ plugins: [ROOT, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
	try {
		const by = page.as;
		const pi = await page.server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);

		await testModelProvider(
			page.server,
			{
				workspace: pi,
				by,
				script: [callAnswer("tom_cover_pipeline", PIPELINE), "Home answer"],
			},
			context,
		);

		const chooseModel = async () => {
			await page.browser.click("[data-spike-chat] [data-providers-model-trigger]");
			await page.browser.click('[role="option"][data-providers-model="faux-1"]');

			await page.browser.wait(
				`document.querySelector("[data-spike-chat] [data-providers-model-trigger]").textContent.includes("faux-1")`,
			);
		};

		await page.open("/?app=pedroklein.tom.chat-spike");
		await page.browser.wait(`document.querySelector('${EDITOR}') !== null`);

		const home = await page.browser.evaluate<string>(
			`document.querySelector('[data-spike-session]').dataset.spikeSession`,
		);

		await chooseModel();
		await page.browser.type(EDITOR, "Show my take's analysis status.");
		await page.browser.enter();
		await page.browser.wait(`document.querySelector('[data-spike-chat]').textContent.includes('Home answer')`);
		await page.browser.wait(`document.querySelector('${CARD}[data-tom-cover-pipeline-card="probe"]') !== null`);
		await page.browser.wait(`document.querySelector('[data-spike-chat] [data-tom-record-riff="true"]') !== null`);

		assert.equal(
			await page.browser.evaluate(
				`document.querySelector('${CARD}').checkVisibility({ visibilityProperty: true, opacityProperty: true })`,
			),
			true,
		);

		await page.browser.screenshot("/tmp/pi-roam-shots/tom-embedded-home.png");

		const chord = { id: "probe-chords", title: "My own changes", chords: [{ symbol: "Dm7" }, { symbol: "G7" }] };

		await page.server.host.root(async (ctx) => {
			const control = await ctx.get(SessionControl, { session: home as SessionId });

			await control.send(
				{
					text: "Chord card for the person's own changes",
					author: { kind: "plugin", plugin: tomPlugin.name, name: "Tom" },
					entry: { kind: ChordProgressionEntry.kind, data: chord },
					requestId: "spike-chord-entry",
				},
				ctx,
			);
		}, context);

		await page.browser.wait(
			`document.querySelector('[data-spike-chat] [data-tom-chord-card="probe-chords"]') !== null`,
		);

		await page.browser.screenshot("/tmp/pi-roam-shots/tom-embedded-entry.png");

		await page.browser.click(`[data-spike-topic="Bossa comping"]`);

		await page.browser.wait(
			`(document.querySelector('[data-spike-session]')?.dataset.spikeSession ?? '${home}') !== '${home}'`,
		);

		await page.browser.wait(`document.querySelector('${EDITOR}') !== null`);
		assert.equal(await page.browser.evaluate<number>(`document.querySelectorAll('${CARD}').length`), 0);
		await chooseModel();
		await page.browser.type(EDITOR, "Same for the topic.");
		await page.browser.enter();

		await page.browser.wait(
			`document.querySelector('[data-spike-chat]').textContent.includes('Same for the topic.')`,
		);

		await page.browser.wait(`document.querySelector('${CARD}') !== null`);

		assert.equal(
			await page.browser.evaluate<boolean>(
				`document.querySelector('[data-spike-chat]').textContent.includes("Show my take")`,
			),
			false,
		);

		await page.browser.screenshot("/tmp/pi-roam-shots/tom-embedded-topic.png");
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	} finally {
		await page.close(context);
	}
});
