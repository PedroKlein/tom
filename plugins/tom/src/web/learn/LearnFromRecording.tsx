import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { type DragEvent, type JSX, useEffect, useRef, useState } from "react";
import { LEARN_CHUNK_MAX_CHARS, type LearnRun, TomLearn } from "../../../contract.ts";
import type { TomTranslator } from "../i18n.ts";
import { ReviewDraftButton } from "./ReviewDraftButton.tsx";
import "./learn.css";

type Stage = LearnRun["stages"][number];

// Base64 grows the bytes by 4/3: each chunk stays under the method's limit.
const CHUNK_BYTES = Math.floor((LEARN_CHUNK_MAX_CHARS / 4) * 3) - 1024;

const STAGE_LABEL: Readonly<Record<Stage["stage"], string>> = {
	download: "learnStageDownload",
	import: "learnStageImport",
	stems: "learnStageStems",
	beats: "learnStageBeats",
	structure: "learnStageStructure",
	transcription: "learnStageTranscription",
};

const STATUS_LABEL: Readonly<Record<Stage["status"], string>> = {
	pending: "learnStatusPending",
	running: "learnStatusRunning",
	done: "learnStatusDone",
	cached: "learnStatusCached",
	failed: "learnStatusFailed",
	unavailable: "learnStatusUnavailable",
	cancelled: "learnStatusCancelled",
};

const RUN_LABEL: Readonly<Record<LearnRun["status"], string>> = {
	running: "learnRunRunning",
	done: "learnRunDone",
	failed: "learnRunFailed",
	cancelled: "learnRunCancelled",
};

const RUN_CLASS: Readonly<Record<LearnRun["status"], string>> = {
	running: "tom-status main",
	done: "tom-status good",
	failed: "tom-status bad",
	cancelled: "tom-status",
};

async function base64Of(blob: Blob): Promise<string> {
	const bytes = new Uint8Array(await blob.arrayBuffer());
	let binary = "";

	for (let i = 0; i < bytes.length; i += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	}

	return btoa(binary);
}

function seconds(stage: Stage): number | undefined {
	if (stage.startedAt === undefined || stage.endedAt === undefined) {
		return undefined;
	}

	return Math.max(0, Math.round((Date.parse(stage.endedAt) - Date.parse(stage.startedAt)) / 1000));
}

interface LearnFromRecordingProps {
	readonly translator: TomTranslator;
	readonly where: "home" | "library";
	readonly onOpenStage: (songId: string) => void;
	readonly onAsk: (prompt: string) => void;
	readonly onSong: () => void;
	readonly onClose?: () => void;
}

