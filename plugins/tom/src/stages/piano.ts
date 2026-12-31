import type { MusicI18nPreferences } from "../i18n/index.ts";
import { formatMidiNoteName } from "./guitar.ts";

export type PianoHandIsolation = "lh" | "rh" | "both";

export interface PianoWaitStep {
	readonly id: string;
	readonly bar: number;
	readonly beat: number;
	readonly timeSec: number;
	readonly chord?: string;
	readonly romanNumeral?: string;
	readonly lhNotes: readonly number[];
	readonly rhNotes: readonly number[];
	readonly fingerings?: Readonly<Record<number, string>>;
}

export type PianoKeyVisualState = "idle" | "hit" | "waiting" | "wrong";

export interface PianoWaitSnapshot {
	readonly enabled: boolean;
	readonly handMode: PianoHandIsolation;
	readonly stepIndex: number;
	readonly totalSteps: number;
	readonly currentStep: PianoWaitStep | null;
	readonly targetNotes: readonly number[];
	readonly lhTargetNotes: readonly number[];
	readonly rhTargetNotes: readonly number[];
	readonly hitNotes: readonly number[];
	readonly waitingNotes: readonly number[];
	readonly wrongNotes: readonly number[];
	readonly heldNotes: readonly number[];
	readonly completedSteps: number;
	readonly completed: boolean;
	readonly transportPausedByWait: boolean;
	readonly lastVelocity: number | null;
	readonly midiInputName: string | null;
}

export interface MidiMessageEventLike {
	readonly data: Uint8Array | readonly number[] | null;
}

export interface MidiInputLike {
	readonly name?: string;
	onmidimessage: ((event: MidiMessageEventLike) => void) | null;
}

export interface MidiWaitControllerOptions {
	readonly steps: readonly PianoWaitStep[];
	readonly enabled?: boolean;
	readonly handMode?: PianoHandIsolation;
	readonly loop?: boolean;
	readonly onPauseTransport?: () => void;
	readonly onResumeTransport?: () => void;
	readonly onStepAdvance?: (step: PianoWaitStep | null, snapshot: PianoWaitSnapshot) => void;
}

export type MidiWaitListener = (snapshot: PianoWaitSnapshot) => void;

export interface ParsedMidiMessage {
	readonly kind: "note-on" | "note-off" | "other";
	readonly note: number;
	readonly velocity: number;
	readonly channel: number;
}

export function parseMidiMessage(data: Uint8Array | readonly number[] | null | undefined): ParsedMidiMessage {
	if (data === null || data === undefined || data.length < 3) {
		return { kind: "other", note: 0, velocity: 0, channel: 0 };
	}

	const status = data[0] ?? 0;
	const note = data[1] ?? 0;
	const velocity = data[2] ?? 0;
	const command = status & 0xf0;
	const channel = (status & 0x0f) + 1;

	if (command === 0x90 && velocity > 0) {
		return { kind: "note-on", note, velocity, channel };
	}

	if (command === 0x80 || (command === 0x90 && velocity === 0)) {
		return { kind: "note-off", note, velocity, channel };
	}

	return { kind: "other", note, velocity, channel };
}

function uniqueSorted(values: readonly number[]): readonly number[] {
	return [...new Set(values)].sort((a, b) => a - b);
}

export function requiredNotesForStep(step: PianoWaitStep | null, handMode: PianoHandIsolation): readonly number[] {
	if (step === null) {
		return [];
	}

	switch (handMode) {
		case "lh":
			return uniqueSorted(step.lhNotes);
		case "rh":
			return uniqueSorted(step.rhNotes);
		case "both":
			return uniqueSorted([...step.lhNotes, ...step.rhNotes]);
	}
}

export class MidiWaitController {
	private readonly steps: readonly PianoWaitStep[];
	private readonly loop: boolean;
	private readonly listeners = new Set<MidiWaitListener>();
	private readonly onPauseTransport?: () => void;
	private readonly onResumeTransport?: () => void;
	private readonly onStepAdvance?: (step: PianoWaitStep | null, snapshot: PianoWaitSnapshot) => void;

	private enabled: boolean;
	private handMode: PianoHandIsolation;
	private stepIndex = 0;
	private completedSteps = 0;
	private completed = false;
	private transportPausedByWait = false;
	private lastVelocity: number | null = null;

	private readonly heldNotes = new Set<number>();
	private readonly hitInCurrentStep = new Set<number>();
	private readonly wrongNotes = new Set<number>();

	private attachedInput: MidiInputLike | null = null;

