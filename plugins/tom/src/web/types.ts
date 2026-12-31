import type {
	ObsidianImportSummary,
	ObsidianPreviewSummary,
	StudioSnapshot,
	ToolHealthReport,
} from "../../contract.ts";
import type { TomConfig } from "../config/index.ts";
import type { InstrumentFamily, MixReport, ReferencePurpose, SongState } from "../domain/index.ts";
import type { StageKind } from "../stages/index.ts";
import type { TomViewId } from "./route.ts";

export interface StudioActions {
	readonly navigate: (view: TomViewId) => void;
	readonly openStage?: (stage?: StageKind, songId?: string | null) => void;
	readonly saveConfig: (config: TomConfig) => Promise<StudioSnapshot>;
	readonly saveInstrument: (input: {
		readonly id?: string;
		readonly name: string;
		readonly family: InstrumentFamily;
		readonly tuning?: string;
	}) => Promise<StudioSnapshot>;
	readonly createSong: (input: {
		readonly title: string;
		readonly artist: string;
		readonly instrumentId?: string;
		readonly genreId?: string;
		readonly state: SongState;
		readonly key: string;
		readonly bpmCurrent?: number;
		readonly bpmTarget?: number;
		readonly sourceUrl?: string;
		readonly notes?: string;
	}) => Promise<StudioSnapshot>;
	readonly createReference: (input: {
		readonly title: string;
		readonly artist: string;
		readonly purpose: ReferencePurpose;
		readonly genreId?: string;
		readonly sourceUrl?: string;
		readonly notes?: string;
	}) => Promise<StudioSnapshot>;
	readonly createComposition: (input: {
		readonly title: string;
		readonly intention: string;
		readonly instrumentIds: readonly string[];
		readonly key: string;
		readonly meter: string;
		readonly bpm: number;
		readonly lyrics: string;
		readonly chordNotes?: string;
	}) => Promise<StudioSnapshot>;
	readonly saveCompositionVersion: (input: {
		readonly compositionId: string;
		readonly lyrics: string;
		readonly chordNotes?: string;
		readonly melodyNotes?: string;
		readonly notes?: string;
	}) => Promise<StudioSnapshot>;
	readonly addCompositionTake: (input: {
		readonly compositionId: string;
		readonly fileName: string;
		readonly durationSec?: number;
		readonly notes?: string;
	}) => Promise<StudioSnapshot>;
	readonly addStudyQuestion: (input: {
		readonly compositionId: string;
		readonly question: string;
	}) => Promise<StudioSnapshot>;
	readonly toggleStudyQuestion: (input: {
		readonly compositionId: string;
		readonly questionId: string;
	}) => Promise<StudioSnapshot>;
	readonly saveMixReport: (report: MixReport) => Promise<StudioSnapshot>;
	readonly analyzeMixBounce: (input: {
		readonly bouncePath: string;
		readonly referencePath?: string;
		readonly notes?: string;
	}) => Promise<StudioSnapshot>;
	readonly linkMixStudy: (input: { readonly reportId: string; readonly studyId: string }) => Promise<StudioSnapshot>;
	readonly scanObsidian: (vaultDir: string) => Promise<ObsidianPreviewSummary>;
	readonly importObsidian: (vaultDir: string) => Promise<ObsidianImportSummary>;
	readonly runHealthCheck: () => Promise<ToolHealthReport>;
}
