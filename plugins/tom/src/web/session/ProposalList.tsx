import type { Static } from "@earendil-works/pi-roam/v1";
import { type JSX, useState } from "react";
import type { StudioSnapshot } from "../../../contract.ts";
import type {
	StudyBatchDecisionInputSchema,
	StudyBatchDecisionResultSchema,
	StudyItemData,
} from "../../agent/schemas.ts";
import type { TomTranslator } from "../i18n.ts";
import { ProposalDetails, proposalKind } from "./ProposalDetails.tsx";
import { ProposalEditor } from "./ProposalEditor.tsx";
import type { StudyCardActions } from "./StudyCards.tsx";
import { studyCardState } from "./study-card-state.ts";
import "./study-cards.css";
import "./proposals.css";

export type DecideStudies = (
	input: Static<typeof StudyBatchDecisionInputSchema>,
) => Promise<Static<typeof StudyBatchDecisionResultSchema>>;

export function ProposalList({
	studies,
	snapshot,
	actions,
	decideStudies,
	tr,
}: {
	readonly studies: readonly StudyItemData[];
	readonly snapshot: StudioSnapshot;
	readonly actions: StudyCardActions;
	readonly decideStudies?: DecideStudies | undefined;
	readonly tr: TomTranslator;
}): JSX.Element {
	const pending = studies.filter(
		(study) => study.pendingRevision !== undefined && studyCardState(study, study.pendingRevision).canDecide,
	);

	const [selected, setSelected] = useState<string[]>([]);
	const [current, setCurrent] = useState<string | null>(null);
	const [editing, setEditing] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [errors, setErrors] = useState<Record<string, string>>({});
	const selectedItems = pending.filter((study) => selected.includes(`${study.id}:${study.pendingRevision ?? ""}`));
	const detail = pending.find((study) => study.id === current);
	const names = selectedItems.map((study) => study.title).join(", ");

	const decide = async (action: "accept" | "drop", items: readonly StudyItemData[], batch: boolean): Promise<void> => {
		setBusy(true);
		setErrors({});
		try {
			const inputs = items.map((study) => ({ id: study.id, expectedRevision: study.pendingRevision ?? "" }));
			if (batch && decideStudies !== undefined) {
				const result = await decideStudies({ action, items: inputs });

				setErrors(
					Object.fromEntries(
						result.results
							.filter((item) => !item.ok)
							.map((item) => [item.id, item.message ?? tr.t("proposalDecisionFailed")]),
					),
				);

				const succeeded = new Set(result.results.filter((item) => item.ok).map((item) => item.id));

				setSelected((prev) =>
					prev.filter(
						(key) =>
							!inputs.some(
								(input) => succeeded.has(input.id) && key === `${input.id}:${input.expectedRevision}`,
							),
					),
				);
			} else {
				for (const input of inputs) {
					await actions[action](input);
				}
			}
		} catch (caught) {
			const message = caught instanceof Error ? caught.message : String(caught);
			setErrors(Object.fromEntries(items.map((study) => [study.id, message])));
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="tom-proposals" data-tom-proposal-list="true" aria-busy={busy}>
			<section className="tom-proposal-list-card">
				<header className="tom-proposal-head">
					<b>{tr.t("proposalCount", String(pending.length))}</b>
					<span className="tom-sc-muted">{tr.t("cardStateProposed")}</span>
				</header>
				{pending.map((study) => {
					const key = `${study.id}:${study.pendingRevision ?? ""}`;
					const revision = study.revisions.find((item) => item.id === study.pendingRevision);

					return (
						<div
							className="tom-proposal-row"
							key={key}
							data-tom-proposal-row={study.id}
							data-current={current === study.id}
						>
							<div className="tom-proposal-row-head">
								<input
									type="checkbox"
									aria-label={tr.t("proposalSelect", study.title)}
									data-tom-proposal-check={study.id}
									checked={selected.includes(key)}
									disabled={busy}
									onChange={(event) => {
										setSelected(
											event.target.checked ? [...selected, key] : selected.filter((item) => item !== key),
										);
									}}
								/>
								<button
									type="button"
									className="tom-proposal-select"
									data-tom-proposal-open={study.id}
									aria-pressed={current === study.id}
									onClick={() => {
										setCurrent(study.id);
									}}
								>
									<b>{study.title}</b>
									<span>
										{proposalKind(study, tr)}
										{revision?.reason === undefined ? "" : ` · ${revision.reason}`}
									</span>
								</button>
							</div>
							<div className="tom-proposal-actions">
								<button
									type="button"
									className="tom-s-btn quiet"
									disabled={busy}
									aria-label={tr.t("proposalDropNamed", study.title)}
									onClick={() => void decide("drop", [study], false)}
								>
									{tr.t("cardDrop")}
								</button>
								<button
									type="button"
									className="tom-s-btn"
									disabled={busy}
									aria-label={tr.t("proposalEditNamed", study.title)}
									onClick={() => {
										setCurrent(study.id);
										setEditing(editing === study.id ? null : study.id);
									}}
								>
									{tr.t("cardEdit")}
								</button>
								<button
									type="button"
									className="tom-s-btn"
									disabled={busy}
									aria-label={tr.t("proposalAcceptNamed", study.title)}
									onClick={() => void decide("accept", [study], false)}
								>
									{tr.t("cardAccept")}
								</button>
							</div>
							{errors[study.id] === undefined ? null : (
								<p className="tom-sc-error" role="alert" data-tom-proposal-error={study.id}>
									{errors[study.id]}
								</p>
							)}
						</div>
					);
				})}
				<footer className="tom-proposal-foot">
					<span data-tom-proposal-selected-count="true">
						{tr.t("proposalSelectedCount", String(selectedItems.length))}
					</span>
					<div className="tom-proposal-actions">
						<button
							type="button"
							className="tom-s-btn quiet"
							data-tom-proposal-drop-selected="true"
							disabled={busy || selectedItems.length === 0 || decideStudies === undefined}
							aria-label={tr.t("proposalDropSelected", String(selectedItems.length), names)}
							title={tr.t("proposalDropSelected", String(selectedItems.length), names)}
							onClick={() => void decide("drop", selectedItems, true)}
						>
							{tr.t("proposalDropAll")}
						</button>
						<button
							type="button"
							className="tom-s-btn main"
							data-tom-proposal-accept-selected="true"
							disabled={busy || selectedItems.length === 0 || decideStudies === undefined}
							aria-label={tr.t("proposalAcceptSelected", String(selectedItems.length), names)}
							title={tr.t("proposalAcceptSelected", String(selectedItems.length), names)}
							onClick={() => void decide("accept", selectedItems, true)}
						>
							{selectedItems.length > 0
								? `${tr.t("proposalAcceptAll")} ${String(selectedItems.length)}`
								: tr.t("proposalAcceptAll")}
						</button>
					</div>
				</footer>
			</section>
			{detail?.pendingRevision === undefined ? (
				<p className="tom-sc-muted">{tr.t("proposalChoose")}</p>
			) : (
				<ProposalDetails
					key={`${detail.id}:${detail.pendingRevision}`}
					study={detail}
					revisionId={detail.pendingRevision}
					snapshot={snapshot}
					actions={actions}
					tr={tr}
				/>
			)}
			{detail?.pendingRevision !== undefined && editing === detail.id ? (
				<ProposalEditor
					key={`edit:${detail.id}:${detail.pendingRevision}`}
					study={detail}
					revisionId={detail.pendingRevision}
					actions={actions}
					tr={tr}
					onClose={() => {
						setEditing(null);
					}}
				/>
			) : null}
		</div>
	);
}
