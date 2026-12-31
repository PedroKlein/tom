import { defineFacet } from "@earendil-works/pi-roam/v1";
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

export default defineFacet(() => {
	// Phase 3: uv/uvx tool health-check and local cacheDir media pipeline runtime.
});
