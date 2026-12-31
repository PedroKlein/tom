import { clampPlaybackRate } from "./stretch.ts";

export interface SpeedRampConfig {
	readonly enabled: boolean;
	readonly startPercent: number;
	readonly targetPercent: number;
	readonly stepPercent: number;
	readonly passesPerStep: number;
}

export interface SpeedRampState {
	readonly config: SpeedRampConfig;
	readonly currentPercent: number;
	readonly cleanPassesInStep: number;
	readonly totalCleanPasses: number;
	readonly reachedTarget: boolean;
}

export interface SpeedRampPassResult {
	readonly state: SpeedRampState;
	readonly stepped: boolean;
	readonly playbackRate: number;
}

const DEFAULT_CONFIG: SpeedRampConfig = {
	enabled: false,
	startPercent: 75,
	targetPercent: 90,
	stepPercent: 5,
	passesPerStep: 3,
};

function clampPercent(value: number): number {
	return Math.min(150, Math.max(50, Math.round(value)));
}

function normalizeConfig(input: SpeedRampConfig): SpeedRampConfig {
	const startPercent = clampPercent(input.startPercent);
	const targetPercent = Math.max(startPercent, clampPercent(input.targetPercent));
	const stepPercent = Math.min(50, Math.max(1, Math.round(input.stepPercent)));
	const passesPerStep = Math.min(20, Math.max(1, Math.round(input.passesPerStep)));

	return {
		enabled: input.enabled,
		startPercent,
		targetPercent,
		stepPercent,
		passesPerStep,
	};
}

export class SpeedRampController {
	private config: SpeedRampConfig;
	private currentPercent: number;
	private cleanPassesInStep = 0;
	private totalCleanPasses = 0;

	constructor(initial?: Partial<SpeedRampConfig>) {
		this.config = normalizeConfig({ ...DEFAULT_CONFIG, ...initial });
		this.currentPercent = this.config.startPercent;
	}

	getState(): SpeedRampState {
		return {
			config: this.config,
			currentPercent: this.currentPercent,
			cleanPassesInStep: this.cleanPassesInStep,
			totalCleanPasses: this.totalCleanPasses,
			reachedTarget: this.currentPercent >= this.config.targetPercent,
		};
	}

	getPlaybackRate(): number {
		return clampPlaybackRate(this.currentPercent / 100);
	}

	configure(partial: Partial<SpeedRampConfig>): SpeedRampState {
		const prevStart = this.config.startPercent;
		this.config = normalizeConfig({ ...this.config, ...partial });

		if (partial.startPercent !== undefined && this.config.startPercent !== prevStart) {
			this.currentPercent = this.config.startPercent;
			this.cleanPassesInStep = 0;
		} else {
			this.currentPercent = Math.min(
				this.config.targetPercent,
				Math.max(this.config.startPercent, this.currentPercent),
			);
		}

		return this.getState();
	}

	recordLoopPass(clean: boolean): SpeedRampPassResult {
		if (!this.config.enabled) {
			return {
				state: this.getState(),
				stepped: false,
				playbackRate: this.getPlaybackRate(),
			};
		}

		if (!clean) {
			this.cleanPassesInStep = 0;

			return {
				state: this.getState(),
				stepped: false,
				playbackRate: this.getPlaybackRate(),
			};
		}

		this.totalCleanPasses += 1;

		if (this.currentPercent >= this.config.targetPercent) {
			this.cleanPassesInStep = 0;

			return {
				state: this.getState(),
				stepped: false,
				playbackRate: this.getPlaybackRate(),
			};
		}

		this.cleanPassesInStep += 1;
		let stepped = false;

		if (this.cleanPassesInStep >= this.config.passesPerStep) {
			const nextPercent = Math.min(this.config.targetPercent, this.currentPercent + this.config.stepPercent);
			stepped = nextPercent > this.currentPercent;
			this.currentPercent = nextPercent;
			this.cleanPassesInStep = 0;
		}

		return {
			state: this.getState(),
			stepped,
			playbackRate: this.getPlaybackRate(),
		};
	}

	reset(): SpeedRampState {
		this.currentPercent = this.config.startPercent;
		this.cleanPassesInStep = 0;
		this.totalCleanPasses = 0;

		return this.getState();
	}
}
