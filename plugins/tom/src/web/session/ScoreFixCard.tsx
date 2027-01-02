import { BACKGROUND_CONTEXT, type Static } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type JSX, useEffect, useState } from "react";
import { type ScoreFixSchema, TomStudio } from "../../../contract.ts";
import type { ScoreFixEntryData } from "../../session/entries.ts";
import { createTomTranslator } from "../i18n.ts";
import "./music-session.css";
import "./study-cards.css";

type ScoreFix = Static<typeof ScoreFixSchema>;

const SNAPSHOT_READ = ["snapshot"] as const;

const STATUS_KEYS = {
	pending: "scoreFixWaiting",
	accepted: "scoreFixAccepted",
	dropped: "scoreFixDropped",
	stale: "scoreFixStale",
} as const;

const STATUS_STATES = { pending: "proposed", accepted: "accepted", dropped: "dropped", stale: "dropped" } as const;

export function ScoreFixEntryCard({ entry }: EntryRendererProps<ScoreFixEntryData>): JSX.Element | null {
	const hold = useHeld(TomStudio, {}, SNAPSHOT_READ);
	const plain = hold.kind === "ready" ? hold.held.plain : undefined;
	const [fix, setFix] = useState<ScoreFix | null>();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string>();
	const { songId, fix: fixId } = entry.data;

	useEffect(() => {
		if (plain === undefined) {
			return undefined;
		}

		let current = true;

		plain.readScoreFix({ songId, fix: fixId }, BACKGROUND_CONTEXT).then(
			(found) => {
				if (current) {
					setFix(found);
				}
			},
			(caught: unknown) => {
				if (current) {
					setError(caught instanceof Error ? caught.message : String(caught));
				}
			},
		);

		return () => {
			current = false;
		};
	}, [fixId, plain, songId]);

	if (hold.kind !== "ready" || plain === undefined || fix === undefined) {
		return null;
	}

	const tr = createTomTranslator(hold.held.data.snapshot.config.i18n);

	if (fix === null) {
		return (
			<article className="tom-session-surface tom-s-card tom-sc-card">
				<p className="tom-sc-muted">{tr.t("scoreFixMissing")}</p>
			</article>
		);
	}

	const decide = async (accept: boolean): Promise<void> => {
		setBusy(true);
		setError(undefined);

		try {
			setFix(await plain.decideScoreFix({ songId, fix: fixId, accept }, BACKGROUND_CONTEXT));
		} catch (caught) {
			setError(caught instanceof Error ? caught.message : String(caught));
		} finally {
			setBusy(false);
		}
	};

	return (
		<article
			className="tom-session-surface tom-s-card tom-sc-card"
			data-tom-score-fix={fix.id}
			data-tom-score-fix-status={fix.status}
			aria-busy={busy}
		>
			<header className="tom-s-card-head">
				<div>
					<span>
						{tr.t(fix.replacement === undefined ? "scoreFixTitle" : "scoreFixTabTitle")} · {fix.title}
					</span>
				</div>
				<span className="tom-sc-status" data-state={STATUS_STATES[fix.status]}>
					{tr.t(STATUS_KEYS[fix.status])}
				</span>
			</header>
			<section className="tom-sc-sec">
				<p>{fix.note}</p>
			</section>
			{fix.replacement === undefined ? null : (
				<section className="tom-sc-sec" data-tom-score-fix-tab="true">
					<p>{tr.t("scoreFixTab", fix.replacement.bars, fix.replacement.medianMs, fix.replacement.within50)}</p>
					{fix.replacement.chords.length === 0 ? null : (
						<p>{tr.t("scoreFixChords", fix.replacement.chords.join(", "))}</p>
					)}
				</section>
			)}
			{fix.tuning === undefined ? null : (
				<section className="tom-sc-sec" data-tom-score-fix-tuning="true">
					<p>{tr.t("scoreFixTuning", fix.tuning.from, fix.tuning.to)}</p>
				</section>
			)}
			<section className="tom-sc-sec">
				<div className="tom-sc-diff" data-tom-score-fix-diff="true">
					<pre>
						{fix.lines.map((line, index) => (
							<span key={`${String(index)}-${line.op}`} className="tom-sc-diff-line" data-op={line.op}>
								{line.op === "add" ? "+ " : "- "}
								{line.text}
								{"\n"}
							</span>
						))}
					</pre>
				</div>
			</section>
			{error === undefined ? null : (
				<p className="tom-sc-error" role="alert">
					{error}
				</p>
			)}
			{fix.status === "pending" ? (
				<footer className="tom-sc-foot">
					<span className="tom-sc-actions">
						<button
							type="button"
							className="tom-s-btn quiet"
							data-tom-score-fix-drop="true"
							disabled={busy}
							onClick={() => void decide(false)}
						>
							{tr.t("scoreFixDrop")}
						</button>
						<button
							type="button"
							className="tom-s-btn main"
							data-tom-score-fix-accept="true"
							disabled={busy}
							onClick={() => void decide(true)}
						>
							{tr.t(fix.replacement === undefined ? "scoreFixAccept" : "scoreFixUseTab")}
						</button>
					</span>
				</footer>
			) : null}
		</article>
	);
}
