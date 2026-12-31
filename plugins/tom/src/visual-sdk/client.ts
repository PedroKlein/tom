import type { LoopController, StemId, StemMixer } from "../audio/index.ts";
import { CANONICAL_STEMS } from "../audio/index.ts";
import type { FormatChordOptions, FormatNoteOptions, MusicI18nPreferences } from "../i18n/index.ts";
import { formatChord, formatNote, parseChord, parseNote } from "../i18n/index.ts";
import type { RenderedScore } from "../notation/index.ts";
import { renderScoreSvg } from "../notation/index.ts";
import type { MicPitchSource, MidiInputSource } from "./hardware.ts";
import {
	assertSafeVisualSegment,
	isCanonicalStemId,
	isVisualPinEntityKind,
	isVisualSdkEvent,
	isVisualSdkRequest,
	isVisualSdkResponse,
	type MicPitchEvent,
	type MidiNoteEvent,
	type PinnedVisualSummary,
	type PinVisualInput,
	type PlayChordOptions,
	type PlayNoteOptions,
	parseVisualSdkRequest,
	type RenderAlphaTexOptions,
	type RenderAlphaTexResult,
	TOM_VISUAL_SDK_CHANNEL,
	type TomVisualSDK,
	type VisualPinEntityKind,
	type VisualPinStorage,
	type VisualSdkEventKind,
	type VisualSdkEventMessage,
	type VisualSdkMethod,
	VisualSdkProtocolError,
	type VisualSdkRequestMessage,
	type VisualSdkResponseMessage,
	type VisualTransportState,
	validatePinVisualInput,
} from "./protocol.ts";
import { VisualSynth } from "./synth.ts";

export interface MessagePostTarget {
	postMessage(message: unknown, targetOrigin?: string): void;
}

export interface MessageEventLike {
	readonly data: unknown;
	readonly source?: unknown;
}

export interface MessageListenTarget {
	addEventListener(type: "message", listener: (event: MessageEventLike) => void): void;
	removeEventListener(type: "message", listener: (event: MessageEventLike) => void): void;
}

export interface TomVisualHostOptions {
	readonly mixer?: StemMixer;
	readonly loopController?: LoopController;
	readonly synth?: VisualSynth;
	readonly i18n?: MusicI18nPreferences;
	readonly midiSource?: MidiInputSource;
	readonly micSource?: MicPitchSource;
	readonly pinStorage?: VisualPinStorage;
	readonly onPin?: (input: PinVisualInput) => Promise<PinnedVisualSummary> | PinnedVisualSummary;
	readonly onSdkCall?: (method: VisualSdkMethod, params: unknown) => void;
}

export interface DisposableTomVisualSDK extends TomVisualSDK {
	dispose(): void;
}

function defaultStemGains(): Record<StemId, number> {
	const gains = {} as Record<StemId, number>;

	for (const id of CANONICAL_STEMS) {
		gains[id] = 100;
	}

	return gains;
}

function buildTransportState(mixer?: StemMixer, loopController?: LoopController): VisualTransportState {
	const loop = loopController?.getLoop() ?? null;

	if (mixer === undefined) {
		return {
			playing: false,
			currentTimeSec: 0,
			durationSec: 0,
			rate: 1,
			semitones: 0,
			loop:
				loop !== null
					? {
							startBar: loop.startBar,
							endBar: loop.endBar,
							startSec: loop.startSec,
							endSec: loop.endSec,
							enabled: loop.enabled,
						}
					: null,
			stemGains: defaultStemGains(),
		};
	}

	const snap = mixer.getSnapshot();
	const stemGains = defaultStemGains();

	for (const stem of snap.stems) {
		stemGains[stem.id] = stem.muted ? 0 : stem.gain;
	}

	return {
		playing: snap.playing,
		currentTimeSec: snap.currentTimeSec,
		durationSec: snap.durationSec,
		rate: snap.rate,
		semitones: snap.semitones,
		loop:
			loop !== null
				? {
						startBar: loop.startBar,
						endBar: loop.endBar,
						startSec: loop.startSec,
						endSec: loop.endSec,
						enabled: loop.enabled,
					}
				: null,
		stemGains,
	};
}

