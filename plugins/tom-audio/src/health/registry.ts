import { getCurrentPlatform, isAppleSilicon, type PlatformInfo } from "../runner.ts";
import {
	type InstallCommand,
	type StemSeparatorRecommendation,
	TOM_AUDIO_TOOL_IDS,
	type TomAudioToolId,
	type ToolDefinition,
} from "./types.ts";

// allin1 1.1.0 imports madmom without declaring it (PyPI madmom breaks on current NumPy) and calls the
// natten API removed in 0.18. natten 0.17.x builds from source against torch <= 2.7 (newer torch drops
// torch.cuda._device_t or needs C++20); Apple clang 21 rejects those torch headers without the CXXFLAGS.
export const ALLIN1_UV_ARGS = [
	"--python",
	"3.11",
	"--with",
	"git+https://github.com/CPJKU/madmom",
	"--with",
	"natten==0.17.4",
	"--with",
	"torch==2.7.1",
	"--with",
	"setuptools",
	"--no-build-isolation-package",
	"natten",
] as const;

// basic-pitch 0.4.0 imports resampy, which needs pkg_resources (gone in setuptools 81), and its CoreML path refuses
// scikit-learn above 1.5.1; Python 3.11 keeps its macOS CoreML model and avoids TensorFlow.
export const BASIC_PITCH_UV_ARGS = [
	"--python",
	"3.11",
	"--with",
	"basic-pitch==0.4.0",
	"--with",
	"setuptools<81",
	"--with",
	"scikit-learn==1.5.1",
] as const;
export const BASIC_PITCH_CHECK =
	"import importlib.metadata as m, basic_pitch; print('basic-pitch', m.version('basic-pitch'))";

// beat_this 1.1.0 reads audio with torchaudio, whose 2.9+ needs torchcodec; torch 2.7 keeps torchaudio's own loader and
// soundfile is its fallback. Its checkpoint downloads into torch's hub cache on the first run.
export const BEAT_THIS_UV_ARGS = [
	"--python",
	"3.11",
	"--with",
	"beat-this==1.1.0",
	"--with",
	"torch==2.7.1",
	"--with",
	"torchaudio==2.7.1",
	"--with",
	"soundfile==0.13.1",
] as const;
export const BEAT_THIS_CHECK = "import importlib.metadata as m, beat_this; print('beat_this', m.version('beat-this'))";

export const ALLIN1_BUILD_ENV = { CXXFLAGS: "-Wno-invalid-specialization" } as const;

export function isTomAudioToolId(value: string): value is TomAudioToolId {
	return (TOM_AUDIO_TOOL_IDS as readonly string[]).includes(value);
}

export function resolveStemSeparatorRecommendation(
	platformInfo: PlatformInfo = getCurrentPlatform(),
): StemSeparatorRecommendation {
	if (isAppleSilicon(platformInfo)) {
		return {
			backend: "mlx-audio-separator",
			fallbackBackends: ["audio-separator", "demucs"],
			models: ["BS-RoFormer-SW", "HTDemucs_6s"],
			rationale: "Apple Silicon detected: MLX acceleration recommended for 6-stem separation.",
		};
	}

	return {
		backend: "audio-separator",
		fallbackBackends: ["demucs"],
		models: ["htdemucs_6s"],
		rationale: "Cross-platform fallback: audio-separator (or demucs) for 6-stem separation.",
	};
}

function buildUvInstallCommand(platformInfo: PlatformInfo): InstallCommand {
	if (platformInfo.platform === "darwin") {
		return {
			command: "brew",
			args: ["install", "uv"],
			display: "brew install uv",
			requiresUv: false,
		};
	}

	if (platformInfo.platform === "win32") {
		return {
			command: "winget",
			args: ["install", "--id", "astral-sh.uv", "-e"],
			display: "winget install --id astral-sh.uv -e",
			requiresUv: false,
		};
	}

	return {
		command: "pipx",
		args: ["install", "uv"],
		display: "pipx install uv",
		requiresUv: false,
	};
}

function buildFfmpegInstallCommand(platformInfo: PlatformInfo): InstallCommand {
	if (platformInfo.platform === "darwin") {
		return {
			command: "brew",
			args: ["install", "ffmpeg"],
			display: "brew install ffmpeg",
			requiresUv: false,
		};
	}

	if (platformInfo.platform === "win32") {
		return {
			command: "winget",
			args: ["install", "--id", "Gyan.FFmpeg", "-e"],
			display: "winget install --id Gyan.FFmpeg -e",
			requiresUv: false,
		};
	}

	return {
		command: "apt-get",
		args: ["install", "-y", "ffmpeg"],
		display: "apt-get install -y ffmpeg",
		requiresUv: false,
	};
}

