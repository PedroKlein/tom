import type { JSX } from "react";
import type { StudioSnapshot } from "../../../contract.ts";
import type { SongState } from "../../domain/index.ts";
import type { TomTranslator } from "../i18n.ts";
import type { StudioActions } from "../types.ts";

interface StudioHomeViewProps {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
}

const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

function songStateBadgeClass(state: SongState): string {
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

function songStateLabelKey(state: SongState): string {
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

function buildWeeklyMinutes(snapshot: StudioSnapshot): readonly number[] {
	const totals = [0, 0, 0, 0, 0, 0, 0];

	for (const entry of snapshot.practiceLogs) {
		const date = new Date(entry.date);

		if (Number.isNaN(date.getTime())) {
			continue;
		}

		const jsDay = date.getUTCDay();
		const mondayIndex = jsDay === 0 ? 6 : jsDay - 1;
		const current = totals[mondayIndex] ?? 0;
		totals[mondayIndex] = current + Math.round(entry.durationMin);
	}

	return totals;
}

function formatTotalDuration(totalMin: number): string {
	const hours = Math.floor(totalMin / 60);
	const mins = totalMin % 60;

	if (hours === 0) {
		return `${String(mins)}m`;
	}

	return `${String(hours)}h ${String(mins).padStart(2, "0")}m`;
}

export function StudioHomeView({ snapshot, actions, translator }: StudioHomeViewProps): JSX.Element {
	const { t } = translator;
	const instrumentNameById = new Map(snapshot.instruments.map((inst) => [inst.id, inst.name]));

	const sortedSongs = [...snapshot.songs].sort((a, b) =>
		(b.lastPracticedAt ?? b.updatedAt).localeCompare(a.lastPracticedAt ?? a.updatedAt),
	);

	const leadSong = sortedSongs[0];
	const secondarySong = sortedSongs[1];
	const weeklyMinutes = buildWeeklyMinutes(snapshot);
	const totalMinutes = weeklyMinutes.reduce((sum, val) => sum + val, 0);
	const maxBar = Math.max(40, ...weeklyMinutes);

	return (
		<div className="tom-grid-home" data-tom-view="home">
			<div className="tom-col">
				<div className="tom-grid-2" data-name="Quick resume cards">
					{leadSong !== undefined ? (
						<div className="tom-hero lead">
							<div
								style={{
									display: "flex",
									justifyContent: "space-between",
									alignItems: "flex-start",
									gap: "8px",
								}}
							>
								<div>
									<h2 className="tom-display" style={{ fontSize: "17px", margin: 0 }}>
										{leadSong.title}
									</h2>
									<p className="tom-muted" style={{ margin: "4px 0 0" }}>
										{leadSong.artist} · {translator.keyLabel(leadSong.key)}
									</p>
								</div>
								<span className="tom-tag tom-mono">
									{leadSong.bpmCurrent !== undefined && leadSong.bpmTarget !== undefined
										? `${String(leadSong.bpmCurrent)} / ${String(leadSong.bpmTarget)} BPM`
										: translator.keyLabel(leadSong.key)}
								</span>
							</div>
							<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
								<span className={songStateBadgeClass(leadSong.state)}>
									{t(songStateLabelKey(leadSong.state))}
								</span>
								<button
									type="button"
									className="tom-btn main small"
									data-tom-home-open-stage="true"
									onClick={() => {
										if (actions.openStage !== undefined) {
											actions.openStage("guitar", leadSong.id);
										} else {
											actions.navigate("stage");
										}
									}}
								>
									{t("openStage")}
								</button>
							</div>
						</div>
					) : (
						<div className="tom-hero lead" data-tom-home-empty="true">
							<div>
								<h2 className="tom-display" style={{ fontSize: "17px", margin: 0 }}>
									{t("homeEmptyTitle")}
								</h2>
								<p className="tom-muted" style={{ margin: "4px 0 0" }}>
									{t("homeEmptySubtitle")}
								</p>
							</div>
							<div className="tom-tools">
								<button
									type="button"
									className="tom-btn main small"
									onClick={() => {
										actions.navigate("repertoire");
									}}
								>
									{t("homeAddFirstSong")}
								</button>
								{snapshot.config.modules.compositions ? (
									<button
										type="button"
										className="tom-btn small"
										onClick={() => {
											actions.navigate("compositions");
										}}
									>
										{t("homeStartComposition")}
									</button>
								) : null}
								<button
									type="button"
									className="tom-btn small"
									onClick={() => {
										actions.navigate("onboarding");
									}}
								>
									{t("homeRunOnboarding")}
								</button>
							</div>
						</div>
					)}

					{secondarySong !== undefined ? (
						<div className="tom-hero">
							<div
								style={{
									display: "flex",
									justifyContent: "space-between",
									alignItems: "flex-start",
									gap: "8px",
								}}
							>
								<div>
									<h2 className="tom-display" style={{ fontSize: "17px", margin: 0 }}>
										{secondarySong.title}
									</h2>
									<p className="tom-muted" style={{ margin: "4px 0 0" }}>
										{secondarySong.artist} · {translator.keyLabel(secondarySong.key)}
									</p>
								</div>
								<span className={songStateBadgeClass(secondarySong.state)}>
									{t(songStateLabelKey(secondarySong.state))}
								</span>
							</div>
							<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
								<span className="tom-muted">
									{secondarySong.focusClips.length > 0
										? `${String(secondarySong.focusClips.length)} ${t("focusClips")}`
										: t("continuePracticing")}
								</span>
								<button
									type="button"
									className="tom-btn small"
									onClick={() => {
										actions.navigate("repertoire");
									}}
								>
									{t("repertoire")}
								</button>
							</div>
						</div>
					) : (
						<div className="tom-hero">
							<div>
								<h2 className="tom-display" style={{ fontSize: "17px", margin: 0 }}>
									{t("compositionRoomTitle")}
								</h2>
								<p className="tom-muted" style={{ margin: "4px 0 0" }}>
									{t("humanAuthoredReadOnly")}
								</p>
							</div>
							<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
								<span className="tom-status good">{t("humanOnlyBadge")}</span>
								<button
									type="button"
									className="tom-btn small"
									onClick={() => {
										actions.navigate("compositions");
									}}
								>
									{t("compositions")}
								</button>
							</div>
						</div>
					)}
				</div>

				{snapshot.config.modules.repertoire ? (
					<div className="tom-box" data-name="Repertoire snapshot table">
						<div className="tom-box-head">
							<span>{t("repertoireTitle")}</span>
							<button
								type="button"
								className="tom-btn quiet small"
								onClick={() => {
									actions.navigate("repertoire");
								}}
							>
								{t("showingSongsCount", Math.min(6, sortedSongs.length), sortedSongs.length)}
							</button>
						</div>
						{sortedSongs.length === 0 ? (
							<div className="tom-box-body">
								<span className="tom-muted">{t("noSongsYet")}</span>
							</div>
						) : (
							<table className="tom-table">
								<thead>
									<tr>
										<th>{t("songTitle")}</th>
										<th>{t("onboardingStepInstruments")}</th>
										<th>{t("songKey")}</th>
										<th className="tom-num">{t("songBpm")}</th>
										<th>{t("filter")}</th>
									</tr>
								</thead>
								<tbody>
									{sortedSongs.slice(0, 6).map((song) => {
										const instLabel =
											song.instrumentIds.map((id) => instrumentNameById.get(id) ?? id).join(", ") || "—";

										const bpmText =
											song.bpmCurrent !== undefined && song.bpmTarget !== undefined
												? `${String(song.bpmCurrent)} / ${String(song.bpmTarget)}`
												: "—";

										return (
											<tr
												key={song.id}
												style={{ cursor: "pointer" }}
												onClick={() => {
													actions.navigate("repertoire");
												}}
											>
												<td>
													<strong>{song.title}</strong>
													<div className="tom-muted">{song.artist}</div>
												</td>
												<td>{instLabel}</td>
												<td className="tom-mono">{translator.keyLabel(song.key)}</td>
												<td className="tom-num">{bpmText}</td>
												<td>
													<span className={songStateBadgeClass(song.state)}>
														{t(songStateLabelKey(song.state))}
													</span>
												</td>
											</tr>
										);
									})}
								</tbody>
							</table>
						)}
					</div>
				) : null}
			</div>

			<div className="tom-col">
				{snapshot.config.modules.practiceLogs ? (
					<div className="tom-box" data-name="Practice minutes chart">
						<div className="tom-box-head">
							<span>{t("weeklyPracticeChart")}</span>
							<span className="tom-mono">{formatTotalDuration(totalMinutes)}</span>
						</div>
						<div className="tom-box-body">
							<svg
								viewBox="0 0 280 116"
								width="100%"
								height="116"
								role="img"
								aria-label={t("weeklyPracticeChart")}
							>
								{weeklyMinutes.map((mins, idx) => {
									const x = 12 + idx * 38;
									const barHeight = Math.max(4, Math.round((mins / maxBar) * 76));
									const y = 92 - barHeight;

									return (
										<g key={DAY_LABELS[idx]}>
											<rect
												x={x}
												y={y}
												width="24"
												height={barHeight}
												rx="5"
												fill={mins > 0 ? "var(--tom-main)" : "var(--tom-sunken-2)"}
											/>
											<text
												x={x + 12}
												y="108"
												textAnchor="middle"
												fontSize="10"
												fill="var(--tom-ink-3)"
												fontFamily="var(--tom-font-mono)"
											>
												{DAY_LABELS[idx]}
											</text>
										</g>
									);
								})}
							</svg>
						</div>
					</div>
				) : null}

				{snapshot.config.modules.compositions ? (
					<div className="tom-box" data-name="Human compositions shelf">
						<div className="tom-box-head">
							<span>{t("compositionsShelf")}</span>
							<span className="tom-tag good">{t("humanOnlyBadge")}</span>
						</div>
						{snapshot.compositions.length === 0 ? (
							<div className="tom-box-body">
								<span className="tom-muted">{t("noCompositionsYet")}</span>
								<button
									type="button"
									className="tom-btn small"
									onClick={() => {
										actions.navigate("compositions");
									}}
								>
									{t("newComposition")}
								</button>
							</div>
						) : (
							snapshot.compositions.map((comp) => {
								const latestVersion = comp.versions.reduce((max, item) => Math.max(max, item.version), 1);

								return (
									<button
										key={comp.id}
										type="button"
										className="tom-row"
										style={{
											cursor: "pointer",
											flexDirection: "column",
											alignItems: "stretch",
											gap: "4px",
											width: "100%",
											border: 0,
											borderBottom: "1px solid var(--tom-line)",
											background: "transparent",
											textAlign: "left",
											fontFamily: "var(--tom-font)",
											color: "inherit",
										}}
										onClick={() => {
											actions.navigate("compositions");
										}}
									>
										<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
											<strong>{comp.title}</strong>
											<span className="tom-tag tom-mono">v{String(latestVersion)}</span>
										</div>
										<span className="tom-muted">
											{translator.keyLabel(comp.key)} · {String(comp.takes.length)} takes ·{" "}
											{String(comp.studyQuestions.length)} {t("studyQuestions").toLowerCase()}
										</span>
									</button>
								);
							})
						)}
					</div>
				) : null}
			</div>
		</div>
	);
}