export function RunCard({
	run,
	translator,
	onCancel,
	onDismiss,
	onOpenStage,
	onAsk,
}: {
	readonly run: LearnRun;
	readonly translator: TomTranslator;
	readonly onCancel: () => void;
	readonly onDismiss: () => void;
	readonly onOpenStage?: (songId: string) => void;
	readonly onAsk?: (prompt: string) => void;
}): JSX.Element {
	const { t } = translator;
	const failed = run.stages.find((stage) => stage.status === "failed");
	const transcription = run.stages.find((stage) => stage.stage === "transcription");

	return (
		<article className="tom-learn-run" data-tom-learn-run={run.id} data-tom-learn-status={run.status}>
			<header className="tom-learn-run-head">
				<span className="tom-learn-source tom-mono" title={run.source.label}>
					{run.songTitle ?? run.source.label}
				</span>
				<span className={RUN_CLASS[run.status]}>{t(RUN_LABEL[run.status])}</span>
			</header>
			<ol className="tom-learn-stages">
				{run.stages.map((stage) => {
					const took = seconds(stage);

					return (
						<li
							key={stage.stage}
							className="tom-learn-stage"
							data-tom-learn-stage={stage.stage}
							data-stage-status={stage.status}
						>
							<span>{t(STAGE_LABEL[stage.stage])}</span>
							<span className="tom-learn-stage-status">
								{t(STATUS_LABEL[stage.status])}
								{took === undefined || stage.status === "unavailable" ? "" : ` · ${t("learnSeconds", took)}`}
							</span>
						</li>
					);
				})}
			</ol>
			{failed === undefined ? null : (
				<div className="tom-notice warn" role="alert" data-tom-learn-error={failed.stage}>
					{failed.tool === undefined ? null : <p>{t("learnMissingTool", failed.tool)}</p>}
					{failed.installHint === undefined ? null : (
						<code className="tom-mono" data-tom-learn-install-hint={failed.tool}>
							{failed.installHint}
						</code>
					)}
					{failed.message !== undefined ? <pre className="tom-learn-message">{failed.message}</pre> : null}
				</div>
			)}
			{run.status === "done" && transcription?.status === "done" ? (
				<p className="tom-chat-hint" data-tom-learn-transcription="done">
					{t("learnTranscriptionDraft")}
				</p>
			) : null}
			{run.status === "done" && transcription?.status === "unavailable" ? (
				<div className="tom-chat-hint" data-tom-learn-transcription="unavailable">
					<p>{t("learnTranscriptionUnavailable")}</p>
					{transcription.message === undefined ? null : (
						<pre className="tom-learn-message">{transcription.message}</pre>
					)}
					{transcription.installHint === undefined ? null : (
						<code className="tom-mono" data-tom-learn-install-hint={transcription.tool ?? "transcription"}>
							{transcription.installHint}
						</code>
					)}
				</div>
			) : null}
			<div className="tom-learn-actions">
				{run.status === "running" ? (
					<button type="button" className="tom-btn small quiet" data-tom-learn-cancel={run.id} onClick={onCancel}>
						{t("learnCancel")}
					</button>
				) : null}
				{run.status === "done" && run.songId !== undefined && onOpenStage !== undefined && onAsk !== undefined ? (
					<>
						<button
							type="button"
							className="tom-btn small main"
							data-tom-learn-open-stage={run.songId}
							onClick={() => {
								onOpenStage(run.songId ?? "");
							}}
						>
							{t("learnOpenStage")}
						</button>
						{transcription?.status === "done" ? (
							<ReviewDraftButton
								songId={run.songId}
								title={run.songTitle ?? run.source.label}
								translator={translator}
								onSent={() => {
									onOpenStage(run.songId ?? "");
								}}
							/>
						) : null}
						<button
							type="button"
							className="tom-btn small"
							data-tom-learn-ask={run.songId}
							onClick={() => {
								onAsk(t("learnAskPrompt", run.songTitle ?? run.source.label, run.songId ?? ""));
							}}
						>
							{t("learnAsk")}
						</button>
					</>
				) : null}
				{run.status === "running" ? null : (
					<button
						type="button"
						className="tom-btn small quiet"
						data-tom-learn-dismiss={run.id}
						onClick={onDismiss}
					>
						{t("learnDismiss")}
					</button>
				)}
			</div>
		</article>
	);
}