export function getToolRegistry(platformInfo: PlatformInfo = getCurrentPlatform()): readonly ToolDefinition[] {
	const stemRec = resolveStemSeparatorRecommendation(platformInfo);

	return [
		{
			id: "uv",
			name: "uv / uvx",
			description: "Isolated Python tool runner for all Tom Audio ML and DSP packages.",
			required: true,
			isolation: "system",
			installCommand: buildUvInstallCommand(platformInfo),
		},
		{
			id: "ffmpeg",
			name: "ffmpeg / ffprobe",
			description: "Media inspection, audio conversion, section clips, and fretboard video crops.",
			required: true,
			isolation: "system",
			installCommand: buildFfmpegInstallCommand(platformInfo),
		},
		{
			id: "yt-dlp",
			name: "yt-dlp",
			description: "Downloads YouTube cover audio and video into local cacheDir.",
			required: false,
			isolation: "uv-tool",
			installCommand: {
				command: "uv",
				args: ["tool", "install", "yt-dlp"],
				display: "uv tool install yt-dlp",
				requiresUv: true,
			},
		},
		{
			id: "stem-separator",
			name: "6-Stem Separator",
			description: "Separates audio into vocals, drums, bass, guitar, piano, and other stems.",
			required: false,
			isolation: "uv-tool",
			recommendedBackend: stemRec.backend,
			recommendedModels: stemRec.models,
			installCommand: {
				command: "uv",
				args: ["tool", "install", stemRec.backend],
				display: `uv tool install ${stemRec.backend}`,
				requiresUv: true,
			},
		},
		{
			id: "allin1",
			name: "allin1",
			description: "Labels the musical sections (intro, verse, chorus…); beat_this finds the beats.",
			required: false,
			isolation: "uv-tool",
			installCommand: {
				command: "uv",
				args: ["tool", "install", "allin1", ...ALLIN1_UV_ARGS],
				env: ALLIN1_BUILD_ENV,
				display: `CXXFLAGS=${ALLIN1_BUILD_ENV.CXXFLAGS} uv tool install allin1 ${ALLIN1_UV_ARGS.join(" ")}`,
				requiresUv: true,
			},
		},
		{
			id: "digital-ear",
			name: "Digital Ear (librosa + pyloudnorm)",
			description: "Measured-only loudness, spectrum, and stereo mix diagnostics via isolated uv env.",
			required: false,
			isolation: "uvx",
			installCommand: {
				command: "uv",
				args: [
					"run",
					"--with",
					"librosa",
					"--with",
					"pyloudnorm",
					"python",
					"-c",
					"import librosa, pyloudnorm; print(librosa.__version__, pyloudnorm.__version__)",
				],
				display: 'uv run --with librosa --with pyloudnorm python -c "import librosa, pyloudnorm"',
				requiresUv: true,
			},
		},
		{
			id: "basic-pitch",
			name: "basic-pitch",
			description:
				"Transcribes a recording or a stem into notes (Spotify's basic-pitch, Apache-2.0) for a draft score in alphaTex.",
			required: false,
			isolation: "uvx",
			installCommand: {
				command: "uv",
				args: ["run", "--no-project", ...BASIC_PITCH_UV_ARGS, "python", "-c", BASIC_PITCH_CHECK],
				display: `uv run --no-project ${BASIC_PITCH_UV_ARGS.map((arg) => (arg.includes("<") ? `"${arg}"` : arg)).join(" ")} python -c "import basic_pitch"`,
				requiresUv: true,
			},
		},
		{
			id: "beat-this",
			name: "beat_this",
			description: "Finds the beats and downbeats (CPJKU's beat_this, MIT): the bar grid, tempo and time signature.",
			required: false,
			isolation: "uvx",
			installCommand: {
				command: "uv",
				args: ["run", "--no-project", ...BEAT_THIS_UV_ARGS, "python", "-c", BEAT_THIS_CHECK],
				display: `uv run --no-project ${BEAT_THIS_UV_ARGS.join(" ")} python -c "import beat_this"`,
				requiresUv: true,
			},
		},
	];
}

export function getToolDefinition(
	toolId: TomAudioToolId,
	platformInfo: PlatformInfo = getCurrentPlatform(),
): ToolDefinition {
	const found = getToolRegistry(platformInfo).find((item) => item.id === toolId);

	if (found === undefined) {
		throw new Error(`Unknown Tom Audio tool id: "${toolId}"`);
	}

	return found;
}
