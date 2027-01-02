import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { type JSX, useState } from "react";
import { TomStudio } from "../../../contract.ts";
import type { TomTranslator } from "../i18n.ts";

const NO_READ = [] as const;

// Spends a model only when the person presses it: their message asks the song's Coach to review the draft.
export function ReviewDraftButton({
	songId,
	title,
	translator,
	onSent,
}: {
	readonly songId: string;
	readonly title: string;
	readonly translator: TomTranslator;
	readonly onSent?: () => void;
}): JSX.Element | null {
	const hold = useHeld(TomStudio, {}, NO_READ);
	const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
	const [error, setError] = useState<string>();

	if (hold.kind !== "ready") {
		return null;
	}

	const send = async (): Promise<void> => {
		setState("sending");
		setError(undefined);

		try {
			await hold.held.plain.reviewDraft(
				{ songId, text: translator.t("coachReviewPrompt", title) },
				BACKGROUND_CONTEXT,
			);

			setState("sent");
			onSent?.();
		} catch (caught) {
			setState("idle");
			setError(caught instanceof Error ? caught.message : String(caught));
		}
	};

	return (
		<span className="tom-review-draft">
			<button
				type="button"
				className="tom-btn small"
				data-tom-review-draft={songId}
				disabled={state !== "idle"}
				onClick={() => void send()}
			>
				{translator.t(state === "sent" ? "coachReviewSent" : "coachReviewDraft")}
			</button>
			{error === undefined ? null : (
				<span className="tom-muted" role="alert">
					{error}
				</span>
			)}
		</span>
	);
}
