import os from "node:os";
import path from "node:path";
import {
	DomainValidationError,
	expectBoolean,
	expectEnum,
	expectNumber,
	expectOptionalString,
	expectRecord,
	expectString,
} from "../domain/validate.ts";
import { PathSafetyError, readJsonIfExists, resolveInsideDir, writeJsonAtomic } from "../store/fs-utils.ts";

export const CONFIG_FILE_NAME = "tom.config.json";
export const TOM_CONFIG_SCHEMA_VERSION = 1;

export const NOTE_CONVENTIONS = ["letter", "solfege", "german"] as const;
export type NoteConvention = (typeof NOTE_CONVENTIONS)[number];

export const CHORD_CONVENTIONS = ["international", "brazilian"] as const;
export type ChordConvention = (typeof CHORD_CONVENTIONS)[number];

export const THEME_PREFERENCES = ["light", "dark", "system"] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

export interface TomStorageConfig {
	readonly libraryDir: string;
	readonly recordingsDir: string;
	readonly cacheDir: string;
}

export interface ResolvedStoragePaths {
	readonly libraryDir: string;
	readonly recordingsDir: string;
	readonly cacheDir: string;
}

export interface TomDomainModulesConfig {
	readonly instruments: boolean;
	readonly repertoire: boolean;
	readonly compositions: boolean;
	readonly drills: boolean;
	readonly earTraining: boolean;
	readonly motifs: boolean;
	readonly references: boolean;
	readonly skills: boolean;
	readonly genres: boolean;
	readonly rhythm: boolean;
	readonly practiceLogs: boolean;
	readonly mixReports: boolean;
	readonly harmonicAnalysis: boolean;
}

export interface TomBilingualModeConfig {
	readonly enabled: boolean;
	readonly secondaryLocale?: string;
}

export interface TomMusicI18nConfig {
	readonly locale: string;
	readonly noteConvention: NoteConvention;
	readonly chordConvention: ChordConvention;
	readonly bilingualMode: TomBilingualModeConfig;
}

export interface TomConfig {
	readonly schemaVersion: typeof TOM_CONFIG_SCHEMA_VERSION;
	readonly storage: TomStorageConfig;
	readonly modules: TomDomainModulesConfig;
	readonly i18n: TomMusicI18nConfig;
	readonly theme: ThemePreference;
}

export function createDefaultTomConfig(overrides?: {
	readonly storage?: Partial<TomStorageConfig>;
	readonly modules?: Partial<TomDomainModulesConfig>;
	readonly i18n?: Partial<TomMusicI18nConfig>;
	readonly theme?: ThemePreference;
}): TomConfig {
	return {
		schemaVersion: TOM_CONFIG_SCHEMA_VERSION,
		storage: {
			libraryDir: "~/Tom/library",
			recordingsDir: "~/Tom/recordings",
			cacheDir: "~/Tom/cache",
			...overrides?.storage,
		},
		modules: {
			instruments: true,
			repertoire: true,
			compositions: true,
			drills: false,
			earTraining: false,
			motifs: false,
			references: false,
			skills: false,
			genres: false,
			rhythm: true,
			practiceLogs: true,
			mixReports: false,
			harmonicAnalysis: false,
			...overrides?.modules,
		},
		i18n: {
			locale: "en",
			noteConvention: "letter",
			chordConvention: "international",
			bilingualMode: { enabled: false },
			...overrides?.i18n,
		},
		theme: overrides?.theme ?? "system",
	};
}

function assertSafePathString(rawPath: string, field: string): string {
	const trimmed = rawPath.trim();

	if (trimmed.length === 0) {
		throw new DomainValidationError(field, "path must be a non-empty string");
	}

	if (trimmed.includes("\0")) {
		throw new PathSafetyError(`${field} contains a null byte`);
	}

	return trimmed;
}

export function expandHomePath(rawPath: string, homeDir: string = os.homedir()): string {
	const safe = assertSafePathString(rawPath, "path");

	if (safe === "~") {
		return path.resolve(homeDir);
	}

	if (safe.startsWith("~/") || safe.startsWith("~\\")) {
		return path.resolve(homeDir, safe.slice(2));
	}

	return path.resolve(safe);
}

export function resolveStoragePaths(
	storage: TomStorageConfig,
	options?: { readonly homeDir?: string },
): ResolvedStoragePaths {
	const homeDir = options?.homeDir ?? os.homedir();

	return {
		libraryDir: expandHomePath(storage.libraryDir, homeDir),
		recordingsDir: expandHomePath(storage.recordingsDir, homeDir),
		cacheDir: expandHomePath(storage.cacheDir, homeDir),
	};
}

