import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ToolHealthItem, ToolHealthReport } from "../../contract.ts";

const execFileAsync = promisify(execFile);

const PROBE_TIMEOUT_MS = 1500;

// Same pins as tom-audio's allin1, basic-pitch and beat_this installs (plugins/tom-audio/src/health/registry.ts).
const ALLIN1_INSTALL_COMMAND =
	"CXXFLAGS=-Wno-invalid-specialization uv tool install allin1 --python 3.11 --with git+https://github.com/CPJKU/madmom --with natten==0.17.4 --with torch==2.7.1 --with setuptools --no-build-isolation-package natten";

const BASIC_PITCH_INSTALL_COMMAND =
	'uv run --no-project --python 3.11 --with basic-pitch==0.4.0 --with "setuptools<81" --with scikit-learn==1.5.1 python -c "import basic_pitch"';

const BEAT_THIS_INSTALL_COMMAND =
	'uv run --no-project --python 3.11 --with beat-this==1.1.0 --with torch==2.7.1 --with torchaudio==2.7.1 --with soundfile==0.13.1 python -c "import beat_this"';

interface BinaryProbeResult {
	readonly found: boolean;
	readonly version?: string;
}

async function probeBinary(command: string, args: readonly string[]): Promise<BinaryProbeResult> {
	try {
		const { stdout, stderr } = await execFileAsync(command, [...args], {
			timeout: PROBE_TIMEOUT_MS,
		});

		const line = `${stdout}\n${stderr}`
			.split(/\r?\n/u)
			.map((entry) => entry.trim())
			.find((entry) => entry.length > 0);

		return {
			found: true,
			...(line !== undefined ? { version: line.slice(0, 48) } : {}),
		};
	} catch {
		return { found: false };
	}
}

export async function checkTomAudioToolHealth(): Promise<ToolHealthReport> {
	const [uv, ytdlp, ffmpeg] = await Promise.all([
		probeBinary("uv", ["--version"]),
		probeBinary("yt-dlp", ["--version"]),
		probeBinary("ffmpeg", ["-version"]),
	]);

	const isAppleSilicon = process.platform === "darwin" && process.arch === "arm64";

	const items: ToolHealthItem[] = [
		{
			id: "uv",
			name: "uv / uvx",
			detail: "Isolated Python tool runner for tom-audio",
			status: uv.found ? "ready" : "missing",
			...(uv.version !== undefined ? { version: uv.version } : {}),
			installCommand: "curl -LsSf https://astral.sh/uv/install.sh | sh",
		},
		{
			id: "yt-dlp",
			name: "yt-dlp",
			detail: "YouTube cover fetch",
			status: ytdlp.found ? "ready" : "optional",
			...(ytdlp.version !== undefined ? { version: ytdlp.version } : {}),
			installCommand: "uv tool install yt-dlp",
		},
		{
			id: "ffmpeg",
			name: "ffmpeg",
			detail: "Audio/video slicing & fretboard crops",
			status: ffmpeg.found ? "ready" : "optional",
			...(ffmpeg.version !== undefined ? { version: ffmpeg.version.split(" ").slice(0, 3).join(" ") } : {}),
			installCommand: "brew install ffmpeg",
		},
		{
			id: "separator",
			name: isAppleSilicon ? "mlx-audio-separator" : "audio-separator",
			detail: isAppleSilicon ? "BS-RoFormer-SW · Apple Silicon 6-stem" : "Cross-platform 6-stem separation",
			status: uv.found ? "optional" : "missing",
			installCommand: isAppleSilicon
				? "uvx --from mlx-audio-separator mlx-audio-separator --help"
				: "uvx --from audio-separator audio-separator --help",
		},
		{
			id: "allin1",
			name: "allin1",
			detail: "Form sections (intro, verse, chorus…)",
			status: uv.found ? "optional" : "missing",
			installCommand: ALLIN1_INSTALL_COMMAND,
		},
		{
			id: "beat-this",
			name: "beat_this",
			detail: "Beats, downbeats and tempo: the bar grid of a learned song",
			status: uv.found ? "optional" : "missing",
			installCommand: BEAT_THIS_INSTALL_COMMAND,
		},
		{
			id: "basic-pitch",
			name: "basic-pitch",
			detail: "Notes from a recording or stem, as a draft score",
			status: uv.found ? "optional" : "missing",
			installCommand: BASIC_PITCH_INSTALL_COMMAND,
		},
		{
			id: "digital-ear",
			name: "librosa + pyloudnorm",
			detail: "Measured-only Digital Ear mix diagnostics",
			status: uv.found ? "optional" : "missing",
			installCommand: "uvx --with librosa --with pyloudnorm python -c 'import librosa, pyloudnorm'",
		},
	];

	const readyCount = items.filter((item) => item.status === "ready").length;

	const recommendedCommand = uv.found
		? `uv tool install yt-dlp && ${ALLIN1_INSTALL_COMMAND}`
		: "curl -LsSf https://astral.sh/uv/install.sh | sh";

	return {
		checkedAt: new Date().toISOString(),
		readyCount,
		totalCount: items.length,
		recommendedCommand,
		items,
	};
}
