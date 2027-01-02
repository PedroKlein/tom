import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { StemMixer } from "../src/audio/index.ts";
import { createRecordingMedia, type MediaElementLike } from "../src/stages/index.ts";

function element(duration = 60): MediaElementLike & { playing: boolean } {
	return {
		currentTime: 0,
		duration,
		playbackRate: 1,
		volume: 1,
		muted: false,
		playing: false,
		play() {
			this.playing = true;
		},
		pause() {
			this.playing = false;
		},
	};
}

describe("A learned recording plays through the Stage's transport", () => {
	it("plays the stems under the muted video, mixes them by mute and solo, and slows down keeping pitch", () => {
		const video = element();
		const guitar = element();
		const other = element();

		const media = createRecordingMedia({
			stems: new Map([
				["guitar", guitar],
				["other", other],
			]),
			video,
		});

		const mixer = new StemMixer();

		mixer.attachExternalMedia(media);

		mixer.subscribe((snap) => {
			media.setGains(snap.effectiveGains);
		});

		assert.equal(video.muted, true);
		mixer.seek(12);
		mixer.play();

		assert.deepEqual(
			[video, guitar, other].map((entry) => [entry.playing, entry.currentTime]),
			[
				[true, 12],
				[true, 12],
				[true, 12],
			],
		);

		mixer.toggleSolo("guitar");
		assert.deepEqual([guitar.volume, other.volume], [1, 0]);
		mixer.toggleSolo("guitar");
		mixer.toggleMute("guitar");
		assert.deepEqual([guitar.volume, other.volume], [0, 1]);

		mixer.setPlaybackRate(0.75);

		assert.deepEqual(
			[video, guitar, other].map((entry) => [entry.playbackRate, entry.preservesPitch]),
			[
				[0.75, true],
				[0.75, true],
				[0.75, true],
			],
		);

		mixer.pause();
		assert.equal(guitar.playing, false);
	});

	it("keeps the stems on the clock and loops a section", () => {
		const guitar = element();
		const other = element();

		const media = createRecordingMedia({
			stems: new Map([
				["guitar", guitar],
				["other", other],
			]),
		});

		media.setLoop({ startSec: 8, endSec: 31 });
		guitar.currentTime = 20;
		other.currentTime = 19.5;
		media.tick();
		assert.equal(other.currentTime, 20);

		other.currentTime = 20.05;
		media.tick();
		assert.equal(other.currentTime, 20.05);

		guitar.currentTime = 31.02;
		media.tick();
		assert.deepEqual([guitar.currentTime, other.currentTime], [8, 8]);
		assert.equal(media.getCurrentTime(), 8);
	});

	it("plays the whole mix when there are no stems", () => {
		const mix = element(42);
		const media = createRecordingMedia({ stems: new Map(), mix });

		assert.equal(media.backingTrackDuration, 42);
		media.masterVolume = 0.5;
		media.play();
		assert.deepEqual([mix.playing, mix.volume], [true, 0.5]);
	});
});