	constructor(options: MidiWaitControllerOptions) {
		this.steps = options.steps;
		this.enabled = options.enabled ?? true;
		this.handMode = options.handMode ?? "both";
		this.loop = options.loop ?? false;

		if (options.onPauseTransport !== undefined) {
			this.onPauseTransport = options.onPauseTransport;
		}

		if (options.onResumeTransport !== undefined) {
			this.onResumeTransport = options.onResumeTransport;
		}

		if (options.onStepAdvance !== undefined) {
			this.onStepAdvance = options.onStepAdvance;
		}

		if (this.enabled && this.steps.length > 0) {
			this.transportPausedByWait = true;
		}
	}

	private emit(): void {
		const snapshot = this.getSnapshot();

		for (const listener of this.listeners) {
			listener(snapshot);
		}
	}

	subscribe(listener: MidiWaitListener): () => void {
		this.listeners.add(listener);

		return () => {
			this.listeners.delete(listener);
		};
	}

	attachMidiInput(input: MidiInputLike | null): void {
		if (this.attachedInput !== null) {
			this.attachedInput.onmidimessage = null;
		}

		this.attachedInput = input;

		if (input !== null) {
			input.onmidimessage = (event) => {
				this.handleMidiMessage(event.data);
			};
		}

		this.emit();
	}

	handleMidiMessage(data: Uint8Array | readonly number[] | null | undefined): void {
		const parsed = parseMidiMessage(data);

		if (parsed.kind === "note-on") {
			this.noteOn(parsed.note, parsed.velocity);
		} else if (parsed.kind === "note-off") {
			this.noteOff(parsed.note);
		}
	}

	setEnabled(enabled: boolean): void {
		if (this.enabled === enabled) {
			return;
		}

		this.enabled = enabled;
		this.hitInCurrentStep.clear();
		this.wrongNotes.clear();

		if (enabled && !this.completed && this.getCurrentStep() !== null) {
			this.transportPausedByWait = true;
			this.onPauseTransport?.();
		} else {
			this.transportPausedByWait = false;
			this.onResumeTransport?.();
		}

		this.emit();
	}

	setHandMode(mode: PianoHandIsolation): void {
		if (this.handMode === mode) {
			return;
		}

		this.handMode = mode;
		this.hitInCurrentStep.clear();
		this.wrongNotes.clear();
		this.emit();
	}

	jumpToStep(index: number): void {
		if (this.steps.length === 0) {
			return;
		}

		const clamped = Math.max(0, Math.min(this.steps.length - 1, Math.round(index)));
		this.stepIndex = clamped;
		this.completed = false;
		this.hitInCurrentStep.clear();
		this.wrongNotes.clear();

		if (this.enabled) {
			this.transportPausedByWait = true;
			this.onPauseTransport?.();
		}

		this.emit();
	}

	jumpToBar(bar: number): void {
		const foundIndex = this.steps.findIndex((step) => step.bar === bar);

		if (foundIndex >= 0) {
			this.jumpToStep(foundIndex);
		}
	}

	reset(): void {
		this.stepIndex = 0;
		this.completedSteps = 0;
		this.completed = false;
		this.hitInCurrentStep.clear();
		this.wrongNotes.clear();
		this.heldNotes.clear();
		this.transportPausedByWait = this.enabled && this.steps.length > 0;
		this.emit();
	}

	/** Called by transport when playhead reaches the current target beat. */
	notifyTransportTime(timeSec: number): boolean {
		if (!this.enabled || this.completed) {
			return false;
		}

		const step = this.getCurrentStep();
		if (step === null) {
			return false;
		}

		if (timeSec >= step.timeSec && !this.transportPausedByWait) {
			this.transportPausedByWait = true;
			this.onPauseTransport?.();
			this.emit();

			return true;
		}

		return this.transportPausedByWait;
	}

	noteOn(midiNote: number, velocity = 90): void {
		const note = Math.round(midiNote);
		this.heldNotes.add(note);
		this.lastVelocity = Math.max(1, Math.min(127, Math.round(velocity)));

		const step = this.getCurrentStep();

		if (!this.enabled || this.completed || step === null) {
			this.emit();

			return;
		}

		const required = requiredNotesForStep(step, this.handMode);
		const requiredSet = new Set(required);

		if (requiredSet.has(note)) {
			this.hitInCurrentStep.add(note);
			this.wrongNotes.delete(note);
		} else {
			this.wrongNotes.add(note);
		}

		const allHit = required.length > 0 && required.every((target) => this.hitInCurrentStep.has(target));

		if (allHit) {
			this.completedSteps += 1;
			this.hitInCurrentStep.clear();
			this.wrongNotes.clear();

			if (this.stepIndex + 1 < this.steps.length) {
				this.stepIndex += 1;
				this.transportPausedByWait = true;
			} else if (this.loop && this.steps.length > 0) {
				this.stepIndex = 0;
				this.transportPausedByWait = true;
			} else {
				this.completed = true;
				this.transportPausedByWait = false;
				this.onResumeTransport?.();
			}

			const snapshot = this.getSnapshot();
			this.onStepAdvance?.(this.getCurrentStep(), snapshot);
			this.emit();

			return;
		}

		this.emit();
	}

