import { type JSX, useEffect, useRef, useState } from "react";
import type { StudioSnapshot } from "../../../contract.ts";
import type { TomTranslator } from "../i18n.ts";
import type { StudioActions } from "../types.ts";

interface CompositionViewProps {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
}

function formatDurationSec(seconds: number | undefined): string {
	if (seconds === undefined || !Number.isFinite(seconds)) {
		return "—";
	}

	const mins = Math.floor(seconds / 60);
	const secs = Math.round(seconds % 60);

	return `${String(mins)}:${String(secs).padStart(2, "0")}`;
}

export function CompositionView({ snapshot, actions, translator }: CompositionViewProps): JSX.Element {
	const { t } = translator;
	const [selectedId, setSelectedId] = useState<string | null>(snapshot.compositions[0]?.id ?? null);

	const selected = snapshot.compositions.find((comp) => comp.id === selectedId) ?? snapshot.compositions[0] ?? null;

	const latestVersionObj = (() => {
		if (selected === null) {
			return null;
		}

		if (selected.versions.length > 0) {
			return selected.versions[selected.versions.length - 1] ?? selected.originalVersion;
		}

		return selected.originalVersion;
	})();

	const nextVersionNumber = (latestVersionObj?.version ?? 1) + 1;
	const draftIdentity = `${selected?.id ?? "none"}:${String(latestVersionObj?.version ?? 0)}`;
	const [editedIdentity, setEditedIdentity] = useState<string>(draftIdentity);
	const [draftLyricsState, setDraftLyricsState] = useState<string>(latestVersionObj?.lyrics ?? "");
	const [draftChordsState, setDraftChordsState] = useState<string>(latestVersionObj?.chordNotes ?? "");

	const draftLyrics = editedIdentity === draftIdentity ? draftLyricsState : (latestVersionObj?.lyrics ?? "");
	const draftChords = editedIdentity === draftIdentity ? draftChordsState : (latestVersionObj?.chordNotes ?? "");

	const setDraftLyrics = (value: string): void => {
		setEditedIdentity(draftIdentity);
		setDraftLyricsState(value);
	};

	const setDraftChords = (value: string): void => {
		setEditedIdentity(draftIdentity);
		setDraftChordsState(value);
	};

	const [questionText, setQuestionText] = useState<string>("");

	const [showNewForm, setShowNewForm] = useState<boolean>(false);
	const [newTitle, setNewTitle] = useState<string>("");
	const [newIntention, setNewIntention] = useState<string>("");
	const [newKey, setNewKey] = useState<string>("Em");
	const [newBpm, setNewBpm] = useState<string>("84");
	const [newChords, setNewChords] = useState<string>("Em7 Am7 B7(b9) Cmaj7");
	const [newLyrics, setNewLyrics] = useState<string>("");

	const [recording, setRecording] = useState<boolean>(false);
	const [micFallback, setMicFallback] = useState<boolean>(false);
	const [manualTakeName, setManualTakeName] = useState<string>("");
	const [busy, setBusy] = useState<boolean>(false);

	const recorderRef = useRef<MediaRecorder | null>(null);
	const streamRef = useRef<MediaStream | null>(null);
	const recordStartRef = useRef<number>(0);

	useEffect(() => {
		return () => {
			if (streamRef.current !== null) {
				for (const track of streamRef.current.getTracks()) {
					track.stop();
				}
			}
		};
	}, []);

	const handleCreateComposition = async (): Promise<void> => {
		if (newTitle.trim().length === 0) {
			return;
		}

		setBusy(true);

		try {
			const bpmNum = Number.parseInt(newBpm, 10);

			const updated = await actions.createComposition({
				title: newTitle.trim(),
				intention: newIntention.trim(),
				instrumentIds: snapshot.instruments[0] !== undefined ? [snapshot.instruments[0].id] : ["guitar"],
				key: newKey.trim() || "Em",
				meter: "4/4",
				bpm: Number.isFinite(bpmNum) && bpmNum > 0 ? bpmNum : 84,
				lyrics: newLyrics,
				...(newChords.trim().length > 0 ? { chordNotes: newChords.trim() } : {}),
			});

			const created = updated.compositions[updated.compositions.length - 1];

			if (created !== undefined) {
				setSelectedId(created.id);
			}

			setNewTitle("");
			setNewIntention("");
			setNewLyrics("");
			setShowNewForm(false);
		} finally {
			setBusy(false);
		}
	};

	const handleSaveDraftVersion = async (): Promise<void> => {
		if (selected === null) {
			return;
		}

		setBusy(true);

		try {
			await actions.saveCompositionVersion({
				compositionId: selected.id,
				lyrics: draftLyrics,
				...(draftChords.trim().length > 0 ? { chordNotes: draftChords.trim() } : {}),
			});
		} finally {
			setBusy(false);
		}
	};

	const handleRecordToggle = async (): Promise<void> => {
		if (selected === null) {
			return;
		}

		if (recording) {
			recorderRef.current?.stop();

			if (streamRef.current !== null) {
				for (const track of streamRef.current.getTracks()) {
					track.stop();
				}

				streamRef.current = null;
			}

			setRecording(false);
			const durationSec = Math.max(1, Math.round((Date.now() - recordStartRef.current) / 1000));
			const takeNum = selected.takes.length + 1;

			await actions.addCompositionTake({
				compositionId: selected.id,
				fileName: `take-${String(takeNum).padStart(2, "0")}.webm`,
				durationSec,
				notes: "Browser recording",
			});

			return;
		}

		const nav = globalThis.navigator as unknown as {
			readonly mediaDevices?: {
				readonly getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
			};
		};

		if (
			nav.mediaDevices === undefined ||
			typeof nav.mediaDevices.getUserMedia !== "function" ||
			typeof MediaRecorder === "undefined"
		) {
			setMicFallback(true);

			return;
		}

		try {
			const stream = await nav.mediaDevices.getUserMedia({ audio: true });
			const recorder = new MediaRecorder(stream);
			streamRef.current = stream;
			recorderRef.current = recorder;
			recordStartRef.current = Date.now();
			recorder.start();
			setRecording(true);
			setMicFallback(false);
		} catch {
			setMicFallback(true);
		}
	};

	const handleLogManualTake = async (): Promise<void> => {
		if (selected === null || manualTakeName.trim().length === 0) {
			return;
		}

		setBusy(true);

		try {
			await actions.addCompositionTake({
				compositionId: selected.id,
				fileName: manualTakeName.trim(),
			});

			setManualTakeName("");
		} finally {
			setBusy(false);
		}
	};

	const handleAddStudyQuestion = async (): Promise<void> => {
		if (selected === null || questionText.trim().length === 0) {
			return;
		}

		setBusy(true);

		try {
			await actions.addStudyQuestion({
				compositionId: selected.id,
				question: questionText.trim(),
			});

			setQuestionText("");
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="tom-col" data-tom-view="compositions">
			<div className="tom-notice" data-tom-human-guardrail="true">
				<span className="tom-status good">{t("humanAuthoredReadOnly")}</span>
				<span>{t("humanOnlyNotice")}</span>
			</div>

			<div
				style={{
					display: "flex",
					justifyContent: "space-between",
					alignItems: "center",
					flexWrap: "wrap",
					gap: "10px",
				}}
			>
				<div className="tom-tools">
					{snapshot.compositions.map((comp) => {
						const ver = comp.versions.reduce((max, item) => Math.max(max, item.version), 1);

						return (
							<button
								key={comp.id}
								type="button"
								className={selected?.id === comp.id ? "tom-btn main small" : "tom-btn small"}
								onClick={() => {
									setSelectedId(comp.id);
								}}
							>
								{comp.title} · v{String(ver)}
							</button>
						);
					})}
					<button
						type="button"
						className="tom-btn small"
						onClick={() => {
							setShowNewForm((prev) => !prev);
						}}
					>
						+ {t("newComposition")}
					</button>
				</div>

				{selected !== null ? (
					<div className="tom-tools">
						<span className="tom-tag tom-mono">
							{translator.keyLabel(selected.key)} · {selected.meter} · {String(selected.bpm)} BPM
						</span>
						<button
							type="button"
							className={recording ? "tom-btn small" : "tom-btn main small"}
							onClick={() => {
								void handleRecordToggle();
							}}
						>
							{recording ? t("stopRecording") : t("recordTake")}
						</button>
					</div>
				) : null}
			</div>

			{showNewForm ? (
				<div className="tom-box" data-tom-new-composition-form="true">
					<div className="tom-box-head">
						<span>{t("newComposition")}</span>
						<span className="tom-status good">{t("humanOnlyBadge")}</span>
					</div>
					<div className="tom-box-body">
						<div className="tom-grid-2">
							<input
								className="tom-input"
								placeholder={t("songTitle")}
								value={newTitle}
								onChange={(event) => {
									setNewTitle(event.target.value);
								}}
							/>
							<input
								className="tom-input"
								placeholder={t("compositionIntention")}
								value={newIntention}
								onChange={(event) => {
									setNewIntention(event.target.value);
								}}
							/>
							<input
								className="tom-input tom-mono"
								placeholder={t("songKey")}
								value={newKey}
								onChange={(event) => {
									setNewKey(event.target.value);
								}}
							/>
							<input
								className="tom-input tom-mono"
								placeholder={t("songBpm")}
								value={newBpm}
								onChange={(event) => {
									setNewBpm(event.target.value);
								}}
							/>
						</div>
						<input
							className="tom-input tom-mono"
							placeholder={t("compositionChordsLabel")}
							value={newChords}
							onChange={(event) => {
								setNewChords(event.target.value);
							}}
						/>
						<textarea
							className="tom-textarea"
							placeholder={t("compositionLyricsLabel")}
							value={newLyrics}
							onChange={(event) => {
								setNewLyrics(event.target.value);
							}}
						/>
						<div className="tom-tools">
							<button
								type="button"
								className="tom-btn main small"
								disabled={busy || newTitle.trim().length === 0}
								onClick={() => {
									void handleCreateComposition();
								}}
							>
								{t("save")}
							</button>
							<button
								type="button"
								className="tom-btn quiet small"
								onClick={() => {
									setShowNewForm(false);
								}}
							>
								{t("cancel")}
							</button>
						</div>
					</div>
				</div>
			) : null}

			{selected === null ? (
				<div className="tom-box">
					<div className="tom-box-body">
						<p className="tom-muted" style={{ margin: 0 }}>
							{t("noCompositionsYet")}
						</p>
					</div>
				</div>
			) : (
				<div className="tom-grid-comp">
					<div className="tom-box" data-name="Side-by-side lyrics and chords">
						<div className="tom-box-head">
							<span className="tom-display">{selected.title}</span>
							<span className="tom-tag">{t("humanAuthoredReadOnly")}</span>
						</div>
						<div className="tom-box-body">
							<div className="tom-grid-2">
								<div className="tom-draft" data-tom-working-draft="true">
									<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
										<strong>
											{t("workingDraft")} · v{String(latestVersionObj?.version ?? 1)}
										</strong>
										<button
											type="button"
											className="tom-btn main small"
											disabled={busy}
											onClick={() => {
												void handleSaveDraftVersion();
											}}
										>
											{t("saveNewVersion", nextVersionNumber)}
										</button>
									</div>
									<label style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
										<span className="tom-muted">{t("compositionChordsLabel")}</span>
										<input
											className="tom-input tom-mono"
											aria-label={t("compositionChordsLabel")}
											value={draftChords}
											onChange={(event) => {
												setDraftChords(event.target.value);
											}}
										/>
									</label>
									{draftChords.trim().length > 0 ? (
										<div
											className="tom-mono"
											data-tom-formatted-chords="true"
											style={{ fontSize: "12px", color: "var(--tom-main-strong)", fontWeight: 600 }}
										>
											{translator.chordLine(draftChords)}
										</div>
									) : null}
									<label style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
										<span className="tom-muted">{t("compositionLyricsLabel")}</span>
										<textarea
											className="tom-textarea"
											aria-label={t("compositionLyricsLabel")}
											value={draftLyrics}
											onChange={(event) => {
												setDraftLyrics(event.target.value);
											}}
										/>
									</label>
								</div>

								<div className="tom-draft preserved" data-tom-original-v1="true">
									<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
										<strong>{t("originalVersionPreserved")}</strong>
										<span className="tom-tag tom-mono">{selected.originalVersion.lyricsFile}</span>
									</div>
									{selected.originalVersion.chordNotes !== undefined ? (
										<div
											className="tom-mono"
											style={{ fontSize: "12px", color: "var(--tom-main-strong)", fontWeight: 600 }}
										>
											{translator.chordLine(selected.originalVersion.chordNotes)}
										</div>
									) : null}
									<pre
										style={{
											margin: 0,
											whiteSpace: "pre-wrap",
											fontFamily: "var(--tom-font)",
											fontSize: "14px",
											lineHeight: 1.7,
										}}
									>
										{selected.originalVersion.lyrics}
									</pre>
								</div>
							</div>
						</div>
					</div>

					<div className="tom-col">
						<div className="tom-box" data-name="Audio takes in recordingsDir">
							<div className="tom-box-head">
								<span>{t("recordedTakes")}</span>
								<span className="tom-muted tom-mono">
									{snapshot.config.storage.recordingsDir} · {String(selected.takes.length)}
								</span>
							</div>
							{micFallback ? (
								<div className="tom-box-body" data-tom-mic-fallback="true">
									<span className="tom-muted">{t("micUnavailableHint")}</span>
									<div style={{ display: "flex", gap: "8px" }}>
										<input
											className="tom-input tom-mono"
											placeholder="take-01-voz-violao.m4a"
											value={manualTakeName}
											onChange={(event) => {
												setManualTakeName(event.target.value);
											}}
										/>
										<button
											type="button"
											className="tom-btn small"
											disabled={busy || manualTakeName.trim().length === 0}
											onClick={() => {
												void handleLogManualTake();
											}}
										>
											{t("logTakeLabel")}
										</button>
									</div>
								</div>
							) : null}
							{selected.takes.length === 0 ? (
								<div className="tom-box-body">
									<span className="tom-muted">{t("emptyState")}</span>
								</div>
							) : (
								selected.takes.map((take) => (
									<div key={take.id} className="tom-row">
										<div style={{ minWidth: 0 }}>
											<strong className="tom-mono" style={{ fontSize: "12px" }}>
												{take.recordingPath.split("/").at(-1) ?? take.recordingPath}
											</strong>
											<div className="tom-muted">
												{formatDurationSec(take.durationSec)}
												{take.notes !== undefined ? ` · ${take.notes}` : ""}
											</div>
										</div>
										<div className="tom-wave" aria-hidden="true" />
									</div>
								))
							)}
						</div>

						<div className="tom-box" data-name="Duvidas de estudo">
							<div className="tom-box-head">
								<span>{t("studyQuestions")}</span>
								<span className="tom-tag tom-mono">{String(selected.studyQuestions.length)}</span>
							</div>
							<div className="tom-box-body">
								<div style={{ display: "flex", gap: "8px" }}>
									<input
										className="tom-input"
										placeholder={t("studyQuestionPlaceholder")}
										value={questionText}
										onChange={(event) => {
											setQuestionText(event.target.value);
										}}
									/>
									<button
										type="button"
										className="tom-btn small"
										disabled={busy || questionText.trim().length === 0}
										onClick={() => {
											void handleAddStudyQuestion();
										}}
									>
										{t("add")}
									</button>
								</div>
							</div>
							{selected.studyQuestions.map((sq) => (
								<div key={sq.id} className="tom-row">
									<span style={{ textDecoration: sq.resolved ? "line-through" : "none" }}>{sq.question}</span>
									<input
										type="checkbox"
										className="tom-switch"
										aria-label={sq.question}
										checked={sq.resolved}
										onChange={() => {
											void actions.toggleStudyQuestion({
												compositionId: selected.id,
												questionId: sq.id,
											});
										}}
									/>
								</div>
							))}
						</div>
					</div>
				</div>
			)}
		</div>
	);
}
