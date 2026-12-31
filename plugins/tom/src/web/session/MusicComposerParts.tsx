import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { type JSX, useEffect, useRef, useState } from "react";
import { tomPlugin } from "../../../plugin.ts";
import {
	DEFAULT_QUICK_CHIPS,
	formatTakeAttachmentNote,
	type QuickChipItem,
	type RecordedTakeContext,
	validateQuickChipsGuardrail,
} from "../../session/index.ts";
import "./music-session.css";

export interface RecordRiffButtonProps {
	readonly onAttachTake: (take: RecordedTakeContext, formattedText: string) => void;
	readonly theme?: "light" | "dark";
}

interface ActiveRecorderHandle {
	readonly startedAt: number;
	readonly mimeType: string;
	readonly stop: () => void;
}

export function RecordRiffButton({ onAttachTake, theme }: RecordRiffButtonProps): JSX.Element {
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

						finishTake(startedAt, mediaRecorder.mimeType || mimeType, "Transcribe my recorded take");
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
								finishTake(startedAt, mimeType, "Transcribe my recorded take");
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
				finishTake(startedAt, "audio/webm", "Mic fallback take · Transcribe my recorded take");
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
				{recording ? "■ Stop take" : "● Record riff / hum"}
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
	readonly theme?: "light" | "dark";
}

export function PracticeQuickChips({
	chips = DEFAULT_QUICK_CHIPS,
	onPickChip,
	theme,
}: PracticeQuickChipsProps): JSX.Element {
	validateQuickChipsGuardrail(chips);

	return (
		<div
			className="tom-session-surface tom-s-chips"
			data-tom-quick-chips="true"
			{...(theme !== undefined ? { "data-tom-theme": theme } : {})}
		>
			{chips.map((chip) => (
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

export function ComposerRecordRiffPart({ insert, focus }: ComposerButtonProps): JSX.Element {
	return (
		<RecordRiffButton
			onAttachTake={(_take, formatted) => {
				insert(`${formatted} `);
				focus();
			}}
		/>
	);
}

export function ComposerQuickChipsPart({ insert, focus }: ComposerButtonProps): JSX.Element {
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
