import type { LearnerUpdateData, PracticeTargetData, StudyItemData } from "../../agent/schemas.ts";

type RevisionState = StudyItemData["revisions"][number]["state"];

export interface StudyCardState {
	readonly revisionState: RevisionState | "missing";
	readonly canDecide: boolean;
	readonly acceptedNewer: boolean;
	readonly isUpdate: boolean;
}

export function studyCardState(study: StudyItemData, revisionId: string): StudyCardState {
	const index = study.revisions.findIndex((revision) => revision.id === revisionId);
	const revision = study.revisions[index];

	const acceptedIndex =
		study.acceptedRevision === undefined
			? -1
			: study.revisions.findIndex((candidate) => candidate.id === study.acceptedRevision);

	return {
		revisionState: revision?.state ?? "missing",
		canDecide: revision?.state === "proposed" && study.pendingRevision === revisionId,
		acceptedNewer: revision !== undefined && acceptedIndex > index,
		isUpdate: revision !== undefined && acceptedIndex >= 0 && acceptedIndex !== index,
	};
}

export function canDecideLearnerUpdate(update: LearnerUpdateData): boolean {
	return update.state === "proposed";
}

const STAGE_OF: Readonly<Record<Exclude<PracticeTargetData, "rhythm-lab">, string>> = {
	"guitar-stage": "guitar",
	"piano-stage": "piano",
	"vocal-stage": "vocal",
};

export function practiceRoute(target: PracticeTargetData, studyId: string, revision: string): string[] {
	return target === "rhythm-lab" ? ["~rhythm", studyId] : ["~stage", STAGE_OF[target], "study", studyId, revision];
}
