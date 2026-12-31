import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { parseRhythmPattern } from "../src/domain/index.ts";
import { importObsidianVault, parseChordGrid, scanObsidianVault } from "../src/importer/index.ts";
import { StudyStore } from "../src/library/index.ts";
import { createTomLibraryStore } from "../src/store/index.ts";

interface FileSnapshot {
	readonly relativePath: string;
	readonly size: number;
	readonly mtimeMs: number;
	readonly sha256: string;
}

function mustAt<T>(items: readonly T[], index: number): T {
	const value = items.at(index);
	assert.ok(value !== undefined, `Expected item at index ${String(index)}`);

	return value;
}

async function createTempDir(prefix: string): Promise<string> {
	return mkdtemp(path.join(os.tmpdir(), prefix));
}

async function writeVaultFile(vaultDir: string, relativePath: string, content: string): Promise<void> {
	const fullPath = path.join(vaultDir, ...relativePath.split("/"));
	await mkdir(path.dirname(fullPath), { recursive: true });
	await writeFile(fullPath, content, "utf8");
}

async function snapshotTree(rootDir: string): Promise<FileSnapshot[]> {
	const snapshots: FileSnapshot[] = [];

	const visit = async (dir: string): Promise<void> => {
		const entries = await readdir(dir, { withFileTypes: true });
		entries.sort((a, b) => a.name.localeCompare(b.name));

		for (const entry of entries) {
			const fullPath = path.join(dir, entry.name);

			if (entry.isDirectory()) {
				await visit(fullPath);
				continue;
			}

			if (entry.isFile()) {
				const info = await stat(fullPath);
				const data = await readFile(fullPath);
				const sha256 = createHash("sha256").update(data).digest("hex");

				snapshots.push({
					relativePath: path.relative(rootDir, fullPath).split(path.sep).join("/"),
					size: info.size,
					mtimeMs: info.mtimeMs,
					sha256,
				});
			}
		}
	};

	await visit(rootDir);

	return snapshots;
}

async function setTreeReadOnly(rootDir: string, readOnly: boolean): Promise<void> {
	const dirs: string[] = [];
	const files: string[] = [];

	const collect = async (dir: string): Promise<void> => {
		dirs.push(dir);
		const entries = await readdir(dir, { withFileTypes: true });

		for (const entry of entries) {
			const fullPath = path.join(dir, entry.name);

			if (entry.isDirectory()) {
				await collect(fullPath);
			} else if (entry.isFile()) {
				files.push(fullPath);
			}
		}
	};

	await collect(rootDir);

	if (readOnly) {
		for (const file of files) {
			await chmod(file, 0o444);
		}

		for (const dir of [...dirs].reverse()) {
			await chmod(dir, 0o555);
		}
	} else {
		for (const dir of dirs) {
			await chmod(dir, 0o755);
		}

		for (const file of files) {
			await chmod(file, 0o644);
		}
	}
}

