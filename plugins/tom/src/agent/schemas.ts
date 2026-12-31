import {
	arr,
	bool,
	int,
	lit,
	nul,
	num,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	union,
	unknown,
} from "@earendil-works/pi-roam/v1";

const Id = str({ min: 1, max: 160 });
const Revision = str({ min: 1, max: 32 });
const Stamp = str({ min: 1, max: 64 });
const Text = str({ max: 4000 });

export const StudyKindSchema = oneOf(
	"genre",
	"rhythm",
	"technique",
	"ear",
	"vocabulary",
	"skill-path",
	"probe",
	"explanation",
	"plan",
	"visual",
);

export const StudyFileSchema = obj({ name: str({ min: 1, max: 80 }), content: str({ max: 512 * 1024 }) });

export const RenderBlockSchema = obj({
	type: oneOf("score", "rhythm-grid", "instrument", "audio", "check", "text", "practice-controls", "visual", "link"),
	title: opt(str({ max: 200 })),
	file: opt(str({ max: 80 })),
	entity: opt(obj({ collection: oneOf("songs", "references", "instruments", "studies", "mix-reports"), id: Id })),
	view: opt(oneOf("fretboard", "keyboard")),
	controls: opt(arr(oneOf("tempo-ladder", "key-cycle"), { max: 2 })),
});

export const EvidenceRefSchema = obj({
	kind: oneOf("practice", "probe", "skill", "profile", "goal", "study", "song"),
	id: Id,
	source: oneOf("measured", "human-reported", "agent-inferred"),
	at: opt(Stamp),
	revision: opt(Revision),
	note: opt(str({ max: 500 })),
});

export const NewSourceSchema = obj({
	url: str({ min: 1, max: 2000 }),
	note: str({ min: 1, max: 500 }),
	accessedAt: Stamp,
});

const InstrumentFamilyWire = oneOf("guitar", "piano", "vocal", "bass", "percussion", "strings", "winds", "other");

const CreatorSchema = obj({ kind: oneOf("agent", "human"), ref: Id });

export const StudyRevisionSchema = obj({
	id: Revision,
	createdAt: Stamp,
	creator: CreatorSchema,
	state: oneOf("proposed", "accepted", "dropped", "superseded"),
	basedOn: opt(Revision),
	files: arr(obj({ name: str({ min: 1, max: 80 }), sha256: str({ min: 64, max: 64 }) }), { max: 24 }),
	blocks: arr(RenderBlockSchema, { max: 40 }),
	sourceIds: arr(Id, { max: 100 }),
	evidenceRefs: arr(EvidenceRefSchema, { max: 100 }),
	uncertainty: opt(Text),
	reason: opt(Text),
	decision: opt(obj({ action: oneOf("accept", "edit", "drop"), by: Id, at: Stamp })),
});

export const StudyItemSchema = obj({
	schemaVersion: lit(1),
	id: Id,
	kind: StudyKindSchema,
	title: str({ min: 1, max: 300 }),
	purpose: lit("study"),
	status: oneOf("proposed", "accepted", "dropped"),
	instrumentIds: arr(Id, { max: 20 }),
	skillIds: arr(Id, { max: 50 }),
	creator: CreatorSchema,
	origin: obj({ request: Text, requestRef: opt(Id), sessionId: opt(Id), conversationId: opt(Id) }),
	revisions: arr(StudyRevisionSchema, { max: 500 }),
	acceptedRevision: opt(Revision),
	pendingRevision: opt(Revision),
	createdAt: Stamp,
	updatedAt: Stamp,
});

export const TopicSchema = obj({
	continued: opt(bool()),
	schemaVersion: lit(1),
	id: Id,
	title: str({ min: 1, max: 300 }),
	request: Text,
	sessionId: opt(Id),
	instrumentIds: arr(Id, { max: 20 }),
	studyIds: arr(Id, { max: 1000 }),
	revision: int({ min: 1 }),
	createdAt: Stamp,
	updatedAt: Stamp,
});

