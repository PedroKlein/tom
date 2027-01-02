// `GET /x/pedroklein.tom/media/<song>/<track>` takes no path: a track (audio, video, a stem) names a file of the song's
// own `media`, served only when it resolves inside the song's cache folder or the recordings' imports folder, so a
// hand-edited song.json can't reach other files. URL tokens last a day because media elements read in ranges.

import { open, realpath } from "node:fs/promises";
import { extname, join, sep } from "node:path";
import { type Ctx, contribute, type FacetHost, type PiRoamPrincipal, type Reference } from "@earendil-works/pi-roam/v1";
import { Http, type HttpResponse } from "@earendil-works/pi-roam/v1/server";
import type { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { tomPlugin } from "../../plugin.ts";
import { CANONICAL_STEMS, type StemId } from "../audio/types.ts";
import { expandHomePath, type TomStorageConfig } from "../config/index.ts";
import type { Song, SongMedia } from "../domain/index.ts";
import type { PracticeSource } from "../stages/practice-source.ts";
import { TomLibraryStore } from "../store/library-store.ts";

const MEDIA_PATH = tomPlugin.route("media");
const SONG_ID = /^[a-z0-9][a-z0-9-]{0,119}$/u;

const TYPES: Readonly<Record<string, string>> = {
	".wav": "audio/wav",
	".mp3": "audio/mpeg",
	".m4a": "audio/mp4",
	".aac": "audio/aac",
	".flac": "audio/flac",
	".ogg": "audio/ogg",
	".opus": "audio/ogg",
	".mp4": "video/mp4",
	".m4v": "video/mp4",
	".mov": "video/quicktime",
	".webm": "video/webm",
};

type Track = "audio" | "video" | StemId;

function isStem(name: string): name is StemId {
	return (CANONICAL_STEMS as readonly string[]).includes(name);
}

export function trackPath(media: SongMedia, track: string): string | undefined {
	if (track === "audio") {
		return media.audioPath === "" ? undefined : media.audioPath;
	}

	if (track === "video") {
		return media.videoPath;
	}

	return isStem(track) ? media.stems?.[track] : undefined;
}

async function realOrUndefined(path: string): Promise<string | undefined> {
	try {
		return await realpath(path);
	} catch {
		return undefined;
	}
}

/** The real path of a file of the song's media when it stays inside its cache folder or the recordings' imports. */
export async function confined(path: string, media: SongMedia, storage: TomStorageConfig): Promise<string | undefined> {
	const real = await realOrUndefined(path);

	if (real === undefined) {
		return undefined;
	}

	const roots = await Promise.all([
		realOrUndefined(join(expandHomePath(storage.cacheDir), "media", media.sourceKey)),
		realOrUndefined(join(expandHomePath(storage.recordingsDir), "imports")),
	]);

	return roots.some((root) => root !== undefined && real.startsWith(root + sep)) ? real : undefined;
}

async function answer(
	params: Readonly<Record<string, string>>,
	storage: (ctx: Ctx<PiRoamPrincipal>) => Promise<TomStorageConfig>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<HttpResponse> {
	if (ctx.principal?.kind !== "person") {
		return { kind: "error", status: 403 };
	}

	const { song: id = "", track = "" } = params;

	if (!SONG_ID.test(id)) {
		return { kind: "error", status: 404 };
	}

	const settings = await storage(ctx);
	const media = (await new TomLibraryStore(settings.libraryDir).getSong(id))?.media;
	const named = media === undefined ? undefined : trackPath(media, track);

	if (media === undefined || named === undefined) {
		return { kind: "error", status: 404 };
	}

	const path = await confined(named, media, settings);

	if (path === undefined) {
		return { kind: "error", status: 403 };
	}

	const file = await open(path, "r");
	const info = await file.stat();

	if (!info.isFile()) {
		await file.close();

		return { kind: "error", status: 404 };
	}

	const close = (): void => void file.close().catch(() => undefined);
	const signal = ctx.abortSignal;

	if (signal === undefined || signal.aborted) {
		close();
	} else {
		signal.addEventListener("abort", close, { once: true });
	}

	const extension = extname(path).toLowerCase();

	return {
		kind: "bytes",
		mime: TYPES[extension] ?? "application/octet-stream",
		size: info.size,
		ranges: true,
		download: `${id}-${track}${extension}`,
		read: async (offset, length) => {
			const buffer = new Uint8Array(length);
			const { bytesRead } = await file.read(buffer, 0, length, offset);

			return buffer.subarray(0, bytesRead);
		},
	};
}

export function serveSongMedia(
	host: FacetHost<PiRoamPrincipal>,
	storage: (ctx: Ctx<PiRoamPrincipal>) => Promise<TomStorageConfig>,
): void {
	contribute(host, tomPlugin.id("song-media"), (self) => {
		self.contribute(Http, {
			routes: {
				[`GET ${MEDIA_PATH}/:song/:track`]: {
					handler: async (request, ctx) => answer(request.params, storage, ctx as Ctx<PiRoamPrincipal>),
				},
			},
		});
	});
}

/**
 * The addresses a person's page plays `song`'s recording from, signed in as the caller's sign-in for a day; none for a
 * song without media or a caller without a sign-in (an agent, a bearer token).
 */
export async function songMediaUrls(
	song: Song,
	signIns: Reference<typeof SignIns>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Pick<PracticeSource, "audioUrl" | "videoUrl" | "stemUrls">> {
	const media = song.media;
	const principal = ctx.principal;

	if (media === undefined || principal?.kind !== "person" || principal.signIn === undefined) {
		return {};
	}

	const signIn = principal.signIn;

	const sign = async (track: Track): Promise<string> =>
		(await signIns.urlToken({ signIn, path: `${MEDIA_PATH}/${song.id}/${track}`, lasts: "day" }, ctx)).url;

	const stems = CANONICAL_STEMS.filter((stem) => media.stems?.[stem] !== undefined);
	const stemUrls: Partial<Record<StemId, string>> = {};

	for (const stem of stems) {
		stemUrls[stem] = await sign(stem);
	}

	return {
		...(media.audioPath !== "" ? { audioUrl: await sign("audio") } : {}),
		...(media.videoPath !== undefined ? { videoUrl: await sign("video") } : {}),
		...(stems.length > 0 ? { stemUrls } : {}),
	};
}
