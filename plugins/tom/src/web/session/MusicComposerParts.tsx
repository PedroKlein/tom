import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { mentionType } from "@earendil-works/pi-roam/v1/web/mentions";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { type JSX, useEffect, useRef, useState } from "react";
import { messages } from "../../../messages.ts";
import { tomPlugin } from "../../../plugin.ts";
import { TakeMention, type TakeSubject } from "../../session/take-mention.ts";
import { useMusicSession } from "./useMusicSession.ts";
import "./music-session.css";

export interface RecordRiffButtonProps {
	readonly onTake: (take: TakeSubject) => void;
}

interface ActiveRecorder {
	readonly stop: () => void;
}

const MIC_WAIT_MS = 250;

export function RecordRiffButton({ onTake }: RecordRiffButtonProps): JSX.Element {
	const { t } = useMessages(messages);
	const [recording, setRecording] = useState<boolean>(false);
	const recorderRef = useRef<ActiveRecorder | null>(null);
	const counterRef = useRef<number>(0);

	useEffect(() => {
		return () => {
			recorderRef.current?.stop();
			recorderRef.current = null;
		};
	}, []);

	const finishTake = (startedAt: number, mimeType: string, microphone: boolean): void => {
		counterRef.current += 1;
		const elapsedSec = Math.max(0.2, (Date.now() - startedAt) / 1000);

		setRecording(false);

		onTake({
			take: `take-${String(counterRef.current)}`,
			durationSec: Math.round(elapsedSec * 10) / 10,
			mimeType,
			recordedAt: new Date().toISOString(),
			microphone,
		});
	};

	const openMicrophone = async (): Promise<MediaStream | null> => {
		const mediaDevices = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;

		if (
			mediaDevices === undefined ||
			typeof mediaDevices.getUserMedia !== "function" ||
			typeof MediaRecorder === "undefined"
		) {
			return null;
		}

		try {
			return await Promise.race<MediaStream | null>([
				mediaDevices.getUserMedia({ audio: true }),
				new Promise<null>((resolve) => {
					globalThis.setTimeout(() => {
						resolve(null);
					}, MIC_WAIT_MS);
				}),
			]);
		} catch {
			return null;
		}
	};

	const handleToggle = async (): Promise<void> => {
		if (recorderRef.current !== null) {
			const recorder = recorderRef.current;
			recorderRef.current = null;
			recorder.stop();

			return;
		}

		const startedAt = Date.now();
		const stream = await openMicrophone();

		if (stream === null) {
			recorderRef.current = {
				stop: () => {
					finishTake(startedAt, "audio/webm", false);
				},
			};

			setRecording(true);

			return;
		}

		const mediaRecorder = new MediaRecorder(stream);

		mediaRecorder.onstop = () => {
			for (const track of stream.getTracks()) {
				track.stop();
			}

			finishTake(startedAt, mediaRecorder.mimeType || "audio/webm", true);
		};

		mediaRecorder.start();

		recorderRef.current = {
			stop: () => {
				if (mediaRecorder.state !== "inactive") {
					mediaRecorder.stop();
				}
			},
		};

		setRecording(true);
	};

	return (
		<span className="tom-session-surface tom-s-record">
			<button
				type="button"
				className={`tom-s-btn${recording ? " recording" : ""}`}
				data-tom-record-riff="true"
				data-recording={recording ? "true" : "false"}
				aria-pressed={recording}
				onClick={() => void handleToggle()}
			>
				{recording ? t("sessionStopTake") : t("sessionRecordRiff")}
			</button>
		</span>
	);
}

export function ComposerRecordRiffPart({ where, insert, focus }: ComposerButtonProps): JSX.Element | null {
	const { t } = useMessages(messages);
	const { active } = useMusicSession(where.workspace);

	if (!active) {
		return null;
	}

	return (
		<RecordRiffButton
			onTake={(take) => {
				insert([
					{
						kind: "mention",
						id: crypto.randomUUID(),
						label: t("sessionTakeLabel", take.take.replace(/^take-/, ""), take.durationSec),
						type: TakeMention.name,
						subject: take,
					},
				]);

				focus();
			}}
		/>
	);
}

function TakeIcon(): JSX.Element {
	return (
		<svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor" aria-hidden="true">
			<path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z" />
		</svg>
	);
}

export function registerMusicComposerParts(self: FacetSelf): void {
	mentionType(self, TakeMention, {
		title: messages.message("sessionTakeTitle"),
		icon: TakeIcon,
		describe: () => messages.message("sessionTakeDescribe"),
	});

	composerPart(self, {
		slot: "controls",
		part: tomPlugin.id("record-riff"),
		component: ComposerRecordRiffPart,
	});
}