export const ProfileFieldsSchema = obj({
	instruments: arr(obj({ instrumentId: Id, comfortableRange: opt(str({ max: 120 })), notes: opt(Text) }), {
		max: 20,
	}),
	availableTime: opt(str({ max: 500 })),
	accessibility: opt(Text),
	notes: opt(Text),
});

export const GoalSchema = obj({
	id: Id,
	text: str({ min: 1, max: 1000 }),
	status: oneOf("active", "paused", "done"),
	priority: oneOf("high", "normal", "low"),
	deadline: opt(Stamp),
	createdAt: Stamp,
});

export const LearnerUpdateSchema = obj({
	schemaVersion: lit(1),
	id: Id,
	change: union([
		obj({
			target: lit("instrument"),
			instrument: obj({
				id: Id,
				name: str({ min: 1, max: 160 }),
				family: InstrumentFamilyWire,
				tuning: opt(str({ max: 120 })),
			}),
		}),
		obj({ target: lit("profile"), profile: ProfileFieldsSchema }),
		obj({ target: lit("goals"), goals: arr(GoalSchema, { max: 100 }) }),
	]),
	expectedRevision: int({ min: 0 }),
	reason: Text,
	evidenceRefs: arr(EvidenceRefSchema, { max: 100 }),
	agentRef: Id,
	state: oneOf("proposed", "accepted", "dropped"),
	createdAt: Stamp,
	decision: opt(obj({ by: Id, at: Stamp })),
});

export const FileDiffSchema = obj({
	name: str({ min: 1, max: 80 }),
	change: oneOf("added", "removed", "changed", "same"),
	lines: arr(obj({ op: oneOf("same", "add", "remove"), text: str() }), { max: 20_000 }),
});

const ProposalFields = {
	files: arr(StudyFileSchema, { min: 1, max: 24 }),
	blocks: arr(RenderBlockSchema, { min: 1, max: 40 }),
	evidenceRefs: opt(arr(EvidenceRefSchema, { max: 100 })),
	sourceIds: opt(arr(Id, { max: 100 })),
	newSources: opt(arr(NewSourceSchema, { max: 50 })),
	uncertainty: opt(Text),
};

export const AgentContextInputSchema = obj({
	instrumentIds: opt(arr(Id, { max: 20 })),
	topicId: opt(Id),
	from: opt(Stamp),
	to: opt(Stamp),
});

export const AgentCreateTopicInputSchema = obj({
	title: str({ min: 1, max: 300 }),
	request: str({ min: 1, max: 4000 }),
	instrumentIds: opt(arr(Id, { max: 20 })),
});

export const AgentProposeStudyInputSchema = obj({
	topicId: Id,
	kind: StudyKindSchema,
	title: str({ min: 1, max: 300 }),
	request: str({ min: 1, max: 4000 }),
	requestRef: opt(Id),
	instrumentIds: opt(arr(Id, { max: 20 })),
	skillIds: opt(arr(Id, { max: 50 })),
	...ProposalFields,
});

export const AgentProposeStudyResultSchema = obj({
	id: Id,
	revision: Revision,
	status: oneOf("proposed", "accepted", "dropped"),
	files: arr(str(), { max: 24 }),
	sourceIds: arr(Id, { max: 100 }),
	cardPlaced: bool(),
});

export const AgentUpdateStudyInputSchema = obj({
	id: Id,
	expectedAcceptedRevision: union([Revision, nul()]),
	reason: str({ min: 1, max: 4000 }),
	...ProposalFields,
});

export const AgentUpdateStudyResultSchema = obj({
	id: Id,
	revision: Revision,
	acceptedRevision: opt(Revision),
	diff: arr(FileDiffSchema, { max: 24 }),
	cardPlaced: bool(),
});

export const ProposedInstrumentSchema = obj({
	name: str({ min: 1, max: 160 }),
	family: InstrumentFamilyWire,
	tuning: opt(str({ max: 120 })),
});

