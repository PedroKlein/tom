import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { type JSX, useEffect, useMemo, useRef, useState } from "react";
import { tomPlugin } from "../../../plugin.ts";
import type { TomMusicI18nConfig } from "../../config/index.ts";
import {
	formatTakeAttachmentNote,
	type QuickChipItem,
	type RecordedTakeContext,
	validateQuickChipsGuardrail,
} from "../../session/index.ts";
import { createTomTranslator } from "../i18n.ts";
import { useMusicSession } from "./useMusicSession.ts";
import "./music-session.css";

const DEFAULT_I18N: TomMusicI18nConfig = {
	locale: "en",
	noteConvention: "letter",
	chordConvention: "international",
	bilingualMode: { enabled: false },
};

export interface RecordRiffButtonProps {
	readonly onAttachTake: (take: RecordedTakeContext, formattedText: string) => void;
	readonly i18n?: TomMusicI18nConfig;
	readonly theme?: "light" | "dark";
}

interface ActiveRecorderHandle {
	readonly startedAt: number;
	readonly mimeType: string;
	readonly stop: () => void;
}

export function RecordRiffButton({ onAttachTake, i18n = DEFAULT_I18N, theme }: RecordRiffButtonProps): JSX.Element {
	const tr = useMemo(() => createTomTranslator(i18n), [i18n]);
	const [recording, setRecording] = useState<boolean>(false);
	const [lastTake, setLastTake] = useState<RecordedTakeContext | null>(null);
	const recorderRef = useRef<ActiveRecorderHandle | null>(null);
	const counterRef = useRef<number>(0);

	useEffect(() => {
		return () => {
			recorderRef.current?.stop();
			recorderRef.current = null;
		};
	}, []);

	const finishTake = (startedAt: number, mimeType: string, note: string): void => {
		counterRef.current += 1;
		const elapsedSec = Math.max(0.2, (Date.now() - startedAt) / 1000);

		const take: RecordedTakeContext = {
			id: `take-${String(counterRef.current)}`,
			durationSec: Math.round(elapsedSec * 10) / 10,
			mimeType,
			recordedAt: new Date().toISOString(),
			note,
		};

		setLastTake(take);
		setRecording(false);
		onAttachTake(take, formatTakeAttachmentNote(take));
	};

	const handleToggle = async (): Promise<void> => {
		if (recording && recorderRef.current !== null) {
			const handle = recorderRef.current;
			recorderRef.current = null;
			handle.stop();

			return;
		}

		const startedAt = Date.now();

		const mediaDevices = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;

		const hasMediaDevices =
			mediaDevices !== undefined &&
			typeof mediaDevices.getUserMedia === "function" &&
			typeof MediaRecorder !== "undefined";

		if (hasMediaDevices) {
			try {
				const stream = await Promise.race<MediaStream | null>([
					mediaDevices.getUserMedia({ audio: true }),
					new Promise<null>((resolve) => {
						globalThis.setTimeout(() => {
							resolve(null);
						}, 250);
					}),
				]);

				if (stream !== null) {
					const mimeType =
						typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported("audio/webm")
							? "audio/webm"
							: "audio/wav";

					const mediaRecorder = new MediaRecorder(stream);

					mediaRecorder.onstop = () => {
						for (const track of stream.getTracks()) {
							track.stop();
						}

						finishTake(startedAt, mediaRecorder.mimeType || mimeType, tr.t("sessionTakeTranscribeNote"));
					};

					mediaRecorder.start();

					recorderRef.current = {
						startedAt,
						mimeType,
						stop: () => {
							try {
								if (mediaRecorder.state !== "inactive") {
									mediaRecorder.stop();
								}
							} catch {
								finishTake(startedAt, mimeType, tr.t("sessionTakeTranscribeNote"));
							}
						},
					};

					setRecording(true);

					return;
				}
			} catch {
				// Headless / denied mic: fall back cleanly to local take capture timer.
			}
		}

		recorderRef.current = {
			startedAt,
			mimeType: "audio/webm",
			stop: () => {
				finishTake(startedAt, "audio/webm", tr.t("sessionTakeFallbackNote"));
			},
		};

		setRecording(true);
	};

	return (
		<span
			className="tom-session-surface"
			style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
			{...(theme !== undefined ? { "data-tom-theme": theme } : {})}
		>
			<button
				type="button"
				className={`tom-s-btn${recording ? " recording" : ""}`}
				data-tom-record-riff="true"
				data-recording={recording ? "true" : "false"}
				aria-pressed={recording}
				onClick={() => void handleToggle()}
			>
				{recording ? tr.t("sessionStopTake") : tr.t("sessionRecordRiff")}
			</button>
			{lastTake !== null && !recording ? (
				<span className="tom-s-hdr-key" data-tom-last-take={lastTake.id}>
					{lastTake.id} ({lastTake.durationSec.toFixed(1)}s)
				</span>
			) : null}
		</span>
	);
}

