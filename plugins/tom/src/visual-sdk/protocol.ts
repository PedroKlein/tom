import type { StemId } from "../audio/index.ts";
import { CANONICAL_STEMS } from "../audio/index.ts";
import type { FormatChordOptions, FormatNoteOptions, MusicI18nPreferences } from "../i18n/index.ts";
import type { NotationMode, ScoreTheme } from "../notation/index.ts";

export const TOM_VISUAL_SDK_CHANNEL = "tom.visual.sdk.v1";

export const VISUAL_PIN_ENTITY_KINDS = ["song", "skill", "drill", "genre", "composition"] as const;

export type VisualPinEntityKind = (typeof VISUAL_PIN_ENTITY_KINDS)[number];

export type VisualPinCollection = "songs" | "skills" | "drills" | "genres" | "compositions";

export const VISUAL_SDK_METHODS = [
	"playNote",
	"playChord",
	"stopAll",
	"seekStem",
	"setLoop",
	"setStemGain",
	"getTransportState",
	"renderAlphaTex",
	"formatChord",
	"formatNote",
	"pinVisual",
	"listPinnedVisuals",
	"loadPinnedVisual",
	"subscribe",
	"unsubscribe",
] as const;

export type VisualSdkMethod = (typeof VISUAL_SDK_METHODS)[number];

export const VISUAL_SDK_EVENTS = ["transport", "midi", "mic"] as const;

export type VisualSdkEventKind = (typeof VISUAL_SDK_EVENTS)[number];

export interface PlayNoteOptions {
	readonly durationSec?: number;
	readonly velocity?: number;
	readonly waveform?: OscillatorType;
	readonly delaySec?: number;
}

export interface PlayChordOptions {
	readonly durationSec?: number;
	readonly velocity?: number;
	readonly strumSec?: number;
	readonly octave?: number;
	readonly waveform?: OscillatorType;
}

export interface RenderAlphaTexOptions {
	readonly mode?: NotationMode;
	readonly width?: number;
	readonly scale?: number;
	readonly theme?: ScoreTheme;
	readonly i18n?: MusicI18nPreferences;
	readonly romanNumeralsByBar?: Readonly<Record<number, readonly string[]>>;
}

export interface RenderAlphaTexResult {
	readonly svg: string;
	readonly width: number;
	readonly height: number;
	readonly barCount: number;
	readonly formattedChords: readonly string[];
}

export interface VisualLoopState {
	readonly startBar: number;
	readonly endBar: number;
	readonly startSec: number;
	readonly endSec: number;
	readonly enabled: boolean;
}

export interface VisualTransportState {
	readonly playing: boolean;
	readonly currentTimeSec: number;
	readonly durationSec: number;
	readonly rate: number;
	readonly semitones: number;
	readonly loop: VisualLoopState | null;
	readonly stemGains: Readonly<Record<StemId, number>>;
}

export interface MidiNoteEvent {
	readonly type: "noteon" | "noteoff";
	readonly note: number;
	readonly noteName: string;
	readonly velocity: number;
	readonly channel: number;
	readonly timestamp: number;
}

export interface MicPitchEvent {
	readonly hz: number;
	readonly noteName: string;
	readonly midi: number;
	readonly cents: number;
	readonly clarity: number;
	readonly timestamp: number;
}

export interface PinVisualInput {
	readonly entityKind: VisualPinEntityKind;
	readonly entityId: string;
	readonly visualId: string;
	readonly title: string;
	readonly html: string;
}

export interface PinnedVisualSummary {
	readonly entityKind: VisualPinEntityKind;
	readonly entityId: string;
	readonly visualId: string;
	readonly title: string;
	readonly filePath?: string;
}

export interface VisualPinStorage {
	savePinnedVisual(input: PinVisualInput): Promise<PinnedVisualSummary>;
	readPinnedVisual(entityKind: VisualPinEntityKind, entityId: string, visualId: string): Promise<string | null>;
	listPinnedVisuals(entityKind: VisualPinEntityKind, entityId: string): Promise<readonly string[]>;
}

export interface TomVisualSDK {
	playNote(note: string | number, opts?: PlayNoteOptions): Promise<void>;
	playChord(notesOrSymbol: string | readonly (string | number)[], opts?: PlayChordOptions): Promise<void>;
	stopAll(): Promise<void>;
	seekStem(seconds: number): Promise<VisualTransportState>;
	setLoop(startBar: number, endBar: number): Promise<VisualTransportState>;
	setStemGain(stem: StemId, gain: number): Promise<VisualTransportState>;
	getTransportState(): Promise<VisualTransportState>;
	onTransportChange(cb: (state: VisualTransportState) => void): () => void;
	renderAlphaTex(alphaTex: string, opts?: RenderAlphaTexOptions): Promise<RenderAlphaTexResult>;
	formatChord(symbol: string, opts?: FormatChordOptions): Promise<string>;
	formatNote(note: string, opts?: FormatNoteOptions): Promise<string>;
	subscribeMidi(cb: (event: MidiNoteEvent) => void): () => void;
	subscribeMicPitch(cb: (event: MicPitchEvent) => void): () => void;
	pinVisual(input: PinVisualInput): Promise<PinnedVisualSummary>;
	listPinnedVisuals(entityKind: VisualPinEntityKind, entityId: string): Promise<readonly string[]>;
	loadPinnedVisual(entityKind: VisualPinEntityKind, entityId: string, visualId: string): Promise<string | null>;
}

export interface VisualSdkRequestMessage {
	readonly channel: typeof TOM_VISUAL_SDK_CHANNEL;
	readonly kind: "request";
	readonly id: string;
	readonly method: VisualSdkMethod;
	readonly params?: unknown;
}

