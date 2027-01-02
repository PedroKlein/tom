// Fake yt-dlp, demucs and allin1 for the learn-from-a-recording tests: node scripts named like the real tools that read
// the arguments tom-audio passes and write ffmpeg-generated media, so nothing is downloaded.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function which(command: string): string | undefined {
	try {
		return execFileSync("/usr/bin/which", [command], { encoding: "utf8" }).trim() || undefined;
	} catch {
		return undefined;
	}
}

export const FFMPEG = which("ffmpeg");
const FFPROBE = which("ffprobe");
export const FFMPEG_SKIP = FFMPEG === undefined || FFPROBE === undefined ? "needs ffmpeg and ffprobe" : false;

const FAKE_YT_DLP = `
const { execFileSync } = require("node:child_process");
const args = process.argv.slice(2);
const out = args[args.indexOf("-o") + 1];
const url = args[args.length - 1];
if (url.includes("slow")) { setTimeout(() => {}, 120000); return; }
if (url.includes("gone")) { console.error("ERROR: [youtube] gone: Video unavailable"); process.exit(1); }
execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "testsrc=size=160x120:rate=10", "-f", "lavfi", "-i", "sine=frequency=440",
	"-t", "2", "-c:v", "mpeg4", "-c:a", "aac", "-metadata", "title=Fake Cover", "-metadata", "artist=Fake Artist", out], { stdio: "ignore" });
`;

const FAKE_DEMUCS = `
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const dir = path.join(args[args.indexOf("-o") + 1], args[args.indexOf("-n") + 1], "source");
fs.mkdirSync(dir, { recursive: true });
for (const stem of ["vocals", "drums", "bass", "guitar", "piano", "other"]) fs.copyFileSync(args[args.length - 1], path.join(dir, stem + ".wav"));
`;

const FAKE_ALLIN1 = `
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const audio = args[args.length - 1];
fs.writeFileSync(path.join(args[args.indexOf("--out-dir") + 1], path.parse(audio).name + ".json"), JSON.stringify({
	bpm: 120, beats: [0, 0.5, 1, 1.5], downbeats: [0, 2, 4], beat_positions: [1, 2, 3, 4],
	segments: [{ start: 0, end: 2, label: "intro" }, { start: 2, end: 6, label: "verse" }],
}));
`;

function fakeBin(dir: string, tools: Readonly<Record<string, string>>): string {
	mkdirSync(dir, { recursive: true });

	for (const [name, source] of Object.entries(tools)) {
		const path = join(dir, name);
		writeFileSync(path, `#!/usr/bin/env node\n${source}`);
		chmodSync(path, 0o755);
	}

	symlinkSync(process.execPath, join(dir, "node"));
	symlinkSync(FFMPEG ?? "", join(dir, "ffmpeg"));
	symlinkSync(FFPROBE ?? "", join(dir, "ffprobe"));

	return dir;
}

export function fakeToolBins(root: string): { readonly full: string; readonly withoutAllin1: string } {
	return {
		full: fakeBin(join(root, "bin"), { "yt-dlp": FAKE_YT_DLP, demucs: FAKE_DEMUCS, allin1: FAKE_ALLIN1 }),
		withoutAllin1: fakeBin(join(root, "bin-no-allin1"), { "yt-dlp": FAKE_YT_DLP, demucs: FAKE_DEMUCS }),
	};
}
