import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	allow,
	type Ctx,
	constant,
	deny,
	type FacetHost,
	forbidden,
	invalid,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { TomTakes } from "../../contract.ts";
import { expandHomePath } from "../config/index.ts";

// A take lives only in this process's memory until the message carrying its chip is sent: the send's expansion keeps
// it in the recordings folder (personal audio, outside the library's Git sync). One removed from the composer or never sent is never written, and goes after STAGED_FOR_MS.
const STAGED_FOR_MS = 12 * 60 * 60 * 1000;
const STAGED_MAX = 32;

const EXTENSIONS: Readonly<Record<string, string>> = {
	"audio/webm": "webm",
	"audio/ogg": "ogg",
	"audio/mp4": "m4a",
	"audio/mpeg": "mp3",
	"audio/wav": "wav",
	"audio/x-wav": "wav",
};

interface StagedTake {
	readonly bytes: Buffer;
	readonly mimeType: string;
	readonly person: string;
	readonly stagedAt: number;
}

interface KeptTake {
	readonly path: string;
	readonly mimeType: string;
	readonly bytes: number;
}

export interface KeepTakeInput {
	readonly audio: string;
	readonly take: string;
	readonly conversation: string;
	readonly recordedAt: string;
	readonly durationSec: number;
}

function extensionOf(mimeType: string): string | undefined {
	return EXTENSIONS[mimeType.split(";")[0]?.trim().toLowerCase() ?? ""];
}

function fileStem(keptAt: string, take: string, audio: string): string {
	const slug = take.replace(/[^a-z0-9-]+/gi, "-").slice(0, 40);

	return `${keptAt.replace(/[:.]/g, "-")}-${slug}-${audio.slice(0, 8)}`;
}

export function serveTakes(
	host: FacetHost<PiRoamPrincipal>,
	recordingsDir: (ctx: Ctx<PiRoamPrincipal>) => Promise<string>,
): void {
	const staged = new Map<string, StagedTake>();
	const kept = new Map<string, KeptTake>();

	const sweep = (now: number): void => {
		for (const [id, take] of staged) {
			if (now - take.stagedAt > STAGED_FOR_MS || staged.size > STAGED_MAX) {
				staged.delete(id);
			}
		}
	};

	host.serve(
		TomTakes,
		() => ({
			stage: async ({ audio, mimeType }, ctx) => {
				if (ctx.principal?.kind !== "person") {
					throw forbidden("Tom: only the person who recorded a take stages it");
				}

				if (extensionOf(mimeType) === undefined) {
					throw invalid("args", `Tom keeps takes as WebM, Ogg, MP4, MP3 or WAV audio, not ${mimeType}`);
				}

				const bytes = Buffer.from(audio, "base64");

				if (bytes.length === 0) {
					throw invalid("args", "the take has no audio");
				}

				const id = randomUUID();
				const now = Date.now();

				staged.set(id, { bytes, mimeType, person: ctx.principal.person, stagedAt: now });
				sweep(now);

				return Promise.resolve({ audio: id });
			},
			keep: async (input, ctx) => {
				if (ctx.principal?.kind !== "worker") {
					throw forbidden("Tom: a take is kept only when the message carrying it is sent");
				}

				const done = kept.get(input.audio);

				if (done !== undefined) {
					return done;
				}

				const take = staged.get(input.audio);
				const ext = take === undefined ? undefined : extensionOf(take.mimeType);

				if (take === undefined || ext === undefined) {
					return null;
				}

				const dir = join(expandHomePath(await recordingsDir(ctx)), "takes");
				const keptAt = new Date().toISOString();
				const stem = fileStem(keptAt, input.take, input.audio);
				const path = join(dir, `${stem}.${ext}`);

				await mkdir(dir, { recursive: true });
				await writeFile(path, take.bytes, { flag: "wx" });

				await writeFile(
					join(dir, `${stem}.json`),
					`${JSON.stringify(
						{
							take: input.take,
							file: `${stem}.${ext}`,
							mimeType: take.mimeType,
							durationSec: input.durationSec,
							recordedAt: input.recordedAt,
							keptAt,
							person: take.person,
							session: ctx.principal.session,
							conversation: input.conversation,
						},
						null,
						2,
					)}\n`,
					{ flag: "wx" },
				);

				const result: KeptTake = { path, mimeType: take.mimeType, bytes: take.bytes.length };

				staged.delete(input.audio);
				kept.set(input.audio, result);

				return result;
			},
		}),
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "person" || principal.kind === "worker"
						? allow({})
						: deny("Tom's takes are for people and their agents."),
				),
		},
	);
}
