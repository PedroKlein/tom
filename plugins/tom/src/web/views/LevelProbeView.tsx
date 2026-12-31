import { type JSX, useEffect, useMemo, useRef, useState } from "react";
import type { StudioSnapshot } from "../../../contract.ts";
import { applyProbeSubmission, LEVEL_PROBE_ITEMS, type LevelProbeResponse } from "../../learnharness/index.ts";
import type { TomTranslator } from "../i18n.ts";
import { ScoreCanvas } from "../stage/ScoreCanvas.tsx";
import type { StudioActions } from "../types.ts";
import { playChordSequence } from "./chord-player.ts";
import "./learnharness.css";

interface LevelProbeViewProps {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
}

const KEYBOARD_KEYS: readonly { readonly id: string; readonly pitchClass: string; readonly label: string }[] = [
	{ id: "c4", pitchClass: "C", label: "C" },
	{ id: "d4", pitchClass: "D", label: "D" },
	{ id: "e4", pitchClass: "E", label: "E" },
	{ id: "f4", pitchClass: "F", label: "F" },
	{ id: "g4", pitchClass: "G", label: "G" },
	{ id: "a4", pitchClass: "A", label: "A" },
	{ id: "b4", pitchClass: "B", label: "B" },
	{ id: "c5", pitchClass: "C", label: "C" },
	{ id: "d5", pitchClass: "D", label: "D" },
	{ id: "e5", pitchClass: "E", label: "E" },
	{ id: "f5", pitchClass: "F", label: "F" },
	{ id: "g5", pitchClass: "G", label: "G" },
	{ id: "a5", pitchClass: "A", label: "A" },
	{ id: "b5", pitchClass: "B", label: "B" },
];

