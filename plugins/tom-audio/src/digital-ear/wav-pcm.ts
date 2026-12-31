import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DigitalEarError } from "./types.ts";

export interface WavAudioData {
	readonly sampleRate: number;
	readonly channels: number;
	readonly frames: number;
	readonly channelData: readonly Float64Array[];
}

export interface WriteWavOptions {
	readonly sampleRate: number;
	readonly channelData: readonly Float64Array[];
	readonly bitDepth?: 16 | 32;
}

export async function readWavFile(filePath: string): Promise<WavAudioData> {
	const buf = await readFile(filePath);

	if (buf.byteLength < 44) {
		throw new DigitalEarError(`WAV file too short: "${filePath}"`);
	}

	const riff = buf.toString("ascii", 0, 4);
	const wave = buf.toString("ascii", 8, 12);

	if (riff !== "RIFF" || wave !== "WAVE") {
		throw new DigitalEarError(`Unsupported audio header in "${filePath}"; expected RIFF/WAVE.`);
	}

	let offset = 12;
	let audioFormat = 0;
	let channels = 0;
	let sampleRate = 0;
	let bitsPerSample = 0;
	let dataStart = -1;
	let dataLength = 0;

	while (offset + 8 <= buf.byteLength) {
		const chunkId = buf.toString("ascii", offset, offset + 4);
		const chunkSize = buf.readUInt32LE(offset + 4);
		const chunkDataOffset = offset + 8;

		if (chunkId === "fmt " && chunkSize >= 16 && chunkDataOffset + 16 <= buf.byteLength) {
			audioFormat = buf.readUInt16LE(chunkDataOffset);
			channels = buf.readUInt16LE(chunkDataOffset + 2);
			sampleRate = buf.readUInt32LE(chunkDataOffset + 4);
			bitsPerSample = buf.readUInt16LE(chunkDataOffset + 14);
		} else if (chunkId === "data") {
			dataStart = chunkDataOffset;
			dataLength = Math.min(chunkSize, buf.byteLength - chunkDataOffset);
			break;
		}

		offset = chunkDataOffset + chunkSize + (chunkSize % 2);
	}

	if (dataStart < 0 || channels < 1 || sampleRate < 1 || bitsPerSample < 8) {
		throw new DigitalEarError(`Malformed WAV chunks in "${filePath}".`);
	}

	const bytesPerSample = bitsPerSample / 8;
	const frameStride = bytesPerSample * channels;

	if (!Number.isInteger(bytesPerSample) || frameStride <= 0) {
		throw new DigitalEarError(`Unsupported bit depth ${String(bitsPerSample)} in "${filePath}".`);
	}

	const frames = Math.floor(dataLength / frameStride);
	const channelData = Array.from({ length: channels }, () => new Float64Array(frames));

	for (let frame = 0; frame < frames; frame += 1) {
		const frameOffset = dataStart + frame * frameStride;

		for (let ch = 0; ch < channels; ch += 1) {
			const sampleOffset = frameOffset + ch * bytesPerSample;
			let sample: number;

			if (audioFormat === 1 && bitsPerSample === 16) {
				sample = buf.readInt16LE(sampleOffset) / 32768;
			} else if (audioFormat === 1 && bitsPerSample === 24) {
				const b0 = buf[sampleOffset] ?? 0;
				const b1 = buf[sampleOffset + 1] ?? 0;
				const b2 = buf[sampleOffset + 2] ?? 0;
				let val = b0 | (b1 << 8) | (b2 << 16);

				if ((val & 0x800000) !== 0) {
					val |= ~0xffffff;
				}

				sample = val / 8388608;
			} else if (audioFormat === 1 && bitsPerSample === 32) {
				sample = buf.readInt32LE(sampleOffset) / 2147483648;
			} else if (audioFormat === 3 && bitsPerSample === 32) {
				sample = buf.readFloatLE(sampleOffset);
			} else {
				throw new DigitalEarError(
					`Unsupported WAV encoding (format=${String(audioFormat)}, bits=${String(bitsPerSample)}) in "${filePath}".`,
				);
			}

			const target = channelData[ch];

			if (target !== undefined) {
				target[frame] = sample;
			}
		}
	}

	return {
		sampleRate,
		channels,
		frames,
		channelData,
	};
}

export async function writeWavFile(filePath: string, options: WriteWavOptions): Promise<void> {
	const channels = options.channelData.length;

	if (channels < 1) {
		throw new DigitalEarError("writeWavFile requires at least one channel.");
	}

	const firstChannel = options.channelData[0];

	if (firstChannel === undefined) {
		throw new DigitalEarError("writeWavFile requires non-empty channelData.");
	}

	const frames = firstChannel.length;
	const bitDepth = options.bitDepth ?? 32;
	const isFloat = bitDepth === 32;
	const audioFormat = isFloat ? 3 : 1;
	const bytesPerSample = bitDepth / 8;
	const blockAlign = channels * bytesPerSample;
	const byteRate = options.sampleRate * blockAlign;
	const dataSize = frames * blockAlign;
	const buf = Buffer.alloc(44 + dataSize);

	buf.write("RIFF", 0, "ascii");
	buf.writeUInt32LE(36 + dataSize, 4);
	buf.write("WAVE", 8, "ascii");
	buf.write("fmt ", 12, "ascii");
	buf.writeUInt32LE(16, 16);
	buf.writeUInt16LE(audioFormat, 20);
	buf.writeUInt16LE(channels, 22);
	buf.writeUInt32LE(options.sampleRate, 24);
	buf.writeUInt32LE(byteRate, 28);
	buf.writeUInt16LE(blockAlign, 32);
	buf.writeUInt16LE(bitDepth, 34);
	buf.write("data", 36, "ascii");
	buf.writeUInt32LE(dataSize, 40);

	for (let frame = 0; frame < frames; frame += 1) {
		const frameOffset = 44 + frame * blockAlign;

		for (let ch = 0; ch < channels; ch += 1) {
			const channel = options.channelData[ch];
			const raw = channel?.[frame] ?? 0;
			const sampleOffset = frameOffset + ch * bytesPerSample;

			if (isFloat) {
				buf.writeFloatLE(raw, sampleOffset);
			} else {
				const clamped = Math.max(-1, Math.min(1, raw));
				const intVal = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
				buf.writeInt16LE(Math.max(-32768, Math.min(32767, intVal)), sampleOffset);
			}
		}
	}

	await mkdir(path.dirname(filePath), { recursive: true });
	await writeFile(filePath, buf);
}
