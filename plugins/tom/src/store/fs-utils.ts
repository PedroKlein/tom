import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export class PathSafetyError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "PathSafetyError";
	}
}

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;

export function sanitizeSlug(input: string): string {
	const slug = input
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");

	if (slug.length === 0) {
		throw new PathSafetyError("slug cannot be empty after sanitization");
	}

	return slug;
}

export function assertSafeSegment(segment: string, label: string): string {
	if (
		segment.includes("\0") ||
		segment.includes("/") ||
		segment.includes("\\") ||
		segment === "." ||
		segment === ".."
	) {
		throw new PathSafetyError(`${label} contains unsafe path characters: "${segment}"`);
	}

	if (!SAFE_SEGMENT_RE.test(segment)) {
		throw new PathSafetyError(`${label} must match ${SAFE_SEGMENT_RE.source}: "${segment}"`);
	}

	return segment;
}

export function resolveInsideDir(rootDir: string, ...segments: string[]): string {
	if (rootDir.includes("\0")) {
		throw new PathSafetyError("root directory contains null byte");
	}

	for (const segment of segments) {
		if (segment.includes("\0")) {
			throw new PathSafetyError("path segment contains null byte");
		}
	}

	const resolvedRoot = path.resolve(rootDir);
	const target = path.resolve(resolvedRoot, ...segments);
	const rel = path.relative(resolvedRoot, target);

	if (rel.startsWith("..") || path.isAbsolute(rel)) {
		throw new PathSafetyError(`path escapes root directory: "${segments.join("/")}"`);
	}

	return target;
}

export async function writeFileAtomic(filePath: string, content: string): Promise<void> {
	const dir = path.dirname(filePath);
	await mkdir(dir, { recursive: true });

	const tempPath = path.join(dir, `.${path.basename(filePath)}.${String(process.pid)}.${randomUUID()}.tmp`);

	try {
		await writeFile(tempPath, content, "utf8");
		await rename(tempPath, filePath);
	} catch (error) {
		await rm(tempPath, { force: true }).catch(() => undefined);
		throw error;
	}
}

export async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
	await writeFileAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

export function isEnoent(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		(error as { readonly code?: unknown }).code === "ENOENT"
	);
}

export async function readTextIfExists(filePath: string): Promise<string | undefined> {
	try {
		return await readFile(filePath, "utf8");
	} catch (error) {
		if (isEnoent(error)) {
			return undefined;
		}

		throw error;
	}
}

export async function readJsonIfExists(filePath: string): Promise<unknown> {
	const text = await readTextIfExists(filePath);

	if (text === undefined) {
		return undefined;
	}

	return JSON.parse(text) as unknown;
}
