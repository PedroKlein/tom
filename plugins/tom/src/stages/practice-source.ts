import type { StemId } from "../audio/index.ts";
import type {
	FormHarmonicAnalysis,
	PitchRange,
	ScoreFormat,
	ScoreSyncPoint,
	SongFocusClip,
	SongSection,
} from "../domain/index.ts";
import type { GuitarVideoCallout } from "./guitar.ts";
import type { PianoWaitStep } from "./piano.ts";
import type { VocalLyricLine, VocalMelodyTarget } from "./vocal.ts";

export type StageKind = "guitar" | "piano" | "vocal";

export interface PracticeSource {
	readonly studyId?: string;
	readonly revision?: string;
	readonly songId?: string;
	readonly topicId?: string;
	readonly instrumentId?: string;
	readonly title: string;
	readonly sourcePath: string;
	readonly format?: ScoreFormat;
	readonly scoreSource?: string;
	readonly scoreDraft?: boolean;
	readonly bpm?: number;
	readonly key?: string;
	readonly durationSec?: number;
	readonly artist?: string;
	readonly tuning?: string;
	readonly capo?: number;
	readonly focusClips?: readonly SongFocusClip[];
	readonly sections?: readonly SongSection[];
	readonly analysis?: FormHarmonicAnalysis;
	readonly syncPoints?: readonly ScoreSyncPoint[];
	readonly barChords?: Readonly<Record<number, string>>;
	readonly callouts?: readonly GuitarVideoCallout[];
	readonly romanNumeralsByBar?: Readonly<Record<number, readonly string[]>>;
	readonly voiceLeadingHint?: string;
	readonly waitSteps?: readonly PianoWaitStep[];
	readonly lyricLines?: readonly VocalLyricLine[];
	readonly melodyTargets?: readonly VocalMelodyTarget[];
	readonly comfortRange?: PitchRange;
	readonly videoUrl?: string;
	readonly audioUrl?: string;
	readonly stemUrls?: Readonly<Partial<Record<StemId, string>>>;
}
