import { randomUUID } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { extname, join, sep } from "node:path";
import {
	BACKGROUND_CONTEXT,
	type Ctx,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	type Static,
} from "@earendil-works/pi-roam/v1";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { TomAudioCovers, type TranscriptionSchema } from "tom-audio/contract.ts";
import type { TranscribeRecordingInputSchema, TranscribeRecordingResultSchema } from "../../contract.ts";
import { expandHomePath, type TomConfig, type TomStorageConfig } from "../config/index.ts";
import { TomLibraryStore } from "../store/library-store.ts";
import { confined, trackPath } from "./song-media.ts";

type Input = Static<typeof TranscribeRecordingInputSchema>;
type Transcription = Static<typeof TranscriptionSchema>;
type Instrument = "guitar" | "piano" | "bass" | "any";

const TAKE_EXTENSIONS = new Set([".webm", ".ogg", ".m4a", ".mp3", ".wav"]);
const AGENT_NOTES_MAX = 600;
const AGENT_ALPHATEX_MAX = 24_000;

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

function pitchName(midi: number): string {
	return `${NAMES[midi % 12] ?? "C"}${String(Math.floor(midi / 12) - 1)}`;
}

interface Target {
	readonly label: string;
	readonly audioPath: string;
	readonly beatsPath?: string;
	readonly instrument: Instrument;
	readonly title: string;
}

async function realFile(path: string): Promise<string | undefined> {
	try {
		const real = await realpath(path);

		return (await stat(real)).isFile() ? real : undefined;
	} catch {
		return undefined;
	}
}

// A take is transcribed only from the recordings' takes folder; a song only from its own media, through the song-media
// confinement. The agent never names an arbitrary file.
async function targetOf(input: Input, storage: TomStorageConfig): Promise<Target> {
	if ((input.take === undefined) === (input.songId === undefined)) {
		throw invalid("args", "Tom: transcribe either a take (its path) or a song (its id)");
	}

	if (input.take !== undefined) {
		const root = await realpath(join(expandHomePath(storage.recordingsDir), "takes")).catch(() => undefined);
		const real = await realFile(expandHomePath(input.take));

		if (
			root === undefined ||
			real === undefined ||
			!real.startsWith(root + sep) ||
			!TAKE_EXTENSIONS.has(extname(real).toLowerCase())
		) {
			throw forbidden("Tom transcribes only takes saved in the recordings' takes folder");
		}

		return { label: "take", audioPath: real, instrument: input.instrument ?? "any", title: "Take" };
	}

	const song = await new TomLibraryStore(storage.libraryDir).getSong(input.songId ?? "");
	const media = song?.media;

	if (song === undefined || media === undefined) {
		throw invalid("args", `Tom: song "${input.songId ?? ""}" has no learned recording`);
	}

	const part = input.part ?? "audio";
	const named = trackPath(media, part);
	const audioPath = named === undefined ? undefined : await confined(named, media, storage);

	if (audioPath === undefined) {
		throw forbidden(`Tom: song "${song.id}" has no ${part} file inside its media folder`);
	}

	const beatsPath = media.beatsPath === undefined ? undefined : await confined(media.beatsPath, media, storage);
	const fromPart: Partial<Record<string, Instrument>> = { guitar: "guitar", piano: "piano", bass: "bass" };

	return {
		label: part === "audio" ? `${song.id}: recording` : `${song.id}: ${part} stem`,
		audioPath,
		...(beatsPath === undefined ? {} : { beatsPath }),
		instrument: input.instrument ?? fromPart[part] ?? "any",
		title: song.title,
	};
}

type AgentTranscription = Static<typeof TranscribeRecordingResultSchema>;

function forAgent(transcription: Transcription, target: Target): AgentTranscription {
	const notes = transcription.notes.slice(0, AGENT_NOTES_MAX).map((note) => ({
		at: note.startSec,
		sec: Number((note.endSec - note.startSec).toFixed(3)),
		pitch: pitchName(note.midi),
		midi: note.midi,
	}));

	return {
		source: target.label,
		engine: transcription.engine,
		elapsedSec: transcription.elapsedSec,
		durationSec: transcription.durationSec,
		beatSource: transcription.beatSource,
		bpm: transcription.bpm,
		beatsPerBar: transcription.beatsPerBar,
		barCount: transcription.barCount,
		noteCount: transcription.noteCount,
		notes,
		notesLeftOut: transcription.notes.length - notes.length,
		alphaTex:
			transcription.alphaTex.length > AGENT_ALPHATEX_MAX
				? `${transcription.alphaTex.slice(0, AGENT_ALPHATEX_MAX)}…`
				: transcription.alphaTex,
		caveat:
			"An automatic draft (basic-pitch): pitches are what it heard, quieter overtones may remain, and rhythm is snapped to sixteenths on the beat grid. Say so when you chart or explain it. It records what the person played; never use it to write or suggest lyrics, melodies or harmonies for their compositions.",
	};
}

interface TranscribeRpc {
	readonly transcribeRecording: (input: Input, ctx: Ctx<PiRoamPrincipal>) => Promise<AgentTranscription>;
}

export function transcribeRpc(config: () => TomConfig, runtime: { readonly value: ServerRuntime }): TranscribeRpc {
	return {
		transcribeRecording: async (input, ctx) => {
			const kind = ctx.principal?.kind;

			if (kind !== "person" && kind !== "worker") {
				throw forbidden("Tom: transcription is for the person and their agent");
			}

			const target = await targetOf(input, config().storage);

			const result = await runtime.value.host.root(async (root) => {
				const audio = await root.get(TomAudioCovers, {}, { readyTimeout: 10_000 });

				try {
					return await audio.transcribe(
						{
							job: `transcribe-${randomUUID()}`,
							audioPath: target.audioPath,
							...(target.beatsPath === undefined || input.bpm !== undefined
								? {}
								: { beatsPath: target.beatsPath }),
							instrument: target.instrument,
							...(input.bpm === undefined ? {} : { bpm: input.bpm }),
							title: target.title,
						},
						root,
					);
				} finally {
					audio.release();
				}
			}, BACKGROUND_CONTEXT);

			if (!result.ok) {
				throw invalid(
					"args",
					`Tom: transcription unavailable: ${result.message}${result.installHint === undefined ? "" : ` (install: ${result.installHint})`}`,
				);
			}

			return forAgent(result.transcription, target);
		},
	};
}
