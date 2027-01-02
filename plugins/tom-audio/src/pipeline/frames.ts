import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CommandRunner } from "../runner.ts";

export interface FrameCrop {
	/** Left, top, width and height as fractions of the frame, 0 to 1. */
	readonly x: number;
	readonly y: number;
	readonly w: number;
	readonly h: number;
}

export interface VideoFrame {
	readonly timeSec: number;
	readonly data: string;
	readonly mimeType: "image/jpeg";
}

function filters(crop: FrameCrop | undefined, width: number): string {
	const scale = `scale=${String(width)}:-2`;

	if (crop === undefined) {
		return scale;
	}

	const w = Math.min(crop.w, 1 - crop.x);
	const h = Math.min(crop.h, 1 - crop.y);

	return `crop=iw*${w.toFixed(4)}:ih*${h.toFixed(4)}:iw*${crop.x.toFixed(4)}:ih*${crop.y.toFixed(4)},${scale}`;
}

// One JPEG per time, scaled to `width` pixels across (after the crop), for a model to look at. The caller has already
// confined `videoPath` to a song's own media.
export async function extractFrames(
	input: {
		readonly videoPath: string;
		readonly times: readonly number[];
		readonly crop?: FrameCrop | undefined;
		readonly width: number;
	},
	runner: CommandRunner,
): Promise<VideoFrame[]> {
	const dir = await mkdtemp(path.join(tmpdir(), "tom-frames-"));

	try {
		const frames: VideoFrame[] = [];

		for (const [index, timeSec] of input.times.entries()) {
			const out = path.join(dir, `${String(index)}.jpg`);

			const result = await runner({
				command: "ffmpeg",
				args: [
					"-v",
					"error",
					"-ss",
					timeSec.toFixed(3),
					"-i",
					input.videoPath,
					"-frames:v",
					"1",
					"-vf",
					filters(input.crop, input.width),
					"-q:v",
					"4",
					"-y",
					out,
				],
				timeoutMs: 60_000,
			});

			const bytes = await readFile(out).catch(() => undefined);

			if (result.exitCode !== 0 || bytes === undefined || bytes.length === 0) {
				throw new Error(
					`ffmpeg has no frame at ${timeSec.toFixed(2)} s of the video${result.stderr.trim().length > 0 ? `: ${result.stderr.trim().slice(-300)}` : " (past its end?)"}`,
				);
			}

			frames.push({ timeSec, data: bytes.toString("base64"), mimeType: "image/jpeg" });
		}

		return frames;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
