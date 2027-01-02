import { BACKGROUND_CONTEXT, type FacetSelf } from "@earendil-works/pi-roam/v1";
import { useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { mentionType } from "@earendil-works/pi-roam/v1/web/mentions";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { type JSX, useEffect, useMemo, useRef, useState } from "react";
import { TAKE_AUDIO_MAX_CHARS, TomTakes } from "../../../contract.ts";
import { messages } from "../../../messages.ts";
import { tomPlugin } from "../../../plugin.ts";
import { TakeMention, type TakeSubject } from "../../session/take-mention.ts";
import { useMusicSession } from "./useMusicSession.ts";
import "./music-session.css";

export interface RecordRiffButtonProps {
	readonly onTake: (take: TakeSubject) => void;
	readonly stage?: ((audio: Blob) => Promise<string | undefined>) | undefined;
}

interface ActiveRecorder {
	readonly stop: () => void;
}

const MIC_WAIT_MS = 250;
const TAKE_AUDIO_MAX_BYTES = Math.floor((TAKE_AUDIO_MAX_CHARS * 3) / 4);
const NO_READ = [] as const;

async function base64Of(audio: Blob): Promise<string> {
	const url = await new Promise<string>((resolve, reject) => {
		const reader = new FileReader();

		reader.onload = () => {
			resolve(typeof reader.result === "string" ? reader.result : "");
		};

		reader.onerror = () => {
			reject(reader.error ?? new Error("the take could not be read"));
		};

		reader.readAsDataURL(audio);
	});

	return url.slice(url.indexOf(",") + 1);
}

export function RecordRiffButton({ onTake, stage }: RecordRiffButtonProps): JSX.Element {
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

	const finishTake = async (startedAt: number, mimeType: string, audio: Blob | undefined): Promise<void> => {
		counterRef.current += 1;
		const take = `take-${String(counterRef.current)}`;
		const elapsedSec = Math.max(0.2, (Date.now() - startedAt) / 1000);
		const recordedAt = new Date().toISOString();

		setRecording(false);

		const staged =
			audio === undefined || audio.size === 0 || stage === undefined
				? undefined
				: await stage(audio).catch(() => undefined);

		onTake({
			take,
			durationSec: Math.round(elapsedSec * 10) / 10,
			mimeType,
			recordedAt,
			microphone: audio !== undefined,
			...(staged === undefined ? {} : { audio: staged }),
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
					void finishTake(startedAt, "audio/webm", undefined);
				},
			};

			setRecording(true);

			return;
		}

		const mediaRecorder = new MediaRecorder(stream);
		const chunks: Blob[] = [];

		mediaRecorder.ondataavailable = (event) => {
			chunks.push(event.data);
		};

		mediaRecorder.onstop = () => {
			for (const track of stream.getTracks()) {
				track.stop();
			}

			const mimeType = mediaRecorder.mimeType || "audio/webm";

			void finishTake(startedAt, mimeType, new Blob(chunks, { type: mimeType }));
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

	const label = recording ? t("sessionStopTake") : t("sessionRecordRiff");

	return (
		<span className="tom-session-surface tom-s-record">
			<button
				type="button"
				className={`tom-s-btn${recording ? " recording" : ""}`}
				data-tom-record-riff="true"
				data-recording={recording ? "true" : "false"}
				aria-pressed={recording}
				title={label}
				onClick={() => void handleToggle()}
			>
				<span aria-hidden="true">{recording ? "■" : "●"}</span>
				<span className="tom-s-record-label">{label}</span>
			</button>
		</span>
	);
}

export function ComposerRecordRiffPart({ where, insert, focus }: ComposerButtonProps): JSX.Element | null {
	const { active } = useMusicSession(where.workspace);

	return active ? <StagingRecordRiff insert={insert} focus={focus} /> : null;
}

function StagingRecordRiff({ insert, focus }: Omit<ComposerButtonProps, "where">): JSX.Element {
	const { t } = useMessages(messages);
	const takes = useHeld(TomTakes, {}, NO_READ);
	const plain = takes.kind === "ready" ? takes.held.plain : undefined;

	const stage = useMemo(
		() =>
			plain === undefined
				? undefined
				: async (audio: Blob): Promise<string | undefined> => {
						if (audio.size > TAKE_AUDIO_MAX_BYTES) {
							return undefined;
						}

						const { audio: staged } = await plain.stage(
							{ audio: await base64Of(audio), mimeType: audio.type || "audio/webm" },
							BACKGROUND_CONTEXT,
						);

						return staged;
					},
		[plain],
	);

	return (
		<RecordRiffButton
			stage={stage}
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