export function LearnFromRecording({
	translator,
	where,
	onOpenStage,
	onAsk,
	onSong,
	onClose,
}: LearnFromRecordingProps): JSX.Element {
	const { t } = translator;
	const held = useHeld(TomLearn, {}, ["runs"]);
	const learn = held.kind === "ready" ? held.held : undefined;
	const runs = learn?.data.runs ?? [];
	const [url, setUrl] = useState<string>("");
	const [sending, setSending] = useState<number>();
	const [problem, setProblem] = useState<string>();
	const [dragging, setDragging] = useState<boolean>(false);

	const done = runs
		.filter((run) => run.status === "done")
		.map((run) => run.id)
		.join(" ");

	const announced = useRef<string | undefined>(undefined);

	useEffect(() => {
		if (announced.current !== undefined && done !== announced.current && done.length > 0) {
			onSong();
		}

		if (held.kind === "ready") {
			announced.current = done;
		}
	}, [done, held.kind, onSong]);

	const startUrl = async (): Promise<void> => {
		if (learn === undefined || url.trim().length === 0) {
			return;
		}

		setProblem(undefined);

		try {
			await learn.plain.start({ url: url.trim() }, BACKGROUND_CONTEXT);
			setUrl("");
		} catch (error) {
			setProblem(t("learnStartFailed", error instanceof Error ? error.message : String(error)));
		}
	};

	const startFile = async (file: File): Promise<void> => {
		if (learn === undefined) {
			return;
		}

		setProblem(undefined);
		setSending(0);

		try {
			let upload: string | undefined;

			for (let at = 0; at < file.size || upload === undefined; at += CHUNK_BYTES) {
				const chunk = await base64Of(file.slice(at, at + CHUNK_BYTES));

				const sent = await learn.plain.upload(
					{ ...(upload === undefined ? {} : { upload }), chunk, fileName: file.name },
					BACKGROUND_CONTEXT,
				);

				upload = sent.upload;
				setSending(Math.min(100, Math.round((sent.bytes / Math.max(1, file.size)) * 100)));
			}

			await learn.plain.start({ upload }, BACKGROUND_CONTEXT);
		} catch (error) {
			setProblem(t("learnUploadFailed", error instanceof Error ? error.message : String(error)));
		} finally {
			setSending(undefined);
		}
	};

	const onDrop = (event: DragEvent<HTMLLabelElement>): void => {
		event.preventDefault();
		event.stopPropagation();
		setDragging(false);

		const file = event.dataTransfer.files[0];

		if (file !== undefined) {
			void startFile(file);
		}
	};

	return (
		<section className="tom-box tom-learn" data-tom-learn={where} data-name="Learn from a recording">
			<div className="tom-box-head">
				<span>{t("learnTitle")}</span>
				{onClose === undefined ? null : (
					<button type="button" className="tom-btn small quiet" data-tom-learn-close="true" onClick={onClose}>
						{t("chatOpenedClose")}
					</button>
				)}
			</div>
			<div className="tom-box-body tom-learn-body">
				<p className="tom-learn-intro">{t("learnBody")}</p>
				<form
					className="tom-learn-form"
					onSubmit={(event) => {
						event.preventDefault();
						void startUrl();
					}}
				>
					<input
						className="tom-input"
						type="url"
						inputMode="url"
						aria-label={t("learnUrlLabel")}
						placeholder={t("learnUrlPlaceholder")}
						value={url}
						data-tom-learn-url="true"
						onChange={(event) => {
							setUrl(event.target.value);
						}}
					/>
					<button
						type="submit"
						className="tom-btn main"
						data-tom-learn-start="true"
						disabled={learn === undefined || url.trim().length === 0}
					>
						{t("learnStart")}
					</button>
				</form>
				<label
					className="tom-learn-drop"
					data-tom-learn-drop="true"
					data-dragging={dragging ? "true" : "false"}
					onDragOver={(event) => {
						event.preventDefault();
						event.stopPropagation();
						setDragging(true);
					}}
					onDragLeave={() => {
						setDragging(false);
					}}
					onDrop={onDrop}
				>
					<input
						type="file"
						accept="audio/*,video/*"
						data-tom-learn-file="true"
						disabled={learn === undefined || sending !== undefined}
						onChange={(event) => {
							const file = event.target.files?.[0];
							event.target.value = "";

							if (file !== undefined) {
								void startFile(file);
							}
						}}
					/>
					<span>{sending === undefined ? t("learnDrop") : t("learnUploading", sending)}</span>
				</label>
				<p className="tom-chat-hint">{t("learnPersonOnly")}</p>
				{problem === undefined ? null : (
					<p className="tom-notice warn" role="alert" data-tom-learn-problem="true">
						{problem}
					</p>
				)}
				{held.kind === "failed" ? (
					<p className="tom-notice warn" role="alert">
						{held.error}
					</p>
				) : null}
				{runs.length === 0 ? null : (
					<div className="tom-learn-runs">
						{[...runs].reverse().map((run) => (
							<RunCard
								key={run.id}
								run={run}
								translator={translator}
								onOpenStage={onOpenStage}
								onAsk={onAsk}
								onCancel={() => {
									void learn?.plain.cancel({ run: run.id }, BACKGROUND_CONTEXT);
								}}
								onDismiss={() => {
									void learn?.plain.dismiss({ run: run.id }, BACKGROUND_CONTEXT);
								}}
							/>
						))}
					</div>
				)}
			</div>
		</section>
	);
}
