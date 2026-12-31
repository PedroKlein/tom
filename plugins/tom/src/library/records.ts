import { INSTRUMENT_FAMILIES, parseSkill } from "../domain/index.ts";
import {
	DomainValidationError,
	expectArray,
	expectBoolean,
	expectEnum,
	expectIsoDateString,
	expectNumber,
	expectOptionalIsoDateString,
	expectOptionalNumber,
	expectOptionalString,
	expectRecord,
	expectString,
	expectStringArray,
} from "../domain/validate.ts";
import { parseRenderBlock, StudyValidationError } from "./payloads.ts";
import {
	CREATOR_KINDS,
	EVIDENCE_KINDS,
	EVIDENCE_SOURCES,
	type EvidenceRef,
	GOAL_PRIORITIES,
	GOAL_STATUSES,
	LEARNER_UPDATE_STATES,
	LEARNER_UPDATE_TARGETS,
	type LearnerGoals,
	type LearnerProfile,
	type LearnerSkills,
	type LearnerUpdate,
	type LearnerUpdateChange,
	PROBE_GRADERS,
	type ProbeEvaluation,
	type ProbeResult,
	type ProposedInstrument,
	STUDY_KINDS,
	STUDY_REVISION_STATES,
	STUDY_STATUSES,
	type StudyCreator,
	type StudyItem,
	type StudyRevision,
	type Topic,
	type TopicSource,
} from "./types.ts";

const SHA256_RE = /^[a-f0-9]{64}$/;
const REVISION_ID_RE = /^rev-[1-9]\d*$/;

export function asStudyError<T>(fn: () => T): T {
	try {
		return fn();
	} catch (error) {
		if (error instanceof DomainValidationError) {
			throw new StudyValidationError(error.message);
		}

		throw error;
	}
}

function optional<T>(key: string, value: T | undefined): Record<string, T> {
	return value === undefined ? {} : { [key]: value };
}

export function parseCreator(value: unknown, field: string): StudyCreator {
	const rec = expectRecord(value, field);

	return {
		kind: expectEnum(rec["kind"], CREATOR_KINDS, `${field}.kind`),
		ref: expectString(rec["ref"], `${field}.ref`),
	};
}

export function parseEvidenceRef(value: unknown, field: string): EvidenceRef {
	const rec = expectRecord(value, field);

	return {
		kind: expectEnum(rec["kind"], EVIDENCE_KINDS, `${field}.kind`),
		id: expectString(rec["id"], `${field}.id`),
		source: expectEnum(rec["source"], EVIDENCE_SOURCES, `${field}.source`),
		...optional("at", expectOptionalIsoDateString(rec["at"], `${field}.at`)),
		...optional("revision", expectOptionalString(rec["revision"], `${field}.revision`)),
		...optional("note", expectOptionalString(rec["note"], `${field}.note`)),
	};
}

export function parseRevisionId(value: unknown, field: string): string {
	const id = expectString(value, field);

	if (!REVISION_ID_RE.test(id)) {
		throw new DomainValidationError(field, `expected a revision id like "rev-1"`);
	}

	return id;
}

function parseRevision(value: unknown, field: string): StudyRevision {
	const rec = expectRecord(value, field);
	let decision: StudyRevision["decision"];

	if (rec["decision"] !== undefined) {
		const dec = expectRecord(rec["decision"], `${field}.decision`);

		decision = {
			action: expectEnum(dec["action"], ["accept", "edit", "drop"] as const, `${field}.decision.action`),
			by: expectString(dec["by"], `${field}.decision.by`),
			at: expectIsoDateString(dec["at"], `${field}.decision.at`),
		};
	}

	return {
		id: parseRevisionId(rec["id"], `${field}.id`),
		createdAt: expectIsoDateString(rec["createdAt"], `${field}.createdAt`),
		creator: parseCreator(rec["creator"], `${field}.creator`),
		state: expectEnum(rec["state"], STUDY_REVISION_STATES, `${field}.state`),
		...optional(
			"basedOn",
			rec["basedOn"] === undefined ? undefined : parseRevisionId(rec["basedOn"], `${field}.basedOn`),
		),
		files: expectArray(rec["files"], `${field}.files`, (item, itemField) => {
			const file = expectRecord(item, itemField);
			const sha256 = expectString(file["sha256"], `${itemField}.sha256`);

			if (!SHA256_RE.test(sha256)) {
				throw new DomainValidationError(`${itemField}.sha256`, "expected a sha256 hex digest");
			}

			return { name: expectString(file["name"], `${itemField}.name`), sha256 };
		}),
		blocks: expectArray(rec["blocks"], `${field}.blocks`, (item, itemField) => parseRenderBlock(item, itemField)),
		sourceIds: expectStringArray(rec["sourceIds"], `${field}.sourceIds`),
		evidenceRefs: expectArray(rec["evidenceRefs"], `${field}.evidenceRefs`, parseEvidenceRef),
		...optional("uncertainty", expectOptionalString(rec["uncertainty"], `${field}.uncertainty`)),
		...optional("reason", expectOptionalString(rec["reason"], `${field}.reason`)),
		...optional("decision", decision),
	};
}

