import { lstat } from "node:fs/promises";
import path from "node:path";
import { isEnoent, PathSafetyError, resolveInsideDir } from "../store/fs-utils.ts";

const locks = new Map<string, Promise<unknown>>();

export async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
	const previous = locks.get(key) ?? Promise.resolve();
	const next = previous.then(fn, fn);

	const settled = next.then(
		() => undefined,
		() => undefined,
	);

	locks.set(key, settled);

	try {
		return await next;
	} finally {
		if (locks.get(key) === settled) {
			locks.delete(key);
		}
	}
}

export async function resolveConfined(rootDir: string, ...segments: string[]): Promise<string> {
	const target = resolveInsideDir(rootDir, ...segments);
	let current = path.resolve(rootDir);

	for (const segment of segments) {
		current = path.join(current, segment);

		try {
			const stat = await lstat(current);

			if (stat.isSymbolicLink()) {
				throw new PathSafetyError(`refusing to follow a symlink inside the library: "${segments.join("/")}"`);
			}
		} catch (error) {
			if (isEnoent(error)) {
				break;
			}

			throw error;
		}
	}

	return target;
}
