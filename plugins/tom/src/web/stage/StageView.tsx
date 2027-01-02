import { type JSX, type ReactNode, useMemo, useState } from "react";
import type { StudioSnapshot } from "../../../contract.ts";
import type { MusicI18nPreferences } from "../../i18n/index.ts";
import type { PracticeSource, StageKind } from "../../stages/index.ts";
import type { TomTranslator } from "../i18n.ts";
import type { StudioActions } from "../types.ts";
import { GuitarStage } from "./GuitarStage.tsx";
import { PianoStage } from "./PianoStage.tsx";
import { StageShell } from "./StageShell.tsx";
import type { StageControl } from "./useStageControl.ts";
import { VocalKaraokeStage } from "./VocalKaraokeStage.tsx";

export interface StageViewProps {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
	readonly initialStage?: StageKind;
	readonly source?: PracticeSource | null;
	readonly chatSlot?: ReactNode;
	readonly scoreSlot?: ReactNode;
	readonly draftAction?: ReactNode;
	readonly control?: StageControl;
	readonly onBack?: () => void;
	readonly backLabel?: string;
}

export function StageView({
	snapshot,
	actions,
	translator,
	initialStage = "guitar",
	source = null,
	chatSlot,
	scoreSlot,
	draftAction,
	control,
	onBack,
	backLabel,
}: StageViewProps): JSX.Element {
	const [activeStage, setActiveStage] = useState<StageKind>(initialStage);

	const i18n = useMemo<MusicI18nPreferences>(
		() => ({
			noteNaming: snapshot.config.i18n.noteConvention,
			chordStyle: snapshot.config.i18n.chordConvention,
			bilingualMode: snapshot.config.i18n.bilingualMode.enabled ? "pt-BR-en" : "off",
			accidentalStyle: "unicode",
		}),
		[snapshot.config.i18n],
	);

	const theme = snapshot.config.theme === "dark" ? "dark" : "light";
	if (source === null) {
		return (
			<div className="tom-box" data-tom-view="stage" data-tom-stage-empty="true">
				<h2>{translator.t("stageEmptyTitle")}</h2>
				<p>{translator.t("stageSourceUnavailable")}</p>
				<button
					type="button"
					className="tom-btn"
					onClick={() => {
						actions.navigate("library");
					}}
				>
					{translator.t("libraryTitle")}
				</button>
			</div>
		);
	}

	const meta = [translator.t("stageSourceFrom", source.sourcePath)];
	if (source.key !== undefined) {
		meta.push(translator.keyLabel(source.key));
	}

	if (source.bpm !== undefined) {
		meta.push(`${String(source.bpm)} BPM`);
	}

	return (
		<div className="tom-stage-view" data-tom-view="stage" data-tom-practice-source={source.sourcePath}>
			<StageShell
				activeStage={activeStage}
				onSelectStage={setActiveStage}
				title={source.title}
				subtitle={source.artist ?? ""}
				metaItems={meta}
				chatSlot={chatSlot}
				translator={translator}
				onBack={
					onBack ??
					(() => {
						actions.navigate("library");
					})
				}
				backLabel={backLabel ?? translator.t("libraryTitle")}
			>
				{source.scoreDraft === true && source.scoreSource !== undefined ? (
					<p className="tom-chat-hint" data-tom-score-draft="true">
						{translator.t("learnTranscriptionDraft")} {draftAction}
					</p>
				) : null}
				{scoreSlot}
				{activeStage === "guitar" ? (
					<GuitarStage
						key={`${source.sourcePath}:${source.revision ?? ""}`}
						source={source}
						control={control}
						i18n={i18n}
						theme={theme}
						translator={translator}
					/>
				) : null}
				{activeStage === "piano" ? (
					<PianoStage
						key={`${source.sourcePath}:${source.revision ?? ""}`}
						source={source}
						control={control}
						i18n={i18n}
						theme={theme}
						translator={translator}
					/>
				) : null}
				{activeStage === "vocal" ? (
					<VocalKaraokeStage
						key={`${source.sourcePath}:${source.revision ?? ""}`}
						source={source}
						control={control}
						i18n={i18n}
						theme={theme}
						translator={translator}
					/>
				) : null}
			</StageShell>
		</div>
	);
}