export function parseTomConfig(value: unknown, field = "config"): TomConfig {
	const rec = expectRecord(value, field);
	const schemaVersion = expectNumber(rec["schemaVersion"], `${field}.schemaVersion`, { integer: true });

	if (schemaVersion !== TOM_CONFIG_SCHEMA_VERSION) {
		throw new DomainValidationError(
			`${field}.schemaVersion`,
			`unsupported schemaVersion ${String(schemaVersion)}; expected ${String(TOM_CONFIG_SCHEMA_VERSION)}`,
		);
	}

	const storageRec = expectRecord(rec["storage"], `${field}.storage`);
	const modulesRec = expectRecord(rec["modules"], `${field}.modules`);
	const i18nRec = expectRecord(rec["i18n"], `${field}.i18n`);
	const bilingualRec = expectRecord(i18nRec["bilingualMode"], `${field}.i18n.bilingualMode`);

	const bilingualEnabled = expectBoolean(bilingualRec["enabled"], `${field}.i18n.bilingualMode.enabled`);

	const secondaryLocale = expectOptionalString(
		bilingualRec["secondaryLocale"],
		`${field}.i18n.bilingualMode.secondaryLocale`,
	);

	if (bilingualEnabled && secondaryLocale === undefined) {
		throw new DomainValidationError(
			`${field}.i18n.bilingualMode.secondaryLocale`,
			"secondaryLocale is required when bilingualMode.enabled is true",
		);
	}

	return {
		schemaVersion: TOM_CONFIG_SCHEMA_VERSION,
		storage: {
			libraryDir: assertSafePathString(
				expectString(storageRec["libraryDir"], `${field}.storage.libraryDir`),
				`${field}.storage.libraryDir`,
			),
			recordingsDir: assertSafePathString(
				expectString(storageRec["recordingsDir"], `${field}.storage.recordingsDir`),
				`${field}.storage.recordingsDir`,
			),
			cacheDir: assertSafePathString(
				expectString(storageRec["cacheDir"], `${field}.storage.cacheDir`),
				`${field}.storage.cacheDir`,
			),
		},
		modules: {
			instruments: expectBoolean(modulesRec["instruments"], `${field}.modules.instruments`),
			repertoire: expectBoolean(modulesRec["repertoire"], `${field}.modules.repertoire`),
			compositions: expectBoolean(modulesRec["compositions"], `${field}.modules.compositions`),
			drills: expectBoolean(modulesRec["drills"], `${field}.modules.drills`),
			earTraining: expectBoolean(modulesRec["earTraining"], `${field}.modules.earTraining`),
			motifs: expectBoolean(modulesRec["motifs"], `${field}.modules.motifs`),
			references: expectBoolean(modulesRec["references"], `${field}.modules.references`),
			skills: expectBoolean(modulesRec["skills"], `${field}.modules.skills`),
			genres: expectBoolean(modulesRec["genres"], `${field}.modules.genres`),
			rhythm: expectBoolean(modulesRec["rhythm"], `${field}.modules.rhythm`),
			practiceLogs: expectBoolean(modulesRec["practiceLogs"], `${field}.modules.practiceLogs`),
			mixReports: expectBoolean(modulesRec["mixReports"], `${field}.modules.mixReports`),
			harmonicAnalysis: expectBoolean(modulesRec["harmonicAnalysis"], `${field}.modules.harmonicAnalysis`),
		},
		i18n: {
			locale: expectString(i18nRec["locale"], `${field}.i18n.locale`),
			noteConvention: expectEnum(i18nRec["noteConvention"], NOTE_CONVENTIONS, `${field}.i18n.noteConvention`),
			chordConvention: expectEnum(i18nRec["chordConvention"], CHORD_CONVENTIONS, `${field}.i18n.chordConvention`),
			bilingualMode: {
				enabled: bilingualEnabled,
				...(secondaryLocale !== undefined ? { secondaryLocale } : {}),
			},
		},
		theme: expectEnum(rec["theme"], THEME_PREFERENCES, `${field}.theme`),
	};
}

export async function loadTomConfig(libraryDir: string, options?: { readonly homeDir?: string }): Promise<TomConfig> {
	const resolvedLibraryDir = expandHomePath(libraryDir, options?.homeDir);
	const configPath = resolveInsideDir(resolvedLibraryDir, CONFIG_FILE_NAME);
	const raw = await readJsonIfExists(configPath);

	if (raw === undefined) {
		return createDefaultTomConfig({ storage: { libraryDir } });
	}

	return parseTomConfig(raw);
}

export async function saveTomConfig(config: TomConfig, options?: { readonly homeDir?: string }): Promise<TomConfig> {
	const validated = parseTomConfig(config);
	const resolved = resolveStoragePaths(validated.storage, options);
	const configPath = resolveInsideDir(resolved.libraryDir, CONFIG_FILE_NAME);

	await writeJsonAtomic(configPath, validated);

	return validated;
}
