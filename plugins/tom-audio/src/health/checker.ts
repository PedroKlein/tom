import {
	type CommandResult,
	type CommandRunner,
	execCommandRunner,
	getCurrentPlatform,
	isAppleSilicon,
	type PlatformInfo,
} from "../runner.ts";
import {
	BASIC_PITCH_CHECK,
	BASIC_PITCH_UV_ARGS,
	BEAT_THIS_CHECK,
	BEAT_THIS_UV_ARGS,
	getToolDefinition,
	getToolRegistry,
	isTomAudioToolId,
	resolveStemSeparatorRecommendation,
} from "./registry.ts";
import type {
	CheckToolHealthOptions,
	InstallToolOptions,
	StemSeparatorBackend,
	ToolDefinition,
	ToolHealthEntry,
	ToolHealthReport,
	ToolHealthStatus,
	ToolInstallResult,
} from "./types.ts";

const ALLOWED_INSTALL_BINARIES = new Set(["uv", "brew", "winget", "apt-get", "pipx"]);

export class ToolInstallError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ToolInstallError";
	}
}

function firstNonEmptyLine(text: string): string | undefined {
	for (const line of text.split(/\r?\n/)) {
		const trimmed = line.trim();

		if (trimmed.length > 0) {
			return trimmed;
		}
	}

	return undefined;
}

function errorLine(text: string): string | undefined {
	const lines = text
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length > 0);

	return lines[0]?.startsWith("Traceback") === true ? lines.at(-1) : lines[0];
}

function isCommandNotFound(result: CommandResult): boolean {
	return result.notFound === true || result.exitCode === 127;
}

function missingStatusFor(definition: ToolDefinition): ToolHealthStatus {
	return definition.required ? "missing" : "optional-missing";
}

async function resolveBinaryPath(
	binary: string,
	runner: CommandRunner,
	platformInfo: PlatformInfo,
): Promise<string | undefined> {
	const lookupCmd = platformInfo.platform === "win32" ? "where" : "which";
	const result = await runner({ command: lookupCmd, args: [binary], timeoutMs: 10_000 });

	if (result.exitCode !== 0) {
		return undefined;
	}

	return firstNonEmptyLine(result.stdout);
}

interface BinaryProbeOutcome {
	readonly found: boolean;
	readonly error?: string;
	readonly version?: string;
	readonly path?: string;
}

async function probeBinary(
	binary: string,
	versionArgs: readonly string[],
	runner: CommandRunner,
	platformInfo: PlatformInfo,
): Promise<BinaryProbeOutcome> {
	let result: CommandResult;

	try {
		result = await runner({ command: binary, args: versionArgs, timeoutMs: 15_000 });
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);

		return { found: false, error: message };
	}

	if (result.exitCode === 0) {
		const version = firstNonEmptyLine(result.stdout) ?? firstNonEmptyLine(result.stderr);
		const resolvedPath = await resolveBinaryPath(binary, runner, platformInfo);

		return {
			found: true,
			version,
			path: resolvedPath,
		};
	}

	if (isCommandNotFound(result)) {
		return { found: false };
	}

	const detail =
		errorLine(result.stderr) ?? firstNonEmptyLine(result.stdout) ?? `Exited with code ${String(result.exitCode)}`;

	return { found: false, error: detail };
}

function buildEntry(
	definition: ToolDefinition,
	status: ToolHealthStatus,
	extra?: {
		readonly version?: string;
		readonly path?: string;
		readonly backend?: string;
		readonly detail?: string;
	},
): ToolHealthEntry {
	return {
		id: definition.id,
		name: definition.name,
		description: definition.description,
		required: definition.required,
		isolation: definition.isolation,
		status,
		version: extra?.version,
		path: extra?.path,
		backend: extra?.backend,
		recommendedBackend: definition.recommendedBackend,
		recommendedModels: definition.recommendedModels,
		installCommand: definition.installCommand,
		detail: extra?.detail,
	};
}

async function checkUv(
	definition: ToolDefinition,
	runner: CommandRunner,
	platformInfo: PlatformInfo,
): Promise<ToolHealthEntry> {
	const uvProbe = await probeBinary("uv", ["--version"], runner, platformInfo);

	if (uvProbe.error !== undefined) {
		return buildEntry(definition, "error", { detail: uvProbe.error });
	}

	if (!uvProbe.found) {
		return buildEntry(definition, missingStatusFor(definition), {
			detail: "uv is required to run isolated Tom Audio Python/ML tools.",
		});
	}

	const uvxProbe = await probeBinary("uvx", ["--version"], runner, platformInfo);

	if (!uvxProbe.found) {
		return buildEntry(definition, "error", {
			version: uvProbe.version,
			path: uvProbe.path,
			detail: uvxProbe.error ?? "uv was found, but uvx is missing from PATH.",
		});
	}

	return buildEntry(definition, "installed", {
		version: uvProbe.version,
		path: uvProbe.path,
	});
}

