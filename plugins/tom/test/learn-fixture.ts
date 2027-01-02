// Fake yt-dlp, demucs, allin1 and uv (running basic-pitch) for the learn-from-a-recording tests: node scripts named like the real tools that read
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

// Answers Tom Audio's beat_this and basic-pitch scripts the way the real ones do: beat_this a 120 BPM grid; basic-pitch
// the stems it was offered, the beats it was given, and a C major arpeggio with a quiet octave overtone on its first note that cleaning drops.
const FAKE_UV = `
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args.includes("--offline")) { console.log("basic-pitch 0.4.0"); return; }
if (args.includes("beat-this==1.1.0")) { fs.accessSync(args[args.length - 1]); console.log(JSON.stringify({ beats: [0, 0.5, 1, 1.5, 2], downbeats: [0, 2] })); return; }
const value = (flag) => args[args.indexOf(flag) + 1];
const stems = args.flatMap((arg, i) => (args[i - 1] === "--stem" ? [arg.split("=")[0]] : []));
const grid = args.includes("--beats-json") ? JSON.parse(fs.readFileSync(value("--beats-json"), "utf8")) : undefined;
fs.accessSync(value("--audio"));
console.log(JSON.stringify({
	engine: "basic-pitch 0.4.0", source: "mix", coverage: Object.fromEntries(stems.map((stem) => [stem, 0.3])), durationSec: 2,
	beatSource: grid === undefined ? "librosa" : value("--beat-source"), beats: grid?.beats ?? [0, 0.5, 1, 1.5, 2], downbeats: grid?.downbeats ?? [],
	notes: [[0, 0.5, 60, 90], [0, 0.4, 72, 40], [0.5, 1, 64, 90], [1, 1.5, 67, 90], [1.5, 2, 72, 90]],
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

export function fakeToolBins(root: string): {
	readonly full: string;
	readonly withoutAllin1: string;
	readonly withoutUv: string;
} {
	return {
		full: fakeBin(join(root, "bin"), {
			"yt-dlp": FAKE_YT_DLP,
			demucs: FAKE_DEMUCS,
			allin1: FAKE_ALLIN1,
			uv: FAKE_UV,
		}),
		withoutAllin1: fakeBin(join(root, "bin-no-allin1"), { "yt-dlp": FAKE_YT_DLP, demucs: FAKE_DEMUCS, uv: FAKE_UV }),
		withoutUv: fakeBin(join(root, "bin-no-uv"), { "yt-dlp": FAKE_YT_DLP, demucs: FAKE_DEMUCS, allin1: FAKE_ALLIN1 }),
	};
}
