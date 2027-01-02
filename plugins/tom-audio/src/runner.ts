import { execFile } from "node:child_process";

export interface CommandSpec {
	readonly command: string;
	readonly args: readonly string[];
	readonly cwd?: string;
	readonly env?: Readonly<Record<string, string | undefined>>;
	readonly timeoutMs?: number;
	readonly signal?: AbortSignal;
}

export interface CommandResult {
	readonly exitCode: number;
	readonly stdout: string;
	readonly stderr: string;
	readonly notFound?: boolean;
}

export type CommandRunner = (spec: CommandSpec) => Promise<CommandResult>;

export interface PlatformInfo {
	readonly platform: NodeJS.Platform;
	readonly arch: NodeJS.Architecture;
}

export function getCurrentPlatform(): PlatformInfo {
	return {
		platform: process.platform,
		arch: process.arch,
	};
}

export function isAppleSilicon(platformInfo: PlatformInfo = getCurrentPlatform()): boolean {
	return platformInfo.platform === "darwin" && platformInfo.arch === "arm64";
}

interface ExecFileError extends Error {
	readonly code?: string | number;
	readonly stdout?: string;
	readonly stderr?: string;
}

export async function execCommandRunner(spec: CommandSpec): Promise<CommandResult> {
	return await new Promise<CommandResult>((resolve) => {
		const options = {
			cwd: spec.cwd,
			env: spec.env === undefined ? process.env : { ...process.env, ...spec.env },
			timeout: spec.timeoutMs ?? 300_000,
			maxBuffer: 16 * 1024 * 1024,
			windowsHide: true,
			...(spec.signal === undefined ? {} : { signal: spec.signal }),
		};

		execFile(spec.command, [...spec.args], options, (error, stdout, stderr) => {
			if (error === null) {
				resolve({
					exitCode: 0,
					stdout,
					stderr,
				});

				return;
			}

			const execError = error as ExecFileError;

			if (execError.code === "ENOENT") {
				resolve({
					exitCode: 127,
					stdout: execError.stdout ?? stdout,
					stderr: execError.stderr ?? (stderr.length > 0 ? stderr : execError.message),
					notFound: true,
				});

				return;
			}

			const exitCode = typeof execError.code === "number" ? execError.code : 1;

			resolve({
				exitCode,
				stdout: execError.stdout ?? stdout,
				stderr: execError.stderr ?? (stderr.length > 0 ? stderr : execError.message),
			});
		});
	});
}