async function checkFfmpeg(
	definition: ToolDefinition,
	runner: CommandRunner,
	platformInfo: PlatformInfo,
): Promise<ToolHealthEntry> {
	const ffmpegProbe = await probeBinary("ffmpeg", ["-version"], runner, platformInfo);

	if (ffmpegProbe.error !== undefined) {
		return buildEntry(definition, "error", { detail: ffmpegProbe.error });
	}

	if (!ffmpegProbe.found) {
		return buildEntry(definition, missingStatusFor(definition), {
			detail: "ffmpeg and ffprobe are required for media slicing and metadata.",
		});
	}

	const ffprobeProbe = await probeBinary("ffprobe", ["-version"], runner, platformInfo);

	if (!ffprobeProbe.found) {
		return buildEntry(definition, "error", {
			version: ffmpegProbe.version,
			path: ffmpegProbe.path,
			detail: ffprobeProbe.error ?? "ffmpeg was found, but ffprobe is missing from PATH.",
		});
	}

	return buildEntry(definition, "installed", {
		version: ffmpegProbe.version,
		path: ffmpegProbe.path,
	});
}

async function checkSimpleBinaryTool(
	definition: ToolDefinition,
	binary: string,
	versionArgs: readonly string[],
	uvInstalled: boolean,
	runner: CommandRunner,
	platformInfo: PlatformInfo,
): Promise<ToolHealthEntry> {
	const probe = await probeBinary(binary, versionArgs, runner, platformInfo);

	if (probe.error !== undefined) {
		return buildEntry(definition, "error", { detail: probe.error });
	}

	if (probe.found) {
		return buildEntry(definition, "installed", {
			version: probe.version,
			path: probe.path,
			backend: binary,
		});
	}

	const detail = uvInstalled
		? `Not installed yet. Run "${definition.installCommand.display}" to install in an isolated uv environment.`
		: `Requires uv first, then "${definition.installCommand.display}".`;

	return buildEntry(definition, missingStatusFor(definition), { detail });
}

async function checkStemSeparator(
	definition: ToolDefinition,
	uvInstalled: boolean,
	runner: CommandRunner,
	platformInfo: PlatformInfo,
): Promise<ToolHealthEntry> {
	const recommendation = resolveStemSeparatorRecommendation(platformInfo);
	const candidates: readonly StemSeparatorBackend[] = [recommendation.backend, ...recommendation.fallbackBackends];

	let lastError: string | undefined;

	for (const candidate of candidates) {
		const probe = await probeBinary(candidate, ["--version"], runner, platformInfo);

		if (probe.found) {
			const isRecommended = candidate === recommendation.backend;

			const detail = isRecommended
				? recommendation.rationale
				: `Using fallback "${candidate}". Recommended on this machine: "${recommendation.backend}".`;

			return buildEntry(definition, "installed", {
				version: probe.version,
				path: probe.path,
				backend: candidate,
				detail,
			});
		}

		if (probe.error !== undefined) {
			lastError = `${candidate}: ${probe.error}`;
		}
	}

	if (lastError !== undefined) {
		return buildEntry(definition, "error", { detail: lastError });
	}

	const detail = uvInstalled
		? `${recommendation.rationale} Install with "${definition.installCommand.display}".`
		: `${recommendation.rationale} Requires uv first, then "${definition.installCommand.display}".`;

	return buildEntry(definition, missingStatusFor(definition), { detail });
}

