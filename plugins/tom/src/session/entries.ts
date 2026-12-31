import type { JsonValue } from "@earendil-works/pi-roam/v1";
import { tomPlugin } from "../../plugin.ts";
import type { ChordProgressionCardData, LearnHarnessCheckCardData, MixDiagnosticCardData } from "./types.ts";

export const COVER_PIPELINE_TOOL_NAME = "tom_cover_pipeline";
export const CHORD_CARD_TOOL_NAME = "tom_show_chord_card";
export const LEARNHARNESS_CHECK_TOOL_NAME = "tom_show_learnharness_check";
export const MIX_DIAGNOSTIC_TOOL_NAME = "tom_show_mix_diagnostic";

export type ChordProgressionEntryData = ChordProgressionCardData & Record<string, JsonValue>;
export type LearnHarnessCheckEntryData = LearnHarnessCheckCardData & Record<string, JsonValue>;
export type MixDiagnosticEntryData = MixDiagnosticCardData & Record<string, JsonValue>;

export const ChordProgressionEntry = tomPlugin.entry<ChordProgressionEntryData>("chord-progression-card");
export const LearnHarnessCheckEntry = tomPlugin.entry<LearnHarnessCheckEntryData>("learnharness-check-card");
export const MixDiagnosticEntry = tomPlugin.entry<MixDiagnosticEntryData>("mix-diagnostic-card");
