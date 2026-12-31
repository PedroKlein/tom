import type { Static } from "@earendil-works/pi-roam/v1";
import { type JSX, useEffect, useState } from "react";
import type { StudioSnapshot } from "../../../contract.ts";
import type { StudyItemData, StudyRevisionContentSchema } from "../../agent/schemas.ts";
import type { TomTranslator } from "../i18n.ts";
import type { StudyCardActions } from "./StudyCards.tsx";

const KIND_KEYS: Record<StudyItemData["kind"], string> = {
	genre: "cardKindGenre",
	rhythm: "cardKindRhythm",
	technique: "cardKindTechnique",
	ear: "cardKindEar",
	vocabulary: "cardKindVocabulary",
	"skill-path": "cardKindSkillPath",
	probe: "cardKindProbe",
	explanation: "cardKindExplanation",
	plan: "cardKindPlan",
	visual: "cardKindVisual",
};

const SOURCE_KEYS = {
	measured: "cardEvidenceMeasured",
	"human-reported": "cardEvidenceHumanReported",
	"agent-inferred": "cardEvidenceAgentInferred",
} as const;

const MADE_KEYS = {
	practice: "proposalFromPractice",
	probe: "cardKindProbe",
	skill: "proposalFromSkill",
	profile: "cardLearnerProfile",
	goal: "proposalFromGoal",
	study: "proposalFromStudy",
	song: "proposalFromSong",
} as const;

type Content = Static<typeof StudyRevisionContentSchema>;

function formatWhen(at: string, locale: string): string {
	const date = new Date(at);

	return Number.isNaN(date.getTime())
		? at
		: date.toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function proposalKind(study: StudyItemData, tr: TomTranslator): string {
	return tr.t(KIND_KEYS[study.kind]);
}

export function ProposalDetails({
	study,
	revisionId,
	snapshot,
	actions,
	tr,
}: {
	readonly study: StudyItemData;
	readonly revisionId: string;
	readonly snapshot: StudioSnapshot;
	readonly actions: StudyCardActions;
	readonly tr: TomTranslator;
}): JSX.Element {
	const [content, setContent] = useState<Content | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let active = true;

		void actions
			.read({ id: study.id, revision: revisionId })
			.then((value) => {
				if (active) {
					setContent(value);
				}
			})
			.catch((caught: unknown) => {
				if (active) {
					setError(caught instanceof Error ? caught.message : String(caught));
				}
			});

		return () => {
			active = false;
		};
	}, [actions, study.id, revisionId]);

	const revision = study.revisions.find((item) => item.id === revisionId);
	const instruments = snapshot.instruments.filter((instrument) => study.instrumentIds.includes(instrument.id));
	const state = study.acceptedRevision === undefined ? tr.t("proposalNotInLibrary") : tr.t("proposalPendingUpdate");

	return (
		<section
			className="tom-proposal-details"
			data-tom-selected-proposal={study.id}
			aria-label={tr.t("proposalSelected")}
			aria-busy={content === null && error === null}
		>
			<section className="tom-sc-sec">
				<h4>{tr.t("proposalSelected")}</h4>
				<h3>{study.title}</h3>
				<p className="tom-sc-muted">
					{proposalKind(study, tr)} ·{" "}
					{tr.t("proposalProposedAt", formatWhen(revision?.createdAt ?? study.createdAt, tr.locale))} · {state}
				</p>
			</section>
			<section className="tom-sc-sec">
				<h4>{tr.t("cardAskedFor")}</h4>
				<blockquote className="tom-sc-quote">{study.origin.request}</blockquote>
			</section>
			<section className="tom-sc-sec" data-tom-made-from="true">
				<h4>{tr.t("proposalMadeFrom")}</h4>
				{instruments.map((instrument) => (
					<div className="tom-proposal-kv" key={instrument.id}>
						<span>{tr.t("proposalInstrument")}</span>
						<span>
							{instrument.name}
							{instrument.tuning === undefined ? "" : ` · ${instrument.tuning}`}
						</span>
					</div>
				))}
				{content?.madeFrom.map((entry) => (
					<div
						className="tom-proposal-evidence"
						key={`${entry.kind}-${entry.id}-${entry.source}`}
						data-tom-made-from-id={entry.id}
					>
						<div className="tom-proposal-kv">
							<span>{tr.t(MADE_KEYS[entry.kind])}</span>
							<span>{entry.label}</span>
						</div>
						<span className="tom-sc-evidence" data-tom-evidence-source={entry.source}>
							{tr.t(SOURCE_KEYS[entry.source])}
						</span>
						{entry.detail === undefined ? null : <p>{entry.detail}</p>}
						{entry.found ? null : <p className="tom-sc-muted">{tr.t("proposalEvidenceMissing")}</p>}
					</div>
				))}
			</section>
			<section className="tom-sc-sec">
				<h4>{tr.t("cardSources")}</h4>
				{content?.sources.length === 0 ? <p className="tom-sc-muted">{tr.t("cardNoSources")}</p> : null}
				{content?.sources.map((source) => (
					<div key={source.id} data-tom-proposal-source={source.id}>
						<a href={source.url} target="_blank" rel="noreferrer">
							{source.url}
						</a>
						<p>{source.note}</p>
						<span className="tom-sc-muted">{tr.t("cardSourceAccessed", source.accessedAt)}</span>
					</div>
				))}
			</section>
			{revision?.uncertainty === undefined ? null : (
				<section className="tom-sc-sec" data-tom-proposal-uncertainty="true">
					<h4>{tr.t("cardUncertainty")}</h4>
					<p>{revision.uncertainty}</p>
				</section>
			)}
			<section className="tom-sc-sec" data-tom-writes-to="true">
				<h4>{tr.t("proposalWritesTo")}</h4>
				{content?.writesTo.map((path) => (
					<code className="tom-proposal-path" key={path}>
						{path}
					</code>
				))}
			</section>
			{content === null && error === null ? <output className="tom-sc-muted">{tr.t("cardWorking")}</output> : null}
			{error === null ? null : (
				<p className="tom-sc-error" role="alert">
					{error}
				</p>
			)}
		</section>
	);
}
