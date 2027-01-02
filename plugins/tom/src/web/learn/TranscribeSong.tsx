import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { type JSX, useEffect, useRef, useState } from "react";
import { TomLearn } from "../../../contract.ts";
import type { TomTranslator } from "../i18n.ts";
import { RunCard } from "./LearnFromRecording.tsx";
import "./learn.css";

export function TranscribeSong({
	songId,
	translator,
	onScore,
}: {
	readonly songId: string;
	readonly translator: TomTranslator;
	readonly onScore: () => void;
}): JSX.Element {
	const { t } = translator;
	const held = useHeld(TomLearn, {}, ["runs"]);
	const learn = held.kind === "ready" ? held.held : undefined;
	const run = learn?.data.runs.findLast((entry) => entry.source.kind === "song" && entry.songId === songId);
	const [problem, setProblem] = useState<string>();
	const seen = useRef<string | undefined>(undefined);

	useEffect(() => {
		if (run?.status === "done" && seen.current !== run.id) {
			seen.current = run.id;
			onScore();
		}
	}, [onScore, run?.id, run?.status]);

	const start = async (): Promise<void> => {
		if (learn === undefined) {
			return;
		}

		setProblem(undefined);

		try {
			await learn.plain.start({ songId }, BACKGROUND_CONTEXT);
		} catch (error) {
			setProblem(t("learnStartFailed", error instanceof Error ? error.message : String(error)));
		}
	};

	return (
		<section className="tom-box tom-learn" data-tom-transcribe={songId} data-name="Transcribe the recording">
			<div className="tom-box-body tom-learn-body">
				<p className="tom-learn-intro">{t("transcribeSongBody")}</p>
				<div className="tom-learn-actions">
					<button
						type="button"
						className="tom-btn small main"
						data-tom-transcribe-start={songId}
						disabled={learn === undefined || run?.status === "running"}
						onClick={() => {
							void start();
						}}
					>
						{t("transcribeSong")}
					</button>
				</div>
				{problem === undefined ? null : (
					<p className="tom-notice warn" role="alert" data-tom-transcribe-problem="true">
						{problem}
					</p>
				)}
				{run === undefined ? null : (
					<RunCard
						run={run}
						translator={translator}
						onCancel={() => {
							void learn?.plain.cancel({ run: run.id }, BACKGROUND_CONTEXT);
						}}
						onDismiss={() => {
							void learn?.plain.dismiss({ run: run.id }, BACKGROUND_CONTEXT);
						}}
					/>
				)}
			</div>
		</section>
	);
}
