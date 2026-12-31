import {
	REFERENCE_PURPOSES,
	type ReferencePurpose,
	RHYTHM_SUBDIVISIONS,
	type RhythmSubdivision,
	SONG_STATES,
	type SongState,
} from "../domain/index.ts";
import type { ObsidianFrontmatter, ObsidianImportWarning, ObsidianNoteKind } from "./types.ts";

export interface ParsedMarkdownDocument {
	readonly frontmatter: ObsidianFrontmatter;
	readonly body: string;
	readonly headingTitle?: string;
	readonly warnings: readonly ObsidianImportWarning[];
}

const SONG_STATE_ALIASES: Readonly<Record<string, SongState>> = {
	"want-to-learn": "want-to-learn",
	"want to learn": "want-to-learn",
	todo: "want-to-learn",
	backlog: "want-to-learn",
	wishlist: "want-to-learn",
	practicing: "practicing",
	learning: "practicing",
	"in-progress": "practicing",
	"in progress": "practicing",
	estudando: "practicing",
	playable: "playable",
	ready: "playable",
	mastered: "playable",
	repertoire: "playable",
	pronta: "playable",
	rusty: "rusty",
	enferrujada: "rusty",
};

const NOTE_KIND_ALIASES: Readonly<Record<string, ObsidianNoteKind>> = {
	song: "song",
	musica: "song",
	repertoire: "song",
	repertorio: "song",
	composition: "composition",
	composicao: "composition",
	original: "composition",
	reference: "reference",
	referencia: "reference",
	listening: "reference",
	"mix-reference": "reference",
	"rhythm-pattern": "rhythm-pattern",
	rhythm: "rhythm-pattern",
	groove: "rhythm-pattern",
	pattern: "rhythm-pattern",
	ritmo: "rhythm-pattern",
	levada: "rhythm-pattern",
};

function normalizeLookupKey(value: string): string {
	return value
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.trim()
		.toLowerCase();
}

function stripInlineComment(value: string): string {
	let inSingle = false;
	let inDouble = false;

	for (let i = 0; i < value.length; i += 1) {
		const ch = value[i];

		if (ch === "'" && !inDouble) {
			inSingle = !inSingle;
			continue;
		}

		if (ch === '"' && !inSingle && value[i - 1] !== "\\") {
			inDouble = !inDouble;
			continue;
		}

		if (ch === "#" && !inSingle && !inDouble && (i === 0 || value[i - 1] === " " || value[i - 1] === "\t")) {
			return value.slice(0, i).trim();
		}
	}

	return value.trim();
}

function parseScalar(rawValue: string): unknown {
	const value = stripInlineComment(rawValue);

	if (value === "" || value === "~" || value === "null") {
		return undefined;
	}

	if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
		return value.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
	}

	if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
		return value.slice(1, -1).replace(/''/g, "'");
	}

	if (value === "true") {
		return true;
	}

	if (value === "false") {
		return false;
	}

	if (/^-?\d+(?:\.\d+)?$/.test(value)) {
		const parsed = Number(value);

		if (Number.isFinite(parsed)) {
			return parsed;
		}
	}

	return value;
}

function parseInlineArray(rawValue: string): unknown[] | null {
	const trimmed = stripInlineComment(rawValue);

	if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) {
		return null;
	}

	const inner = trimmed.slice(1, -1).trim();

	if (inner === "") {
		return [];
	}

	const items: unknown[] = [];
	let current = "";
	let inSingle = false;
	let inDouble = false;

	for (let i = 0; i < inner.length; i += 1) {
		const ch = inner[i];

		if (ch === "'" && !inDouble) {
			inSingle = !inSingle;
			current += ch;
			continue;
		}

		if (ch === '"' && !inSingle && inner[i - 1] !== "\\") {
			inDouble = !inDouble;
			current += ch;
			continue;
		}

		if (ch === "," && !inSingle && !inDouble) {
			const parsed = parseScalar(current);

			if (parsed !== undefined) {
				items.push(parsed);
			}

			current = "";
			continue;
		}

		current += ch ?? "";
	}

	const lastParsed = parseScalar(current);

	if (lastParsed !== undefined) {
		items.push(lastParsed);
	}

	return items;
}