async function checkDigitalEar(
	definition: ToolDefinition,
	uvInstalled: boolean,
	runner: CommandRunner,
): Promise<ToolHealthEntry> {
	if (!uvInstalled) {
		return buildEntry(definition, missingStatusFor(definition), {
			detail: "Requires uv to run isolated librosa + pyloudnorm environment.",
		});
	}

	let result: CommandResult;

	try {
		result = await runner({
			command: "uv",
			args: [
				"run",
				"--offline",
				"--with",
				"librosa",
				"--with",
				"pyloudnorm",
				"python",
				"-c",
				"import librosa, pyloudnorm; print(f'librosa {librosa.__version__}, pyloudnorm {pyloudnorm.__version__}')",
			],
			timeoutMs: 20_000,
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);

		return buildEntry(definition, "error", { detail: message });
	}

	if (result.exitCode === 0) {
		return buildEntry(definition, "installed", {
			version: firstNonEmptyLine(result.stdout) ?? "librosa + pyloudnorm",
			backend: "uvx-isolated",
		});
	}

	const detail = firstNonEmptyLine(result.stderr) ?? "librosa + pyloudnorm not cached in isolated uv environment yet.";

	return buildEntry(definition, missingStatusFor(definition), { detail });
}

// --offline: the check only reads uv's cache, so a first install is the guided installer's job, not a silent download.
async function checkUvEnvironment(
	definition: ToolDefinition,
	env: { readonly uvArgs: readonly string[]; readonly check: string },
	uvInstalled: boolean,
	runner: CommandRunner,
): Promise<ToolHealthEntry> {
	if (!uvInstalled) {
		return buildEntry(definition, missingStatusFor(definition), {
			detail: `Requires uv to run ${definition.name} in an isolated environment.`,
		});
	}

	let result: CommandResult;

	try {
		result = await runner({
			command: "uv",
			args: ["run", "--offline", "--no-project", ...env.uvArgs, "python", "-c", env.check],
			timeoutMs: 60_000,
		});
	} catch (error) {
		return buildEntry(definition, "error", { detail: error instanceof Error ? error.message : String(error) });
	}

	if (result.exitCode === 0) {
		return buildEntry(definition, "installed", {
			version: firstNonEmptyLine(result.stdout) ?? definition.name,
			backend: "uvx-isolated",
		});
	}

	return buildEntry(definition, missingStatusFor(definition), {
		detail: `${errorLine(result.stderr) ?? `${definition.name} is not in uv's cache yet.`} Install with "${definition.installCommand.display}".`,
	});
}

export async function checkToolHealth(options: CheckToolHealthOptions = {}): Promise<ToolHealthReport> {
	const runner = options.runner ?? execCommandRunner;
	const platformInfo = options.platformInfo ?? getCurrentPlatform();
	const now = options.now ?? (() => new Date());
	const registry = getToolRegistry(platformInfo);

	const selectedIds = options.toolIds === undefined ? undefined : new Set(options.toolIds);
	const targets = selectedIds === undefined ? registry : registry.filter((item) => selectedIds.has(item.id));

	const uvDefinition = getToolDefinition("uv", platformInfo);
	const uvEntry = await checkUv(uvDefinition, runner, platformInfo);
	const uvInstalled = uvEntry.status === "installed";

	const entries: ToolHealthEntry[] = [];

	for (const definition of targets) {
		switch (definition.id) {
			case "uv":
				entries.push(uvEntry);
				break;
			case "ffmpeg":
				entries.push(await checkFfmpeg(definition, runner, platformInfo));
				break;
			case "yt-dlp":
				entries.push(
					await checkSimpleBinaryTool(definition, "yt-dlp", ["--version"], uvInstalled, runner, platformInfo),
				);

				break;
			case "stem-separator":
				entries.push(await checkStemSeparator(definition, uvInstalled, runner, platformInfo));
				break;
			case "allin1": {
				// allin1 has no --version; --help imports the whole model stack, so a broken install fails here.
				const entry = await checkSimpleBinaryTool(
					definition,
					"allin1",
					["--help"],
					uvInstalled,
					runner,
					platformInfo,
				);

				entries.push({ ...entry, version: undefined });
				break;
			}

			case "digital-ear":
				entries.push(await checkDigitalEar(definition, uvInstalled, runner));
				break;
			case "basic-pitch":
				entries.push(
					await checkUvEnvironment(
						definition,
						{ uvArgs: BASIC_PITCH_UV_ARGS, check: BASIC_PITCH_CHECK },
						uvInstalled,
						runner,
					),
				);

				break;
			case "beat-this":
				entries.push(
					await checkUvEnvironment(
						definition,
						{ uvArgs: BEAT_THIS_UV_ARGS, check: BEAT_THIS_CHECK },
						uvInstalled,
						runner,
					),
				);

				break;
		}
	}

	const ready = entries.filter((entry) => entry.required).every((entry) => entry.status === "installed");

	return {
		checkedAt: now().toISOString(),
		platform: platformInfo.platform,
		arch: platformInfo.arch,
		appleSilicon: isAppleSilicon(platformInfo),
		ready,
		tools: entries,
	};
}

export async function installTool(toolId: string, options: InstallToolOptions = {}): Promise<ToolInstallResult> {
	if (!isTomAudioToolId(toolId)) {
		throw new ToolInstallError(
			`Refusing to install unknown tool "${toolId}". Allowed tool IDs: ${getToolRegistry()
				.map((item) => item.id)
				.join(", ")}.`,
		);
	}

	const runner = options.runner ?? execCommandRunner;
	const platformInfo = options.platformInfo ?? getCurrentPlatform();
	const definition = getToolDefinition(toolId, platformInfo);
	const { installCommand } = definition;

	if (!ALLOWED_INSTALL_BINARIES.has(installCommand.command)) {
		throw new ToolInstallError(`Installer binary "${installCommand.command}" is not allowlisted.`);
	}

	if (installCommand.requiresUv) {
		const uvProbe = await probeBinary("uv", ["--version"], runner, platformInfo);

		if (!uvProbe.found) {
			throw new ToolInstallError(
				`Cannot install "${definition.id}" because "uv" is not installed. Install uv first.`,
			);
		}
	}

	const result = await runner({
		command: installCommand.command,
		args: installCommand.args,
		env: installCommand.env,
		timeoutMs: options.timeoutMs ?? 600_000,
	});

	return {
		toolId: definition.id,
		command: installCommand.command,
		args: installCommand.args,
		display: installCommand.display,
		ok: result.exitCode === 0,
		exitCode: result.exitCode,
		stdout: result.stdout,
		stderr: result.stderr,
	};
}