function combineRenderedScoreSvg(rendered: RenderedScore): string {
	if (rendered.chunks.length === 0) {
		return `<svg xmlns="http://www.w3.org/2000/svg" width="${String(rendered.totalWidth)}" height="${String(rendered.totalHeight)}" viewBox="0 0 ${String(rendered.totalWidth)} ${String(rendered.totalHeight)}"></svg>`;
	}

	if (rendered.chunks.length === 1) {
		return rendered.chunks[0]?.svg ?? "";
	}

	const groups = rendered.chunks
		.map((chunk) => `<g transform="translate(${String(chunk.x)}, ${String(chunk.y)})">${chunk.svg}</g>`)
		.join("");

	return `<svg xmlns="http://www.w3.org/2000/svg" width="${String(rendered.totalWidth)}" height="${String(rendered.totalHeight)}" viewBox="0 0 ${String(rendered.totalWidth)} ${String(rendered.totalHeight)}">${groups}</svg>`;
}

export function createDirectVisualSdk(options: TomVisualHostOptions = {}): DisposableTomVisualSDK {
	const synth = options.synth ?? new VisualSynth();
	const ownsSynth = options.synth === undefined;
	const transportListeners = new Set<(state: VisualTransportState) => void>();
	const memoryPins = new Map<string, string>();

	const emitTransport = (): VisualTransportState => {
		const state = buildTransportState(options.mixer, options.loopController);

		for (const listener of [...transportListeners]) {
			listener(state);
		}

		return state;
	};

	const unsubscribeMixer =
		options.mixer !== undefined
			? options.mixer.subscribe(() => {
					emitTransport();
				})
			: () => undefined;

	const notifyCall = (method: VisualSdkMethod, params?: unknown): void => {
		options.onSdkCall?.(method, params);
	};

	const pinKey = (kind: VisualPinEntityKind, entityId: string, visualId: string): string =>
		`${kind}:${entityId}:${visualId}`;

	return {
		async playNote(note, opts) {
			notifyCall("playNote", { note, opts });
			await synth.playNote(note, opts);
		},

		async playChord(notesOrSymbol, opts) {
			notifyCall("playChord", { notesOrSymbol, opts });
			await synth.playChord(notesOrSymbol, opts);
		},

		async stopAll() {
			notifyCall("stopAll");
			synth.stopAll();
			await Promise.resolve();
		},

		async seekStem(seconds) {
			notifyCall("seekStem", { seconds });

			if (!Number.isFinite(seconds) || seconds < 0) {
				throw new VisualSdkProtocolError(`seekStem seconds must be a non-negative number; got ${String(seconds)}`);
			}

			options.mixer?.seek(seconds);

			return Promise.resolve(emitTransport());
		},

		async setLoop(startBar, endBar) {
			notifyCall("setLoop", { startBar, endBar });

			if (!Number.isFinite(startBar) || !Number.isFinite(endBar)) {
				throw new VisualSdkProtocolError("setLoop requires finite startBar and endBar");
			}

			if (options.loopController !== undefined) {
				const loop = options.loopController.setLoop(startBar, endBar, true);
				options.mixer?.setLoopBounds({ startSec: loop.startSec, endSec: loop.endSec });
			}

			return Promise.resolve(emitTransport());
		},

		async setStemGain(stem, gain) {
			notifyCall("setStemGain", { stem, gain });

			if (!isCanonicalStemId(stem)) {
				throw new VisualSdkProtocolError(`unknown stem "${String(stem)}"`);
			}

			if (!Number.isFinite(gain)) {
				throw new VisualSdkProtocolError(`gain must be finite; got ${String(gain)}`);
			}

			const normalizedPercent = gain <= 1 && gain >= 0 ? gain * 100 : gain;
			options.mixer?.setStemGain(stem, normalizedPercent);

			return Promise.resolve(emitTransport());
		},

		async getTransportState() {
			notifyCall("getTransportState");

			return Promise.resolve(buildTransportState(options.mixer, options.loopController));
		},

		onTransportChange(cb) {
			transportListeners.add(cb);

			return () => {
				transportListeners.delete(cb);
			};
		},

		async renderAlphaTex(alphaTex, opts = {}) {
			notifyCall("renderAlphaTex", { alphaTex, opts });

			if (typeof alphaTex !== "string" || alphaTex.trim().length === 0) {
				throw new VisualSdkProtocolError("alphaTex must be a non-empty string");
			}

			const i18n = opts.i18n ?? options.i18n;

			const rendered = renderScoreSvg(alphaTex, "alphatex", {
				mode: opts.mode ?? "standard",
				width: opts.width ?? 640,
				scale: opts.scale ?? 0.9,
				theme: opts.theme ?? "light",
				...(i18n !== undefined ? { i18n } : {}),
				...(opts.romanNumeralsByBar !== undefined ? { romanNumeralsByBar: opts.romanNumeralsByBar } : {}),
			});

			const formattedChords = rendered.summary.bars.flatMap((bar) => bar.chords);

			return Promise.resolve({
				svg: combineRenderedScoreSvg(rendered),
				width: rendered.totalWidth,
				height: rendered.totalHeight,
				barCount: rendered.summary.barCount,
				formattedChords,
			});
		},

		async formatChord(symbol, opts) {
			notifyCall("formatChord", { symbol, opts });
			const parsed = parseChord(symbol);

			if (parsed === null) {
				return Promise.resolve(symbol);
			}

			const merged: FormatChordOptions = {
				style: opts?.style ?? options.i18n?.chordStyle ?? "international",
				noteNaming: opts?.noteNaming ?? options.i18n?.noteNaming ?? "letter",
				accidentals: opts?.accidentals ?? options.i18n?.accidentalStyle ?? "unicode",
			};

			return Promise.resolve(formatChord(parsed, merged));
		},

		async formatNote(note, opts) {
			notifyCall("formatNote", { note, opts });
			const parsed = parseNote(note);

			if (parsed === null) {
				return Promise.resolve(note);
			}

			const merged: FormatNoteOptions = {
				system: opts?.system ?? options.i18n?.noteNaming ?? "letter",
				accidentals: opts?.accidentals ?? options.i18n?.accidentalStyle ?? "unicode",
			};

			return Promise.resolve(formatNote(parsed, merged));
		},

		subscribeMidi(cb) {
			if (options.midiSource === undefined) {
				return () => undefined;
			}

			return options.midiSource.subscribe(cb);
		},

		subscribeMicPitch(cb) {
			if (options.micSource === undefined) {
				return () => undefined;
			}

			return options.micSource.subscribe(cb);
		},

		async pinVisual(rawInput) {
			const validated = validatePinVisualInput(rawInput);
			notifyCall("pinVisual", validated);

			if (options.onPin !== undefined) {
				return await options.onPin(validated);
			}

			if (options.pinStorage !== undefined) {
				return await options.pinStorage.savePinnedVisual(validated);
			}

			memoryPins.set(pinKey(validated.entityKind, validated.entityId, validated.visualId), validated.html);

			return {
				entityKind: validated.entityKind,
				entityId: validated.entityId,
				visualId: validated.visualId,
				title: validated.title,
			};
		},

		async listPinnedVisuals(entityKind, entityId) {
			notifyCall("listPinnedVisuals", { entityKind, entityId });

			if (!isVisualPinEntityKind(entityKind)) {
				throw new VisualSdkProtocolError(`invalid entityKind "${String(entityKind)}"`);
			}

			const safeEntityId = assertSafeVisualSegment(entityId, "entityId");

			if (options.pinStorage !== undefined) {
				return await options.pinStorage.listPinnedVisuals(entityKind, safeEntityId);
			}

			const prefix = `${entityKind}:${safeEntityId}:`;
			const ids: string[] = [];

			for (const key of memoryPins.keys()) {
				if (key.startsWith(prefix)) {
					ids.push(key.slice(prefix.length));
				}
			}

			return ids.sort((a, b) => a.localeCompare(b));
		},

		async loadPinnedVisual(entityKind, entityId, visualId) {
			notifyCall("loadPinnedVisual", { entityKind, entityId, visualId });

			if (!isVisualPinEntityKind(entityKind)) {
				throw new VisualSdkProtocolError(`invalid entityKind "${String(entityKind)}"`);
			}

			const safeEntityId = assertSafeVisualSegment(entityId, "entityId");
			const safeVisualId = assertSafeVisualSegment(visualId, "visualId");

			if (options.pinStorage !== undefined) {
				return await options.pinStorage.readPinnedVisual(entityKind, safeEntityId, safeVisualId);
			}

			return memoryPins.get(pinKey(entityKind, safeEntityId, safeVisualId)) ?? null;
		},

		dispose() {
			unsubscribeMixer();
			transportListeners.clear();

			if (ownsSynth) {
				synth.dispose();
			}
		},
	};
}

