import type { ScoreSyncPoint } from "../domain/index.ts";
import { timeSecToBarBeat } from "./sync.ts";
import type { ScoreNote, ScoreNoteEvents } from "./types.ts";

export interface SoundingNotes {
	readonly bar: number;
	readonly beat: number;
	readonly now: readonly ScoreNote[];
	readonly next: readonly ScoreNote[];
}

const ONSET_SLACK_SEC = 0.005;

function byString(notes: readonly ScoreNote[]): ScoreNote[] {
	const kept = new Map<string, ScoreNote>();

	for (const note of notes) {
		kept.set(note.string === undefined ? `m${String(note.midi)}` : `s${String(note.string)}`, note);
	}

	return [...kept.values()];
}

/**
 * The score's notes sounding at `timeSec` of the playback clock and those struck next, placed on the score through
 * its sync points as the playhead is. A later onset on a string replaces an earlier one still ringing there.
 */
export function soundingAt(
	events: ScoreNoteEvents,
	timeSec: number,
	syncPoints: readonly ScoreSyncPoint[] = [],
): SoundingNotes {
	const position = timeSecToBarBeat(timeSec, syncPoints, events.tempo, events.barCount, events.beatsPerBar);
	const beats = (position.bar - 1 + position.progressInBar) * events.beatsPerBar;
	const scoreSec = (beats * 60) / events.tempo + ONSET_SLACK_SEC;

	const now = events.events.filter(
		(event) => event.timeSec <= scoreSec && scoreSec < event.timeSec + event.durationSec,
	);

	const next = events.events.find((event) => event.timeSec > scoreSec);

	return {
		bar: position.bar,
		beat: position.beat,
		now: byString(now.flatMap((event) => event.notes)),
		next: next?.notes ?? [],
	};
}
