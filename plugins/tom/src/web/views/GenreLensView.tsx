import { type JSX, useEffect, useMemo, useRef, useState } from "react";
import type { StudioSnapshot } from "../../../contract.ts";
import type { Genre, SkillStatus } from "../../domain/index.ts";
import type { BilingualStudyMode } from "../../i18n/index.ts";
import { createStarterGenres, type GenreBatidaBeat, resolveGenreLens } from "../../learnharness/index.ts";
import type { TomTranslator } from "../i18n.ts";
import type { StudioActions } from "../types.ts";
import { playChordSequence } from "./chord-player.ts";
import "./learnharness.css";

interface GenreLensViewProps {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
	readonly initialGenreId?: string | null;
}

function resolveBilingualPreference(enabled: boolean, locale: "en" | "pt-BR"): BilingualStudyMode {
	if (!enabled) {
		return "off";
	}

	return locale === "pt-BR" ? "pt-BR-en" : "en-pt-BR";
}

function batidaBeatClass(kind: GenreBatidaBeat["kind"]): string {
	if (kind === "hit") {
		return "tom-gn-beat hit";
	}

	if (kind === "p") {
		return "tom-gn-beat p";
	}

	return "tom-gn-beat";
}

function genreSkillBadgeClass(status: SkillStatus): string {
	if (status === "held") {
		return "tom-status good";
	}

	if (status === "checking") {
		return "tom-status warn";
	}

	return "tom-tag";
}

function genreSkillStatusKey(status: SkillStatus): string {
	switch (status) {
		case "held":
			return "skillStatusHeld";
		case "checking":
			return "skillStatusChecking";
		case "ready":
			return "skillStatusReady";
		case "locked":
			return "skillStatusLocked";
	}
}