export const AgentLearnerUpdateInputSchema = obj({
	instrument: opt(ProposedInstrumentSchema),
	profile: opt(ProfileFieldsSchema),
	goals: opt(arr(GoalSchema, { max: 100 })),
	expectedRevision: int({ min: 0 }),
	reason: str({ min: 1, max: 4000 }),
	evidenceRefs: opt(arr(EvidenceRefSchema, { max: 100 })),
});

export const AgentLearnerUpdateResultSchema = obj({ id: Id, state: oneOf("proposed"), cardPlaced: bool() });

export const AgentRecordPracticeInputSchema = obj({
	runId: str({ min: 1, max: 120 }),
	instrumentId: Id,
	startedAt: Stamp,
	durationMin: num({ min: 0.1, max: 600 }),
	source: oneOf("human-reported", "measured"),
	studyId: opt(Id),
	revisionId: opt(Revision),
	reps: opt(int({ min: 0, max: 10_000 })),
	cleanBpms: opt(arr(num({ min: 1, max: 400 }), { max: 50 })),
	failedBpms: opt(arr(num({ min: 1, max: 400 }), { max: 50 })),
	checkPassed: opt(bool()),
	notes: opt(str({ max: 500 })),
});

export const AgentRecordPracticeResultSchema = obj({ id: Id, duplicate: bool() });

export const PracticeTargetSchema = oneOf("guitar-stage", "piano-stage", "vocal-stage", "rhythm-lab");

export const AgentOpenPracticeInputSchema = obj({
	studyId: Id,
	revision: Revision,
	instrumentId: Id,
	target: PracticeTargetSchema,
});

export const AgentOpenPracticeResultSchema = obj({
	studyId: Id,
	revision: Revision,
	instrumentId: Id,
	target: PracticeTargetSchema,
	cardPlaced: bool(),
});

export const StudyDecisionInputSchema = obj({ id: Id, expectedRevision: Revision });

export const EditStudyInputSchema = obj({
	id: Id,
	expectedRevision: Revision,
	files: arr(StudyFileSchema, { min: 1, max: 24 }),
	blocks: arr(RenderBlockSchema, { min: 1, max: 40 }),
	reason: opt(Text),
});

export const ReadStudyRevisionInputSchema = obj({ id: Id, revision: Revision });

export const TopicSourceSchema = obj({
	id: Id,
	url: str({ min: 1, max: 2000 }),
	note: str({ max: 500 }),
	accessedAt: Stamp,
});

export const MadeFromSchema = obj({
	kind: oneOf("practice", "probe", "skill", "profile", "goal", "study", "song"),
	id: Id,
	source: oneOf("measured", "human-reported", "agent-inferred"),
	label: str({ max: 1000 }),
	detail: opt(str({ max: 1000 })),
	found: bool(),
});

export const StudyRevisionContentSchema = obj({
	files: arr(StudyFileSchema, { max: 24 }),
	sources: arr(TopicSourceSchema, { max: 100 }),
	madeFrom: arr(MadeFromSchema, { max: 100 }),
	writesTo: arr(str({ max: 400 }), { max: 30 }),
	changedFiles: arr(str(), { max: 24 }),
	diffFromAccepted: arr(FileDiffSchema, { max: 24 }),
});

export const StudyBatchDecisionInputSchema = obj({
	action: oneOf("accept", "drop"),
	items: arr(StudyDecisionInputSchema, { min: 1, max: 50 }),
});

export const StudyBatchDecisionResultSchema = obj({
	results: arr(obj({ id: Id, ok: bool(), message: opt(str({ max: 2000 })) }), { max: 50 }),
});

export const LearnerUpdateDecisionInputSchema = obj({ id: Id, action: oneOf("accept", "drop") });

export const AgentContextResultSchema = unknown();

export type StudyItemData = Static<typeof StudyItemSchema>;
export type TopicData = Static<typeof TopicSchema>;
export type LearnerUpdateData = Static<typeof LearnerUpdateSchema>;
export type FileDiffData = Static<typeof FileDiffSchema>;
export type PracticeTargetData = Static<typeof PracticeTargetSchema>;