function asRecord(value: unknown): Record<string, unknown> {
	if (typeof value === "object" && value !== null && !Array.isArray(value)) {
		return value as Record<string, unknown>;
	}

	return {};
}

export interface HostBridgeOptions {
	readonly sourceFilter?: (source: unknown) => boolean;
}

export function attachVisualSdkHostBridge(
	sdk: TomVisualSDK,
	postTarget: MessagePostTarget,
	listenTarget: MessageListenTarget,
	options: HostBridgeOptions = {},
): () => void {
	const activeSubscriptions = new Map<VisualSdkEventKind, () => void>();

	const sendEvent = (event: VisualSdkEventKind, payload: unknown): void => {
		const msg: VisualSdkEventMessage = {
			channel: TOM_VISUAL_SDK_CHANNEL,
			kind: "event",
			event,
			payload,
		};

		postTarget.postMessage(msg, "*");
	};

	const ensureSubscribed = (eventKind: VisualSdkEventKind): void => {
		if (activeSubscriptions.has(eventKind)) {
			return;
		}

		switch (eventKind) {
			case "transport":
				activeSubscriptions.set(
					"transport",
					sdk.onTransportChange((state) => {
						sendEvent("transport", state);
					}),
				);

				break;
			case "midi":
				activeSubscriptions.set(
					"midi",
					sdk.subscribeMidi((ev) => {
						sendEvent("midi", ev);
					}),
				);

				break;
			case "mic":
				activeSubscriptions.set(
					"mic",
					sdk.subscribeMicPitch((ev) => {
						sendEvent("mic", ev);
					}),
				);

				break;
		}
	};

	const unsubscribeEvent = (eventKind: VisualSdkEventKind): void => {
		const unsub = activeSubscriptions.get(eventKind);

		if (unsub !== undefined) {
			unsub();
			activeSubscriptions.delete(eventKind);
		}
	};

	const dispatchRequest = async (req: VisualSdkRequestMessage): Promise<unknown> => {
		const params = asRecord(req.params);

		switch (req.method) {
			case "playNote":
				await sdk.playNote(params["note"] as string | number, params["opts"] as PlayNoteOptions | undefined);

				return null;
			case "playChord":
				await sdk.playChord(
					params["notesOrSymbol"] as string | readonly (string | number)[],
					params["opts"] as PlayChordOptions | undefined,
				);

				return null;
			case "stopAll":
				await sdk.stopAll();

				return null;
			case "seekStem":
				return sdk.seekStem(params["seconds"] as number);
			case "setLoop":
				return sdk.setLoop(params["startBar"] as number, params["endBar"] as number);
			case "setStemGain":
				return sdk.setStemGain(params["stem"] as StemId, params["gain"] as number);
			case "getTransportState":
				return sdk.getTransportState();
			case "renderAlphaTex":
				return sdk.renderAlphaTex(
					params["alphaTex"] as string,
					params["opts"] as RenderAlphaTexOptions | undefined,
				);
			case "formatChord":
				return sdk.formatChord(params["symbol"] as string, params["opts"] as FormatChordOptions | undefined);
			case "formatNote":
				return sdk.formatNote(params["note"] as string, params["opts"] as FormatNoteOptions | undefined);
			case "pinVisual":
				return sdk.pinVisual(params as unknown as PinVisualInput);
			case "listPinnedVisuals":
				return sdk.listPinnedVisuals(params["entityKind"] as VisualPinEntityKind, params["entityId"] as string);
			case "loadPinnedVisual":
				return sdk.loadPinnedVisual(
					params["entityKind"] as VisualPinEntityKind,
					params["entityId"] as string,
					params["visualId"] as string,
				);
			case "subscribe": {
				const ev = params["event"];

				if (ev !== "transport" && ev !== "midi" && ev !== "mic") {
					throw new VisualSdkProtocolError(`invalid event kind "${String(ev)}"`);
				}

				ensureSubscribed(ev);

				return true;
			}

			case "unsubscribe": {
				const ev = params["event"];

				if (ev !== "transport" && ev !== "midi" && ev !== "mic") {
					throw new VisualSdkProtocolError(`invalid event kind "${String(ev)}"`);
				}

				unsubscribeEvent(ev);

				return true;
			}
		}
	};

	const onMessage = (event: MessageEventLike): void => {
		if (options.sourceFilter !== undefined && !options.sourceFilter(event.source)) {
			return;
		}

		if (!isVisualSdkRequest(event.data)) {
			return;
		}

		let req: VisualSdkRequestMessage;

		try {
			req = parseVisualSdkRequest(event.data);
		} catch (error) {
			const errMsg = error instanceof Error ? error.message : String(error);

			const id =
				typeof (event.data as { id?: unknown }).id === "string" ? (event.data as { id: string }).id : "unknown";

			const res: VisualSdkResponseMessage = {
				channel: TOM_VISUAL_SDK_CHANNEL,
				kind: "response",
				id,
				ok: false,
				error: errMsg,
			};

			postTarget.postMessage(res, "*");

			return;
		}

		void dispatchRequest(req)
			.then((result) => {
				const res: VisualSdkResponseMessage = {
					channel: TOM_VISUAL_SDK_CHANNEL,
					kind: "response",
					id: req.id,
					ok: true,
					result,
				};

				postTarget.postMessage(res, "*");
			})
			.catch((error: unknown) => {
				const res: VisualSdkResponseMessage = {
					channel: TOM_VISUAL_SDK_CHANNEL,
					kind: "response",
					id: req.id,
					ok: false,
					error: error instanceof Error ? error.message : String(error),
				};

				postTarget.postMessage(res, "*");
			});
	};

	listenTarget.addEventListener("message", onMessage);

	return () => {
		listenTarget.removeEventListener("message", onMessage);

		for (const unsub of activeSubscriptions.values()) {
			unsub();
		}

		activeSubscriptions.clear();
	};
}