export function parseStudyItem(value: unknown, field = "study"): StudyItem {
	return asStudyError(() => {
		const rec = expectRecord(value, field);

		if (rec["schemaVersion"] !== 1) {
			throw new DomainValidationError(`${field}.schemaVersion`, "expected 1");
		}

		if (rec["purpose"] !== "study") {
			throw new DomainValidationError(`${field}.purpose`, 'expected "study"');
		}

		const originRec = expectRecord(rec["origin"], `${field}.origin`);
		const revisions = expectArray(rec["revisions"], `${field}.revisions`, parseRevision);

		const acceptedRevision =
			rec["acceptedRevision"] === undefined
				? undefined
				: parseRevisionId(rec["acceptedRevision"], `${field}.acceptedRevision`);

		const pendingRevision =
			rec["pendingRevision"] === undefined
				? undefined
				: parseRevisionId(rec["pendingRevision"], `${field}.pendingRevision`);

		for (const [pointer, state] of [
			[acceptedRevision, "accepted"],
			[pendingRevision, "proposed"],
		] as const) {
			if (pointer !== undefined && revisions.find((rev) => rev.id === pointer)?.state !== state) {
				throw new DomainValidationError(field, `revision pointer ${pointer} is not ${state}`);
			}
		}

		return {
			schemaVersion: 1,
			id: expectString(rec["id"], `${field}.id`),
			kind: expectEnum(rec["kind"], STUDY_KINDS, `${field}.kind`),
			title: expectString(rec["title"], `${field}.title`),
			purpose: "study",
			status: expectEnum(rec["status"], STUDY_STATUSES, `${field}.status`),
			instrumentIds: expectStringArray(rec["instrumentIds"], `${field}.instrumentIds`),
			skillIds: expectStringArray(rec["skillIds"], `${field}.skillIds`),
			creator: parseCreator(rec["creator"], `${field}.creator`),
			origin: {
				request: expectString(originRec["request"], `${field}.origin.request`),
				...optional("requestRef", expectOptionalString(originRec["requestRef"], `${field}.origin.requestRef`)),
				...optional("sessionId", expectOptionalString(originRec["sessionId"], `${field}.origin.sessionId`)),
				...optional(
					"conversationId",
					expectOptionalString(originRec["conversationId"], `${field}.origin.conversationId`),
				),
			},
			revisions,
			...optional("acceptedRevision", acceptedRevision),
			...optional("pendingRevision", pendingRevision),
			createdAt: expectIsoDateString(rec["createdAt"], `${field}.createdAt`),
			updatedAt: expectIsoDateString(rec["updatedAt"], `${field}.updatedAt`),
		};
	});
}

export function parseTopic(value: unknown, field = "topic"): Topic {
	return asStudyError(() => {
		const rec = expectRecord(value, field);

		return {
			schemaVersion: 1,
			id: expectString(rec["id"], `${field}.id`),
			title: expectString(rec["title"], `${field}.title`),
			request: expectString(rec["request"], `${field}.request`),
			...optional("sessionId", expectOptionalString(rec["sessionId"], `${field}.sessionId`)),
			instrumentIds: expectStringArray(rec["instrumentIds"], `${field}.instrumentIds`),
			studyIds: expectStringArray(rec["studyIds"], `${field}.studyIds`),
			revision: expectNumber(rec["revision"], `${field}.revision`, { integer: true, min: 1 }),
			createdAt: expectIsoDateString(rec["createdAt"], `${field}.createdAt`),
			updatedAt: expectIsoDateString(rec["updatedAt"], `${field}.updatedAt`),
		};
	});
}