async function buildFixtureVault(vaultDir: string): Promise<void> {
	await writeVaultFile(vaultDir, ".obsidian/app.json", '{"alwaysUpdateLinks": true}\n');
	await writeVaultFile(vaultDir, ".git/HEAD", "ref: refs/heads/main\n");
	await writeVaultFile(vaultDir, ".trash/Old Idea.md", "# Should never be imported\n");
	await writeVaultFile(vaultDir, ".hidden-folder/Secret.md", "# Hidden\n");
	await writeVaultFile(vaultDir, ".DS_Store", "ignored\n");
	await writeVaultFile(vaultDir, "Bossa Nova/diagram.png", "fake-png-bytes");

	await writeVaultFile(
		vaultDir,
		"Bossa Nova/Chega de Saudade.md",
		`---
title: "Chega de Saudade"
artist: "Antônio Carlos Jobim & Vinícius de Moraes"
key: Dm
bpm: 118
tuning: EADGBE
capo: 0
state: practicing
youtube: https://example.com/chega-de-saudade
tags:
  - bossa-nova
  - "#violao"
---

# Chega de Saudade

Focus on relaxed thumb bass alternating on beats 1 and 2.

\`\`\`chordgrid
meter: 2/4
[Intro]
| Dm6 | E7(b9) | A7(b13) | Dm6 |
[A]
|: Dm6 | % | E7(b9) | A7(b13) |
| Dm7 | Dm7/C | Bø | E7 :|
B:
| D7M | F° | Em7 A7 | D7M / |
\`\`\`

Watch the transition into the major section.
`,
	);

	await writeVaultFile(
		vaultDir,
		"Jazz/Standards/Autumn Leaves.md",
		`---
title: Autumn Leaves
artist: Joseph Kosma
key: Gm
bpm: 132
state: playable
tags: [jazz, standard]
---

\`\`\`chordgrid
4/4
[A]
|: Cm7 | F7 | Bbmaj7 | Ebmaj7 :|: Am7(b5) | D7 | Gm6 | N.C. :|
\`\`\`
`,
	);

	await writeVaultFile(
		vaultDir,
		"Classical Guitar/Estudo No 1.md",
		`---
artist: Heitor Villa-Lobos
key: Em
bpm: 96
---

# Estudo No. 1

Right-hand arpeggio pattern p-i-m-a-m-i.
`,
	);

	await writeVaultFile(
		vaultDir,
		"Compositions/Brisa da Tarde.md",
		`---
title: Brisa da Tarde
type: composition
key: F
meter: 2/4
bpm: 108
intention: "Quiet afternoon bossa study in F major"
---

Sol descendo devagar na varanda
Vento trazendo cheiro de café

\`\`\`chordgrid
2/4
[A]
| F7M | G7(13) | Gm7 | C7(b9) |
\`\`\`
`,
	);

	await writeVaultFile(
		vaultDir,
		"References/Getz Gilberto.md",
		`---
title: Getz/Gilberto
artist: Stan Getz & João Gilberto
type: reference
purpose: mix-reference
genres: [Bossa Nova]
sourceUrl: https://example.com/getz-gilberto
---

Dry vocal placement and warm nylon guitar midrange.
`,
	);

	await writeVaultFile(
		vaultDir,
		"Rhythm/Levada de Bossa.md",
		`---
title: Levada de Bossa
type: rhythm-pattern
meter: 2/4
subdivision: sixteenth
bpm: 120
genres:
  - Bossa Nova
---

Classic João Gilberto 2-bar clave feel.

\`\`\`chordgrid
2/4
[Groove]
| C7M / | C7M A7(b13) |
\`\`\`
`,
	);
}