export function createIframeVisualSdkClient(
	postTarget: MessagePostTarget,
	listenTarget: MessageListenTarget,
): DisposableTomVisualSDK {
	let seq = 0;

	const pending = new Map<
		string,
		{ readonly resolve: (value: unknown) => void; readonly reject: (error: Error) => void }
	>();

	const transportListeners = new Set<(state: VisualTransportState) => void>();
	const midiListeners = new Set<(event: MidiNoteEvent) => void>();
	const micListeners = new Set<(event: MicPitchEvent) => void>();

	const call = async <T>(method: VisualSdkMethod, params?: unknown): Promise<T> => {
		seq += 1;
		const id = `tvs-${String(seq)}`;

		return new Promise<T>((resolve, reject) => {
			pending.set(id, {
				resolve: (value) => {
					resolve(value as T);
				},
				reject,
			});

			const req: VisualSdkRequestMessage = {
				channel: TOM_VISUAL_SDK_CHANNEL,
				kind: "request",
				id,
				method,
				...(params !== undefined ? { params } : {}),
			};

			postTarget.postMessage(req, "*");
		});
	};

	const onMessage = (event: MessageEventLike): void => {
		if (isVisualSdkResponse(event.data)) {
			const entry = pending.get(event.data.id);

			if (entry !== undefined) {
				pending.delete(event.data.id);

				if (event.data.ok) {
					entry.resolve(event.data.result);
				} else {
					entry.reject(new VisualSdkProtocolError(event.data.error));
				}
			}

			return;
		}

		if (isVisualSdkEvent(event.data)) {
			switch (event.data.event) {
				case "transport":
					for (const cb of [...transportListeners]) {
						cb(event.data.payload as VisualTransportState);
					}

					break;
				case "midi":
					for (const cb of [...midiListeners]) {
						cb(event.data.payload as MidiNoteEvent);
					}

					break;
				case "mic":
					for (const cb of [...micListeners]) {
						cb(event.data.payload as MicPitchEvent);
					}

					break;
			}
		}
	};

	listenTarget.addEventListener("message", onMessage);

	const subscribeChannel = <T>(
		eventKind: VisualSdkEventKind,
		set: Set<(payload: T) => void>,
		cb: (payload: T) => void,
	): (() => void) => {
		const wasEmpty = set.size === 0;
		set.add(cb);

		if (wasEmpty) {
			void call("subscribe", { event: eventKind }).catch(() => undefined);
		}

		return () => {
			set.delete(cb);

			if (set.size === 0) {
				void call("unsubscribe", { event: eventKind }).catch(() => undefined);
			}
		};
	};

	return {
		async playNote(note, opts) {
			await call("playNote", { note, opts });
		},
		async playChord(notesOrSymbol, opts) {
			await call("playChord", { notesOrSymbol, opts });
		},
		async stopAll() {
			await call("stopAll");
		},
		async seekStem(seconds) {
			return call<VisualTransportState>("seekStem", { seconds });
		},
		async setLoop(startBar, endBar) {
			return call<VisualTransportState>("setLoop", { startBar, endBar });
		},
		async setStemGain(stem, gain) {
			return call<VisualTransportState>("setStemGain", { stem, gain });
		},
		async getTransportState() {
			return call<VisualTransportState>("getTransportState");
		},
		onTransportChange(cb) {
			return subscribeChannel("transport", transportListeners, cb);
		},
		async renderAlphaTex(alphaTex, opts) {
			return call<RenderAlphaTexResult>("renderAlphaTex", { alphaTex, opts });
		},
		async formatChord(symbol, opts) {
			return call<string>("formatChord", { symbol, opts });
		},
		async formatNote(note, opts) {
			return call<string>("formatNote", { note, opts });
		},
		subscribeMidi(cb) {
			return subscribeChannel("midi", midiListeners, cb);
		},
		subscribeMicPitch(cb) {
			return subscribeChannel("mic", micListeners, cb);
		},
		async pinVisual(input) {
			return call<PinnedVisualSummary>("pinVisual", input);
		},
		async listPinnedVisuals(entityKind, entityId) {
			return call<readonly string[]>("listPinnedVisuals", { entityKind, entityId });
		},
		async loadPinnedVisual(entityKind, entityId, visualId) {
			return call<string | null>("loadPinnedVisual", { entityKind, entityId, visualId });
		},
		dispose() {
			listenTarget.removeEventListener("message", onMessage);

			for (const entry of pending.values()) {
				entry.reject(new VisualSdkProtocolError("Visual SDK client disposed"));
			}

			pending.clear();
			transportListeners.clear();
			midiListeners.clear();
			micListeners.clear();
		},
	};
}

