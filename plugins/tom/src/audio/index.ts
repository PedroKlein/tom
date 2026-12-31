export { LoopController, type LoopControllerOptions, type PracticeLoop } from "./loop.ts";
export {
	type SpeedRampConfig,
	SpeedRampController,
	type SpeedRampPassResult,
	type SpeedRampState,
} from "./speed-ramp.ts";
export {
	StemMixer,
	type StemMixerListener,
	type StemMixerOptions,
	type StemMixerSnapshot,
} from "./stem-mixer.ts";
export {
	canUseAudioWorklet,
	clampPlaybackRate,
	clampStemGain,
	clampTransposeSemitones,
	createTimeStretchEngine,
	FallbackTimeStretchEngine,
	SignalsmithStretchEngine,
} from "./stretch.ts";
export {
	type AudioLoopBounds,
	CANONICAL_STEMS,
	DEFAULT_PLAYBACK_RATE,
	type ExternalMediaHandler,
	MAX_PLAYBACK_RATE,
	MAX_TRANSPOSE_SEMITONES,
	MIN_PLAYBACK_RATE,
	MIN_TRANSPOSE_SEMITONES,
	type StemId,
	type StemState,
	type TimeStretchBackend,
	type TimeStretchEngine,
	type TimeStretchParams,
	type VocalPreset,
} from "./types.ts";
