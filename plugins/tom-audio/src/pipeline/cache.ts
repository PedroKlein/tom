import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { assertSafeSegment, expandHomeDir, readJsonIfExists, resolveInsideDir, writeJsonAtomic } from "../fs-utils.ts";
import {
	CANONICAL_STEMS,
	type CanonicalStem,
	type CanonicalStemPaths,
	type MediaCacheLayout,
	type MediaCacheManifest,
} from "./types.ts";

const YOUTUBE_ID_RE = /^[a-zA-Z0-9_-]{6,32}$/;

function extractYouTubeVideoId(sourceUrl: string): string | undefined {
	let parsed: URL;

	try {
		parsed = new URL(sourceUrl);
	} catch {
		return undefined;
	}

	const host = parsed.hostname.toLowerCase();

	if (host === "youtu.be" || host === "www.youtu.be") {
		const id = parsed.pathname.replace(/^\/+/, "").split("/")[0];

		if (id !== undefined && YOUTUBE_ID_RE.test(id)) {
			return id;
		}
	}

	if (
		host === "youtube.com" ||
		host === "www.youtube.com" ||
		host === "m.youtube.com" ||
		host === "music.youtube.com"
	) {
		const queryId = parsed.searchParams.get("v");

		if (queryId !== null && YOUTUBE_ID_RE.test(queryId)) {
			return queryId;
		}

		const segments = parsed.pathname.replace(/^\/+/, "").split("/");

		if (
			(segments[0] === "shorts" || segments[0] === "embed" || segments[0] === "live") &&
			segments[1] !== undefined
		) {
			if (YOUTUBE_ID_RE.test(segments[1])) {
				return segments[1];
			}
		}
	}

	return undefined;
}

export function deriveSourceKey(sourceUrl: string): string {
	const trimmed = sourceUrl.trim();

	if (trimmed.length === 0) {
		throw new Error("sourceUrl must be a non-empty string");
	}

	const ytId = extractYouTubeVideoId(trimmed);

	if (ytId !== undefined) {
		return assertSafeSegment(`yt-${ytId}`, "sourceKey");
	}

	const digest = createHash("sha256").update(trimmed).digest("hex").slice(0, 16);

	return assertSafeSegment(`src-${digest}`, "sourceKey");
}

export function getMediaCacheLayout(cacheDir: string, sourceKey: string): MediaCacheLayout {
	const safeKey = assertSafeSegment(sourceKey, "sourceKey");
	const cacheRoot = expandHomeDir(cacheDir);
	const sourceDir = resolveInsideDir(cacheRoot, "media", safeKey);
	const stemsDir = resolveInsideDir(sourceDir, "stems");

	const stemEntries = CANONICAL_STEMS.map((stem): readonly [CanonicalStem, string] => [
		stem,
		resolveInsideDir(stemsDir, `${stem}.wav`),
	]);

	const stemPaths = Object.fromEntries(stemEntries) as CanonicalStemPaths;

	return {
		cacheRoot,
		sourceKey: safeKey,
		sourceDir,
		manifestPath: resolveInsideDir(sourceDir, "manifest.json"),
		sourceVideoPath: resolveInsideDir(sourceDir, "source.mp4"),
		sourceAudioPath: resolveInsideDir(sourceDir, "source.wav"),
		beatsPath: resolveInsideDir(sourceDir, "beats.json"),
		beatGridPath: resolveInsideDir(sourceDir, "beat-grid.json"),
		stemsDir,
		stemPaths,
		clipsDir: resolveInsideDir(sourceDir, "clips"),
		cropsDir: resolveInsideDir(sourceDir, "crops"),
	};
}

export async function ensureMediaCacheDirs(layout: MediaCacheLayout): Promise<void> {
	await Promise.all([
		mkdir(layout.sourceDir, { recursive: true }),
		mkdir(layout.stemsDir, { recursive: true }),
		mkdir(layout.clipsDir, { recursive: true }),
		mkdir(layout.cropsDir, { recursive: true }),
	]);
}

function isMediaCacheManifest(value: unknown): value is MediaCacheManifest {
	if (typeof value !== "object" || value === null) {
		return false;
	}

	const record = value as Record<string, unknown>;

	return (
		record["schemaVersion"] === 1 &&
		typeof record["sourceKey"] === "string" &&
		typeof record["sourceUrl"] === "string" &&
		typeof record["createdAt"] === "string" &&
		typeof record["updatedAt"] === "string"
	);
}

export async function readManifest(layout: MediaCacheLayout): Promise<MediaCacheManifest | undefined> {
	const raw = await readJsonIfExists(layout.manifestPath);

	if (raw === undefined) {
		return undefined;
	}

	if (!isMediaCacheManifest(raw)) {
		throw new Error(`Invalid media cache manifest at "${layout.manifestPath}"`);
	}

	return raw;
}

export async function writeManifest(layout: MediaCacheLayout, manifest: MediaCacheManifest): Promise<void> {
	await writeJsonAtomic(layout.manifestPath, manifest);
}

export async function updateManifest(
	layout: MediaCacheLayout,
	sourceUrl: string,
	patch: Partial<Pick<MediaCacheManifest, "fetch" | "structure" | "stems" | "slices">>,
	now: () => Date = () => new Date(),
): Promise<MediaCacheManifest> {
	const existing = await readManifest(layout);
	const timestamp = now().toISOString();

	const next: MediaCacheManifest = {
		schemaVersion: 1,
		sourceKey: layout.sourceKey,
		sourceUrl: existing?.sourceUrl ?? sourceUrl,
		createdAt: existing?.createdAt ?? timestamp,
		updatedAt: timestamp,
		fetch: patch.fetch ?? existing?.fetch,
		structure: patch.structure ?? existing?.structure,
		stems: patch.stems ?? existing?.stems,
		slices: patch.slices ?? existing?.slices,
	};

	await writeManifest(layout, next);

	return next;
}
