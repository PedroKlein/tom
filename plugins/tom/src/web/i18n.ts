import { messages } from "../../messages.ts";
import type { TomMusicI18nConfig } from "../config/index.ts";
import {
	type BilingualStudyMode,
	formatChord,
	formatMusicTerm,
	formatNote,
	type MusicTermId,
	parseChord,
	parseNote,
	type UiLocale,
} from "../i18n/index.ts";

type CatalogEntry = (typeof messages.translations)[number]["messages"];

const enCatalog: CatalogEntry =
	messages.translations.find((entry) => entry.locale === "en")?.messages ?? messages.translations[0]?.messages ?? {};

const ptCatalog: CatalogEntry = messages.translations.find((entry) => entry.locale === "pt-BR")?.messages ?? enCatalog;

export function resolveUiLocale(raw: string): UiLocale {
	return raw.toLowerCase().startsWith("pt") ? "pt-BR" : "en";
}

export function resolveBilingualMode(i18n: TomMusicI18nConfig): BilingualStudyMode {
	if (!i18n.bilingualMode.enabled) {
		return "off";
	}

	return resolveUiLocale(i18n.locale) === "pt-BR" ? "pt-BR-en" : "en-pt-BR";
}

export interface TomTranslator {
	readonly locale: UiLocale;
	readonly i18n: TomMusicI18nConfig;
	readonly t: (key: string, ...args: readonly unknown[]) => string;
	readonly chord: (raw: string) => string;
	readonly chordLine: (line: string) => string;
	readonly keyLabel: (rawKey: string) => string;
	readonly term: (termId: MusicTermId) => string;
}

export function createTomTranslator(i18n: TomMusicI18nConfig): TomTranslator {
	const locale = resolveUiLocale(i18n.locale);
	const catalog = locale === "pt-BR" ? ptCatalog : enCatalog;
	const bilingualMode = resolveBilingualMode(i18n);

	const t = (key: string, ...args: readonly unknown[]): string => {
		const entry: unknown = catalog[key] ?? enCatalog[key];

		if (typeof entry === "function") {
			return String((entry as (...params: readonly unknown[]) => unknown)(...args));
		}

		if (typeof entry === "string") {
			return entry;
		}

		return key;
	};

	const chord = (raw: string): string => {
		const parsed = parseChord(raw);

		if (parsed === null) {
			return raw;
		}

		return formatChord(parsed, {
			noteNaming: i18n.noteConvention,
			style: i18n.chordConvention,
		});
	};

	const chordLine = (line: string): string =>
		line.replace(/\S+/gu, (token) => {
			if (token.startsWith("[") && token.endsWith("]")) {
				return token;
			}

			return chord(token);
		});

	const keyLabel = (rawKey: string): string =>
		rawKey.replace(/[A-GH][#b♯♭]?m?/gu, (token) => {
			const isMinor = token.endsWith("m");
			const notePart = isMinor ? token.slice(0, -1) : token;
			const parsed = parseNote(notePart);

			if (parsed === null) {
				return token;
			}

			const formatted = formatNote(parsed, { system: i18n.noteConvention });

			return isMinor ? `${formatted}m` : formatted;
		});

	const term = (termId: MusicTermId): string =>
		formatMusicTerm(termId, {
			locale,
			bilingualMode,
		});

	return {
		locale,
		i18n,
		t,
		chord,
		chordLine,
		keyLabel,
		term,
	};
}