export type VisualSdkResponseMessage =
	| {
			readonly channel: typeof TOM_VISUAL_SDK_CHANNEL;
			readonly kind: "response";
			readonly id: string;
			readonly ok: true;
			readonly result: unknown;
	  }
	| {
			readonly channel: typeof TOM_VISUAL_SDK_CHANNEL;
			readonly kind: "response";
			readonly id: string;
			readonly ok: false;
			readonly error: string;
	  };

export interface VisualSdkEventMessage {
	readonly channel: typeof TOM_VISUAL_SDK_CHANNEL;
	readonly kind: "event";
	readonly event: VisualSdkEventKind;
	readonly payload: unknown;
}

export class VisualSdkProtocolError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "VisualSdkProtocolError";
	}
}

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

const METHOD_SET = new Set<string>(VISUAL_SDK_METHODS);
const EVENT_SET = new Set<string>(VISUAL_SDK_EVENTS);
const ENTITY_KIND_SET = new Set<string>(VISUAL_PIN_ENTITY_KINDS);
const STEM_SET = new Set<string>(CANONICAL_STEMS);

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isVisualPinEntityKind(value: unknown): value is VisualPinEntityKind {
	return typeof value === "string" && ENTITY_KIND_SET.has(value);
}

export function isCanonicalStemId(value: unknown): value is StemId {
	return typeof value === "string" && STEM_SET.has(value);
}

export function entityKindToCollection(kind: VisualPinEntityKind): VisualPinCollection {
	switch (kind) {
		case "song":
			return "songs";
		case "skill":
			return "skills";
		case "drill":
			return "drills";
		case "genre":
			return "genres";
		case "composition":
			return "compositions";
	}
}

export function assertSafeVisualSegment(value: unknown, field: string): string {
	if (typeof value !== "string" || value.trim().length === 0) {
		throw new VisualSdkProtocolError(`${field} must be a non-empty string`);
	}

	const trimmed = value.trim();

	if (!SAFE_SEGMENT_RE.test(trimmed) || trimmed === "." || trimmed === ".." || trimmed.includes("..")) {
		throw new VisualSdkProtocolError(`${field} contains unsafe path characters: "${trimmed}"`);
	}

	return trimmed;
}

export function validatePinVisualInput(input: unknown): PinVisualInput {
	if (!isRecord(input)) {
		throw new VisualSdkProtocolError("pinVisual payload must be an object");
	}

	const entityKind = input["entityKind"];

	if (!isVisualPinEntityKind(entityKind)) {
		throw new VisualSdkProtocolError(
			`entityKind must be one of ${VISUAL_PIN_ENTITY_KINDS.join(", ")}; got "${String(entityKind)}"`,
		);
	}

	const entityId = assertSafeVisualSegment(input["entityId"], "entityId");
	const visualId = assertSafeVisualSegment(input["visualId"], "visualId");
	const rawTitle = input["title"];

	if (typeof rawTitle !== "string" || rawTitle.trim().length === 0) {
		throw new VisualSdkProtocolError("title must be a non-empty string");
	}

	const rawHtml = input["html"];

	if (typeof rawHtml !== "string" || rawHtml.trim().length === 0) {
		throw new VisualSdkProtocolError("html must be a non-empty string");
	}

	return {
		entityKind,
		entityId,
		visualId,
		title: rawTitle.trim(),
		html: rawHtml,
	};
}

export function isVisualSdkRequest(value: unknown): value is VisualSdkRequestMessage {
	if (!isRecord(value)) {
		return false;
	}

	return (
		value["channel"] === TOM_VISUAL_SDK_CHANNEL &&
		value["kind"] === "request" &&
		typeof value["id"] === "string" &&
		value["id"].length > 0 &&
		typeof value["method"] === "string" &&
		METHOD_SET.has(value["method"])
	);
}

export function parseVisualSdkRequest(value: unknown): VisualSdkRequestMessage {
	if (!isRecord(value)) {
		throw new VisualSdkProtocolError("SDK message must be an object");
	}

	if (value["channel"] !== TOM_VISUAL_SDK_CHANNEL) {
		throw new VisualSdkProtocolError(`unexpected channel "${String(value["channel"])}"`);
	}

	if (value["kind"] !== "request") {
		throw new VisualSdkProtocolError(`unexpected message kind "${String(value["kind"])}"`);
	}

	const id = value["id"];

	if (typeof id !== "string" || id.trim().length === 0) {
		throw new VisualSdkProtocolError("request id must be a non-empty string");
	}

	const method = value["method"];

	if (typeof method !== "string" || !METHOD_SET.has(method)) {
		throw new VisualSdkProtocolError(`unsupported SDK method "${String(method)}"`);
	}

	return {
		channel: TOM_VISUAL_SDK_CHANNEL,
		kind: "request",
		id,
		method: method as VisualSdkMethod,
		...(value["params"] !== undefined ? { params: value["params"] } : {}),
	};
}

export function isVisualSdkResponse(value: unknown): value is VisualSdkResponseMessage {
	if (!isRecord(value)) {
		return false;
	}

	if (
		value["channel"] !== TOM_VISUAL_SDK_CHANNEL ||
		value["kind"] !== "response" ||
		typeof value["id"] !== "string" ||
		value["id"].length === 0 ||
		typeof value["ok"] !== "boolean"
	) {
		return false;
	}

	if (value["ok"]) {
		return "result" in value;
	}

	return typeof value["error"] === "string";
}

export function isVisualSdkEvent(value: unknown): value is VisualSdkEventMessage {
	if (!isRecord(value)) {
		return false;
	}

	return (
		value["channel"] === TOM_VISUAL_SDK_CHANNEL &&
		value["kind"] === "event" &&
		typeof value["event"] === "string" &&
		EVENT_SET.has(value["event"])
	);
}
