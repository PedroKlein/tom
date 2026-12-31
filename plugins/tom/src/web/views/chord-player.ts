export interface PlayableChordStep {
	readonly midiNotes: readonly number[];
	readonly durationMs: number;
}

function midiToFrequency(midi: number): number {
	return 440 * 2 ** ((midi - 69) / 12);
}

export function playChordSequence(
	steps: readonly PlayableChordStep[],
	options?: {
		readonly onStep?: (index: number) => void;
		readonly onDone?: () => void;
	},
): () => void {
	let cancelled = false;
	const timers: ReturnType<typeof setTimeout>[] = [];

	const AudioCtor =
		typeof window !== "undefined" && typeof window.AudioContext === "function" ? window.AudioContext : undefined;

	let ctx: AudioContext | null = null;

	if (AudioCtor !== undefined) {
		try {
			ctx = new AudioCtor();
		} catch {
			ctx = null;
		}
	}

	let offsetMs = 0;

	for (let i = 0; i < steps.length; i += 1) {
		const step = steps[i];

		if (step === undefined) {
			continue;
		}

		const startAtMs = offsetMs;
		const stepIndex = i;

		timers.push(
			setTimeout(() => {
				if (cancelled) {
					return;
				}

				options?.onStep?.(stepIndex);

				if (ctx !== null) {
					try {
						const now = ctx.currentTime;
						const durSec = Math.max(0.18, step.durationMs / 1000);
						const gainPerNote = 0.14 / Math.max(1, step.midiNotes.length);

						for (const midi of step.midiNotes) {
							const osc = ctx.createOscillator();
							const gain = ctx.createGain();
							osc.type = "triangle";
							osc.frequency.setValueAtTime(midiToFrequency(midi), now);

							gain.gain.setValueAtTime(0.001, now);
							gain.gain.exponentialRampToValueAtTime(gainPerNote, now + 0.02);
							gain.gain.exponentialRampToValueAtTime(0.0008, now + durSec);

							osc.connect(gain);
							gain.connect(ctx.destination);
							osc.start(now);
							osc.stop(now + durSec + 0.03);
						}
					} catch {
						// Ignore Web Audio errors in headless or autoplay-blocked browsers.
					}
				}
			}, startAtMs),
		);

		offsetMs += step.durationMs;
	}

	timers.push(
		setTimeout(() => {
			if (cancelled) {
				return;
			}

			options?.onDone?.();

			if (ctx !== null) {
				void ctx.close().catch(() => undefined);
			}
		}, offsetMs + 80),
	);

	return () => {
		cancelled = true;

		for (const timer of timers) {
			clearTimeout(timer);
		}

		if (ctx !== null) {
			void ctx.close().catch(() => undefined);
		}
	};
}
