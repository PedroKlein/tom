import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner, type TestServer, testServer } from "@earendil-works/pi-roam/v1/testing";
import { TomStudio } from "../contract.ts";
import { createDefaultTomConfig } from "../src/config/index.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PREV_LIBRARY_DIR = process.env["TOM_LIBRARY_DIR"];

async function studioCall<T>(
	server: TestServer,
	call: (studio: Awaited<ReturnType<typeof openStudio>>, ctx: Parameters<typeof openStudio>[0]) => Promise<T>,
): Promise<T> {
	const me = await owner(server, context);
	const client = await server.client({ kind: "person", person: me.person, name: me.name }, context);

	return client.root(async (ctx) => {
		const studio = await openStudio(ctx);

		try {
			return await call(studio, ctx);
		} finally {
			studio.release();
		}
	}, context);
}

async function openStudio(ctx: Parameters<Parameters<TestServer["host"]["root"]>[0]>[0]) {
	return ctx.get(TomStudio, {});
}

describe("Tom's library folder", () => {
	it("keeps a library folder chosen in settings across a restart", async () => {
		const tempRoot = await realpath(await mkdtemp(join(tmpdir(), "tom-active-library-")));
		const first = join(tempRoot, "first");
		const chosen = join(tempRoot, "chosen");
		process.env["TOM_LIBRARY_DIR"] = first;
		let server = await testServer({ plugins: [ROOT] }, context);

		try {
			await studioCall(server, async (studio, ctx) =>
				studio.saveConfig(createDefaultTomConfig({ storage: { libraryDir: chosen } }), ctx),
			);

			assert.match(await readFile(join(chosen, "tom.config.json"), "utf8"), /chosen/);

			server = await server.restart(context);
			const snapshot = await studioCall(server, async (studio, ctx) => studio.refresh({}, ctx));

			assert.equal(snapshot.config.storage.libraryDir, chosen);
			assert.equal(snapshot.onboardingCompleted, true);
			assert.deepEqual(server.errors, []);
		} finally {
			await server.close(context);
			await rm(tempRoot, { recursive: true, force: true });

			if (PREV_LIBRARY_DIR === undefined) {
				delete process.env["TOM_LIBRARY_DIR"];
			} else {
				process.env["TOM_LIBRARY_DIR"] = PREV_LIBRARY_DIR;
			}
		}
	});
});