function parseYamlLines(
	lines: readonly string[],
	relativePath: string,
	warnings: ObsidianImportWarning[],
): Record<string, unknown> {
	const raw: Record<string, unknown> = {};
	let activeListKey: string | null = null;
	let activeList: unknown[] | null = null;

	const flushList = (): void => {
		if (activeListKey !== null && activeList !== null) {
			raw[activeListKey] = activeList;
		}

		activeListKey = null;
		activeList = null;
	};

	for (const line of lines) {
		const trimmed = line.trim();

		if (trimmed === "" || trimmed.startsWith("#")) {
			continue;
		}

		const listMatch = /^\s*-\s+(.*)$/.exec(line);

		if (listMatch !== null && activeListKey !== null && activeList !== null) {
			const parsedItem = parseScalar(listMatch[1] ?? "");

			if (parsedItem !== undefined) {
				activeList.push(parsedItem);
			}

			continue;
		}

		flushList();

		const kvMatch = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(trimmed);

		if (kvMatch === null) {
			warnings.push({
				relativePath,
				code: "malformed-frontmatter",
				message: `Ignored unrecognized frontmatter line: "${trimmed}"`,
			});

			continue;
		}

		const key = kvMatch[1];
		const valuePart = kvMatch[2] ?? "";

		if (key === undefined) {
			continue;
		}

		if (stripInlineComment(valuePart) === "") {
			activeListKey = key;
			activeList = [];
			continue;
		}

		const inlineArray = parseInlineArray(valuePart);

		if (inlineArray !== null) {
			raw[key] = inlineArray;
			continue;
		}

		const scalar = parseScalar(valuePart);

		if (scalar !== undefined) {
			raw[key] = scalar;
		}
	}

	flushList();

	return raw;
}

function lookupRaw(normalizedMap: ReadonlyMap<string, unknown>, keys: readonly string[]): unknown {
	for (const key of keys) {
		const found = normalizedMap.get(key);

		if (found !== undefined) {
			return found;
		}
	}

	return undefined;
}

function readOptionalString(value: unknown): string | undefined {
	if (typeof value === "string") {
		const trimmed = value.trim();

		return trimmed.length > 0 ? trimmed : undefined;
	}

	if (typeof value === "number") {
		return String(value);
	}

	return undefined;
}

