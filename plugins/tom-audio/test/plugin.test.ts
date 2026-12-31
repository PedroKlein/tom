import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { testServer, workerScripts } from "@earendil-works/pi-roam/v1/testing";
import { tomAudioPlugin } from "../plugin.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const REPO_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const FORBIDDEN_PLUGIN_GLOBALS = /\b(?:import\.meta\.url|__dirname|__filename)\b/;

async function collectTsFiles(dir: string): Promise<string[]> {
	const entries = await readdir(dir, { withFileTypes: true });
	const files: string[] = [];

	for (const entry of entries) {
		const fullPath = join(dir, entry.name);

		if (entry.isDirectory()) {
			files.push(...(await collectTsFiles(fullPath)));
		} else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
			files.push(fullPath);
		}
	}

	return files;
}

describe("pedroklein.tom-audio", () => {
	it("registers its plugin id", () => {
		assert.equal(tomAudioPlugin.name, "pedroklein.tom-audio");
	});

	it("builds and loads its server and worker facets cleanly in Pi Roam", async () => {
		const server = await testServer({ plugins: [ROOT] }, context);

		try {
			assert.deepEqual(server.errors, []);
		} finally {
			await server.close(context);
		}

		const scripts = await workerScripts(REPO_ROOT, context);

		assert.ok(
			scripts.some((script) => script.plugin.name.endsWith("tom-audio")),
			"expected tom-audio worker facet script to build",
		);
	});

	it("does not reference import.meta.url, __dirname, or __filename in plugin source files", async () => {
		const sourceFiles = [
			join(ROOT, "plugin.ts"),
			join(ROOT, "server.ts"),
			join(ROOT, "worker.ts"),
			...(await collectTsFiles(join(ROOT, "src"))),
		];

		for (const filePath of sourceFiles) {
			const contents = await readFile(filePath, "utf8");

			assert.doesNotMatch(
				contents,
				FORBIDDEN_PLUGIN_GLOBALS,
				`Plugin source file ${filePath} must not use import.meta.url, __dirname, or __filename`,
			);
		}
	});
});
