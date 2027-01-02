import { type JSX, useMemo, useState } from "react";
import type { StudioSnapshot } from "../../../contract.ts";
import { REFERENCE_PURPOSES, type ReferencePurpose, SONG_STATES, type SongState } from "../../domain/index.ts";
import type { TomTranslator } from "../i18n.ts";
import { LearnFromRecording } from "../learn/LearnFromRecording.tsx";
import type { StudioActions } from "../types.ts";

interface RepertoireViewProps {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
	readonly onAsk: (prompt: string) => void;
}

function stateBadgeClass(state: SongState): string {
	switch (state) {
		case "playable":
			return "tom-status good";
		case "practicing":
			return "tom-status main";
		case "rusty":
			return "tom-status warn";
		case "want-to-learn":
			return "tom-status";
	}
}

function stateLabelKey(state: SongState): string {
	switch (state) {
		case "playable":
			return "songStatePlayable";
		case "practicing":
			return "songStatePracticing";
		case "rusty":
			return "songStateRusty";
		case "want-to-learn":
			return "songStateWantToLearn";
	}
}

export function RepertoireView({ snapshot, actions, translator, onAsk }: RepertoireViewProps): JSX.Element {
	const { t } = translator;

	const tempoLabel = (song: StudioSnapshot["songs"][number]): string => {
		if (song.bpmTarget !== undefined) {
			return t("songTempoTarget", String(song.bpmTarget));
		}

		return song.bpmCurrent !== undefined ? `${String(song.bpmCurrent)} BPM` : "—";
	};

	const [activeTab, setActiveTab] = useState<"repertoire" | "references">("repertoire");
	const [search, setSearch] = useState<string>("");
	const [instrumentFilter, setInstrumentFilter] = useState<string>("all");
	const [genreFilter, setGenreFilter] = useState<string>("all");
	const [stateFilter, setStateFilter] = useState<string>("all");
	const [keyFilter, setKeyFilter] = useState<string>("all");
	const [selectedSongId, setSelectedSongId] = useState<string | null>(snapshot.songs[0]?.id ?? null);

	const [showAddSong, setShowAddSong] = useState<boolean>(false);
	const [showLearn, setShowLearn] = useState<boolean>(false);
	const [newSongTitle, setNewSongTitle] = useState<string>("");
	const [newSongArtist, setNewSongArtist] = useState<string>("");
	const [newSongKey, setNewSongKey] = useState<string>("C");
	const [newSongState, setNewSongState] = useState<SongState>("practicing");
	const [newSongBpmCurrent, setNewSongBpmCurrent] = useState<string>("90");
	const [newSongBpmTarget, setNewSongBpmTarget] = useState<string>("120");
	const [newSongInstrument, setNewSongInstrument] = useState<string>(snapshot.instruments[0]?.id ?? "");

	const genres = useMemo(
		() =>
			[...new Set(snapshot.songs.flatMap((song) => song.genreIds))]
				.sort((a, b) => a.localeCompare(b))
				.map((id) => ({ id, name: id.replace(/-/g, " ") })),
		[snapshot.songs],
	);

	const [newSongGenre, setNewSongGenre] = useState<string>(genres[0]?.id ?? "");

	const [showAddRef, setShowAddRef] = useState<boolean>(false);
	const [newRefTitle, setNewRefTitle] = useState<string>("");
	const [newRefArtist, setNewRefArtist] = useState<string>("");
	const [newRefPurpose, setNewRefPurpose] = useState<ReferencePurpose>("listening");
	const [newRefNotes, setNewRefNotes] = useState<string>("");

	const [busy, setBusy] = useState<boolean>(false);

	const instrumentMap = useMemo(
		() => new Map(snapshot.instruments.map((inst) => [inst.id, inst.name])),
		[snapshot.instruments],
	);

	const genreMap = useMemo(() => new Map(genres.map((genre) => [genre.id, genre.name])), [genres]);

	const uniqueKeys = useMemo(() => {
		const keys = new Set(snapshot.songs.map((song) => song.key));

		return [...keys].sort((a, b) => a.localeCompare(b));
	}, [snapshot.songs]);

	const filteredSongs = useMemo(() => {
		const query = search.trim().toLowerCase();

		return snapshot.songs.filter((song) => {
			if (instrumentFilter !== "all" && !song.instrumentIds.includes(instrumentFilter)) {
				return false;
			}

			if (genreFilter !== "all" && !song.genreIds.includes(genreFilter)) {
				return false;
			}

			if (stateFilter !== "all" && song.state !== stateFilter) {
				return false;
			}

			if (keyFilter !== "all" && song.key !== keyFilter) {
				return false;
			}

			if (query.length > 0) {
				const haystack = `${song.title} ${song.artist} ${song.key}`.toLowerCase();

				if (!haystack.includes(query)) {
					return false;
				}
			}

			return true;
		});
	}, [snapshot.songs, search, instrumentFilter, genreFilter, stateFilter, keyFilter]);

	const selectedSong =
		filteredSongs.find((song) => song.id === selectedSongId) ?? filteredSongs[0] ?? snapshot.songs[0] ?? null;

	const handleCreateSong = async (): Promise<void> => {
		if (newSongTitle.trim().length === 0 || newSongArtist.trim().length === 0) {
			return;
		}

		setBusy(true);

		try {
			const currentNum = Number.parseInt(newSongBpmCurrent, 10);
			const targetNum = Number.parseInt(newSongBpmTarget, 10);

			await actions.createSong({
				title: newSongTitle.trim(),
				artist: newSongArtist.trim(),
				...(newSongInstrument.length > 0 ? { instrumentId: newSongInstrument } : {}),
				...(newSongGenre.length > 0 ? { genreId: newSongGenre } : {}),
				state: newSongState,
				key: newSongKey.trim() || "C",
				...(Number.isFinite(currentNum) && currentNum > 0 ? { bpmCurrent: currentNum } : {}),
				...(Number.isFinite(targetNum) && targetNum > 0 ? { bpmTarget: targetNum } : {}),
			});

			setNewSongTitle("");
			setNewSongArtist("");
			setShowAddSong(false);
		} finally {
			setBusy(false);
		}
	};

	const handleCreateReference = async (): Promise<void> => {
		if (newRefTitle.trim().length === 0 || newRefArtist.trim().length === 0) {
			return;
		}

		setBusy(true);

		try {
			await actions.createReference({
				title: newRefTitle.trim(),
				artist: newRefArtist.trim(),
				purpose: newRefPurpose,
				...(newRefNotes.trim().length > 0 ? { notes: newRefNotes.trim() } : {}),
			});

			setNewRefTitle("");
			setNewRefArtist("");
			setNewRefNotes("");
			setShowAddRef(false);
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="tom-col" data-tom-view="repertoire">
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
					<div className="tom-segment" data-name="Repertoire vs References tabs">
						<button
							type="button"
							aria-pressed={activeTab === "repertoire"}
							onClick={() => {
								setActiveTab("repertoire");
							}}
						>
							{t("repertoire")} · {String(snapshot.songs.length)}
						</button>
						{snapshot.config.modules.references ? (
							<button
								type="button"
								aria-pressed={activeTab === "references"}
								onClick={() => {
									setActiveTab("references");
								}}
							>
								{t("referencesTitle")} · {String(snapshot.references.length)}
							</button>
						) : null}
					</div>
					<span className="tom-tag tom-mono">
						{translator.chord("Cmaj7")} / {translator.chord("Cm7(b5)")}
					</span>
				</div>

				<div className="tom-tools">
					{activeTab === "repertoire" ? (
						<>
							<button
								type="button"
								className="tom-btn small"
								data-tom-learn-open="library"
								aria-pressed={showLearn}
								onClick={() => {
									setShowLearn((prev) => !prev);
								}}
							>
								{t("learnTitle")}
							</button>
							<button
								type="button"
								className="tom-btn main small"
								onClick={() => {
									setShowAddSong((prev) => !prev);
								}}
							>
								+ {t("addSong")}
							</button>
						</>
					) : (
						<button
							type="button"
							className="tom-btn main small"
							onClick={() => {
								setShowAddRef((prev) => !prev);
							}}
						>
							+ {t("addReference")}
						</button>
					)}
				</div>
			</div>

			{showLearn && activeTab === "repertoire" ? (
				<LearnFromRecording
					translator={translator}
					where="library"
					onClose={() => {
						setShowLearn(false);
					}}
					onOpenStage={(songId) => {
						actions.openStage?.("guitar", songId);
					}}
					onAsk={onAsk}
					onSong={() => {
						void actions.refresh();
					}}
				/>
			) : null}

			{showAddSong ? (
				<div className="tom-box" data-tom-add-song-form="true">
					<div className="tom-box-head">
						<span>{t("addSong")}</span>
						<button
							type="button"
							className="tom-btn quiet small"
							onClick={() => {
								setShowAddSong(false);
							}}
						>
							{t("cancel")}
						</button>
					</div>
					<div className="tom-box-body">
						<div className="tom-grid-2">
							<input
								className="tom-input"
								placeholder={t("songTitle")}
								value={newSongTitle}
								onChange={(event) => {
									setNewSongTitle(event.target.value);
								}}
							/>
							<input
								className="tom-input"
								placeholder={t("songArtist")}
								value={newSongArtist}
								onChange={(event) => {
									setNewSongArtist(event.target.value);
								}}
							/>
							<input
								className="tom-input tom-mono"
								placeholder={t("songKey")}
								value={newSongKey}
								onChange={(event) => {
									setNewSongKey(event.target.value);
								}}
							/>
							<select
								className="tom-select"
								aria-label={t("filter")}
								value={newSongState}
								onChange={(event) => {
									setNewSongState(event.target.value as SongState);
								}}
							>
								{SONG_STATES.map((state) => (
									<option key={state} value={state}>
										{t(stateLabelKey(state))}
									</option>
								))}
							</select>
							<input
								className="tom-input tom-mono"
								placeholder={t("songBpmCurrent")}
								value={newSongBpmCurrent}
								onChange={(event) => {
									setNewSongBpmCurrent(event.target.value);
								}}
							/>
							<input
								className="tom-input tom-mono"
								placeholder={t("songBpmTarget")}
								value={newSongBpmTarget}
								onChange={(event) => {
									setNewSongBpmTarget(event.target.value);
								}}
							/>
							{snapshot.instruments.length > 0 ? (
								<select
									className="tom-select"
									aria-label={t("onboardingStepInstruments")}
									value={newSongInstrument}
									onChange={(event) => {
										setNewSongInstrument(event.target.value);
									}}
								>
									<option value="">{t("filterAllInstruments")}</option>
									{snapshot.instruments.map((inst) => (
										<option key={inst.id} value={inst.id}>
											{inst.name}
										</option>
									))}
								</select>
							) : null}
							{genres.length > 0 ? (
								<select
									className="tom-select"
									aria-label={t("genres")}
									value={newSongGenre}
									onChange={(event) => {
										setNewSongGenre(event.target.value);
									}}
								>
									<option value="">{t("filterAllGenres")}</option>
									{genres.map((genre) => (
										<option key={genre.id} value={genre.id}>
											{genre.name}
										</option>
									))}
								</select>
							) : null}
						</div>
						<div className="tom-tools">
							<button
								type="button"
								className="tom-btn main small"
								disabled={busy || newSongTitle.trim().length === 0 || newSongArtist.trim().length === 0}
								onClick={() => {
									void handleCreateSong();
								}}
							>
								{t("save")}
							</button>
						</div>
					</div>
				</div>
			) : null}

			{showAddRef ? (
				<div className="tom-box" data-tom-add-ref-form="true">
					<div className="tom-box-head">
						<span>{t("addReference")}</span>
						<button
							type="button"
							className="tom-btn quiet small"
							onClick={() => {
								setShowAddRef(false);
							}}
						>
							{t("cancel")}
						</button>
					</div>
					<div className="tom-box-body">
						<div className="tom-grid-2">
							<input
								className="tom-input"
								placeholder={t("songTitle")}
								value={newRefTitle}
								onChange={(event) => {
									setNewRefTitle(event.target.value);
								}}
							/>
							<input
								className="tom-input"
								placeholder={t("songArtist")}
								value={newRefArtist}
								onChange={(event) => {
									setNewRefArtist(event.target.value);
								}}
							/>
							<select
								className="tom-select"
								value={newRefPurpose}
								onChange={(event) => {
									setNewRefPurpose(event.target.value as ReferencePurpose);
								}}
							>
								{REFERENCE_PURPOSES.map((purpose) => (
									<option key={purpose} value={purpose}>
										{purpose}
									</option>
								))}
							</select>
							<input
								className="tom-input"
								placeholder={t("referenceNotes")}
								value={newRefNotes}
								onChange={(event) => {
									setNewRefNotes(event.target.value);
								}}
							/>
						</div>
						<div className="tom-tools">
							<button
								type="button"
								className="tom-btn main small"
								disabled={busy || newRefTitle.trim().length === 0 || newRefArtist.trim().length === 0}
								onClick={() => {
									void handleCreateReference();
								}}
							>
								{t("save")}
							</button>
						</div>
					</div>
				</div>
			) : null}

			{activeTab === "repertoire" ? (
				<div className="tom-grid-rep">
					<div className="tom-col">
						<div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }} data-name="Repertoire filter bar">
							<input
								className="tom-input"
								style={{ flex: "1 1 180px", minWidth: "150px" }}
								placeholder={t("filterSearchPlaceholder")}
								value={search}
								onChange={(event) => {
									setSearch(event.target.value);
								}}
							/>
							<select
								className="tom-select"
								style={{ width: "auto" }}
								aria-label="Instrument"
								value={instrumentFilter}
								onChange={(event) => {
									setInstrumentFilter(event.target.value);
								}}
							>
								<option value="all">{t("filterAllInstruments")}</option>
								{snapshot.instruments.map((inst) => (
									<option key={inst.id} value={inst.id}>
										{inst.name}
									</option>
								))}
							</select>
							<select
								className="tom-select"
								style={{ width: "auto" }}
								aria-label="Genre"
								value={genreFilter}
								onChange={(event) => {
									setGenreFilter(event.target.value);
								}}
							>
								<option value="all">{t("filterAllGenres")}</option>
								{genres.map((genre) => (
									<option key={genre.id} value={genre.id}>
										{genre.name}
									</option>
								))}
							</select>
							<select
								className="tom-select"
								style={{ width: "auto" }}
								aria-label="State"
								value={stateFilter}
								onChange={(event) => {
									setStateFilter(event.target.value);
								}}
							>
								<option value="all">{t("filterAllStates")}</option>
								{SONG_STATES.map((state) => (
									<option key={state} value={state}>
										{t(stateLabelKey(state))}
									</option>
								))}
							</select>
							<select
								className="tom-select"
								style={{ width: "auto" }}
								aria-label="Key"
								value={keyFilter}
								onChange={(event) => {
									setKeyFilter(event.target.value);
								}}
							>
								<option value="all">{t("filterAllKeys")}</option>
								{uniqueKeys.map((key) => (
									<option key={key} value={key}>
										{translator.keyLabel(key)}
									</option>
								))}
							</select>
						</div>

						<div className="tom-box" data-name="Repertoire table">
							<div className="tom-box-head">
								<span>
									{t("repertoireTitle")} ({t("showingSongsCount", filteredSongs.length, snapshot.songs.length)}
									)
								</span>
							</div>
							{filteredSongs.length === 0 ? (
								<div className="tom-box-body">
									<span className="tom-muted">{t("noSongsYet")}</span>
								</div>
							) : (
								<table className="tom-table">
									<thead>
										<tr>
											<th>
												{t("songTitle")} / {t("songArtist")}
											</th>
											<th>{t("genres")}</th>
											<th>{t("songKey")}</th>
											<th className="tom-num">{t("songBpm")}</th>
											<th className="tom-num">{t("focusClips")}</th>
											{snapshot.config.modules.harmonicAnalysis ? <th>{t("harmonicAnalysis")}</th> : null}
											<th>{t("filter")}</th>
										</tr>
									</thead>
									<tbody>
										{filteredSongs.map((song) => {
											const isSelected = selectedSong?.id === song.id;

											const instLabel =
												song.instrumentIds.map((id) => instrumentMap.get(id) ?? id).join(", ") || "—";

											const genreLabel = song.genreIds.map((id) => genreMap.get(id) ?? id).join(", ") || "—";

											const pct =
												song.bpmCurrent !== undefined && song.bpmTarget !== undefined && song.bpmTarget > 0
													? Math.min(100, Math.round((song.bpmCurrent / song.bpmTarget) * 100))
													: 0;

											return (
												<tr
													key={song.id}
													aria-selected={isSelected}
													style={{ cursor: "pointer" }}
													onClick={() => {
														setSelectedSongId(song.id);
													}}
												>
													<td>
														<strong>{song.title}</strong>
														<div className="tom-muted">{song.artist}</div>
													</td>
													<td>
														<div>{instLabel}</div>
														<div className="tom-muted">{genreLabel}</div>
													</td>
													<td className="tom-mono">{translator.keyLabel(song.key)}</td>
													<td className="tom-num">
														{song.bpmCurrent !== undefined && song.bpmTarget !== undefined ? (
															<>
																{String(song.bpmCurrent)}/{String(song.bpmTarget)}
																<span className="tom-bpm-bar">
																	<span
																		className={pct >= 100 ? "tom-bpm-fill done" : "tom-bpm-fill"}
																		style={{ width: `${String(pct)}%` }}
																	/>
																</span>
															</>
														) : (
															tempoLabel(song)
														)}
													</td>
													<td className="tom-num">{String(song.focusClips.length)}</td>
													{snapshot.config.modules.harmonicAnalysis ? (
														<td>
															{song.analysis !== undefined ? (
																<span className="tom-tag">{song.analysis.form}</span>
															) : (
																<span className="tom-muted">—</span>
															)}
														</td>
													) : null}
													<td>
														<span className={stateBadgeClass(song.state)}>
															{t(stateLabelKey(song.state))}
														</span>
													</td>
												</tr>
											);
										})}
									</tbody>
								</table>
							)}
						</div>
					</div>

					<div className="tom-col">
						{snapshot.config.modules.harmonicAnalysis ? (
							<div className="tom-box" data-name="Selected song analysis summary">
								<div className="tom-box-head">
									<span>{t("harmonicAnalysis")}</span>
									{selectedSong !== null ? (
										<span className="tom-tag tom-mono">{translator.keyLabel(selectedSong.key)}</span>
									) : null}
								</div>
								<div className="tom-box-body">
									{selectedSong === null ? (
										<span className="tom-muted">{t("emptyState")}</span>
									) : (
										<>
											<div
												style={{
													display: "flex",
													justifyContent: "space-between",
													alignItems: "center",
													gap: "8px",
												}}
											>
												<strong>{selectedSong.title}</strong>
												<button
													type="button"
													className="tom-btn main small"
													data-tom-repertoire-open-stage="true"
													onClick={() => {
														if (actions.openStage !== undefined) {
															actions.openStage("guitar", selectedSong.id);
														} else {
															actions.navigate("stage");
														}
													}}
												>
													{t("openStage")}
												</button>
											</div>
											{selectedSong.analysis !== undefined ? (
												<>
													<div className="tom-tools">
														<span className="tom-tag">{selectedSong.analysis.form}</span>
														<span className="tom-tag tom-mono">
															{translator.keyLabel(selectedSong.analysis.keyCenter)}
														</span>
													</div>
													{selectedSong.analysis.sections.map((section) => (
														<div key={section.label} className="tom-draft">
															<strong>
																{section.label} (bars {String(section.startBar)}–
																{String(section.endBar)})
															</strong>
															<span className="tom-mono tom-muted">
																{section.romanNumerals.map((rn) => translator.chord(rn)).join(" · ")}
															</span>
														</div>
													))}
												</>
											) : (
												<span className="tom-muted">
													{selectedSong.notes ??
														`${selectedSong.artist} · ${String(selectedSong.focusClips.length)} clips`}
												</span>
											)}
										</>
									)}
								</div>
							</div>
						) : null}

						{snapshot.config.modules.references ? (
							<div className="tom-box" data-name="Listening and Reference Library panel">
								<div className="tom-box-head">
									<span>{t("referencesTitle")}</span>
									<span className="tom-tag tom-mono">{String(snapshot.references.length)}</span>
								</div>
								{snapshot.references.length === 0 ? (
									<div className="tom-box-body">
										<span className="tom-muted">{t("noReferencesYet")}</span>
									</div>
								) : (
									snapshot.references.slice(0, 5).map((ref) => (
										<div
											key={ref.id}
											className="tom-row"
											style={{ flexDirection: "column", alignItems: "stretch", gap: "4px" }}
										>
											<div
												style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}
											>
												<strong>
													{ref.title} — {ref.artist}
												</strong>
												<span className="tom-tag">{ref.purpose}</span>
											</div>
											{ref.notes !== undefined ? <span className="tom-muted">{ref.notes}</span> : null}
										</div>
									))
								)}
							</div>
						) : null}
					</div>
				</div>
			) : (
				<div className="tom-box" data-name="Full Listening & References table">
					<div className="tom-box-head">
						<span>{t("referencesTitle")}</span>
						<span className="tom-tag tom-mono">{String(snapshot.references.length)}</span>
					</div>
					{snapshot.references.length === 0 ? (
						<div className="tom-box-body">
							<span className="tom-muted">{t("noReferencesYet")}</span>
						</div>
					) : (
						snapshot.references.map((ref) => (
							<div
								key={ref.id}
								className="tom-row"
								style={{ flexDirection: "column", alignItems: "stretch", gap: "6px" }}
							>
								<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
									<strong>
										{ref.title} — {ref.artist}
									</strong>
									<span className="tom-tag">{ref.purpose}</span>
								</div>
								{ref.notes !== undefined ? <span className="tom-muted">{ref.notes}</span> : null}
							</div>
						))
					)}
				</div>
			)}
		</div>
	);
}