export function LevelProbeView({ snapshot, actions, translator }: LevelProbeViewProps): JSX.Element {
	const { t } = translator;
	const [currentIndex, setCurrentIndex] = useState<number>(0);
	const [selectedChoiceId, setSelectedChoiceId] = useState<string>("");
	const [selectedKeyIds, setSelectedKeyIds] = useState<readonly string[]>([]);
	const [thinkOutLoud, setThinkOutLoud] = useState<string>("");
	const [responses, setResponses] = useState<readonly LevelProbeResponse[]>([]);
	const [completed, setCompleted] = useState<boolean>(false);
	const [playingAudio, setPlayingAudio] = useState<boolean>(false);
	const [activeChordStep, setActiveChordStep] = useState<number>(-1);
	const [saving, setSaving] = useState<boolean>(false);
	const stopAudioRef = useRef<(() => void) | null>(null);

	useEffect(
		() => () => {
			stopAudioRef.current?.();
		},
		[],
	);

	const currentItem = LEVEL_PROBE_ITEMS[currentIndex] ?? LEVEL_PROBE_ITEMS[0];

	const liveOutcome = useMemo(() => applyProbeSubmission(snapshot.skills, responses), [snapshot.skills, responses]);

	const effectiveTheme = snapshot.config.theme === "dark" ? "dark" : "light";

	const progressPct = completed ? 100 : Math.round(((currentIndex + 1) / Math.max(1, LEVEL_PROBE_ITEMS.length)) * 100);

	const handlePlayAudio = (): void => {
		if (currentItem === undefined) {
			return;
		}

		stopAudioRef.current?.();
		setPlayingAudio(true);
		setActiveChordStep(0);

		stopAudioRef.current = playChordSequence(currentItem.audioSequence, {
			onStep: (idx) => {
				setActiveChordStep(idx);
			},
			onDone: () => {
				setPlayingAudio(false);
				setActiveChordStep(-1);
			},
		});
	};

	const toggleKey = (keyId: string): void => {
		setSelectedKeyIds((prev) => (prev.includes(keyId) ? prev.filter((id) => id !== keyId) : [...prev, keyId]));
	};

	const advanceWithResponse = async (markedAsGap: boolean): Promise<void> => {
		if (currentItem === undefined) {
			return;
		}

		stopAudioRef.current?.();
		setPlayingAudio(false);
		setActiveChordStep(-1);

		const selectedNotes = selectedKeyIds
			.map((id) => KEYBOARD_KEYS.find((k) => k.id === id)?.pitchClass)
			.filter((value): value is string => value !== undefined);

		const nextResponse: LevelProbeResponse = {
			probeId: currentItem.id,
			...(selectedChoiceId.length > 0 ? { selectedChoiceId } : {}),
			...(selectedNotes.length > 0 ? { selectedNotes } : {}),
			...(thinkOutLoud.trim().length > 0 ? { thinkOutLoud: thinkOutLoud.trim() } : {}),
			...(markedAsGap ? { markedAsGap: true } : {}),
		};

		const updatedResponses = [...responses.filter((r) => r.probeId !== currentItem.id), nextResponse];
		setResponses(updatedResponses);
		setSelectedChoiceId("");
		setSelectedKeyIds([]);
		setThinkOutLoud("");

		const isLast = currentIndex >= LEVEL_PROBE_ITEMS.length - 1;

		if (isLast) {
			setCompleted(true);

			if (actions.submitLevelProbe !== undefined) {
				setSaving(true);

				try {
					await actions.submitLevelProbe({
						responses: updatedResponses,
						instrumentId: snapshot.instruments[0]?.id,
					});
				} finally {
					setSaving(false);
				}
			}
		} else {
			setCurrentIndex((prev) => prev + 1);
		}
	};

	const handleRestart = (): void => {
		setCurrentIndex(0);
		setResponses([]);
		setSelectedChoiceId("");
		setSelectedKeyIds([]);
		setThinkOutLoud("");
		setCompleted(false);
	};

	return (
		<div className="tom-dg-layout" data-tom-view="probe">
			<div className="tom-dg-main" data-name="Interactive level probe canvas">
				<div className="tom-dg-top">
					<div>
						<div className="tom-dg-eyebrow">
							{completed ? t("probeEyebrow") : (currentItem?.subtitle ?? t("probeEyebrow"))}
						</div>
						<h1 className="tom-display" style={{ fontSize: "22px", margin: "4px 0 0" }}>
							{completed ? t("probeCompleteTitle") : t("probeHeading")}
						</h1>
					</div>

					<div className="tom-dg-prog">
						<span data-tom-probe-progress="true">
							{t("probeStepOf", Math.min(currentIndex + 1, LEVEL_PROBE_ITEMS.length), LEVEL_PROBE_ITEMS.length)}
						</span>
						<div className="tom-dg-bar">
							<div className="tom-dg-fill" style={{ width: `${String(progressPct)}%` }} />
						</div>
						<button
							type="button"
							className="tom-btn quiet small"
							onClick={() => {
								actions.navigate("home");
							}}
						>
							{t("probeExit")}
						</button>
					</div>
				</div>

				{completed ? (
					<div className="tom-dg-card" data-tom-probe-complete="true">
						<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px" }}>
							<strong style={{ fontSize: "16px" }}>{t("probeCompleteTitle")}</strong>
							{saving ? (
								<span className="tom-tag">{t("loading")}</span>
							) : (
								<span className="tom-status good">{t("savedNotice")}</span>
							)}
						</div>

						<div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
							{liveOutcome.evaluations.map((ev) => (
								<div key={ev.probeId} className="tom-dg-map-row">
									<span>{ev.feedback}</span>
									<span className={ev.passed ? "tom-status good" : "tom-status warn"}>
										{ev.passed ? t("skillStatusHeld") : t("probeGapFound")}
									</span>
								</div>
							))}
						</div>

						<div style={{ display: "flex", gap: "8px", justifyContent: "flex-end" }}>
							<button type="button" className="tom-btn" onClick={handleRestart}>
								{t("probeRestart")}
							</button>
							<button
								type="button"
								className="tom-btn main"
								data-tom-probe-open-skills="true"
								onClick={() => {
									actions.navigate("skills");
								}}
							>
								{t("probeOpenSkillsMap")}
							</button>
						</div>
					</div>
				) : null}

				{!completed && currentItem !== undefined ? (
					<div
						className="tom-dg-card"
						data-name="Sheet music and ear diagnostic task"
						data-tom-probe-id={currentItem.id}
					>
						<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px" }}>
							<strong style={{ fontSize: "15px" }}>{currentItem.title}</strong>
							<button
								type="button"
								className="tom-btn small"
								data-tom-probe-play="true"
								onClick={handlePlayAudio}
							>
								{playingAudio ? t("probePlayingAudio") : t("probePlayAudio")}
							</button>
						</div>

						<ScoreCanvas
							source={currentItem.alphaTex}
							format="alphatex"
							mode="standard"
							theme={effectiveTheme}
							width={680}
							initialLayers={{
								standardStaff: true,
								tab: false,
								chordSymbols: false,
								romanNumerals: false,
								fingerings: false,
								lyrics: false,
							}}
						/>

						<div className="tom-dg-romans" data-name="Cadence roman numerals">
							{currentItem.audioSequence.map((step, idx) => (
								<span
									key={`${currentItem.id}-${step.label}-${String(idx)}`}
									className={
										step.highlighted === true || activeChordStep === idx ? "tom-dg-roman-hi" : undefined
									}
								>
									{step.highlighted === true
										? `? (${step.roman})`
										: `${step.roman} (${translator.chord(step.label)})`}
								</span>
							))}
						</div>

						{currentItem.interactiveMode === "keyboard" ? (
							<div>
								<div style={{ fontSize: "13px", marginBottom: "8px", color: "var(--tom-ink)" }}>
									<strong>1.</strong> {t("probeKeyboardHint")}
								</div>
								<div className="tom-dg-keys" data-name="Interactive diagnostic keyboard">
									{KEYBOARD_KEYS.map((key) => {
										const active = selectedKeyIds.includes(key.id);

										return (
											<button
												key={key.id}
												type="button"
												className={active ? "tom-dg-wkey on" : "tom-dg-wkey"}
												data-tom-probe-key={key.id}
												aria-pressed={active}
												onClick={() => {
													toggleKey(key.id);
												}}
											>
												{key.label}
											</button>
										);
									})}
								</div>
							</div>
						) : null}

						<div>
							<div style={{ fontSize: "13px", marginBottom: "8px", color: "var(--tom-ink)" }}>
								<strong>{currentItem.interactiveMode === "keyboard" ? "Or choose:" : "1."}</strong>{" "}
								{t("probeChoiceHint")}
							</div>
							<div className="tom-dg-choices">
								{currentItem.choices.map((choice) => {
									const isSelected = selectedChoiceId === choice.id;

									return (
										<button
											key={choice.id}
											type="button"
											className={isSelected ? "tom-dg-choice selected" : "tom-dg-choice"}
											data-tom-probe-choice={choice.id}
											aria-pressed={isSelected}
											onClick={() => {
												setSelectedChoiceId(choice.id);
											}}
										>
											{choice.label}
										</button>
									);
								})}
							</div>
						</div>

						<div style={{ display: "flex", flexDirection: "column", gap: "6px" }} data-name="Think out loud box">
							<label htmlFor="tom-probe-think" style={{ fontSize: "13px", fontWeight: 600 }}>
								2. {currentItem.thinkOutLoudPrompt}
							</label>
							<textarea
								id="tom-probe-think"
								className="tom-textarea"
								data-tom-probe-think="true"
								rows={3}
								value={thinkOutLoud}
								placeholder={currentItem.thinkOutLoudPlaceholder}
								onChange={(event) => {
									setThinkOutLoud(event.target.value);
								}}
							/>
						</div>

						<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px" }}>
							<button
								type="button"
								className="tom-btn quiet"
								data-tom-probe-gap="true"
								onClick={() => {
									void advanceWithResponse(true);
								}}
							>
								{t("probeMarkAsGap")}
							</button>

							<button
								type="button"
								className="tom-btn main"
								data-tom-probe-submit="true"
								onClick={() => {
									void advanceWithResponse(false);
								}}
							>
								{currentIndex >= LEVEL_PROBE_ITEMS.length - 1 ? t("probeFinishPlan") : t("probeSubmitNext")}
							</button>
						</div>
					</div>
				) : null}
			</div>

			<aside className="tom-dg-side" data-name="Live skills map preview" data-tom-probe-live-map="true">
				<div>
					<strong style={{ fontSize: "14px" }}>{t("probeLiveMapTitle")}</strong>
					<p className="tom-muted" style={{ margin: "4px 0 0" }}>
						{t("probeLiveMapHint")}
					</p>
				</div>

				<div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
					{LEVEL_PROBE_ITEMS.map((item, idx) => {
						const evaluation = liveOutcome.evaluations.find((ev) => ev.probeId === item.id);
						const skill = liveOutcome.skills.find((s) => s.id === item.skillId);
						const isCurrent = !completed && idx === currentIndex;

						let badgeClass = "tom-tag";
						let badgeText = t("probeQueuedNext");

						if (evaluation !== undefined) {
							if (evaluation.passed) {
								badgeClass = "tom-status good";
								badgeText = t("skillStatusHeld");
							} else {
								badgeClass = "tom-status warn";
								badgeText = t("probeGapFound");
							}
						} else if (skill?.status === "held") {
							badgeClass = "tom-status good";
							badgeText = t("skillStatusHeld");
						} else if (isCurrent) {
							badgeClass = "tom-status main";
							badgeText = `${t("skillStatusChecking")}…`;
						}

						return (
							<div key={item.id} className="tom-dg-map-row" data-tom-live-skill={item.skillId}>
								<span>{skill?.title ?? item.title}</span>
								<span className={badgeClass}>{badgeText}</span>
							</div>
						);
					})}
				</div>

				<div className="tom-dg-preview-box" data-tom-probe-minimal-preview="true">
					<strong>{t("probeMinimalPreviewLabel")}</strong>{" "}
					{liveOutcome.skippedHeldSkills.length > 0
						? `Skip ${liveOutcome.skippedHeldSkills
								.slice(0, 2)
								.map((s) => s.title)
								.join(" & ")} → `
						: ""}
					{liveOutcome.minimalStudyPlan.length > 0
						? `Start with ${liveOutcome.minimalStudyPlan
								.slice(0, 3)
								.map((s) => s.title)
								.join(" → ")}.`
						: "All probed skills held — ready for advanced repertoire & voice leading."}
				</div>
			</aside>
		</div>
	);
}
