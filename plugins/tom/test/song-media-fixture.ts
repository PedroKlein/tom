import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createDefaultTomConfig, saveTomConfig } from "../src/config/index.ts";
import { TomLibraryStore } from "../src/store/index.ts";

const STAMP = "2026-05-14T10:00:00.000Z";

export function toneWav(seconds: number, hz: number): Buffer {
	const rate = 8000;
	const samples = Math.round(seconds * rate);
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
		wav.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * 8000), 44 + i * 2);
	}

	return wav;
}

export interface LearnedLibrary {
	readonly libraryDir: string;
	readonly mediaDir: string;
	readonly secretPath: string;
}

/**
 * A library with a learned song ("learned": mix, guitar and other stems, a bass stem linked out of its media folder), a
 * song whose media points outside every media folder ("escape"), and its config naming the cache and recordings.
 */
export async function seedLearnedSong(
	root: string,
	options: { readonly video?: boolean; readonly linkedStem?: boolean; readonly score?: boolean } = {},
): Promise<LearnedLibrary> {
	const libraryDir = join(root, "library");
	const cacheDir = join(root, "cache");
	const mediaDir = join(cacheDir, "media", "yt-test");
	const secretPath = join(root, "secret.wav");

	await mkdir(join(mediaDir, "stems"), { recursive: true });

	await saveTomConfig(
		createDefaultTomConfig({
			storage: { libraryDir, cacheDir, recordingsDir: join(root, "recordings") },
			theme: "light",
		}),
	);

	await writeFile(join(mediaDir, "source.wav"), toneWav(12, 220));
	await writeFile(join(mediaDir, "stems", "guitar.wav"), toneWav(12, 330));
	await writeFile(join(mediaDir, "stems", "other.wav"), toneWav(12, 440));
	await writeFile(secretPath, toneWav(1, 880));

	if (options.linkedStem === true) {
		await symlink(secretPath, join(mediaDir, "stems", "bass.wav"));
	}

	if (options.video === true) {
		await writeFile(join(mediaDir, "source.mp4"), Buffer.from("not a real video"));
	}

	const library = new TomLibraryStore(libraryDir);

	const base = {
		artist: "Someone",
		instrumentIds: [],
		genreIds: [],
		state: "want-to-learn",
		key: "?",
		bpmTarget: 70,
		bpmHistory: [],
		focusClips: [],
		verifiedBars: [],
		createdAt: STAMP,
		updatedAt: STAMP,
	} as const;

	const score =
		options.score === true
			? {
					format: "alphatex" as const,
					fileName: await library.saveSongScore(
						"learned",
						"alphatex",
						"\\tempo 80 \\ts 4 4 \\staff {score} . C4.1 | D4.1 | E4.1 | F4.1 |",
					),
					syncPoints: [
						{ bar: 1, timeSec: 0 },
						{ bar: 2, timeSec: 1.5 },
						{ bar: 3, timeSec: 6 },
						{ bar: 4, timeSec: 9 },
					],
				}
			: undefined;

	await library.saveSong({
		...base,
		...(score === undefined ? {} : { score }),
		id: "learned",
		title: "Learned song",
		sections: [
			{ id: "intro", label: "Intro", startSec: 0, endSec: 2, startBar: 1, endBar: 2 },
			{ id: "verse", label: "Verse", startSec: 2, endSec: 12, startBar: 2, endBar: 4 },
		],
		media: {
			sourceKey: "yt-test",
			audioPath: join(mediaDir, "source.wav"),
			...(options.video === true ? { videoPath: join(mediaDir, "source.mp4") } : {}),
			stems: {
				guitar: join(mediaDir, "stems", "guitar.wav"),
				other: join(mediaDir, "stems", "other.wav"),
				...(options.linkedStem === true ? { bass: join(mediaDir, "stems", "bass.wav") } : {}),
			},
			stemBackend: "demucs",
			learnedAt: STAMP,
		},
	});

	await library.saveSong({
		...base,
		id: "escape",
		title: "Escaping song",
		sections: [],
		media: { sourceKey: "yt-test", audioPath: secretPath, learnedAt: STAMP },
	});

	return { libraryDir, mediaDir, secretPath };
}
