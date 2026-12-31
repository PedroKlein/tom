import { defineFacet } from "@earendil-works/pi-roam/v1";
import {
	type AnalyzeMixOptions,
	type AnalyzeStructureOptions,
	analyzeMix,
	analyzeStructure,
	type CheckToolHealthOptions,
	type CommandRunner,
	type CoverMediaPipelineOptions,
	type CoverMediaPipelineResult,
	checkToolHealth,
	type DigitalEarAnalysisResult,
	type FetchMediaOptions,
	type FetchMediaResult,
	fetchMedia,
	type GatewayModelClient,
	type HandPositionGroundingAdapter,
	type InstallToolOptions,
	installTool,
	type PersistTranscriptionDraftOptions,
	type PersistTranscriptionDraftResult,
	type PlatformInfo,
	persistTranscriptionDraft,
	type RunTranscriptionPipelineOptions,
	type RunTranscriptionPipelineResult,
	runCoverMediaPipeline,
	runTranscriptionPipeline,
	type SeparateStemsOptions,
	type SeparateStemsResult,
	type SliceMediaOptions,
	type SliceMediaResult,
	type StructureAnalysisResult,
	type SymbolicGroundingAdapter,
	separateStems,
	sliceMedia,
	type ToolHealthReport,
	type ToolInstallResult,
	TranscriptionError,
} from "./src/index.ts";

export type WorkerTranscribeCoverOptions = Omit<RunTranscriptionPipelineOptions, "gatewayClient" | "gatewayAlias"> & {
	readonly gatewayClient?: GatewayModelClient;
	readonly gatewayAlias?: string;
};

export interface TomAudioWorkerTools {
	readonly checkHealth: (options?: CheckToolHealthOptions) => Promise<ToolHealthReport>;
	readonly installTool: (toolId: string, options?: InstallToolOptions) => Promise<ToolInstallResult>;
	readonly fetchMedia: (options: FetchMediaOptions) => Promise<FetchMediaResult>;
	readonly analyzeStructure: (options: AnalyzeStructureOptions) => Promise<StructureAnalysisResult>;
	readonly separateStems: (options: SeparateStemsOptions) => Promise<SeparateStemsResult>;
	readonly sliceMedia: (options: SliceMediaOptions) => Promise<SliceMediaResult>;
	readonly runCoverPipeline: (options: CoverMediaPipelineOptions) => Promise<CoverMediaPipelineResult>;
	readonly analyzeMix: (options: AnalyzeMixOptions) => Promise<DigitalEarAnalysisResult>;
	readonly transcribeCover: (options: WorkerTranscribeCoverOptions) => Promise<RunTranscriptionPipelineResult>;
	readonly persistTranscriptionDraft: (
		options: PersistTranscriptionDraftOptions,
	) => Promise<PersistTranscriptionDraftResult>;
}

export interface TomAudioWorkerConfig {
	readonly runner?: CommandRunner;
	readonly platformInfo?: PlatformInfo;
	readonly defaultGatewayClient?: GatewayModelClient;
	readonly defaultGatewayAlias?: string;
	readonly symbolicAdapter?: SymbolicGroundingAdapter | null;
	readonly handPositionAdapter?: HandPositionGroundingAdapter | null;
}

export function createTomAudioWorkerTools(config: TomAudioWorkerConfig = {}): TomAudioWorkerTools {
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
		fetchMedia: async (options) =>
			await fetchMedia({
				runner: config.runner,
				...options,
			}),
		analyzeStructure: async (options) =>
			await analyzeStructure({
				runner: config.runner,
				...options,
			}),
		separateStems: async (options) =>
			await separateStems({
				runner: config.runner,
				platformInfo: config.platformInfo,
				...options,
			}),
		sliceMedia: async (options) =>
			await sliceMedia({
				runner: config.runner,
				...options,
			}),
		runCoverPipeline: async (options) =>
			await runCoverMediaPipeline({
				runner: config.runner,
				platformInfo: config.platformInfo,
				...options,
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
					"transcribeCover requires a gatewayClient (either in options or defaultGatewayClient in worker config).",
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
	};
}

export default defineFacet(() => {
	// Phase 3: agent tool bindings for uv/uvx health checks and local cacheDir media pipeline.
});