export function buildVisualSdkThemeCss(theme: "light" | "dark" | "system" = "system"): string {
	const darkTokens = `
	--tom-main: #e67e55;
	--tom-main-strong: #f09572;
	--tom-on-main: #141210;
	--tom-ink: #f4efe6;
	--tom-ink-2: #b8aea1;
	--tom-ink-3: #8f8578;
	--tom-canvas: #141210;
	--tom-surface: #1d1a17;
	--tom-raised: #24201c;
	--tom-sunken: #181512;
	--tom-sunken-2: #28231e;
	--tom-line: #2e2923;
	--tom-line-2: #403830;
	--tom-good: #4bb280;
	--tom-good-soft: #1f3329;
	--tom-warn: #e09a42;
	--tom-warn-soft: #332718;
	--tom-bad: #e3675b;
	--tom-main-soft: color-mix(in oklab, var(--tom-main) 15%, var(--tom-surface));
	color-scheme: dark;`;

	let themeOverride = "";

	if (theme === "dark") {
		themeOverride = `:root {${darkTokens}\n}`;
	} else if (theme === "system") {
		themeOverride = `@media (prefers-color-scheme: dark) {\n:root {${darkTokens}\n}\n}`;
	}

	return `<style data-tom-visual-theme="bossa-studio">
:root {
	--tom-main: #a84420;
	--tom-main-strong: #8c3618;
	--tom-on-main: #ffffff;
	--tom-ink: #1c1915;
	--tom-ink-2: #5c5449;
	--tom-ink-3: #665d51;
	--tom-canvas: #f8f4ec;
	--tom-surface: #fffdf8;
	--tom-raised: #fffdf8;
	--tom-sunken: #f1ebe0;
	--tom-sunken-2: #e7dfd1;
	--tom-line: #e4dbcd;
	--tom-line-2: #d0c4b2;
	--tom-good: #1c6e49;
	--tom-good-soft: color-mix(in oklab, var(--tom-good) 12%, var(--tom-surface));
	--tom-warn: #b5630a;
	--tom-warn-soft: color-mix(in oklab, var(--tom-warn) 12%, var(--tom-surface));
	--tom-bad: #b83227;
	--tom-main-soft: color-mix(in oklab, var(--tom-main) 11%, var(--tom-surface));
	--tom-chart-1: var(--tom-main);
	--tom-chart-2: #2d6f8a;
	--tom-chart-3: #c9882b;
	--tom-chart-4: #2e7d5b;
	--tom-font: "Plus Jakarta Sans", system-ui, -apple-system, sans-serif;
	--tom-font-display: "Fraunces", Georgia, serif;
	--tom-font-mono: "JetBrains Mono", ui-monospace, monospace;
	color-scheme: light;
}
:root[data-tom-theme="dark"] {${darkTokens}
}
${themeOverride}
*, *::before, *::after { box-sizing: border-box; }
html, body {
	margin: 0;
	padding: 0;
	background: var(--tom-canvas);
	color: var(--tom-ink);
	font-family: var(--tom-font);
	font-size: 14px;
	-webkit-font-smoothing: antialiased;
}
</style>`;
}

