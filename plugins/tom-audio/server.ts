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
	type GatewayModelClient,
	getMediaCacheLayout,
	type HandPositionGroundingAdapter,
	type InstallToolOptions,
	installTool,
	type MediaCacheLayout,
	type PersistTranscriptionDraftOptions,
	type PersistTranscriptionDraftResult,
	type PlatformInfo,
	persistTranscriptionDraft,
	type RunTranscriptionPipelineOptions,
	type RunTranscriptionPipelineResult,
	runCoverMediaPipeline,
	runTranscriptionPipeline,
	type SymbolicGroundingAdapter,
	type ToolHealthReport,
	type ToolInstallResult,
	TranscriptionError,
} from "./src/index.ts";
import { deriveSourceKey } from "./src/pipeline/cache.ts";
import { runLearnStep } from "./src/pipeline/learn.ts";

export type TranscribeCoverOptions = Omit<RunTranscriptionPipelineOptions, "gatewayClient" | "gatewayAlias"> & {
	readonly gatewayClient?: GatewayModelClient;
	readonly gatewayAlias?: string;
};

export interface TomAudioServerHarness {
	readonly checkHealth: (options?: CheckToolHealthOptions) => Promise<ToolHealthReport>;
	readonly installTool: (toolId: string, options?: InstallToolOptions) => Promise<ToolInstallResult>;
	readonly runCoverPipeline: (
		options: Omit<CoverMediaPipelineOptions, "cacheDir"> & { readonly cacheDir?: string },
	) => Promise<CoverMediaPipelineResult>;
	readonly analyzeMix: (options: AnalyzeMixOptions) => Promise<DigitalEarAnalysisResult>;
	readonly transcribeCover: (options: TranscribeCoverOptions) => Promise<RunTranscriptionPipelineResult>;
	readonly persistTranscriptionDraft: (
		options: PersistTranscriptionDraftOptions,
	) => Promise<PersistTranscriptionDraftResult>;
	readonly getCacheLayout: (sourceKey: string, cacheDir?: string) => MediaCacheLayout;
}

export interface TomAudioServerHarnessConfig {
	readonly defaultCacheDir: string;
	readonly runner?: CommandRunner;
	readonly platformInfo?: PlatformInfo;
	readonly defaultGatewayClient?: GatewayModelClient;
	readonly defaultGatewayAlias?: string;
	readonly symbolicAdapter?: SymbolicGroundingAdapter | null;
	readonly handPositionAdapter?: HandPositionGroundingAdapter | null;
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
		transcribeCover: async (options) => {
			const gatewayClient = options.gatewayClient ?? config.defaultGatewayClient;

			if (gatewayClient === undefined) {
				throw new TranscriptionError(
					"transcribeCover requires a gatewayClient (either in options or defaultGatewayClient in harness config).",
				);
			}

			return await runTranscriptionPipeline({
				...(config.symbolicAdapter !== undefined ? { symbolicAdapter: config.symbolicAdapter } : {}),
				...(config.handPositionAdapter !== undefined ? { handPositionAdapter: config.handPositionAdapter } : {}),
				...(config.defaultGatewayAlias !== undefined ? { gatewayAlias: config.defaultGatewayAlias } : {}),
				...options,
				gatewayClient,
			});
		},
		persistTranscriptionDraft: async (options) => await persistTranscriptionDraft(options),
		getCacheLayout: (sourceKey, cacheDir) => getMediaCacheLayout(cacheDir ?? config.defaultCacheDir, sourceKey),
	};
}

export {
	analyzeMix,
	checkToolHealth,
	getMediaCacheLayout,
	installTool,
	persistTranscriptionDraft,
	runCoverMediaPipeline,
	runTranscriptionPipeline,
};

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