function readStringList(value: unknown, stripHash: boolean): string[] {
	const rawItems: string[] = [];

	if (Array.isArray(value)) {
		for (const item of value) {
			const text = readOptionalString(item);

			if (text !== undefined) {
				rawItems.push(text);
			}
		}
	} else {
		const single = readOptionalString(value);

		if (single !== undefined) {
			for (const part of single.split(",")) {
				const trimmed = part.trim();

				if (trimmed.length > 0) {
					rawItems.push(trimmed);
				}
			}
		}
	}

	const cleaned: string[] = [];
	const seen = new Set<string>();

	for (const item of rawItems) {
		const normalized = stripHash ? item.replace(/^#+/, "").trim() : item.trim();

		if (normalized.length > 0 && !seen.has(normalized)) {
			seen.add(normalized);
			cleaned.push(normalized);
		}
	}

	return cleaned;
}

function readOptionalNumber(
	value: unknown,
	field: string,
	bounds: { readonly integer?: boolean; readonly min: number; readonly max: number },
	relativePath: string,
	warnings: ObsidianImportWarning[],
): number | undefined {
	if (value === undefined) {
		return undefined;
	}

	let num: number;

	if (typeof value === "number") {
		num = value;
	} else if (typeof value === "string") {
		const parsed = Number(value.trim());
		num = parsed;
	} else {
		num = Number.NaN;
	}

	if (
		!Number.isFinite(num) ||
		(bounds.integer === true && !Number.isInteger(num)) ||
		num < bounds.min ||
		num > bounds.max
	) {
		warnings.push({
			relativePath,
			code: "invalid-field",
			message: `Ignored invalid ${field} value ${JSON.stringify(value)}`,
		});

		return undefined;
	}

	return num;
}

function normalizeFrontmatter(
	raw: Record<string, unknown>,
	relativePath: string,
	warnings: ObsidianImportWarning[],
): ObsidianFrontmatter {
	const normalizedMap = new Map<string, unknown>();

	for (const [key, value] of Object.entries(raw)) {
		normalizedMap.set(normalizeLookupKey(key), value);
	}

	const title = readOptionalString(lookupRaw(normalizedMap, ["title", "titulo"]));

	const artist = readOptionalString(
		lookupRaw(normalizedMap, ["artist", "artista", "composer", "compositor", "autor"]),
	);

	const key = readOptionalString(lookupRaw(normalizedMap, ["key", "tom", "tonalidade"]));

	const bpm = readOptionalNumber(
		lookupRaw(normalizedMap, ["bpm", "tempo"]),
		"bpm",
		{ min: 1, max: 400 },
		relativePath,
		warnings,
	);

	const meter = readOptionalString(
		lookupRaw(normalizedMap, ["meter", "timesignature", "time_signature", "time-signature", "compasso"]),
	);

	const tuning = readOptionalString(lookupRaw(normalizedMap, ["tuning", "afinacao"]));

	const capo = readOptionalNumber(
		lookupRaw(normalizedMap, ["capo", "capotraste"]),
		"capo",
		{ integer: true, min: 0, max: 24 },
		relativePath,
		warnings,
	);

	const rawState = readOptionalString(lookupRaw(normalizedMap, ["state", "status"]));
	let state: SongState | undefined;

	if (rawState !== undefined) {
		const mapped = SONG_STATE_ALIASES[normalizeLookupKey(rawState)];

		if (mapped !== undefined && SONG_STATES.includes(mapped)) {
			state = mapped;
		} else {
			warnings.push({
				relativePath,
				code: "invalid-field",
				message: `Ignored unrecognized state "${rawState}"`,
			});
		}
	}

	const rawPurpose = readOptionalString(lookupRaw(normalizedMap, ["purpose", "proposito"]));
	let purpose: ReferencePurpose | undefined;

	if (rawPurpose !== undefined) {
		const candidate = normalizeLookupKey(rawPurpose) as ReferencePurpose;

		if (REFERENCE_PURPOSES.includes(candidate)) {
			purpose = candidate;
		} else {
			warnings.push({
				relativePath,
				code: "invalid-field",
				message: `Ignored unrecognized reference purpose "${rawPurpose}"`,
			});
		}
	}

	const rawSubdivision = readOptionalString(lookupRaw(normalizedMap, ["subdivision", "subdivisao"]));
	let subdivision: RhythmSubdivision | undefined;

	if (rawSubdivision !== undefined) {
		const candidate = normalizeLookupKey(rawSubdivision) as RhythmSubdivision;

		if (RHYTHM_SUBDIVISIONS.includes(candidate)) {
			subdivision = candidate;
		} else {
			warnings.push({
				relativePath,
				code: "invalid-field",
				message: `Ignored unrecognized rhythm subdivision "${rawSubdivision}"`,
			});
		}
	}

	const intention = readOptionalString(lookupRaw(normalizedMap, ["intention", "intencao"]));
	const tags = readStringList(lookupRaw(normalizedMap, ["tags", "tag"]), true);
	const genres = readStringList(lookupRaw(normalizedMap, ["genres", "genre", "generos", "genero"]), false);

	const sourceUrl = readOptionalString(
		lookupRaw(normalizedMap, ["sourceurl", "source_url", "source-url", "youtube", "url", "source"]),
	);

	const rawKind = readOptionalString(lookupRaw(normalizedMap, ["type", "kind", "tipo"]));
	let kind: ObsidianNoteKind | undefined;

	if (rawKind !== undefined) {
		const mapped = NOTE_KIND_ALIASES[normalizeLookupKey(rawKind)];

		if (mapped !== undefined) {
			kind = mapped;
		} else {
			warnings.push({
				relativePath,
				code: "invalid-field",
				message: `Ignored unrecognized note type "${rawKind}"`,
			});
		}
	}

	return {
		...(title !== undefined ? { title } : {}),
		...(artist !== undefined ? { artist } : {}),
		...(key !== undefined ? { key } : {}),
		...(bpm !== undefined ? { bpm } : {}),
		...(meter !== undefined ? { meter } : {}),
		...(tuning !== undefined ? { tuning } : {}),
		...(capo !== undefined ? { capo } : {}),
		...(state !== undefined ? { state } : {}),
		...(purpose !== undefined ? { purpose } : {}),
		...(subdivision !== undefined ? { subdivision } : {}),
		...(intention !== undefined ? { intention } : {}),
		tags,
		genres,
		...(sourceUrl !== undefined ? { sourceUrl } : {}),
		...(kind !== undefined ? { kind } : {}),
		raw,
	};
}

function extractFirstHeading(body: string): string | undefined {
	let inFence = false;

	for (const line of body.split(/\r?\n/)) {
		const trimmed = line.trim();

		if (/^`{3,}/.test(trimmed)) {
			inFence = !inFence;
			continue;
		}

		if (inFence) {
			continue;
		}

		const match = /^#\s+(.+?)\s*#*$/.exec(trimmed);

		if (match?.[1] !== undefined && match[1].trim().length > 0) {
			return match[1].trim();
		}
	}

	return undefined;
}

export function parseObsidianMarkdown(content: string, relativePath: string): ParsedMarkdownDocument {
	const cleaned = content.startsWith("\uFEFF") ? content.slice(1) : content;
	const warnings: ObsidianImportWarning[] = [];
	const lines = cleaned.split(/\r?\n/);

	let rawFrontmatter: Record<string, unknown> = {};
	let body = cleaned;

	if (lines[0]?.trim() === "---") {
		let closingIndex = -1;

		for (let i = 1; i < lines.length; i += 1) {
			const trimmed = lines[i]?.trim();

			if (trimmed === "---" || trimmed === "...") {
				closingIndex = i;
				break;
			}
		}

		if (closingIndex === -1) {
			warnings.push({
				relativePath,
				code: "malformed-frontmatter",
				message: "Frontmatter opening '---' has no closing delimiter; treating file as body",
			});
		} else {
			rawFrontmatter = parseYamlLines(lines.slice(1, closingIndex), relativePath, warnings);
			body = lines.slice(closingIndex + 1).join("\n");
		}
	}

	const frontmatter = normalizeFrontmatter(rawFrontmatter, relativePath, warnings);
	const headingTitle = extractFirstHeading(body);

	return {
		frontmatter,
		body,
		...(headingTitle !== undefined ? { headingTitle } : {}),
		warnings,
	};
}