export function parseTopicSource(value: unknown, field = "source"): TopicSource {
	return asStudyError(() => {
		const rec = expectRecord(value, field);
		const url = expectString(rec["url"], `${field}.url`);

		if (!/^https?:\/\//i.test(url)) {
			throw new DomainValidationError(`${field}.url`, "expected an http(s) link");
		}

		return {
			id: expectString(rec["id"], `${field}.id`),
			url,
			note: expectString(rec["note"], `${field}.note`),
			accessedAt: expectIsoDateString(rec["accessedAt"], `${field}.accessedAt`),
		};
	});
}

function parseRevisionNumber(value: unknown, field: string): number {
	return expectNumber(value, field, { integer: true, min: 0 });
}

export function parseLearnerProfile(value: unknown, field = "profile"): LearnerProfile {
	return asStudyError(() => {
		const rec = expectRecord(value, field);

		return {
			schemaVersion: 1,
			revision: parseRevisionNumber(rec["revision"], `${field}.revision`),
			...optional("updatedAt", expectOptionalIsoDateString(rec["updatedAt"], `${field}.updatedAt`)),
			...optional("updatedBy", expectOptionalString(rec["updatedBy"], `${field}.updatedBy`)),
			instruments: expectArray(rec["instruments"], `${field}.instruments`, (item, itemField) => {
				const inst = expectRecord(item, itemField);

				return {
					instrumentId: expectString(inst["instrumentId"], `${itemField}.instrumentId`),
					...optional(
						"comfortableRange",
						expectOptionalString(inst["comfortableRange"], `${itemField}.comfortableRange`),
					),
					...optional("notes", expectOptionalString(inst["notes"], `${itemField}.notes`)),
				};
			}),
			...optional("availableTime", expectOptionalString(rec["availableTime"], `${field}.availableTime`)),
			...optional("accessibility", expectOptionalString(rec["accessibility"], `${field}.accessibility`)),
			...optional("notes", expectOptionalString(rec["notes"], `${field}.notes`)),
		};
	});
}

export function parseLearnerGoals(value: unknown, field = "goals"): LearnerGoals {
	return asStudyError(() => {
		const rec = expectRecord(value, field);

		return {
			schemaVersion: 1,
			revision: parseRevisionNumber(rec["revision"], `${field}.revision`),
			...optional("updatedAt", expectOptionalIsoDateString(rec["updatedAt"], `${field}.updatedAt`)),
			...optional("updatedBy", expectOptionalString(rec["updatedBy"], `${field}.updatedBy`)),
			goals: expectArray(rec["goals"], `${field}.goals`, (item, itemField) => {
				const goal = expectRecord(item, itemField);

				return {
					id: expectString(goal["id"], `${itemField}.id`),
					text: expectString(goal["text"], `${itemField}.text`),
					status: expectEnum(goal["status"], GOAL_STATUSES, `${itemField}.status`),
					priority: expectEnum(goal["priority"], GOAL_PRIORITIES, `${itemField}.priority`),
					...optional("deadline", expectOptionalIsoDateString(goal["deadline"], `${itemField}.deadline`)),
					createdAt: expectIsoDateString(goal["createdAt"], `${itemField}.createdAt`),
				};
			}),
		};
	});
}

export function parseProbeEvaluation(value: unknown, field: string): ProbeEvaluation {
	return asStudyError(() => {
		const rec = expectRecord(value, field);
		const grader = expectEnum(rec["grader"], PROBE_GRADERS, `${field}.grader`);
		const reasoning = expectOptionalString(rec["reasoning"], `${field}.reasoning`);

		if (grader === "agent" && reasoning === undefined) {
			throw new DomainValidationError(`${field}.reasoning`, "an agent grade needs its reasoning");
		}

		return {
			grader,
			...optional(
				"passed",
				rec["passed"] === undefined ? undefined : expectBoolean(rec["passed"], `${field}.passed`),
			),
			...optional("score", expectOptionalNumber(rec["score"], `${field}.score`, { min: 0, max: 1 })),
			...optional("reasoning", reasoning),
		};
	});
}