export function buildVisualSdkBootstrapScript(): string {
	return `<script data-tom-visual-sdk="v1">
(function () {
	if (window.tomVisual) { return; }
	var CHANNEL = ${JSON.stringify(TOM_VISUAL_SDK_CHANNEL)};
	var inHostFrame = window.parent && window.parent !== window;
	var seq = 0;
	var pending = new Map();
	var listeners = { transport: new Set(), midi: new Set(), mic: new Set() };
	var localCtx = null;
	var activeOscs = new Set();

	function callHost(method, params) {
		seq += 1;
		var id = "tvs-" + String(seq);
		return new Promise(function (resolve, reject) {
			pending.set(id, { resolve: resolve, reject: reject });
			window.parent.postMessage({ channel: CHANNEL, kind: "request", id: id, method: method, params: params }, "*");
		});
	}

	window.addEventListener("message", function (event) {
		var data = event.data;
		if (!data || data.channel !== CHANNEL) { return; }
		if (data.kind === "response" && pending.has(data.id)) {
			var entry = pending.get(data.id);
			pending.delete(data.id);
			if (data.ok) { entry.resolve(data.result); }
			else { entry.reject(new Error(data.error || "Tom Visual SDK error")); }
			return;
		}
		if (data.kind === "event" && listeners[data.event]) {
			listeners[data.event].forEach(function (cb) { cb(data.payload); });
		}
	});

	function standaloneMidi(note) {
		if (typeof note === "number") { return Math.max(0, Math.min(127, Math.round(note))); }
		var map = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
		var m = String(note).trim().match(/^([A-Ga-g])([#b♯♭]?)(-?\\d)?$/);
		if (!m) { return 60; }
		var base = map[m[1].toUpperCase()] || 0;
		var acc = m[2] === "#" || m[2] === "♯" ? 1 : (m[2] === "b" || m[2] === "♭" ? -1 : 0);
		var oct = m[3] !== undefined ? Number(m[3]) : 4;
		return (oct + 1) * 12 + base + acc;
	}

	function standalonePlayMidi(midi, durationSec, delaySec) {
		try {
			var Ctor = window.AudioContext || window.webkitAudioContext;
			if (!Ctor) { return; }
			if (!localCtx) { localCtx = new Ctor(); }
			if (localCtx.state === "suspended" && localCtx.resume) { localCtx.resume().catch(function () {}); }
			var now = localCtx.currentTime + (delaySec || 0);
			var osc = localCtx.createOscillator();
			var gain = localCtx.createGain();
			osc.type = "triangle";
			osc.frequency.setValueAtTime(440 * Math.pow(2, (midi - 69) / 12), now);
			gain.gain.setValueAtTime(0.0001, now);
			gain.gain.exponentialRampToValueAtTime(0.14, now + 0.015);
			gain.gain.exponentialRampToValueAtTime(0.0001, now + (durationSec || 0.7));
			osc.connect(gain);
			gain.connect(localCtx.destination);
			activeOscs.add(osc);
			osc.onended = function () { activeOscs.delete(osc); };
			osc.start(now);
			osc.stop(now + (durationSec || 0.7) + 0.03);
		} catch (_) {}
	}

	function subscribeEvent(kind, cb) {
		var set = listeners[kind];
		var first = set.size === 0;
		set.add(cb);
		if (first && inHostFrame) { callHost("subscribe", { event: kind }).catch(function () {}); }
		return function () {
			set.delete(cb);
			if (set.size === 0 && inHostFrame) { callHost("unsubscribe", { event: kind }).catch(function () {}); }
		};
	}

	window.tomVisual = {
		playNote: function (note, opts) {
			if (inHostFrame) { return callHost("playNote", { note: note, opts: opts }); }
			standalonePlayMidi(standaloneMidi(note), opts && opts.durationSec, opts && opts.delaySec);
			return Promise.resolve();
		},
		playChord: function (notesOrSymbol, opts) {
			if (inHostFrame) { return callHost("playChord", { notesOrSymbol: notesOrSymbol, opts: opts }); }
			var list = Array.isArray(notesOrSymbol) ? notesOrSymbol : [notesOrSymbol];
			list.forEach(function (n, i) { standalonePlayMidi(standaloneMidi(n), (opts && opts.durationSec) || 1.0, i * 0.025); });
			return Promise.resolve();
		},
		stopAll: function () {
			if (inHostFrame) { return callHost("stopAll"); }
			activeOscs.forEach(function (osc) { try { osc.stop(); } catch (_) {} });
			activeOscs.clear();
			return Promise.resolve();
		},
		seekStem: function (seconds) {
			return inHostFrame ? callHost("seekStem", { seconds: seconds }) : Promise.resolve({ playing: false, currentTimeSec: seconds, durationSec: 0, rate: 1, semitones: 0, loop: null, stemGains: {} });
		},
		setLoop: function (startBar, endBar) {
			return inHostFrame ? callHost("setLoop", { startBar: startBar, endBar: endBar }) : Promise.resolve({ playing: false, currentTimeSec: 0, durationSec: 0, rate: 1, semitones: 0, loop: { startBar: startBar, endBar: endBar, startSec: 0, endSec: 0, enabled: true }, stemGains: {} });
		},
		setStemGain: function (stem, gain) {
			return inHostFrame ? callHost("setStemGain", { stem: stem, gain: gain }) : Promise.resolve({ playing: false, currentTimeSec: 0, durationSec: 0, rate: 1, semitones: 0, loop: null, stemGains: {} });
		},
		getTransportState: function () {
			return inHostFrame ? callHost("getTransportState") : Promise.resolve({ playing: false, currentTimeSec: 0, durationSec: 0, rate: 1, semitones: 0, loop: null, stemGains: {} });
		},
		onTransportChange: function (cb) { return subscribeEvent("transport", cb); },
		renderAlphaTex: function (alphaTex, opts) {
			return inHostFrame ? callHost("renderAlphaTex", { alphaTex: alphaTex, opts: opts }) : Promise.resolve({ svg: "", width: 0, height: 0, barCount: 0, formattedChords: [] });
		},
		formatChord: function (symbol, opts) {
			return inHostFrame ? callHost("formatChord", { symbol: symbol, opts: opts }) : Promise.resolve(String(symbol));
		},
		formatNote: function (note, opts) {
			return inHostFrame ? callHost("formatNote", { note: note, opts: opts }) : Promise.resolve(String(note));
		},
		subscribeMidi: function (cb) { return subscribeEvent("midi", cb); },
		subscribeMicPitch: function (cb) { return subscribeEvent("mic", cb); },
		pinVisual: function (input) {
			return inHostFrame ? callHost("pinVisual", input) : Promise.resolve({ entityKind: input.entityKind, entityId: input.entityId, visualId: input.visualId, title: input.title });
		},
		listPinnedVisuals: function (entityKind, entityId) {
			return inHostFrame ? callHost("listPinnedVisuals", { entityKind: entityKind, entityId: entityId }) : Promise.resolve([]);
		},
		loadPinnedVisual: function (entityKind, entityId, visualId) {
			return inHostFrame ? callHost("loadPinnedVisual", { entityKind: entityKind, entityId: entityId, visualId: visualId }) : Promise.resolve(null);
		}
	};
})();
</script>`;
}

