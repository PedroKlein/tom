import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readdir } from "node:fs/promises";
import { expandHomePath } from "../config/config.ts";
import type { Skill } from "../domain/index.ts";
import { expectIsoDateString, expectRecord, expectString } from "../domain/validate.ts";
import { isEnoent, PathSafetyError, readJsonIfExists, readTextIfExists, writeJsonAtomic } from "../store/fs-utils.ts";
import { resolveConfined, withLock } from "./fs.ts";
import {
	asStudyError,
	parseLearnerGoals,
	parseLearnerProfile,
	parseLearnerSkills,
	parseProbeEvaluation,
	parseProbeResult,
} from "./records.ts";
import { StudyConflictError, StudyStateError } from "./study-store.ts";
import type {
	LearnerGoal,
	LearnerGoals,
	LearnerProfile,
	LearnerSkills,
	ProbeEvaluation,
	ProbeResult,
} from "./types.ts";

const LEARNER_DIR = "learner";
const MONTH_RE = /^\d{4}-\d{2}$/;

export type LearnerProfileFields = Omit<LearnerProfile, "schemaVersion" | "revision" | "updatedAt" | "updatedBy">;

export interface NewProbeResult {
	readonly studyId: string;
	readonly revisionId: string;
	readonly question: string;
	readonly response: string;
	readonly date: string;
	readonly instrumentId?: string;
	readonly evaluation: ProbeEvaluation;
}

function conflict(file: string, expected: number, actual: number): StudyConflictError {
	return new StudyConflictError(file, String(expected), String(actual), []);
}

export class LearnerStore {
	readonly rootDir: string;
	private readonly now: () => string;

	constructor(libraryDir: string, options?: { readonly homeDir?: string; readonly now?: () => string }) {
		this.rootDir = expandHomePath(libraryDir, options?.homeDir);
		this.now = options?.now ?? (() => new Date().toISOString());
	}

	private async path(...segments: string[]): Promise<string> {
		return resolveConfined(this.rootDir, LEARNER_DIR, ...segments);
	}

	private async lock<T>(file: string, fn: () => Promise<T>): Promise<T> {
		return withLock(`${this.rootDir}\0learner\0${file}`, fn);
	}

	async readProfile(): Promise<LearnerProfile> {
		const raw = await readJsonIfExists(await this.path("profile.json"));

		return raw === undefined ? { schemaVersion: 1, revision: 0, instruments: [] } : parseLearnerProfile(raw);
	}

	async saveProfile(fields: LearnerProfileFields, expectedRevision: number, by: string): Promise<LearnerProfile> {
		return this.lock("profile", async () => {
			const current = await this.readProfile();

			if (current.revision !== expectedRevision) {
				throw conflict("learner/profile.json", expectedRevision, current.revision);
			}

			const next = parseLearnerProfile({
				...fields,
				schemaVersion: 1,
				revision: current.revision + 1,
				updatedAt: this.now(),
				updatedBy: by,
			});

			await writeJsonAtomic(await this.path("profile.json"), next);

			return next;
		});
	}

	async readGoals(): Promise<LearnerGoals> {
		const raw = await readJsonIfExists(await this.path("goals.json"));

		return raw === undefined ? { schemaVersion: 1, revision: 0, goals: [] } : parseLearnerGoals(raw);
	}

	async saveGoals(goals: readonly LearnerGoal[], expectedRevision: number, by: string): Promise<LearnerGoals> {
		return this.lock("goals", async () => {
			const current = await this.readGoals();

			if (current.revision !== expectedRevision) {
				throw conflict("learner/goals.json", expectedRevision, current.revision);
			}

			const next = parseLearnerGoals({
				schemaVersion: 1,
				revision: current.revision + 1,
				updatedAt: this.now(),
				updatedBy: by,
				goals,
			});

			await writeJsonAtomic(await this.path("goals.json"), next);

			return next;
		});
	}

	async readSkills(): Promise<LearnerSkills> {
		const raw = await readJsonIfExists(await this.path("skills.json"));

		return raw === undefined ? { schemaVersion: 1, revision: 0, skills: [] } : parseLearnerSkills(raw);
	}

	async saveSkills(skills: readonly Skill[], expectedRevision: number): Promise<LearnerSkills> {
		return this.lock("skills", async () => {
			const current = await this.readSkills();

			if (current.revision !== expectedRevision) {
				throw conflict("learner/skills.json", expectedRevision, current.revision);
			}

			const next = parseLearnerSkills({ schemaVersion: 1, revision: current.revision + 1, skills });
			await writeJsonAtomic(await this.path("skills.json"), next);

			return next;
		});
	}

	private async appendProbeLine(date: string, line: Record<string, unknown>): Promise<void> {
		const month = date.slice(0, 7);

		if (!MONTH_RE.test(month)) {
			throw new PathSafetyError(`invalid probe month derived from "${date}"`);
		}

		const file = await this.path("probes", `${month}.jsonl`);
		await mkdir(await this.path("probes"), { recursive: true });
		await appendFile(file, `${JSON.stringify(line)}\n`, "utf8");
	}

	async appendProbeResult(input: NewProbeResult): Promise<ProbeResult> {
		const result = parseProbeResult({ ...input, id: `probe-${randomUUID()}` });

		await this.lock("probes", async () => this.appendProbeLine(result.date, { type: "result", ...result }));

		return result;
	}

	async overrideProbeGrade(resultId: string, evaluation: ProbeEvaluation, by: string): Promise<ProbeResult> {
		return this.lock("probes", async () => {
			const original = (await this.listProbeResults()).find((result) => result.id === resultId);

			if (original === undefined) {
				throw new StudyStateError(`probe result "${resultId}" does not exist`);
			}

			const override = {
				evaluation: parseProbeEvaluation({ ...evaluation, grader: "person" }, "override.evaluation"),
				by: expectString(by, "override.by"),
				at: this.now(),
			};

			await this.appendProbeLine(original.date, { type: "override", resultId, ...override });

			return { ...original, override };
		});
	}

	async listProbeResults(): Promise<ProbeResult[]> {
		let names: string[];

		try {
			names = (await readdir(await this.path("probes"))).filter((name) =>
				MONTH_RE.test(name.replace(/\.jsonl$/, "")),
			);
		} catch (error) {
			if (isEnoent(error)) {
				return [];
			}

			throw error;
		}

		const results = new Map<string, ProbeResult>();

		for (const name of names.sort()) {
			const text = (await readTextIfExists(await this.path("probes", name))) ?? "";

			for (const line of text.split("\n")) {
				if (line.trim().length === 0) {
					continue;
				}

				const rec = asStudyError(() => expectRecord(JSON.parse(line) as unknown, "probe"));

				if (rec["type"] === "override") {
					const target = results.get(String(rec["resultId"]));

					if (target !== undefined) {
						results.set(target.id, {
							...target,
							override: {
								evaluation: parseProbeEvaluation(rec["evaluation"], "override.evaluation"),
								by: asStudyError(() => expectString(rec["by"], "override.by")),
								at: asStudyError(() => expectIsoDateString(rec["at"], "override.at")),
							},
						});
					}

					continue;
				}

				const parsed = parseProbeResult(rec);
				results.set(parsed.id, parsed);
			}
		}

		return [...results.values()].sort((a, b) => a.date.localeCompare(b.date));
	}
}