describe("chordgrid fenced block parser", () => {
	it("parses Brazilian and International chords, sections, repeats, % bar repeats, and beat subdivisions", () => {
		const grid = parseChordGrid(
			`
meter: 4/4
[Intro]
| C7M | Cø | F° | G7(b13) |
[A]
|: Dm7 G7 | % | Cmaj7 / Am7 / :|: Cm7(b5) | F7(b9) | Bbmaj7 | N.C. :|
`,
			{ chordStyle: "international" },
		);

		assert.equal(grid.meter, "4/4");
		assert.equal(grid.beatsPerBar, 4);
		assert.equal(grid.totalBars, 11);
		assert.deepEqual(grid.unrecognizedTokens, []);

		assert.equal(grid.sections.length, 2);

		assert.deepEqual(
			grid.sections.map((s) => ({ label: s.label, startBar: s.startBar, endBar: s.endBar })),
			[
				{ label: "Intro", startBar: 1, endBar: 4 },
				{ label: "A", startBar: 5, endBar: 11 },
			],
		);

		const bar1 = mustAt(grid.bars, 0);
		const bar2 = mustAt(grid.bars, 1);
		const bar3 = mustAt(grid.bars, 2);

		assert.equal(mustAt(bar1.chords, 0).chord?.quality, "maj7");
		assert.equal(mustAt(bar1.chords, 0).normalized, "Cmaj7");
		assert.equal(mustAt(bar2.chords, 0).chord?.quality, "m7b5");
		assert.equal(mustAt(bar2.chords, 0).normalized, "Cm7(b5)");
		assert.equal(mustAt(bar3.chords, 0).chord?.quality, "dim7");
		assert.equal(mustAt(bar3.chords, 0).normalized, "Fdim7");

		const bar5 = mustAt(grid.bars, 4);
		assert.equal(bar5.repeatStart, true);
		assert.equal(bar5.chords.length, 2);
		assert.equal(mustAt(bar5.chords, 0).beats, 2);
		assert.equal(mustAt(bar5.chords, 1).beats, 2);

		const bar6 = mustAt(grid.bars, 5);
		assert.equal(bar6.isRepeatPreviousBar, true);
		assert.equal(bar6.chords.length, 2);
		assert.equal(mustAt(bar6.chords, 0).normalized, "Dm7");
		assert.equal(mustAt(bar6.chords, 1).normalized, "G7");

		const bar7 = mustAt(grid.bars, 6);
		assert.equal(bar7.repeatEnd, true);
		assert.equal(bar7.chords.length, 4);
		assert.equal(mustAt(bar7.chords, 1).isContinuation, true);
		assert.equal(mustAt(bar7.chords, 1).normalized, "Cmaj7");
		assert.equal(mustAt(bar7.chords, 0).beats, 1);

		const bar8 = mustAt(grid.bars, 7);
		assert.equal(bar8.repeatStart, true);
		assert.equal(mustAt(bar8.chords, 0).chord?.quality, "m7b5");

		const bar11 = mustAt(grid.bars, 10);
		assert.equal(bar11.repeatEnd, true);
		assert.equal(mustAt(bar11.chords, 0).isRest, true);
	});
});