function escapeHtmlAttr(value: string): string {
	return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export interface WrapVisualHtmlOptions {
	readonly title?: string;
	readonly theme?: "light" | "dark" | "system";
	readonly scriptNonce?: string;
}

function applyScriptNonce(html: string, nonce: string | undefined): string {
	if (nonce === undefined || nonce.length === 0) {
		return html;
	}

	const escaped = escapeHtmlAttr(nonce);

	return html.replace(/<script(?![^>]*\bnonce=)([^>]*)>/gi, `<script nonce="${escaped}"$1>`);
}

export function wrapVisualHtmlDocument(html: string, options: WrapVisualHtmlOptions = {}): string {
	const theme = options.theme ?? "system";
	const title = options.title ?? "Tom Visual";
	const hasTheme = html.includes('data-tom-visual-theme="bossa-studio"');
	const hasSdk = html.includes('data-tom-visual-sdk="v1"');

	const headInjection = `${hasTheme ? "" : buildVisualSdkThemeCss(theme)}\n${hasSdk ? "" : buildVisualSdkBootstrapScript()}`;

	if (/<!doctype\s+html>/i.test(html) || /<html[\s>]/i.test(html)) {
		if (headInjection.trim().length === 0) {
			return applyScriptNonce(html, options.scriptNonce);
		}

		if (/<head[\s>]/i.test(html)) {
			return applyScriptNonce(html.replace(/<head([^>]*)>/i, `<head$1>\n${headInjection}`), options.scriptNonce);
		}

		return applyScriptNonce(
			html.replace(/<html([^>]*)>/i, `<html$1><head>${headInjection}</head>`),
			options.scriptNonce,
		);
	}

	const themeAttr = theme === "light" || theme === "dark" ? ` data-tom-theme="${theme}"` : "";

	const doc = `<!doctype html>
<html lang="en"${themeAttr}>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtmlAttr(title)}</title>
${buildVisualSdkThemeCss(theme)}
${buildVisualSdkBootstrapScript()}
</head>
<body>
${html}
</body>
</html>`;

	return applyScriptNonce(doc, options.scriptNonce);
}