export function GenreLensView({ snapshot, actions, translator, initialGenreId }: GenreLensViewProps): JSX.Element {
	const { t } = translator;
	const [addedGenres, setAddedGenres] = useState<readonly Genre[]>([]);
	const [showAddPicker, setShowAddPicker] = useState<boolean>(false);

	const genres = useMemo<readonly Genre[]>(() => {
		const byId = new Map<string, Genre>();

		for (const g of snapshot.genres as readonly Genre[]) {
			byId.set(g.id, g);
		}

		for (const g of addedGenres) {
			if (!byId.has(g.id)) {
				byId.set(g.id, g);
			}
		}

		return [...byId.values()];
	}, [snapshot.genres, addedGenres]);

	const availableTemplates = useMemo<readonly Genre[]>(() => {
		const existingIds = new Set(genres.map((g) => g.id));

		return createStarterGenres().filter((tpl) => !existingIds.has(tpl.id));
	}, [genres]);

	const [userSelectedGenreId, setUserSelectedGenreId] = useState<string | null>(null);

	const [playingTemplateId, setPlayingTemplateId] = useState<string | null>(null);
	const [activeChordIdx, setActiveChordIdx] = useState<number>(-1);
	const stopAudioRef = useRef<(() => void) | null>(null);

	const handleAddGenreTemplate = async (template: Genre): Promise<void> => {
		setAddedGenres((prev) => (prev.some((item) => item.id === template.id) ? prev : [...prev, template]));
		setUserSelectedGenreId(template.id);
		setShowAddPicker(false);

		if (actions.saveGenre !== undefined) {
			await actions.saveGenre(template);
		}
	};

	useEffect(
		() => () => {
			stopAudioRef.current?.();
		},
		[],
	);

	const selectedGenreId = userSelectedGenreId ?? initialGenreId ?? genres[0]?.id ?? "bossa-nova";
	const activeGenre = genres.find((g) => g.id === selectedGenreId) ?? genres[0];

	const resolved = useMemo(() => {
		if (activeGenre === undefined) {
			return null;
		}

		return resolveGenreLens({
			genre: activeGenre,
			songs: snapshot.songs,
			references: snapshot.references,
			skills: snapshot.skills,
			i18n: {
				noteNaming: snapshot.config.i18n.noteConvention,
				chordStyle: snapshot.config.i18n.chordConvention,
				bilingualMode: resolveBilingualPreference(snapshot.config.i18n.bilingualMode.enabled, translator.locale),
			},
		});
	}, [activeGenre, snapshot.songs, snapshot.references, snapshot.skills, snapshot.config.i18n, translator.locale]);

	const handlePlayTemplate = (templateId: string, midiChords: readonly (readonly number[])[]): void => {
		stopAudioRef.current?.();
		setPlayingTemplateId(templateId);
		setActiveChordIdx(0);

		stopAudioRef.current = playChordSequence(
			midiChords.map((midiNotes) => ({ midiNotes, durationMs: 780 })),
			{
				onStep: (idx) => {
					setActiveChordIdx(idx);
				},
				onDone: () => {
					setPlayingTemplateId(null);
					setActiveChordIdx(-1);
				},
			},
		);
	};

	const openRhythm = (grooveId: string): void => {
		if (actions.openRhythmLab !== undefined) {
			actions.openRhythmLab(grooveId);
		} else {
			actions.navigate("rhythm");
		}
	};

	if (genres.length === 0) {
		return (
			<div className="tom-box" data-tom-view="genres" data-tom-genres-empty="true">
				<div className="tom-box-head">
					<span>{t("genreLensesHeader")}</span>
				</div>
				<div
					className="tom-box-body"
					style={{ display: "flex", flexDirection: "column", gap: "12px", padding: "28px 24px" }}
				>
					<h2 className="tom-display" style={{ fontSize: "19px", margin: 0 }}>
						{t("genresEmptyTitle")}
					</h2>
					<p className="tom-muted" style={{ margin: 0, maxWidth: "520px", lineHeight: 1.55 }}>
						{t("genresEmptySubtitle")}
					</p>
					<div className="tom-tools">
						<button
							type="button"
							className="tom-btn main small"
							data-tom-genre-add-toggle="true"
							onClick={() => {
								setShowAddPicker((prev) => !prev);
							}}
						>
							{t("genresAddGenre")}
						</button>
					</div>
					{showAddPicker ? (
						<div style={{ display: "flex", flexDirection: "column", gap: "8px", marginTop: "4px" }}>
							<span className="tom-muted">{t("genresAddTemplateHint")}</span>
							<div className="tom-tools" style={{ flexWrap: "wrap" }}>
								{availableTemplates.map((tpl) => (
									<button
										key={tpl.id}
										type="button"
										className="tom-btn small"
										data-tom-genre-add-template={tpl.id}
										onClick={() => {
											void handleAddGenreTemplate(tpl);
										}}
									>
										{`+ ${tpl.name}`}
									</button>
								))}
							</div>
						</div>
					) : null}
				</div>
			</div>
		);
	}

	return (
		<div className="tom-gn-layout" data-tom-view="genres">
			<aside className="tom-sm-side" data-name="Genre studies sidebar">
				<div
					style={{
						fontSize: "11px",
						fontWeight: 700,
						color: "var(--tom-ink-3)",
						padding: "4px 8px",
						letterSpacing: "0.05em",
						textTransform: "uppercase",
					}}
				>
					{t("genreLensesHeader")}
				</div>
				{genres.map((genre) => {
					const count = snapshot.songs.filter(
						(song) => song.genreIds.includes(genre.id) || genre.songIds.includes(song.id),
					).length;

					return (
						<button
							key={genre.id}
							type="button"
							className={activeGenre?.id === genre.id ? "tom-sm-item on" : "tom-sm-item"}
							data-tom-genre-item={genre.id}
							onClick={() => {
								stopAudioRef.current?.();
								setPlayingTemplateId(null);
								setActiveChordIdx(-1);
								setUserSelectedGenreId(genre.id);
							}}
						>
							<span>{genre.name}</span>
							<span className="tom-tag">{t("genreSongsCount", count)}</span>
						</button>
					);
				})}
				{availableTemplates.length > 0 ? (
					<div style={{ padding: "8px 4px 0", display: "flex", flexDirection: "column", gap: "6px" }}>
						<button
							type="button"
							className="tom-btn quiet small"
							data-tom-genre-add-toggle="true"
							onClick={() => {
								setShowAddPicker((prev) => !prev);
							}}
						>
							{t("genresAddGenre")}
						</button>
						{showAddPicker ? (
							<div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
								{availableTemplates.map((tpl) => (
									<button
										key={tpl.id}
										type="button"
										className="tom-btn small"
										data-tom-genre-add-template={tpl.id}
										onClick={() => {
											void handleAddGenreTemplate(tpl);
										}}
									>
										{`+ ${tpl.name}`}
									</button>
								))}
							</div>
						) : null}
					</div>
				) : null}
			</aside>

			{resolved !== null ? (
				<div className="tom-gn-main" data-tom-genre-active={resolved.genre.id}>
					<header className="tom-gn-head" data-name="Genre header">
						<div style={{ display: "flex", alignItems: "baseline", gap: "10px", flexWrap: "wrap" }}>
							<h1 className="tom-display" style={{ fontSize: "20px", margin: 0 }}>
								{resolved.genre.name}
							</h1>
							<span className="tom-muted">{resolved.tagline}</span>
						</div>

						<div style={{ display: "flex", gap: "8px" }}>
							<button
								type="button"
								className="tom-btn small"
								data-tom-genre-open-rhythm="true"
								onClick={() => {
									openRhythm(resolved.signatureGrooveId);
								}}
							>
								{t("genreOpenRhythmLab")}
							</button>
							<button
								type="button"
								className="tom-btn main small"
								onClick={() => {
									actions.navigate("probe");
								}}
							>
								{t("genreStudyWithTom", resolved.genre.name)}
							</button>
						</div>
					</header>

					<div className="tom-gn-body">
						<div className="tom-col">
							<section className="tom-panel" data-name="Signature groove card">
								<div
									style={{
										display: "flex",
										justifyContent: "space-between",
										alignItems: "center",
										gap: "8px",
									}}
								>
									<strong style={{ fontSize: "14px" }}>
										{t("genreGrooves")} · {resolved.signatureGrooveTitle}
									</strong>
									<button
										type="button"
										className="tom-btn small"
										data-tom-genre-practice-groove="true"
										onClick={() => {
											openRhythm(resolved.signatureGrooveId);
										}}
									>
										{t("genrePracticeAtBpm", resolved.signatureGrooveBpm)}
									</button>
								</div>
								<div className="tom-muted">{resolved.signatureGrooveSubtitle}</div>
								<div className="tom-gn-batida">
									{resolved.batidaPreview.map((beat, idx) => (
										<div
											key={`${resolved.genre.id}-beat-${String(idx)}`}
											className={batidaBeatClass(beat.kind)}
										>
											{beat.label}
										</div>
									))}
								</div>
							</section>

							{resolved.harmonyTemplates.map((tpl) => {
								const isPlaying = playingTemplateId === tpl.id;

								return (
									<section
										key={tpl.id}
										className="tom-panel"
										data-name="Characteristic harmony templates"
										data-tom-genre-harmony={tpl.id}
									>
										<div
											style={{
												display: "flex",
												justifyContent: "space-between",
												alignItems: "center",
												gap: "8px",
											}}
										>
											<strong style={{ fontSize: "14px" }}>{tpl.name}</strong>
											<button
												type="button"
												className="tom-btn quiet small"
												data-tom-genre-play-cadence={tpl.id}
												onClick={() => {
													handlePlayTemplate(
														tpl.id,
														tpl.steps.map((s) => s.midiNotes),
													);
												}}
											>
												{isPlaying ? t("genrePlayingCadence") : t("genrePlayCadence")}
											</button>
										</div>

										<div className="tom-gn-prog">
											{tpl.steps.map((step, idx) => (
												<div
													key={`${tpl.id}-${step.roman}-${String(idx)}`}
													className={
														isPlaying && activeChordIdx === idx ? "tom-gn-chord playing" : "tom-gn-chord"
													}
												>
													<strong>{step.roman}</strong>
													<span className="tom-mono" style={{ fontSize: "13px", color: "var(--tom-ink)" }}>
														{step.localizedChord}
													</span>
													<span className="tom-muted">{step.functionLabel}</span>
												</div>
											))}
										</div>

										{tpl.notes.length > 0 ? (
											<p className="tom-muted" style={{ margin: 0, lineHeight: 1.5 }}>
												{tpl.notes}
											</p>
										) : null}
									</section>
								);
							})}

							<section className="tom-panel" data-name="Interpretation and mixing traits">
								<strong style={{ fontSize: "14px" }}>{t("genreInterpretationTraits")}</strong>
								<div>
									{resolved.interpretationTraits.map((trait, idx) => (
										<div key={`interp-${String(idx)}`} className="tom-gn-row">
											<span>{trait}</span>
										</div>
									))}
									{resolved.productionTraits.map((trait, idx) => (
										<div key={`prod-${String(idx)}`} className="tom-gn-row">
											<span>{trait}</span>
										</div>
									))}
								</div>
							</section>
						</div>

						<div className="tom-col">
							<section className="tom-panel" data-name="Reference repertoire and stems">
								<div
									style={{
										display: "flex",
										justifyContent: "space-between",
										alignItems: "center",
										gap: "8px",
									}}
								>
									<strong style={{ fontSize: "14px" }}>{t("genreReferences")}</strong>
									<span className="tom-tag">{t("genreInLibraryCount", resolved.songs.length)}</span>
								</div>

								{resolved.songs.length === 0 && resolved.references.length === 0 ? (
									<p className="tom-muted" style={{ margin: 0 }}>
										{t("genreNoSongsYet")}
									</p>
								) : (
									<div>
										{resolved.songs.map((song) => (
											<div key={song.id} className="tom-gn-row">
												<div>
													<strong>{song.title}</strong>
													<div className="tom-muted">
														{song.artist} · {translator.keyLabel(song.key)}
														{song.bpmCurrent !== undefined && song.bpmTarget !== undefined
															? ` · ${String(song.bpmCurrent)} / ${String(song.bpmTarget)} BPM`
															: ""}
													</div>
												</div>
												<button
													type="button"
													className="tom-btn small"
													onClick={() => {
														if (actions.openStage !== undefined) {
															actions.openStage("guitar", song.id);
														} else {
															actions.navigate("stage");
														}
													}}
												>
													{t("openStage")}
												</button>
											</div>
										))}

										{resolved.references.map((ref) => (
											<div key={ref.id} className="tom-gn-row">
												<div>
													<strong>{ref.title}</strong>
													<div className="tom-muted">
														{ref.artist} · {ref.purpose}
													</div>
												</div>
												<span className="tom-tag">{t("references")}</span>
											</div>
										))}
									</div>
								)}
							</section>

							<section className="tom-panel" data-name="Genre skills readiness">
								<div
									style={{
										display: "flex",
										justifyContent: "space-between",
										alignItems: "center",
										gap: "8px",
									}}
								>
									<strong style={{ fontSize: "14px" }}>{t("genreSkillsLinked", resolved.genre.name)}</strong>
									<button
										type="button"
										className="tom-btn quiet small"
										data-tom-genre-open-skills="true"
										onClick={() => {
											actions.navigate("skills");
										}}
									>
										{t("genreFullMap")}
									</button>
								</div>

								<div>
									{resolved.linkedSkills.map((skill) => (
										<div key={skill.id} className="tom-gn-row">
											<span>{skill.title}</span>
											<span className={genreSkillBadgeClass(skill.status)}>
												{t(genreSkillStatusKey(skill.status))}
											</span>
										</div>
									))}
								</div>
							</section>
						</div>
					</div>
				</div>
			) : null}
		</div>
	);
}
