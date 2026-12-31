import type { MicPitchEvent, MidiNoteEvent } from "./protocol.ts";
import { midiToNoteName } from "./synth.ts";

export interface MidiInputSource {
	subscribe(listener: (event: MidiNoteEvent) => void): () => void;
}

export interface MicPitchSource {
	subscribe(listener: (event: MicPitchEvent) => void): () => void;
}

export interface MockMidiController {
	readonly source: MidiInputSource;
	emit(event: MidiNoteEvent): void;
	listenerCount(): number;
}

export interface MockMicPitchController {
	readonly source: MicPitchSource;
	emit(event: MicPitchEvent): void;
	listenerCount(): number;
}

export function createMockMidiSource(): MockMidiController {
	const listeners = new Set<(event: MidiNoteEvent) => void>();

	return {
		source: {
			subscribe(listener) {
				listeners.add(listener);

				return () => {
					listeners.delete(listener);
				};
			},
		},
		emit(event) {
			for (const listener of [...listeners]) {
				listener(event);
			}
		},
		listenerCount() {
			return listeners.size;
		},
	};
}

export function createMockMicPitchSource(): MockMicPitchController {
	const listeners = new Set<(event: MicPitchEvent) => void>();

	return {
		source: {
			subscribe(listener) {
				listeners.add(listener);

				return () => {
					listeners.delete(listener);
				};
			},
		},
		emit(event) {
			for (const listener of [...listeners]) {
				listener(event);
			}
		},
		listenerCount() {
			return listeners.size;
		},
	};
}

interface WebMidiMessageLike {
	readonly data: Uint8Array | null;
	readonly timeStamp: number;
}

interface WebMidiInputLike {
	addEventListener(type: "midimessage", listener: (event: WebMidiMessageLike) => void): void;
	removeEventListener(type: "midimessage", listener: (event: WebMidiMessageLike) => void): void;
}

interface WebMidiAccessLike {
	readonly inputs: { values(): IterableIterator<WebMidiInputLike> };
}

export function createWebMidiSource(): MidiInputSource {
	return {
		subscribe(listener) {
			let disposed = false;
			const cleanups: (() => void)[] = [];

			const nav = globalThis.navigator as { requestMIDIAccess?: () => Promise<WebMidiAccessLike> } | undefined;

			if (typeof nav?.requestMIDIAccess !== "function") {
				return () => undefined;
			}

			void nav
				.requestMIDIAccess()
				.then((access) => {
					if (disposed) {
						return;
					}

					for (const input of access.inputs.values()) {
						const handler = (msg: WebMidiMessageLike): void => {
							const data = msg.data;

							if (data === null || data.length < 3) {
								return;
							}

							const status = data[0] ?? 0;
							const note = data[1] ?? 0;
							const velocity = data[2] ?? 0;
							const command = status & 0xf0;
							const channel = (status & 0x0f) + 1;

							if (command === 0x90 && velocity > 0) {
								listener({
									type: "noteon",
									note,
									noteName: midiToNoteName(note),
									velocity,
									channel,
									timestamp: msg.timeStamp,
								});
							} else if (command === 0x80 || (command === 0x90 && velocity === 0)) {
								listener({
									type: "noteoff",
									note,
									noteName: midiToNoteName(note),
									velocity: 0,
									channel,
									timestamp: msg.timeStamp,
								});
							}
						};

						input.addEventListener("midimessage", handler);

						cleanups.push(() => {
							input.removeEventListener("midimessage", handler);
						});
					}
				})
				.catch(() => undefined);

			return () => {
				disposed = true;

				for (const cleanup of cleanups) {
					cleanup();
				}

				cleanups.length = 0;
			};
		},
	};
}