describe("Obsidian vault scanner & idempotent importer", () => {
	it("scans vault read-only, maps genre folders, builds accurate preview, and skips hidden/.obsidian files", async () => {
		const vaultDir = await createTempDir("tom-obsidian-scan-");

		try {
			await buildFixtureVault(vaultDir);
			const before = await snapshotTree(vaultDir);

			const preview = await scanObsidianVault(vaultDir);
			const after = await snapshotTree(vaultDir);

			assert.deepEqual(after, before);

			assert.deepEqual(preview.counts, {
				genres: 4,
				songs: 3,
				compositions: 1,
				references: 1,
				rhythmPatterns: 1,
				skippedFiles: 1,
				warnings: 0,
			});

			assert.deepEqual(
				preview.genres.map((g) => g.id),
				["bossa-nova", "classical-guitar", "jazz", "standards"],
			);

			assert.deepEqual(preview.skippedFiles, ["Bossa Nova/diagram.png"]);

			const chega = preview.songs.find((s) => s.id === "chega-de-saudade");
			assert.ok(chega !== undefined);
			assert.deepEqual(chega.genreIds, ["bossa-nova"]);
			assert.equal(chega.chordGrids.length, 1);
			assert.equal(chega.chordGrids[0]?.totalBars, 16);

			const autumn = preview.songs.find((s) => s.id === "autumn-leaves");
			assert.ok(autumn !== undefined);
			assert.deepEqual(autumn.genreIds, ["jazz", "standards"]);

			const study = preview.songs.find((s) => s.id === "estudo-no-1");
			assert.ok(study !== undefined);
			assert.equal(study.title, "Estudo No. 1");
			assert.deepEqual(study.genreIds, ["classical-guitar"]);
		} finally {
			await rm(vaultDir, { recursive: true, force: true });
		}
	});

	it("imports into TomLibraryStore, attaches FormHarmonicAnalysis/sections, enforces human-only compositions, and is idempotent while preserving practice data", async () => {
		const vaultDir = await createTempDir("tom-obsidian-import-vault-");
		const libraryDir = await createTempDir("tom-obsidian-import-lib-");

		try {
			await buildFixtureVault(vaultDir);
			const store = createTomLibraryStore(libraryDir);
			const t1 = "2026-04-10T12:00:00.000Z";
			const t2 = "2026-04-11T12:00:00.000Z";
			const t3 = "2026-04-12T12:00:00.000Z";

			const first = await importObsidianVault(vaultDir, store, { now: () => t1 });

			assert.equal(first.totalCreated, 6);
			assert.equal(first.totalUpdated, 0);
			assert.equal(first.totalUnchanged, 0);

			const chega = await store.getSong("chega-de-saudade");
			assert.ok(chega !== undefined);
			assert.equal(chega.artist, "Antônio Carlos Jobim & Vinícius de Moraes");
			assert.equal(chega.key, "Dm");
			assert.equal(chega.bpmTarget, 118);
			assert.equal(chega.tuning, "EADGBE");
			assert.equal(chega.capo, 0);
			assert.equal(chega.state, "practicing");
			assert.equal(chega.sourceUrl, "https://example.com/chega-de-saudade");
			assert.deepEqual(chega.genreIds, ["bossa-nova"]);
			assert.equal(chega.sections.length, 3);

			assert.deepEqual(
				chega.sections.map((s) => ({ id: s.id, label: s.label, startBar: s.startBar, endBar: s.endBar })),
				[
					{ id: "intro", label: "Intro", startBar: 1, endBar: 4 },
					{ id: "a", label: "A", startBar: 5, endBar: 12 },
					{ id: "b", label: "B", startBar: 13, endBar: 16 },
				],
			);

			assert.ok(chega.analysis !== undefined);
			assert.equal(chega.analysis.form, "Intro - A - B");
			assert.equal(chega.analysis.keyCenter, "Dm");
			const sectionA = mustAt(chega.analysis.sections, 1);
			assert.equal(mustAt(sectionA.romanNumerals, 0), "i6");
			assert.equal(sectionA.notes?.includes("|:"), true);

			const comp = await store.getComposition("brisa-da-tarde");
			assert.ok(comp !== undefined);

			assert.deepEqual(comp.originalVersion.authorship, {
				author: "human",
				source: "human-written",
			});

			assert.equal(comp.originalVersion.version, 1);
			assert.equal(comp.originalVersion.lyricsFile, "lyrics-v1.md");
			assert.ok(comp.originalVersion.lyrics.includes("Sol descendo devagar"));
			assert.equal(comp.versions.length, 0);

			const studies = new StudyStore(libraryDir);
			const rhythmItem = await studies.getStudy("levada-de-bossa");
			assert.ok(rhythmItem !== undefined);
			assert.equal(rhythmItem.kind, "rhythm");
			assert.equal(rhythmItem.status, "accepted");
			assert.deepEqual(rhythmItem.creator, { kind: "human", ref: "obsidian-import" });
			const rhythmFiles = await studies.readRevision("levada-de-bossa", rhythmItem.acceptedRevision ?? "");
			const rhythm = parseRhythmPattern(JSON.parse(rhythmFiles.files[0]?.content ?? "null") as unknown);
			assert.deepEqual(rhythm.genreIds, ["bossa-nova"]);
			assert.equal(rhythm.meter, "2/4");
			assert.equal(rhythm.bars, 2);
			assert.equal(rhythm.lanes[0]?.id, "chords");

			const second = await importObsidianVault(vaultDir, store, { now: () => t2 });

			assert.equal(second.totalCreated, 0);
			assert.equal(second.totalUpdated, 0);
			assert.equal(second.totalUnchanged, 6);
			assert.equal((await store.listSongs()).length, 3);
			assert.equal((await studies.getStudy("levada-de-bossa"))?.revisions.length, 1);

			await store.saveSong({
				...chega,
				bpmCurrent: 104,
				bpmHistory: [{ date: "2026-04-11T09:00:00.000Z", bpm: 104, notes: "Clean A section" }],
				verifiedBars: [1, 2, 3, 4],
				focusClips: [{ id: "bridge-entry", label: "Bridge Entry", startBar: 11, endBar: 14, targetBpm: 118 }],
				lastPracticedAt: "2026-04-11T09:30:00.000Z",
				updatedAt: t2,
			});

			await writeVaultFile(
				vaultDir,
				"Compositions/Brisa da Tarde.md",
				`---
title: Brisa da Tarde
type: composition
key: F
meter: 2/4
bpm: 108
intention: "Quiet afternoon bossa study in F major"
---

Sol descendo devagar na varanda
Vento trazendo cheiro de café
E um violão chamando a noite

\`\`\`chordgrid
2/4
[A]
| F7M | G7(13) | Gm7 | C7(b9) |
\`\`\`
`,
			);

			const third = await importObsidianVault(vaultDir, store, { now: () => t3 });

			assert.equal(third.songs.unchanged, 3);
			assert.equal(third.compositions.updated, 1);

			const chegaAfter = await store.getSong("chega-de-saudade");
			assert.ok(chegaAfter !== undefined);
			assert.equal(chegaAfter.bpmCurrent, 104);
			assert.equal(chegaAfter.bpmHistory.length, 1);
			assert.deepEqual(chegaAfter.verifiedBars, [1, 2, 3, 4]);
			assert.equal(chegaAfter.focusClips.length, 1);
			assert.equal(chegaAfter.lastPracticedAt, "2026-04-11T09:30:00.000Z");

			const compAfter = await store.getComposition("brisa-da-tarde");
			assert.ok(compAfter !== undefined);
			assert.equal(compAfter.originalVersion.lyrics, comp.originalVersion.lyrics);
			assert.equal(compAfter.versions.length, 1);
			const version2 = mustAt(compAfter.versions, 0);
			assert.equal(version2.version, 2);
			assert.equal(version2.lyricsFile, "lyrics-v2.md");

			assert.deepEqual(version2.authorship, {
				author: "human",
				source: "human-written",
			});

			assert.ok(version2.lyrics.includes("E um violão chamando a noite"));
		} finally {
			await rm(vaultDir, { recursive: true, force: true });
			await rm(libraryDir, { recursive: true, force: true });
		}
	});

	it("never writes to the source vault even when the vault is chmod read-only", async () => {
		const vaultDir = await createTempDir("tom-obsidian-ro-vault-");
		const libraryDir = await createTempDir("tom-obsidian-ro-lib-");

		try {
			await buildFixtureVault(vaultDir);
			await setTreeReadOnly(vaultDir, true);
			const before = await snapshotTree(vaultDir);

			const preview = await scanObsidianVault(vaultDir);
			const store = createTomLibraryStore(libraryDir);
			const result = await importObsidianVault(vaultDir, store, { now: () => "2026-04-10T12:00:00.000Z" });

			const after = await snapshotTree(vaultDir);

			assert.deepEqual(after, before);
			assert.equal(preview.counts.songs, 3);
			assert.equal(result.totalCreated, 6);
		} finally {
			await setTreeReadOnly(vaultDir, false).catch(() => undefined);
			await rm(vaultDir, { recursive: true, force: true });
			await rm(libraryDir, { recursive: true, force: true });
		}
	});

	it("reports warnings cleanly for malformed frontmatter, unrecognized chords, and slug collisions without failing the scan", async () => {
		const vaultDir = await createTempDir("tom-obsidian-warn-");

		try {
			await writeVaultFile(
				vaultDir,
				"Samba/Duplicate.md",
				`---
title: Same Song
bpm: 999
---

\`\`\`chordgrid
| C7M | NotAChord??? |
\`\`\`
`,
			);

			await writeVaultFile(
				vaultDir,
				"Choro/Duplicate.md",
				`---
title: Same Song
unterminated frontmatter
`,
			);

			const preview = await scanObsidianVault(vaultDir);

			assert.equal(preview.songs.length, 2);
			assert.ok(preview.warnings.some((w) => w.code === "invalid-field"));
			assert.ok(preview.warnings.some((w) => w.code === "unrecognized-chord"));
			assert.ok(preview.warnings.some((w) => w.code === "malformed-frontmatter"));
		} finally {
			await rm(vaultDir, { recursive: true, force: true });
		}
	});
});
