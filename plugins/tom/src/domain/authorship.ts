export type CompositionAuthorship =
	| {
			readonly author: "human";
			readonly source: "human-written";
	  }
	| {
			readonly author: "human";
			readonly source: "human-take-transcription";
			readonly takeId: string;
	  };

export interface CompositionVersionSnapshot {
	readonly version: number;
	readonly createdAt: string;
	readonly authorship: CompositionAuthorship;
	readonly lyrics: string;
	readonly lyricsFile: string;
	readonly chordNotes?: string;
	readonly melodyNotes?: string;
	readonly notes?: string;
}

const FORBIDDEN_AI_KEYS: readonly string[] = [
	"aiSuggestion",
	"aiSuggestions",
	"aiDraft",
	"aiGenerated",
	"generatedLyrics",
	"generatedMelody",
	"generatedHarmony",
	"suggestedLyrics",
	"suggestedMelody",
	"suggestedHarmony",
];

export class HumanAuthorshipError extends Error {
	readonly field: string;

	constructor(field: string, message: string) {
		super(`${field}: ${message}`);
		this.name = "HumanAuthorshipError";
		this.field = field;
	}
}

export function assertNoAiCompositionFields(record: Record<string, unknown>, field: string): void {
	for (const key of FORBIDDEN_AI_KEYS) {
		if (record[key] !== undefined) {
			throw new HumanAuthorshipError(
				`${field}.${key}`,
				"AI-generated or AI-suggested composition material is forbidden; compositions are strictly human-authored",
			);
		}
	}
}

export function assertHumanCompositionAuthorship(
	value: unknown,
	field: string,
	options?: { readonly knownTakeIds?: ReadonlySet<string> },
): CompositionAuthorship {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new HumanAuthorshipError(field, 'authorship must be an object with author: "human"');
	}

	const record = value as Record<string, unknown>;
	assertNoAiCompositionFields(record, field);

	if (record["author"] !== "human") {
		throw new HumanAuthorshipError(`${field}.author`, 'compositions must be human-authored (author must be "human")');
	}

	const source = record["source"];

	if (source === "human-written") {
		if (record["takeId"] !== undefined) {
			throw new HumanAuthorshipError(
				`${field}.takeId`,
				'takeId is only allowed when source is "human-take-transcription"',
			);
		}

		return {
			author: "human",
			source: "human-written",
		};
	}

	if (source === "human-take-transcription") {
		const takeId = record["takeId"];

		if (typeof takeId !== "string" || takeId.trim().length === 0) {
			throw new HumanAuthorshipError(
				`${field}.takeId`,
				"human-take-transcription requires a non-empty takeId referencing the user's own recorded take",
			);
		}

		if (options?.knownTakeIds !== undefined && !options.knownTakeIds.has(takeId)) {
			throw new HumanAuthorshipError(
				`${field}.takeId`,
				`takeId "${takeId}" does not match any recorded take on this composition`,
			);
		}

		return {
			author: "human",
			source: "human-take-transcription",
			takeId,
		};
	}

	throw new HumanAuthorshipError(
		`${field}.source`,
		'source must be "human-written" or "human-take-transcription"; AI-generated or AI-suggested composition material is forbidden',
	);
}

function authorshipEquals(a: CompositionAuthorship, b: CompositionAuthorship): boolean {
	if (a.source !== b.source) {
		return false;
	}

	if (a.source === "human-take-transcription" && b.source === "human-take-transcription") {
		return a.takeId === b.takeId;
	}

	return true;
}

export function assertOriginalVersionImmutable(
	existing: CompositionVersionSnapshot,
	next: CompositionVersionSnapshot,
	field = "composition.originalVersion",
): void {
	const unchanged =
		existing.version === next.version &&
		existing.createdAt === next.createdAt &&
		authorshipEquals(existing.authorship, next.authorship) &&
		existing.lyrics === next.lyrics &&
		existing.lyricsFile === next.lyricsFile &&
		existing.chordNotes === next.chordNotes &&
		existing.melodyNotes === next.melodyNotes &&
		existing.notes === next.notes;

	if (!unchanged) {
		throw new HumanAuthorshipError(field, "originalVersion (v1) is immutable once created");
	}
}
