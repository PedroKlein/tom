import type { Static } from "@earendil-works/pi-roam/v1";
import { type JSX, useEffect, useState } from "react";
import type { StudyItemData, StudyRevisionContentSchema } from "../../agent/schemas.ts";
import type { TomTranslator } from "../i18n.ts";
import type { StudyCardActions } from "./StudyCards.tsx";

type Content = Static<typeof StudyRevisionContentSchema>;

export function ProposalEditor({
	study,
	revisionId,
	actions,
	tr,
	onClose,
}: {
	readonly study: StudyItemData;
	readonly revisionId: string;
	readonly actions: StudyCardActions;
	readonly tr: TomTranslator;
	readonly onClose: () => void;
}): JSX.Element {
	const [content, setContent] = useState<Content | null>(null);
	const [draft, setDraft] = useState<Record<string, string>>({});
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		let active = true;

		void actions
			.read({ id: study.id, revision: revisionId })
			.then((value) => {
				if (active) {
					setContent(value);
					setDraft(Object.fromEntries(value.files.map((file) => [file.name, file.content])));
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

	const save = async (): Promise<void> => {
		const revision = study.revisions.find((item) => item.id === revisionId);
		if (content === null || revision === undefined) {
			return;
		}

		setBusy(true);
		setError(null);
		try {
			await actions.edit({
				id: study.id,
				expectedRevision: revisionId,
				files: content.files.map((file) => ({ name: file.name, content: draft[file.name] ?? file.content })),
				blocks: structuredClone(revision.blocks),
			});

			onClose();
		} catch (caught) {
			setError(caught instanceof Error ? caught.message : String(caught));
		} finally {
			setBusy(false);
		}
	};

	return (
		<section
			className="tom-sc-editor"
			data-tom-proposal-editor={study.id}
			aria-label={tr.t("proposalEditNamed", study.title)}
			aria-busy={busy || (content === null && error === null)}
		>
			{content?.files.map((file) => (
				<label key={file.name} className="tom-sc-field">
					<span>{tr.t("cardEditFileLabel", file.name)}</span>
					<textarea
						rows={6}
						disabled={busy}
						data-tom-proposal-edit-file={file.name}
						value={draft[file.name] ?? ""}
						onChange={(event) => {
							setDraft({ ...draft, [file.name]: event.target.value });
						}}
					/>
				</label>
			))}
			{content === null && error === null ? <p className="tom-sc-muted">{tr.t("cardWorking")}</p> : null}
			{error === null ? null : (
				<p role="alert" className="tom-sc-error">
					{error}
				</p>
			)}
			<div className="tom-proposal-actions">
				<button type="button" className="tom-s-btn quiet" disabled={busy} onClick={onClose}>
					{tr.t("cardCancelEdit")}
				</button>
				<button
					type="button"
					className="tom-s-btn main"
					disabled={busy || content === null}
					data-tom-proposal-edit-save="true"
					onClick={() => void save()}
				>
					{tr.t("cardSaveEdit")}
				</button>
			</div>
		</section>
	);
}
