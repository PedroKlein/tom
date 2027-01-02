import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	type CommandResult,
	type CommandRunner,
	type CommandSpec,
	checkToolHealth,
	getToolRegistry,
	installTool,
	type PlatformInfo,
	resolveStemSeparatorRecommendation,
	ToolInstallError,
} from "../src/index.ts";

const APPLE_SILICON: PlatformInfo = { platform: "darwin", arch: "arm64" };
const LINUX_X64: PlatformInfo = { platform: "linux", arch: "x64" };

function notFoundResult(command: string): CommandResult {
	return {
		exitCode: 127,
		stdout: "",
		stderr: `spawn ${command} ENOENT`,
		notFound: true,
	};
}

function createMockRunner(handler: (spec: CommandSpec) => CommandResult | undefined): {
	readonly runner: CommandRunner;
	readonly calls: CommandSpec[];
} {
	const calls: CommandSpec[] = [];

	const runner: CommandRunner = async (spec) => {
		calls.push(spec);

		return await Promise.resolve(handler(spec) ?? notFoundResult(spec.command));
	};

	return { runner, calls };
}

describe("tom-audio tool health check & guided installer", () => {
	it("checks basic-pitch offline in its pinned uv environment and names the command that installs it", async () => {
		const { runner, calls } = createMockRunner((spec) => {
			if (spec.command === "uv" && spec.args[0] === "--version") {
				return { exitCode: 0, stdout: "uv 0.14.0\n", stderr: "" };
			}

			if (spec.command === "uvx") {
				return { exitCode: 0, stdout: "uvx 0.14.0\n", stderr: "" };
			}

			if (spec.command === "uv" && spec.args[0] === "run") {
				return {
					exitCode: 1,
					stdout: "",
					stderr:
						"error: Failed to fetch: `https://pypi.org/simple/basic-pitch/`\n  Network connectivity is disabled",
				};
			}

			return undefined;
		});

		const report = await checkToolHealth({ runner, platformInfo: APPLE_SILICON, toolIds: ["basic-pitch"] });
		const entry = report.tools[0];
		const check = calls.find((call) => call.command === "uv" && call.args[0] === "run");

		assert.equal(entry?.id, "basic-pitch");
		assert.equal(entry.status, "optional-missing");

		assert.deepEqual(check?.args.slice(0, 11), [
			"run",
			"--offline",
			"--no-project",
			"--python",
			"3.11",
			"--with",
			"basic-pitch==0.4.0",
			"--with",
			"setuptools<81",
			"--with",
			"scikit-learn==1.5.1",
		]);

		assert.equal(
			entry.installCommand.display,
			'uv run --no-project --python 3.11 --with basic-pitch==0.4.0 --with "setuptools<81" --with scikit-learn==1.5.1 python -c "import basic_pitch"',
		);

		assert.deepEqual(entry.installCommand.args.slice(0, 2), ["run", "--no-project"]);
		assert.match(entry.detail ?? "", /Failed to fetch.*Install with "uv run --no-project/u);
	});

	it("selects mlx-audio-separator on Apple Silicon and audio-separator/demucs fallback on Linux x64", () => {
		const macRec = resolveStemSeparatorRecommendation(APPLE_SILICON);
		assert.equal(macRec.backend, "mlx-audio-separator");
		assert.deepEqual(macRec.models, ["BS-RoFormer-SW", "HTDemucs_6s"]);
		assert.deepEqual(macRec.fallbackBackends, ["audio-separator", "demucs"]);

		const linuxRec = resolveStemSeparatorRecommendation(LINUX_X64);
		assert.equal(linuxRec.backend, "audio-separator");
		assert.deepEqual(linuxRec.models, ["htdemucs_6s"]);
		assert.deepEqual(linuxRec.fallbackBackends, ["demucs"]);

		const macRegistry = getToolRegistry(APPLE_SILICON);
		const macStem = macRegistry.find((item) => item.id === "stem-separator");
		assert.equal(macStem?.installCommand.display, "uv tool install mlx-audio-separator");

		const linuxRegistry = getToolRegistry(LINUX_X64);
		const linuxStem = linuxRegistry.find((item) => item.id === "stem-separator");
		assert.equal(linuxStem?.installCommand.display, "uv tool install audio-separator");
	});

	it("reports all tools installed and ready=true when every binary and uv cache is present", async () => {
		const { runner } = createMockRunner((spec) => {
			if (spec.command === "which") {
				const target = spec.args[0] ?? "";

				return { exitCode: 0, stdout: `/opt/homebrew/bin/${target}\n`, stderr: "" };
			}

			if (spec.command === "uv" && spec.args[0] === "--version") {
				return { exitCode: 0, stdout: "uv 0.6.12\n", stderr: "" };
			}

			if (spec.command === "uvx" && spec.args[0] === "--version") {
				return { exitCode: 0, stdout: "uvx 0.6.12\n", stderr: "" };
			}

			if (spec.command === "ffmpeg" || spec.command === "ffprobe") {
				return { exitCode: 0, stdout: `${spec.command} version 7.1\n`, stderr: "" };
			}

			if (spec.command === "yt-dlp") {
				return { exitCode: 0, stdout: "2025.03.26\n", stderr: "" };
			}

			if (spec.command === "mlx-audio-separator") {
				return { exitCode: 0, stdout: "mlx-audio-separator 0.3.0\n", stderr: "" };
			}

			if (spec.command === "allin1") {
				return spec.args[0] === "--help"
					? { exitCode: 0, stdout: "usage: allin1 [-h] [-o OUT_DIR] paths [paths ...]\n", stderr: "" }
					: { exitCode: 2, stdout: "", stderr: "allin1: error: the following arguments are required: paths\n" };
			}

			if (spec.command === "uv" && spec.args[0] === "run" && spec.args[1] === "--offline") {
				if (spec.args.includes("beat-this==1.1.0")) {
					return { exitCode: 0, stdout: "beat_this 1.1.0\n", stderr: "" };
				}

				return spec.args.includes("basic-pitch==0.4.0")
					? { exitCode: 0, stdout: "basic-pitch 0.4.0\n", stderr: "" }
					: { exitCode: 0, stdout: "librosa 0.11.0, pyloudnorm 0.1.1\n", stderr: "" };
			}

			return undefined;
		});

		const report = await checkToolHealth({
			runner,
			platformInfo: APPLE_SILICON,
			now: () => new Date("2026-04-01T12:00:00.000Z"),
		});

		assert.equal(report.ready, true);
		assert.equal(report.appleSilicon, true);
		assert.equal(report.checkedAt, "2026-04-01T12:00:00.000Z");
		assert.equal(report.tools.length, 8);

		for (const tool of report.tools) {
			assert.equal(tool.status, "installed", `expected ${tool.id} to be installed`);
		}

		const stemEntry = report.tools.find((item) => item.id === "stem-separator");
		assert.ok(stemEntry !== undefined);
		assert.equal(stemEntry.backend, "mlx-audio-separator");
		assert.equal(stemEntry.path, "/opt/homebrew/bin/mlx-audio-separator");

		const digitalEar = report.tools.find((item) => item.id === "digital-ear");
		assert.ok(digitalEar !== undefined);
		assert.equal(digitalEar.version, "librosa 0.11.0, pyloudnorm 0.1.1");
		assert.equal(report.tools.find((item) => item.id === "basic-pitch")?.version, "basic-pitch 0.4.0");
		assert.equal(report.tools.find((item) => item.id === "beat-this")?.version, "beat_this 1.1.0");
	});

	it("reports ready=false when uv is missing and marks optional tools optional-missing without calling uv run", async () => {
		const { runner, calls } = createMockRunner((spec) => {
			if (spec.command === "ffmpeg" || spec.command === "ffprobe") {
				return { exitCode: 0, stdout: `${spec.command} version 7.1\n`, stderr: "" };
			}

			if (spec.command === "which" && spec.args[0] === "ffmpeg") {
				return { exitCode: 0, stdout: "/usr/bin/ffmpeg\n", stderr: "" };
			}

			return undefined;
		});

		const report = await checkToolHealth({
			runner,
			platformInfo: LINUX_X64,
		});

		assert.equal(report.ready, false);
		assert.equal(report.appleSilicon, false);

		const byId = new Map(report.tools.map((item) => [item.id, item]));
		assert.equal(byId.get("uv")?.status, "missing");
		assert.equal(byId.get("ffmpeg")?.status, "installed");
		assert.equal(byId.get("yt-dlp")?.status, "optional-missing");
		assert.equal(byId.get("stem-separator")?.status, "optional-missing");
		assert.equal(byId.get("allin1")?.status, "optional-missing");
		assert.equal(byId.get("digital-ear")?.status, "optional-missing");
		assert.equal(byId.get("basic-pitch")?.status, "optional-missing");

		const uvRunCalls = calls.filter((c) => c.command === "uv" && c.args[0] === "run");
		assert.equal(uvRunCalls.length, 0);
	});

	it("reports error when uv is installed without uvx or ffmpeg without ffprobe", async () => {
		const { runner } = createMockRunner((spec) => {
			if (spec.command === "uv") {
				return { exitCode: 0, stdout: "uv 0.6.12\n", stderr: "" };
			}

			if (spec.command === "ffmpeg") {
				return { exitCode: 0, stdout: "ffmpeg version 7.1\n", stderr: "" };
			}

			return undefined;
		});

		const report = await checkToolHealth({
			runner,
			platformInfo: APPLE_SILICON,
			toolIds: ["uv", "ffmpeg"],
		});

		assert.equal(report.ready, false);
		const uvTool = report.tools[0];
		const ffmpegTool = report.tools[1];
		assert.ok(uvTool !== undefined);
		assert.ok(ffmpegTool !== undefined);
		assert.equal(uvTool.status, "error");
		assert.match(uvTool.detail ?? "", /uvx/);
		assert.equal(ffmpegTool.status, "error");
		assert.match(ffmpegTool.detail ?? "", /ffprobe/);
	});

	it("detects fallback stem-separator on Apple Silicon while keeping MLX recommendation", async () => {
		const { runner } = createMockRunner((spec) => {
			if (spec.command === "uv" || spec.command === "uvx") {
				return { exitCode: 0, stdout: "uv 0.6.12\n", stderr: "" };
			}

			if (spec.command === "demucs") {
				return { exitCode: 0, stdout: "demucs 4.0.1\n", stderr: "" };
			}

			return undefined;
		});

		const report = await checkToolHealth({
			runner,
			platformInfo: APPLE_SILICON,
			toolIds: ["stem-separator"],
		});

		const stem = report.tools[0];
		assert.ok(stem !== undefined);
		assert.equal(stem.status, "installed");
		assert.equal(stem.backend, "demucs");
		assert.equal(stem.recommendedBackend, "mlx-audio-separator");
		assert.match(stem.detail ?? "", /fallback "demucs"/);
	});

	it("enforces strict allowlist on installTool and refuses unknown or injected tool IDs", async () => {
		const { runner, calls } = createMockRunner(() => ({ exitCode: 0, stdout: "", stderr: "" }));

		await assert.rejects(
			async () => await installTool("yt-dlp; rm -rf /", { runner, platformInfo: APPLE_SILICON }),
			ToolInstallError,
		);

		await assert.rejects(
			async () => await installTool("unknown-tool", { runner, platformInfo: APPLE_SILICON }),
			ToolInstallError,
		);

		assert.equal(calls.length, 0);
	});

	it("runs allowlisted uv tool install commands and blocks uv-dependent installs when uv is absent", async () => {
		const missingUv = createMockRunner(() => undefined);

		await assert.rejects(
			async () =>
				await installTool("stem-separator", {
					runner: missingUv.runner,
					platformInfo: APPLE_SILICON,
				}),
			ToolInstallError,
		);

		const presentUv = createMockRunner((spec) => {
			if (spec.command === "uv" && spec.args[0] === "--version") {
				return { exitCode: 0, stdout: "uv 0.6.12\n", stderr: "" };
			}

			if (spec.command === "uv" && spec.args[0] === "tool") {
				return { exitCode: 0, stdout: "Installed mlx-audio-separator\n", stderr: "" };
			}

			return undefined;
		});

		const result = await installTool("stem-separator", {
			runner: presentUv.runner,
			platformInfo: APPLE_SILICON,
		});

		assert.equal(result.ok, true);
		assert.equal(result.command, "uv");
		assert.deepEqual(result.args, ["tool", "install", "mlx-audio-separator"]);
	});

	it("reports allin1 as an error when its imports fail, naming the missing module", async () => {
		const { runner, calls } = createMockRunner((spec) => {
			if (spec.command === "uv" && spec.args[0] === "--version") {
				return { exitCode: 0, stdout: "uv 0.6.12\n", stderr: "" };
			}

			if (spec.command === "allin1") {
				return {
					exitCode: 1,
					stdout: "",
					stderr: [
						"Traceback (most recent call last):",
						'  File "~/.local/bin/allin1", line 4, in <module>',
						"    from allin1.cli import main",
						"ModuleNotFoundError: No module named 'madmom'",
						"",
					].join("\n"),
				};
			}

			return undefined;
		});

		const report = await checkToolHealth({ runner, platformInfo: APPLE_SILICON, toolIds: ["allin1"] });
		const allin1 = report.tools.find((item) => item.id === "allin1");

		assert.ok(allin1 !== undefined);
		assert.equal(allin1.status, "error");
		assert.equal(allin1.detail, "ModuleNotFoundError: No module named 'madmom'");

		assert.deepEqual(
			calls.filter((spec) => spec.command === "allin1").map((spec) => spec.args),
			[["--help"]],
		);
	});

	it("installs allin1 with madmom from git, natten 0.17 built against torch 2.7, and the clang flag", async () => {
		const { runner, calls } = createMockRunner((spec) => {
			if (spec.command === "uv" && spec.args[0] === "--version") {
				return { exitCode: 0, stdout: "uv 0.6.12\n", stderr: "" };
			}

			if (spec.command === "uv" && spec.args[0] === "tool") {
				return { exitCode: 0, stdout: "Installed 3 executables: allin1\n", stderr: "" };
			}

			return undefined;
		});

		const result = await installTool("allin1", { runner, platformInfo: APPLE_SILICON });

		const expectedArgs = [
			"tool",
			"install",
			"allin1",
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
		];

		assert.equal(result.ok, true);
		assert.deepEqual(result.args, expectedArgs);
		assert.equal(result.display, `CXXFLAGS=-Wno-invalid-specialization uv ${expectedArgs.join(" ")}`);

		const installCall = calls.find((spec) => spec.command === "uv" && spec.args[0] === "tool");
		assert.deepEqual(installCall?.env, { CXXFLAGS: "-Wno-invalid-specialization" });
	});
});
