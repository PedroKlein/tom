import { access } from "node:fs/promises";
import { allow, constant, defineFacet, deny, forbidden } from "@earendil-works/pi-roam/v1";
import { TomAudioCovers } from "./contract.ts";
import {
	type AnalyzeMixOptions,
	analyzeMix,
	type CheckToolHealthOptions,
	type CommandRunner,
	type CoverMediaPipelineOptions,
	type CoverMediaPipelineResult,
	checkToolHealth,
	type DigitalEarAnalysisResult,
	getMediaCacheLayout,
	type InstallToolOptions,
	installTool,
	type MediaCacheLayout,
	type PlatformInfo,
	runCoverMediaPipeline,
	type ToolHealthReport,
	type ToolInstallResult,
} from "./src/index.ts";
import { deriveSourceKey } from "./src/pipeline/cache.ts";
import { extractFrames } from "./src/pipeline/frames.ts";
import { runLearnStep, runTranscription } from "./src/pipeline/learn.ts";
import { execCommandRunner } from "./src/runner.ts";
import { alignScoreToRecording } from "./src/transcription/align.ts";

export interface TomAudioServerHarness {
	readonly checkHealth: (options?: CheckToolHealthOptions) => Promise<ToolHealthReport>;
	readonly installTool: (toolId: string, options?: InstallToolOptions) => Promise<ToolInstallResult>;
	readonly runCoverPipeline: (
		options: Omit<CoverMediaPipelineOptions, "cacheDir"> & { readonly cacheDir?: string },
	) => Promise<CoverMediaPipelineResult>;
	readonly analyzeMix: (options: AnalyzeMixOptions) => Promise<DigitalEarAnalysisResult>;
	readonly getCacheLayout: (sourceKey: string, cacheDir?: string) => MediaCacheLayout;
}

export interface TomAudioServerHarnessConfig {
	readonly defaultCacheDir: string;
	readonly runner?: CommandRunner;
	readonly platformInfo?: PlatformInfo;
}

export function createTomAudioServerHarness(config: TomAudioServerHarnessConfig): TomAudioServerHarness {
	return {
		checkHealth: async (options = {}) =>
			await checkToolHealth({
				runner: config.runner,
				platformInfo: config.platformInfo,
				...options,
			}),
		installTool: async (toolId, options = {}) =>
			await installTool(toolId, {
				runner: config.runner,
				platformInfo: config.platformInfo,
				...options,
			}),
		runCoverPipeline: async (options) =>
			await runCoverMediaPipeline({
				runner: config.runner,
				platformInfo: config.platformInfo,
				...options,
				cacheDir: options.cacheDir ?? config.defaultCacheDir,
			}),
		analyzeMix: async (options) =>
			await analyzeMix({
				runner: config.runner,
				...options,
			}),
		getCacheLayout: (sourceKey, cacheDir) => getMediaCacheLayout(cacheDir ?? config.defaultCacheDir, sourceKey),
	};
}

export { analyzeMix, checkToolHealth, getMediaCacheLayout, installTool, runCoverMediaPipeline };

export default defineFacet((host) => {
	const running = new Map<string, AbortController>();

	host.serve(
		TomAudioCovers,
		() => ({
			layout: async ({ cacheDir, sourceUrl, sourceKey }) => {
				const layout = getMediaCacheLayout(cacheDir, sourceKey ?? deriveSourceKey(sourceUrl ?? ""));

				const exists = await access(layout.sourceDir).then(
					() => true,
					() => false,
				);

				return { sourceKey: layout.sourceKey, sourceDir: layout.sourceDir, exists };
			},
			run: async ({ job, ...input }) => {
				if (running.has(job)) {
					throw forbidden(`Tom Audio: job ${job} is already running a step`);
				}

				const abort = new AbortController();
				running.set(job, abort);

				try {
					return await runLearnStep(input, abort.signal);
				} finally {
					running.delete(job);
				}
			},
			transcribe: async ({ job, ...input }) => {
				if (running.has(job)) {
					throw forbidden(`Tom Audio: job ${job} is already running`);
				}

				const abort = new AbortController();
				running.set(job, abort);

				try {
					return await runTranscription(input, abort.signal);
				} finally {
					running.delete(job);
				}
			},
			frames: async (input) => ({ frames: await extractFrames(input, execCommandRunner) }),
			align: async ({ job, ...input }) => {
				if (running.has(job)) {
					throw forbidden(`Tom Audio: job ${job} is already running`);
				}

				const abort = new AbortController();
				running.set(job, abort);

				try {
					const alignment = await alignScoreToRecording(input, async (spec) =>
						execCommandRunner({ ...spec, signal: abort.signal }),
					);

					return {
						ok: true as const,
						engine: alignment.engine,
						quarterTimes: [...alignment.quarterTimes],
						onsetErrorMs: { ...alignment.onsetErrorMs },
					};
				} catch (error) {
					return {
						ok: false as const,
						message: (error instanceof Error ? error.message : String(error)).slice(-4000),
					};
				} finally {
					running.delete(job);
				}
			},
			cancel: async ({ job }) => {
				running.get(job)?.abort();

				return Promise.resolve(null);
			},
		}),
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "server" ? allow({}) : deny("Tom Audio's cover pipeline is started by Tom's server."),
				),
		},
	);
});