	noteOff(midiNote: number): void {
		const note = Math.round(midiNote);
		this.heldNotes.delete(note);
		this.wrongNotes.delete(note);
		this.emit();
	}

	getCurrentStep(): PianoWaitStep | null {
		if (this.completed || this.steps.length === 0) {
			return null;
		}

		return this.steps[this.stepIndex] ?? null;
	}

	getKeyVisualState(midiNote: number): PianoKeyVisualState {
		if (this.wrongNotes.has(midiNote)) {
			return "wrong";
		}

		if (this.hitInCurrentStep.has(midiNote)) {
			return "hit";
		}

		const step = this.getCurrentStep();
		const targets = requiredNotesForStep(step, this.handMode);

		if (this.enabled && targets.includes(midiNote)) {
			return "waiting";
		}

		if (this.heldNotes.has(midiNote)) {
			return "hit";
		}

		return "idle";
	}

	getSnapshot(): PianoWaitSnapshot {
		const step = this.getCurrentStep();
		const targetNotes = requiredNotesForStep(step, this.handMode);
		const hitNotes = uniqueSorted([...this.hitInCurrentStep]);
		const hitSet = new Set(hitNotes);
		const waitingNotes = targetNotes.filter((n) => !hitSet.has(n));

		return {
			enabled: this.enabled,
			handMode: this.handMode,
			stepIndex: this.stepIndex,
			totalSteps: this.steps.length,
			currentStep: step,
			targetNotes,
			lhTargetNotes: step !== null && (this.handMode === "lh" || this.handMode === "both") ? step.lhNotes : [],
			rhTargetNotes: step !== null && (this.handMode === "rh" || this.handMode === "both") ? step.rhNotes : [],
			hitNotes,
			waitingNotes,
			wrongNotes: uniqueSorted([...this.wrongNotes]),
			heldNotes: uniqueSorted([...this.heldNotes]),
			completedSteps: this.completedSteps,
			completed: this.completed,
			transportPausedByWait: this.transportPausedByWait,
			lastVelocity: this.lastVelocity,
			midiInputName: this.attachedInput?.name ?? null,
		};
	}

	dispose(): void {
		this.attachMidiInput(null);
		this.listeners.clear();
	}
}

export interface PianoKeyGeometry {
	readonly midi: number;
	readonly isBlack: boolean;
	readonly label: string;
	readonly x: number;
	readonly width: number;
	readonly height: number;
}

export interface PianoKeyboardLayout {
	readonly width: number;
	readonly height: number;
	readonly whiteKeys: readonly PianoKeyGeometry[];
	readonly blackKeys: readonly PianoKeyGeometry[];
}

const BLACK_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);

export function buildPianoKeyboardLayout(
	lowMidi = 45,
	highMidi = 71,
	i18n?: MusicI18nPreferences,
): PianoKeyboardLayout {
	const whiteWidth = 48;
	const whiteHeight = 136;
	const blackWidth = 30;
	const blackHeight = 82;

	const whiteKeys: PianoKeyGeometry[] = [];
	const blackKeys: PianoKeyGeometry[] = [];
	let whiteIndex = 0;

	for (let midi = lowMidi; midi <= highMidi; midi += 1) {
		const pc = ((midi % 12) + 12) % 12;
		const isBlack = BLACK_PITCH_CLASSES.has(pc);

		if (!isBlack) {
			whiteKeys.push({
				midi,
				isBlack: false,
				label: formatMidiNoteName(midi, i18n, { includeOctave: true, preferFlats: false }),
				x: whiteIndex * whiteWidth,
				width: whiteWidth,
				height: whiteHeight,
			});

			whiteIndex += 1;
		} else {
			blackKeys.push({
				midi,
				isBlack: true,
				label: formatMidiNoteName(midi, i18n, { includeOctave: false, preferFlats: pc === 10 || pc === 3 }),
				x: Math.max(0, whiteIndex * whiteWidth - blackWidth / 2),
				width: blackWidth,
				height: blackHeight,
			});
		}
	}

	return {
		width: Math.max(whiteWidth, whiteIndex * whiteWidth),
		height: whiteHeight,
		whiteKeys,
		blackKeys,
	};
}
