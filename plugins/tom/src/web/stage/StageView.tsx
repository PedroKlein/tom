import { type JSX, useMemo, useState } from "react";
import type { StudioSnapshot } from "../../../contract.ts";
import type { MusicI18nPreferences } from "../../i18n/index.ts";
import type { ScoreTheme } from "../../notation/index.ts";
import { GUITAR_STAGE_PRESET, PIANO_STAGE_PRESET, type StageKind, VOCAL_STAGE_PRESET } from "../../stages/index.ts";
import type { TomTranslator } from "../i18n.ts";
import type { StudioActions } from "../types.ts";
import { GuitarStage } from "./GuitarStage.tsx";
import { PianoStage } from "./PianoStage.tsx";
import { StageShell } from "./StageShell.tsx";
import { VocalKaraokeStage } from "./VocalKaraokeStage.tsx";

export interface StageViewProps {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
	readonly initialStage?: StageKind;
	readonly initialSongId?: string | null;
}

export function StageView({
	snapshot,
	actions,
	translator,
	initialStage = "guitar",
	initialSongId = null,
}: StageViewProps): JSX.Element {
	const [activeStage, setActiveStage] = useState<StageKind>(initialStage);
	const [sandboxMode, setSandboxMode] = useState<boolean>(false);

	const selectedSong = useMemo(
		() => snapshot.songs.find((s) => s.id === initialSongId) ?? snapshot.songs[0] ?? null,
		[snapshot.songs, initialSongId],
	);

	const vocalInstrument = useMemo(
		() => snapshot.instruments.find((inst) => inst.family === "vocal") ?? null,
		[snapshot.instruments],
	);

	const i18nPrefs = useMemo<MusicI18nPreferences>(
		() => ({
			noteNaming: snapshot.config.i18n.noteConvention,
			chordStyle: snapshot.config.i18n.chordConvention,
			bilingualMode: snapshot.config.i18n.bilingualMode.enabled ? "pt-BR-en" : "off",
			accidentalStyle: "unicode",
		}),
		[snapshot.config.i18n],
	);

	const scoreTheme: ScoreTheme = snapshot.config.theme === "dark" ? "dark" : "light";

	const headerMeta = useMemo(() => {
		if (activeStage === "guitar") {
			const songTitle = selectedSong?.title ?? GUITAR_STAGE_PRESET.title;
			const songArtist = selectedSong?.artist ?? GUITAR_STAGE_PRESET.artist;
			const key = translator.keyLabel(selectedSong?.key ?? GUITAR_STAGE_PRESET.key);
			const bpmNow = selectedSong?.bpmCurrent ?? GUITAR_STAGE_PRESET.bpmCurrent;
			const bpmTarget = selectedSong?.bpmTarget ?? GUITAR_STAGE_PRESET.bpmTarget;

			return {
				title: songTitle,
				subtitle: songArtist,
				meta: [
					`${translator.t("stageGuitar")} · ${selectedSong?.tuning ?? "Standard"}`,
					`${translator.t("songKey")}: ${key}`,
					`Target: ${String(bpmTarget)} BPM · Now: ${String(bpmNow)} BPM`,
				],
				messages: GUITAR_STAGE_PRESET.initialMessages,
				placeholder: translator.t("stageChatPlaceholderGuitar"),
			};
		}

		if (activeStage === "piano") {
			const key = translator.keyLabel(PIANO_STAGE_PRESET.key);

			return {
				title: PIANO_STAGE_PRESET.title,
				subtitle: PIANO_STAGE_PRESET.artist,
				meta: [
					translator.t("stagePiano"),
					`${translator.t("songKey")}: ${key}`,
					`Target: ${String(PIANO_STAGE_PRESET.bpmTarget)} BPM · Now: ${String(PIANO_STAGE_PRESET.bpmCurrent)} BPM`,
				],
				messages: PIANO_STAGE_PRESET.initialMessages,
				placeholder: translator.t("stageChatPlaceholderPiano"),
			};
		}

		const key = translator.keyLabel(VOCAL_STAGE_PRESET.originalKey);

		return {
			title: VOCAL_STAGE_PRESET.title,
			subtitle: VOCAL_STAGE_PRESET.artist,
			meta: [
				translator.t("stageVocal"),
				`Original: ${key}`,
				`Comfort: ${vocalInstrument?.comfortRange?.low ?? VOCAL_STAGE_PRESET.defaultComfortRange.low}–${vocalInstrument?.comfortRange?.high ?? VOCAL_STAGE_PRESET.defaultComfortRange.high}`,
			],
			messages: VOCAL_STAGE_PRESET.initialMessages,
			placeholder: translator.t("stageChatPlaceholderVocal"),
		};
	}, [activeStage, selectedSong, translator, vocalInstrument]);

	if (selectedSong === null && !sandboxMode) {
		return (
			<div className="tom-box" data-tom-view="stage" data-tom-stage-empty="true">
				<div className="tom-box-head">
					<span>{translator.t("stageTitle")}</span>
				</div>
				<div
					className="tom-box-body"
					style={{ display: "flex", flexDirection: "column", gap: "12px", padding: "28px 24px" }}
				>
					<h2 className="tom-display" style={{ fontSize: "19px", margin: 0 }}>
						{translator.t("stageEmptyTitle")}
					</h2>
					<p className="tom-muted" style={{ margin: 0, maxWidth: "520px", lineHeight: 1.55 }}>
						{translator.t("stageEmptySubtitle")}
					</p>
					<div className="tom-tools">
						<button
							type="button"
							className="tom-btn main small"
							onClick={() => {
								actions.navigate("repertoire");
							}}
						>
							{translator.t("addSong")}
						</button>
						<button
							type="button"
							className="tom-btn small"
							data-tom-stage-open-sandbox="true"
							onClick={() => {
								setSandboxMode(true);
							}}
						>
							{translator.t("stageOpenSandbox")}
						</button>
					</div>
				</div>
			</div>
		);
	}

	return (
		<div data-tom-view="stage">
			<StageShell
				key={activeStage}
				activeStage={activeStage}
				onSelectStage={setActiveStage}
				title={headerMeta.title}
				subtitle={headerMeta.subtitle}
				metaItems={headerMeta.meta}
				initialMessages={headerMeta.messages}
				chatPlaceholder={headerMeta.placeholder}
				translator={translator}
				onBack={() => {
					actions.navigate("repertoire");
				}}
				backLabel={translator.t("repertoire")}
			>
				{activeStage === "guitar" ? <GuitarStage song={selectedSong} i18n={i18nPrefs} theme={scoreTheme} /> : null}
				{activeStage === "piano" ? <PianoStage i18n={i18nPrefs} theme={scoreTheme} /> : null}
				{activeStage === "vocal" ? (
					<VocalKaraokeStage
						{...(vocalInstrument?.comfortRange !== undefined
							? { comfortRange: vocalInstrument.comfortRange }
							: {})}
						i18n={i18nPrefs}
						theme={scoreTheme}
					/>
				) : null}
			</StageShell>
		</div>
	);
}