export interface PracticeQuickChipsProps {
	readonly chips?: readonly QuickChipItem[];
	readonly onPickChip: (chip: QuickChipItem) => void;
	readonly i18n?: TomMusicI18nConfig;
	readonly theme?: "light" | "dark";
}

function buildLocalizedQuickChips(t: (key: string) => string): readonly QuickChipItem[] {
	return [
		{
			id: "slow-75",
			label: t("sessionChipSlow75Label"),
			prompt: t("sessionChipSlow75Prompt"),
		},
		{
			id: "loop-12-16",
			label: t("sessionChipLoop1216Label"),
			prompt: t("sessionChipLoop1216Prompt"),
		},
		{
			id: "check-timing",
			label: t("sessionChipCheckTimingLabel"),
			prompt: t("sessionChipCheckTimingPrompt"),
		},
		{
			id: "explain-turnaround",
			label: t("sessionChipExplainTurnaroundLabel"),
			prompt: t("sessionChipExplainTurnaroundPrompt"),
		},
		{
			id: "transcribe-take",
			label: t("sessionChipTranscribeTakeLabel"),
			prompt: t("sessionChipTranscribeTakePrompt"),
		},
	];
}

export function PracticeQuickChips({
	chips,
	onPickChip,
	i18n = DEFAULT_I18N,
	theme,
}: PracticeQuickChipsProps): JSX.Element {
	const tr = useMemo(() => createTomTranslator(i18n), [i18n]);
	const resolvedChips = useMemo(() => chips ?? buildLocalizedQuickChips(tr.t), [chips, tr]);
	validateQuickChipsGuardrail(resolvedChips);

	return (
		<div
			className="tom-session-surface tom-s-chips"
			data-tom-quick-chips="true"
			{...(theme !== undefined ? { "data-tom-theme": theme } : {})}
		>
			{resolvedChips.map((chip) => (
				<button
					key={chip.id}
					type="button"
					className="tom-s-chip"
					data-tom-quick-chip={chip.id}
					onClick={() => {
						onPickChip(chip);
					}}
				>
					{chip.label}
				</button>
			))}
		</div>
	);
}

export function ComposerRecordRiffPart({ where, insert, focus }: ComposerButtonProps): JSX.Element | null {
	const { active } = useMusicSession(where.workspace);

	if (!active) {
		return null;
	}

	return (
		<RecordRiffButton
			onAttachTake={(_take, formatted) => {
				insert(`${formatted} `);
				focus();
			}}
		/>
	);
}

export function ComposerQuickChipsPart({ where, insert, focus }: ComposerButtonProps): JSX.Element | null {
	const { active } = useMusicSession(where.workspace);

	if (!active) {
		return null;
	}

	return (
		<PracticeQuickChips
			onPickChip={(chip) => {
				insert(chip.prompt);
				focus();
			}}
		/>
	);
}

export function registerMusicComposerParts(self: FacetSelf): void {
	composerPart(self, {
		slot: "controls",
		part: tomPlugin.id("record-riff"),
		component: ComposerRecordRiffPart,
	});

	composerPart(self, {
		slot: "below",
		part: tomPlugin.id("practice-quick-chips"),
		component: ComposerQuickChipsPart,
	});
}
