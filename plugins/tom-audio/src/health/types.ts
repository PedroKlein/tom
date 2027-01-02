import type { CommandRunner, PlatformInfo } from "../runner.ts";

export const TOM_AUDIO_TOOL_IDS = [
	"uv",
	"ffmpeg",
	"yt-dlp",
	"stem-separator",
	"allin1",
	"digital-ear",
	"basic-pitch",
	"beat-this",
] as const;

export type TomAudioToolId = (typeof TOM_AUDIO_TOOL_IDS)[number];

export type ToolHealthStatus = "installed" | "missing" | "optional-missing" | "error";

export type ToolIsolationMode = "system" | "uv-tool" | "uvx";

export type StemSeparatorBackend = "mlx-audio-separator" | "audio-separator" | "demucs";

export interface InstallCommand {
	readonly command: string;
	readonly args: readonly string[];
	readonly env?: Readonly<Record<string, string>>;
	readonly display: string;
	readonly requiresUv: boolean;
}

export interface StemSeparatorRecommendation {
	readonly backend: StemSeparatorBackend;
	readonly fallbackBackends: readonly StemSeparatorBackend[];
	readonly models: readonly string[];
	readonly rationale: string;
}

export interface ToolDefinition {
	readonly id: TomAudioToolId;
	readonly name: string;
	readonly description: string;
	readonly required: boolean;
	readonly isolation: ToolIsolationMode;
	readonly installCommand: InstallCommand;
	readonly recommendedBackend?: StemSeparatorBackend;
	readonly recommendedModels?: readonly string[];
}

export interface ToolHealthEntry {
	readonly id: TomAudioToolId;
	readonly name: string;
	readonly description: string;
	readonly required: boolean;
	readonly isolation: ToolIsolationMode;
	readonly status: ToolHealthStatus;
	readonly version?: string;
	readonly path?: string;
	readonly backend?: string;
	readonly recommendedBackend?: StemSeparatorBackend;
	readonly recommendedModels?: readonly string[];
	readonly installCommand: InstallCommand;
	readonly detail?: string;
}

export interface ToolHealthReport {
	readonly checkedAt: string;
	readonly platform: NodeJS.Platform;
	readonly arch: NodeJS.Architecture;
	readonly appleSilicon: boolean;
	readonly ready: boolean;
	readonly tools: readonly ToolHealthEntry[];
}

export interface CheckToolHealthOptions {
	readonly runner?: CommandRunner;
	readonly platformInfo?: PlatformInfo;
	readonly toolIds?: readonly TomAudioToolId[];
	readonly now?: () => Date;
}

export interface InstallToolOptions {
	readonly runner?: CommandRunner;
	readonly platformInfo?: PlatformInfo;
	readonly timeoutMs?: number;
}

export interface ToolInstallResult {
	readonly toolId: TomAudioToolId;
	readonly command: string;
	readonly args: readonly string[];
	readonly display: string;
	readonly ok: boolean;
	readonly exitCode: number;
	readonly stdout: string;
	readonly stderr: string;
}
