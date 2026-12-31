import { type CommandRunner, execCommandRunner } from "../runner.ts";
import type {
	FingerPositionHint,
	HandPositionGroundingAdapter,
	HandPositionGroundingResult,
	HandPositionHint,
	SectionGroundingContext,
	SectionTranscriptionInput,
	SkippedGroundingAdapter,
	SymbolicGroundingAdapter,
	SymbolicGroundingResult,
	SymbolicNoteHint,
} from "./types.ts";

export interface MuScriptorAdapterOptions {
	readonly runner?: CommandRunner;
	readonly packageSpec?: string;
	readonly timeoutMs?: number;
}

export interface MediaPipeHandAdapterOptions {
	readonly runner?: CommandRunner;
	readonly packageSpec?: string;
	readonly timeoutMs?: number;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function clampUnit(value: number): number {
	return Math.max(0, Math.min(1, value));
}

function parseSymbolicGroundingJson(raw: string, source: string): SymbolicGroundingResult | null {
	let parsed: unknown;

	try {
		parsed = JSON.parse(raw);
	} catch {
		return null;
	}

	if (!isRecord(parsed)) {
		return null;
	}

	const notesRaw = Array.isArray(parsed["notes"]) ? parsed["notes"] : [];
	const notes: SymbolicNoteHint[] = [];

	for (const item of notesRaw) {
		if (!isRecord(item)) {
			continue;
		}

		const startSec = asNumber(item["startSec"]);
		const durationSec = asNumber(item["durationSec"]);
		const midi = asNumber(item["midi"]);

		if (startSec === undefined || durationSec === undefined || midi === undefined) {
			continue;
		}

		const stringNum = asNumber(item["string"]);
		const fret = asNumber(item["fret"]);
		const velocity = asNumber(item["velocity"]);

		notes.push({
			startSec,
			durationSec,
			midi,
			...(stringNum !== undefined ? { string: stringNum } : {}),
			...(fret !== undefined ? { fret } : {}),
			...(velocity !== undefined ? { velocity } : {}),
		});
	}

	const alphaTexHint = typeof parsed["alphaTexHint"] === "string" ? parsed["alphaTexHint"] : undefined;
	const confidence = clampUnit(asNumber(parsed["confidence"]) ?? 0.65);

	if (notes.length === 0 && alphaTexHint === undefined) {
		return null;
	}

	return {
		source,
		...(alphaTexHint !== undefined ? { alphaTexHint } : {}),
		notes,
		confidence,
	};
}

const VALID_FINGERS = new Set(["thumb", "index", "middle", "ring", "pinky"]);

function parseHandPositionJson(raw: string, source: string): HandPositionGroundingResult | null {
	let parsed: unknown;

	try {
		parsed = JSON.parse(raw);
	} catch {
		return null;
	}

	if (!isRecord(parsed)) {
		return null;
	}

	const hintsRaw = Array.isArray(parsed["hints"]) ? parsed["hints"] : [];
	const hints: HandPositionHint[] = [];

	for (const item of hintsRaw) {
		if (!isRecord(item)) {
			continue;
		}

		const timeSec = asNumber(item["timeSec"]);

		if (timeSec === undefined) {
			continue;
		}

		const bar = asNumber(item["bar"]);
		const positionFret = asNumber(item["positionFret"]);
		const confidence = clampUnit(asNumber(item["confidence"]) ?? 0.6);
		const notes = typeof item["notes"] === "string" ? item["notes"] : undefined;

		let fretRange: readonly [number, number] | undefined;

		if (Array.isArray(item["fretRange"]) && item["fretRange"].length === 2) {
			const low = asNumber(item["fretRange"][0]);
			const high = asNumber(item["fretRange"][1]);

			if (low !== undefined && high !== undefined) {
				fretRange = [low, high];
			}
		}

		let fingerPositions: FingerPositionHint[] | undefined;

		if (Array.isArray(item["fingerPositions"])) {
			const parsedFingers: FingerPositionHint[] = [];

			for (const f of item["fingerPositions"]) {
				if (!isRecord(f)) {
					continue;
				}

				const fingerName = typeof f["finger"] === "string" ? f["finger"] : "";
				const fret = asNumber(f["fret"]);

				if (!VALID_FINGERS.has(fingerName) || fret === undefined) {
					continue;
				}

				const stringNum = asNumber(f["string"]);

				parsedFingers.push({
					finger: fingerName as FingerPositionHint["finger"],
					fret,
					...(stringNum !== undefined ? { string: stringNum } : {}),
				});
			}

			if (parsedFingers.length > 0) {
				fingerPositions = parsedFingers;
			}
		}

		hints.push({
			timeSec,
			...(bar !== undefined ? { bar } : {}),
			...(positionFret !== undefined ? { positionFret } : {}),
			...(fretRange !== undefined ? { fretRange } : {}),
			confidence,
			...(fingerPositions !== undefined ? { fingerPositions } : {}),
			...(notes !== undefined ? { notes } : {}),
		});
	}

	if (hints.length === 0) {
		return null;
	}

	return {
		source,
		hints,
		confidence: clampUnit(asNumber(parsed["confidence"]) ?? 0.6),
	};
}

export function createMuScriptorAdapter(options: MuScriptorAdapterOptions = {}): SymbolicGroundingAdapter {
	const runner = options.runner ?? execCommandRunner;
	const packageSpec = options.packageSpec ?? "muscriptor";
	const timeoutMs = options.timeoutMs ?? 60_000;

	return {
		name: "muscriptor",
		isAvailable: async () => {
			const probe = await runner({ command: "uvx", args: ["--version"], timeoutMs: 10_000 });

			return probe.exitCode === 0 && probe.notFound !== true;
		},
		extract: async (input) => {
			const audioTarget = input.stemAudioPath ?? input.audioClipPath;

			const result = await runner({
				command: "uvx",
				args: [
					"--from",
					packageSpec,
					"muscriptor",
					"--format",
					"json",
					"--instrument",
					input.instrument,
					audioTarget,
				],
				timeoutMs,
			});

			if (result.exitCode !== 0 || result.notFound === true) {
				return null;
			}

			return parseSymbolicGroundingJson(result.stdout, "muscriptor");
		},
	};
}

export function createMediaPipeHandAdapter(options: MediaPipeHandAdapterOptions = {}): HandPositionGroundingAdapter {
	const runner = options.runner ?? execCommandRunner;
	const packageSpec = options.packageSpec ?? "mediapipe";
	const timeoutMs = options.timeoutMs ?? 60_000;

	return {
		name: "mediapipe",
		isAvailable: async () => {
			const probe = await runner({ command: "uvx", args: ["--version"], timeoutMs: 10_000 });

			return probe.exitCode === 0 && probe.notFound !== true;
		},
		extract: async (input) => {
			const videoTarget = input.fretboardCropPath ?? input.videoClipPath;

			if (videoTarget === undefined) {
				return null;
			}

			const result = await runner({
				command: "uvx",
				args: [
					"--with",
					packageSpec,
					"python",
					"-m",
					"tom_mediapipe_hands",
					"--video",
					videoTarget,
					"--start",
					String(input.startSec),
					"--end",
					String(input.endSec),
				],
				timeoutMs,
			});

			if (result.exitCode !== 0 || result.notFound === true) {
				return null;
			}

			return parseHandPositionJson(result.stdout, "mediapipe");
		},
	};
}

export interface CollectSectionGroundingOptions {
	readonly symbolicAdapter?: SymbolicGroundingAdapter | null;
	readonly handPositionAdapter?: HandPositionGroundingAdapter | null;
}

export async function collectSectionGrounding(
	input: SectionTranscriptionInput,
	options: CollectSectionGroundingOptions = {},
): Promise<SectionGroundingContext> {
	const skippedAdapters: SkippedGroundingAdapter[] = [];
	let symbolicHints: SymbolicGroundingResult | undefined;
	let handPositionHints: HandPositionGroundingResult | undefined;

	if (options.symbolicAdapter !== undefined && options.symbolicAdapter !== null) {
		const adapter = options.symbolicAdapter;

		try {
			if (await adapter.isAvailable()) {
				const extracted = await adapter.extract(input);

				if (extracted !== null) {
					symbolicHints = extracted;
				} else {
					skippedAdapters.push({ adapter: adapter.name, reason: "returned no symbolic hints" });
				}
			} else {
				skippedAdapters.push({ adapter: adapter.name, reason: "adapter unavailable" });
			}
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			skippedAdapters.push({ adapter: adapter.name, reason: `failed: ${reason}` });
		}
	}

	if (options.handPositionAdapter !== undefined && options.handPositionAdapter !== null) {
		const adapter = options.handPositionAdapter;

		if (input.fretboardCropPath === undefined && input.videoClipPath === undefined) {
			skippedAdapters.push({ adapter: adapter.name, reason: "no video clip or fretboard crop provided" });
		} else {
			try {
				if (await adapter.isAvailable()) {
					const extracted = await adapter.extract(input);

					if (extracted !== null) {
						handPositionHints = extracted;
					} else {
						skippedAdapters.push({ adapter: adapter.name, reason: "returned no hand-position hints" });
					}
				} else {
					skippedAdapters.push({ adapter: adapter.name, reason: "adapter unavailable" });
				}
			} catch (error) {
				const reason = error instanceof Error ? error.message : String(error);
				skippedAdapters.push({ adapter: adapter.name, reason: `failed: ${reason}` });
			}
		}
	}

	return {
		...(symbolicHints !== undefined ? { symbolicHints } : {}),
		...(handPositionHints !== undefined ? { handPositionHints } : {}),
		skippedAdapters,
	};
}
