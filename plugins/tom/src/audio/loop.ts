import type { ScoreSyncPoint, SongFocusClip } from "../domain/index.ts";
import { barRangeToTimeRange } from "../notation/sync.ts";

export interface PracticeLoop {
	readonly startBar: number;
	readonly endBar: number;
	readonly startSec: number;
	readonly endSec: number;
	readonly enabled: boolean;
}

export interface LoopControllerOptions {
	readonly totalBars: number;
	readonly tempoBpm?: number;
	readonly beatsPerBar?: number;
	readonly syncPoints?: readonly ScoreSyncPoint[];
	readonly initialClips?: readonly SongFocusClip[];
}

export class LoopController {
	private totalBars: number;
	private tempoBpm: number;
	private beatsPerBar: number;
	private syncPoints: readonly ScoreSyncPoint[];
	private loop: PracticeLoop | null = null;
	private clips: SongFocusClip[];
	private activeClipId: string | null = null;
	private clipCounter = 0;

	constructor(options: LoopControllerOptions) {
		this.totalBars = Math.max(1, Math.floor(options.totalBars));
		this.tempoBpm = options.tempoBpm !== undefined && options.tempoBpm > 0 ? options.tempoBpm : 120;
		this.beatsPerBar = options.beatsPerBar !== undefined && options.beatsPerBar > 0 ? options.beatsPerBar : 4;
		this.syncPoints = options.syncPoints ?? [];
		this.clips = [...(options.initialClips ?? [])];
	}

	private clampBar(bar: number): number {
		return Math.min(this.totalBars, Math.max(1, Math.round(bar)));
	}

	updateTiming(options: {
		readonly totalBars?: number;
		readonly tempoBpm?: number;
		readonly beatsPerBar?: number;
		readonly syncPoints?: readonly ScoreSyncPoint[];
	}): void {
		if (options.totalBars !== undefined) {
			this.totalBars = Math.max(1, Math.floor(options.totalBars));
		}

		if (options.tempoBpm !== undefined && options.tempoBpm > 0) {
			this.tempoBpm = options.tempoBpm;
		}

		if (options.beatsPerBar !== undefined && options.beatsPerBar > 0) {
			this.beatsPerBar = options.beatsPerBar;
		}

		if (options.syncPoints !== undefined) {
			this.syncPoints = options.syncPoints;
		}

		if (this.loop !== null) {
			this.setLoop(this.loop.startBar, this.loop.endBar, this.loop.enabled);
		}
	}

	setLoop(startBar: number, endBar: number, enabled = true): PracticeLoop {
		const low = this.clampBar(Math.min(startBar, endBar));
		const high = this.clampBar(Math.max(startBar, endBar));
		const { startSec, endSec } = barRangeToTimeRange(low, high, this.syncPoints, this.tempoBpm, this.beatsPerBar);

		this.loop = {
			startBar: low,
			endBar: high,
			startSec,
			endSec,
			enabled,
		};

		return this.loop;
	}

	setLoopEnabled(enabled: boolean): PracticeLoop | null {
		if (this.loop === null) {
			return null;
		}

		this.loop = { ...this.loop, enabled };

		return this.loop;
	}

	clearLoop(): void {
		this.loop = null;
		this.activeClipId = null;
	}

	getLoop(): PracticeLoop | null {
		return this.loop;
	}

	saveClip(input: {
		readonly id?: string;
		readonly label: string;
		readonly startBar: number;
		readonly endBar: number;
		readonly targetBpm?: number;
		readonly notes?: string;
	}): SongFocusClip {
		const low = this.clampBar(Math.min(input.startBar, input.endBar));
		const high = this.clampBar(Math.max(input.startBar, input.endBar));
		this.clipCounter += 1;
		const id = input.id ?? `clip-${String(this.clipCounter)}`;

		const clip: SongFocusClip = {
			id,
			label: input.label.trim() === "" ? `Bars ${String(low)}–${String(high)}` : input.label.trim(),
			startBar: low,
			endBar: high,
			...(input.targetBpm !== undefined ? { targetBpm: input.targetBpm } : {}),
			...(input.notes !== undefined ? { notes: input.notes } : {}),
		};

		const existingIdx = this.clips.findIndex((item) => item.id === id);

		if (existingIdx >= 0) {
			this.clips[existingIdx] = clip;
		} else {
			this.clips.push(clip);
		}

		return clip;
	}

	selectClip(clipId: string): SongFocusClip | null {
		const clip = this.clips.find((item) => item.id === clipId);
		if (clip === undefined) {
			return null;
		}

		this.activeClipId = clip.id;
		this.setLoop(clip.startBar, clip.endBar, true);

		return clip;
	}

	clearActiveClip(): void {
		this.activeClipId = null;
	}

	deleteClip(clipId: string): boolean {
		const before = this.clips.length;
		this.clips = this.clips.filter((item) => item.id !== clipId);

		if (this.activeClipId === clipId) {
			this.activeClipId = null;
		}

		return this.clips.length < before;
	}

	getClips(): readonly SongFocusClip[] {
		return [...this.clips];
	}

	getActiveClip(): SongFocusClip | null {
		if (this.activeClipId === null) {
			return null;
		}

		return this.clips.find((item) => item.id === this.activeClipId) ?? null;
	}

	checkLoopWrap(currentTimeSec: number): { readonly wrapped: boolean; readonly nextTimeSec: number } {
		if (this.loop?.enabled !== true) {
			return { wrapped: false, nextTimeSec: currentTimeSec };
		}

		if (this.loop.endSec > this.loop.startSec && currentTimeSec >= this.loop.endSec) {
			return { wrapped: true, nextTimeSec: this.loop.startSec };
		}

		return { wrapped: false, nextTimeSec: currentTimeSec };
	}
}