export function parseProbeResult(value: unknown, field = "probe"): ProbeResult {
	return asStudyError(() => {
		const rec = expectRecord(value, field);

		return {
			id: expectString(rec["id"], `${field}.id`),
			studyId: expectString(rec["studyId"], `${field}.studyId`),
			revisionId: parseRevisionId(rec["revisionId"], `${field}.revisionId`),
			question: expectString(rec["question"], `${field}.question`),
			response: expectString(rec["response"], `${field}.response`, { allowEmpty: true }),
			date: expectIsoDateString(rec["date"], `${field}.date`),
			...optional("instrumentId", expectOptionalString(rec["instrumentId"], `${field}.instrumentId`)),
			evaluation: parseProbeEvaluation(rec["evaluation"], `${field}.evaluation`),
		};
	});
}

export function parseLearnerSkills(value: unknown, field = "skills"): LearnerSkills {
	return asStudyError(() => {
		const rec = expectRecord(value, field);
		const skills = expectArray(rec["skills"], `${field}.skills`, (item, itemField) => parseSkill(item, itemField));

		for (const skill of skills) {
			if (skill.status === "held" && skill.evidence.length === 0) {
				throw new DomainValidationError(`${field}.${skill.id}`, "a held skill needs recorded evidence");
			}
		}

		return {
			schemaVersion: 1,
			revision: parseRevisionNumber(rec["revision"], `${field}.revision`),
			skills,
		};
	});
}

function parseProposedInstrument(value: unknown, field: string): ProposedInstrument {
	const rec = expectRecord(value, field);
	const id = expectString(rec["id"], `${field}.id`);

	if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(id)) {
		throw new DomainValidationError(`${field}.id`, "expected a lowercase slug like nylon-guitar");
	}

	return {
		id,
		name: expectString(rec["name"], `${field}.name`),
		family: expectEnum(rec["family"], INSTRUMENT_FAMILIES, `${field}.family`),
		...optional("tuning", expectOptionalString(rec["tuning"], `${field}.tuning`)),
	};
}

export function parseLearnerUpdate(value: unknown, field = "learnerUpdate"): LearnerUpdate {
	return asStudyError(() => {
		const rec = expectRecord(value, field);
		const changeRec = expectRecord(rec["change"], `${field}.change`);
		const target = expectEnum(changeRec["target"], LEARNER_UPDATE_TARGETS, `${field}.change.target`);

		let change: LearnerUpdateChange;

		if (target === "instrument") {
			change = {
				target,
				instrument: parseProposedInstrument(changeRec["instrument"], `${field}.change.instrument`),
			};
		} else if (target === "profile") {
			const {
				schemaVersion: _v,
				revision: _r,
				...profile
			} = parseLearnerProfile(
				{ ...expectRecord(changeRec["profile"], `${field}.change.profile`), schemaVersion: 1, revision: 0 },
				`${field}.change.profile`,
			);

			change = { target, profile };
		} else {
			change = {
				target,
				goals: parseLearnerGoals({ schemaVersion: 1, revision: 0, goals: changeRec["goals"] }, `${field}.change`)
					.goals,
			};
		}

		let decision: LearnerUpdate["decision"];

		if (rec["decision"] !== undefined) {
			const dec = expectRecord(rec["decision"], `${field}.decision`);

			decision = {
				by: expectString(dec["by"], `${field}.decision.by`),
				at: expectIsoDateString(dec["at"], `${field}.decision.at`),
			};
		}

		return {
			schemaVersion: 1,
			id: expectString(rec["id"], `${field}.id`),
			change,
			expectedRevision: parseRevisionNumber(rec["expectedRevision"], `${field}.expectedRevision`),
			reason: expectString(rec["reason"], `${field}.reason`),
			evidenceRefs: expectArray(rec["evidenceRefs"], `${field}.evidenceRefs`, parseEvidenceRef),
			agentRef: expectString(rec["agentRef"], `${field}.agentRef`),
			state: expectEnum(rec["state"], LEARNER_UPDATE_STATES, `${field}.state`),
			createdAt: expectIsoDateString(rec["createdAt"], `${field}.createdAt`),
			...optional("decision", decision),
		};
	});
}
