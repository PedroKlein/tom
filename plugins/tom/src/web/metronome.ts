import { useCallback, useEffect, useRef, useState } from "react";

const MIN_BPM = 40;
const MAX_BPM = 240;

export interface MetronomeControls {
	readonly bpm: number;
	readonly playing: boolean;
	readonly beat: number;
	readonly setBpm: (next: number) => void;
	readonly toggle: () => void;
	readonly tap: () => void;
}

function clampBpm(value: number): number {
	return Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(value)));
}

function playClick(ctx: AudioContext | null, accented: boolean): void {
	if (ctx === null) {
		return;
	}

	try {
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		const now = ctx.currentTime;

		osc.type = "triangle";
		osc.frequency.setValueAtTime(accented ? 1040 : 740, now);
		gain.gain.setValueAtTime(accented ? 0.22 : 0.14, now);
		gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

		osc.connect(gain);
		gain.connect(ctx.destination);
		osc.start(now);
		osc.stop(now + 0.05);
	} catch {
		// Headless environments may block Web Audio; metronome state still runs cleanly.
	}
}

export function useMetronome(initialBpm = 92): MetronomeControls {
	const [bpm, setBpmState] = useState<number>(clampBpm(initialBpm));
	const [playing, setPlaying] = useState<boolean>(false);
	const [beat, setBeat] = useState<number>(0);

	const audioCtxRef = useRef<AudioContext | null>(null);
	const tapsRef = useRef<number[]>([]);

	const setBpm = useCallback((next: number) => {
		setBpmState(clampBpm(next));
	}, []);

	const toggle = useCallback(() => {
		setPlaying((prev) => {
			if (!prev && audioCtxRef.current === null && typeof AudioContext !== "undefined") {
				try {
					audioCtxRef.current = new AudioContext();
				} catch {
					audioCtxRef.current = null;
				}
			}

			return !prev;
		});
	}, []);

	const tap = useCallback(() => {
		const now = Date.now();
		const recent = tapsRef.current.filter((ts) => now - ts < 2500);
		recent.push(now);
		tapsRef.current = recent.slice(-6);

		if (recent.length >= 2) {
			let sum = 0;

			for (let i = 1; i < recent.length; i += 1) {
				const prev = recent[i - 1];
				const curr = recent[i];

				if (prev !== undefined && curr !== undefined) {
					sum += curr - prev;
				}
			}

			const avgMs = sum / (recent.length - 1);

			if (avgMs > 0) {
				setBpmState(clampBpm(60000 / avgMs));
			}
		}
	}, []);

	useEffect(() => {
		if (!playing) {
			return undefined;
		}

		let currentBeat = 0;
		const intervalMs = Math.max(120, Math.round(60000 / bpm));

		const tick = (): void => {
			currentBeat = (currentBeat % 4) + 1;
			setBeat(currentBeat);
			playClick(audioCtxRef.current, currentBeat === 1);
		};

		tick();
		const timer = globalThis.setInterval(tick, intervalMs);

		return () => {
			globalThis.clearInterval(timer);
		};
	}, [playing, bpm]);

	useEffect(() => {
		return () => {
			const ctx = audioCtxRef.current;

			if (ctx !== null) {
				void ctx.close();
				audioCtxRef.current = null;
			}
		};
	}, []);

	return { bpm, playing, beat, setBpm, toggle, tap };
}
