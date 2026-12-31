import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { homePath, navigate, useHeld } from "@earendil-works/pi-roam/v1/web";
import type { SessionPartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type JSX, useEffect, useMemo, useState } from "react";
import { type MusicSessionContext, TomApp, TomStudio } from "../../../contract.ts";
import type { TomMusicI18nConfig } from "../../config/index.ts";
import { formatNote, parseNote } from "../../i18n/index.ts";
import { formatSessionTimer, type StageTarget } from "../../session/index.ts";
import { createTomTranslator } from "../i18n.ts";
import { useMetronome } from "../metronome.ts";
import { useMusicSession } from "./useMusicSession.ts";
import "./music-session.css";

const DEFAULT_I18N: TomMusicI18nConfig = {
	locale: "en",
	noteConvention: "letter",
	chordConvention: "international",
	bilingualMode: { enabled: false },
};

export interface MusicTransportHeaderProps {
	readonly songTitle: string;
	readonly songKey: string;
	readonly initialBpm?: number;
	readonly tunerNote?: string;
	readonly tunerCents?: number;
	readonly initialElapsedSec?: number;
	readonly stageTarget?: StageTarget;
	readonly i18n?: TomMusicI18nConfig;
	readonly theme?: "light" | "dark";
	readonly onOpenStage?: (target: StageTarget) => void;
}

export function MusicTransportHeader({
	songTitle,
	songKey,
	initialBpm = 92,
	tunerNote = "E2",
	tunerCents = 0,
	initialElapsedSec = 1080,
	stageTarget = "guitar",
	i18n = DEFAULT_I18N,
	theme,
	onOpenStage,
}: MusicTransportHeaderProps): JSX.Element {
	const tr = useMemo(() => createTomTranslator(i18n), [i18n]);
	const metronome = useMetronome(initialBpm);
	const [elapsedSec, setElapsedSec] = useState<number>(initialElapsedSec);
	const [timerRunning, setTimerRunning] = useState<boolean>(true);
	const [tunerActive, setTunerActive] = useState<boolean>(false);

	useEffect(() => {
		if (!timerRunning) {
			return undefined;
		}

		const id = globalThis.setInterval(() => {
			setElapsedSec((prev) => prev + 1);
		}, 1000);

		return () => {
			globalThis.clearInterval(id);
		};
	}, [timerRunning]);

	const formattedKey = tr.keyLabel(songKey);

	const formattedTunerNote = useMemo(() => {
		const parsed = parseNote(tunerNote);

		if (parsed === null) {
			return tunerNote;
		}

		return formatNote(parsed, { system: i18n.noteConvention });
	}, [tunerNote, i18n.noteConvention]);

	let tunerStatus: string;

	if (Math.abs(tunerCents) <= 5) {
		tunerStatus = tr.t("transportTunerInTune");
	} else if (tunerCents > 0) {
		tunerStatus = tr.t("transportTunerSharp");
	} else {
		tunerStatus = tr.t("transportTunerFlat");
	}

	return (
		<header
			className="tom-session-surface tom-s-header"
			data-tom-session-header="true"
			{...(theme !== undefined ? { "data-tom-theme": theme } : {})}
		>
			<div className="tom-s-hdr-left">
				<span className="tom-s-hdr-title" data-tom-header-song="true">
					{songTitle}
				</span>
				<span className="tom-s-hdr-key" data-tom-header-key="true">
					{formattedKey}
				</span>
			</div>

			<div className="tom-s-hdr-pills">
				<div className="tom-s-pill" data-tom-header-metronome="true">
					<span className="tom-s-beat-dot" data-active={metronome.playing ? "true" : "false"} />
					<button
						type="button"
						className="tom-s-pill-btn"
						data-tom-metro-dec="true"
						aria-label={tr.t("sessionDecreaseBpm")}
						onClick={() => {
							metronome.setBpm(metronome.bpm - 2);
						}}
					>
						−
					</button>
					<span data-tom-metro-bpm="true">{tr.t("transportBpm", metronome.bpm)}</span>
					<button
						type="button"
						className="tom-s-pill-btn"
						data-tom-metro-inc="true"
						aria-label={tr.t("sessionIncreaseBpm")}
						onClick={() => {
							metronome.setBpm(metronome.bpm + 2);
						}}
					>
						+
					</button>
					<button
						type="button"
						className="tom-s-pill-btn"
						data-tom-metro-toggle="true"
						aria-pressed={metronome.playing}
						onClick={metronome.toggle}
					>
						{metronome.playing ? tr.t("transportStop") : tr.t("transportPlay")}
					</button>
				</div>

				<button
					type="button"
					className="tom-s-pill"
					data-tom-header-tuner="true"
					aria-pressed={tunerActive}
					onClick={() => {
						setTunerActive((prev) => !prev);
					}}
					style={{ cursor: "pointer" }}
				>
					<span>
						{tr.t("transportTuner")}: {formattedTunerNote}
					</span>
					<span style={{ opacity: 0.75 }}>
						{tunerActive ? tr.t("transportTunerCents", tunerCents) : tunerStatus}
					</span>
				</button>

				<button
					type="button"
					className="tom-s-pill"
					data-tom-header-timer="true"
					aria-label={tr.t("transportSessionTimer")}
					aria-pressed={timerRunning}
					onClick={() => {
						setTimerRunning((prev) => !prev);
					}}
					style={{ cursor: "pointer" }}
				>
					<span data-tom-timer-value="true">{formatSessionTimer(elapsedSec)}</span>
				</button>

				<button
					type="button"
					className="tom-s-btn main"
					data-tom-open-stage="true"
					onClick={() => onOpenStage?.(stageTarget)}
				>
					{tr.t("openStage")}
				</button>
			</div>
		</header>
	);
}

const SNAPSHOT_READ = ["snapshot"] as const;

function ActiveSessionMusicTransportHeader({
	context,
}: {
	readonly context: MusicSessionContext | undefined;
}): JSX.Element {
	const hold = useHeld(TomStudio, {}, SNAPSHOT_READ);

	const snapshot = hold.kind === "ready" ? hold.held.data.snapshot : null;
	const i18n = snapshot?.config.i18n ?? DEFAULT_I18N;
	const tr = useMemo(() => createTomTranslator(i18n), [i18n]);

	const activeSong =
		(context?.songId !== undefined ? snapshot?.songs.find((song) => song.id === context.songId) : undefined) ??
		snapshot?.songs.find((song) => song.state === "practicing") ??
		snapshot?.songs[0];

	const songTitle = context?.songTitle ?? activeSong?.title ?? tr.t("sessionDefaultTitle");
	const songKey = context?.songKey ?? activeSong?.key ?? snapshot?.weeklyKey ?? "Dm";
	const initialBpm = Math.round(context?.bpm ?? activeSong?.bpmCurrent ?? activeSong?.bpmTarget ?? 92);
	const stageTarget = context?.stageTarget ?? "guitar";
	const theme = snapshot?.config.theme === "dark" ? "dark" : "light";

	return (
		<MusicTransportHeader
			songTitle={songTitle}
			songKey={songKey}
			initialBpm={initialBpm}
			stageTarget={stageTarget}
			i18n={i18n}
			theme={theme}
			onOpenStage={() => {
				navigate(homePath([], TomApp));
			}}
		/>
	);
}

export function SessionMusicTransportHeader({ session }: SessionPartProps): JSX.Element | null {
	const { active, context } = useMusicSession(session as string as WorkspaceId);

	if (!active) {
		return null;
	}

	return <ActiveSessionMusicTransportHeader context={context} />;
}
