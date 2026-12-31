import { type JSX, useState } from "react";
import type { StudioSnapshot, ToolHealthItem } from "../../../contract.ts";
import type { TomConfig, TomDomainModulesConfig } from "../../config/index.ts";
import type { TomTranslator } from "../i18n.ts";
import type { StudioActions } from "../types.ts";

interface SettingsViewProps {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
}

function healthStatusClass(status: ToolHealthItem["status"]): string {
	if (status === "ready") {
		return "tom-status good";
	}

	if (status === "missing") {
		return "tom-status warn";
	}

	return "tom-tag";
}

function healthStatusLabelKey(status: ToolHealthItem["status"]): string {
	if (status === "ready") {
		return "toolStatusReady";
	}

	if (status === "missing") {
		return "toolStatusMissing";
	}

	return "toolStatusOptional";
}

const DOMAIN_TOGGLES: readonly { readonly key: keyof TomDomainModulesConfig; readonly labelKey: string }[] = [
	{ key: "repertoire", labelKey: "repertoire" },
	{ key: "compositions", labelKey: "compositions" },
	{ key: "drills", labelKey: "drillsLab" },
	{ key: "earTraining", labelKey: "earLab" },
	{ key: "motifs", labelKey: "vocabularyLab" },
	{ key: "references", labelKey: "references" },
	{ key: "genres", labelKey: "genres" },
	{ key: "rhythm", labelKey: "rhythmLab" },
	{ key: "mixReports", labelKey: "mixLab" },
	{ key: "skills", labelKey: "skillsMap" },
	{ key: "practiceLogs", labelKey: "weeklyPracticeChart" },
	{ key: "harmonicAnalysis", labelKey: "harmonicAnalysis" },
];

export function SettingsView({ snapshot, actions, translator }: SettingsViewProps): JSX.Element {
	const { t } = translator;
	const [storageOverride, setStorageOverride] = useState<TomConfig["storage"] | null>(null);
	const storage = storageOverride ?? snapshot.config.storage;
	const [busy, setBusy] = useState<boolean>(false);
	const [copied, setCopied] = useState<boolean>(false);
	const [savedFeedback, setSavedFeedback] = useState<boolean>(false);

	const patchConfig = async (next: TomConfig): Promise<void> => {
		setBusy(true);

		try {
			await actions.saveConfig(next);
			setStorageOverride(null);
			setSavedFeedback(true);
		} finally {
			setBusy(false);
		}
	};

	const handleSaveStorage = async (): Promise<void> => {
		await patchConfig({
			...snapshot.config,
			storage,
		});
	};

	const handleCopyCommand = async (): Promise<void> => {
		try {
			await globalThis.navigator.clipboard.writeText(snapshot.toolHealth.recommendedCommand);
			setCopied(true);
		} catch {
			setCopied(false);
		}
	};

	const handleHealthCheck = async (): Promise<void> => {
		setBusy(true);

		try {
			await actions.runHealthCheck();
		} finally {
			setBusy(false);
		}
	};

	const readyCount = snapshot.toolHealth.readyCount;
	const totalCount = snapshot.toolHealth.totalCount;

	return (
		<div className="tom-col" data-tom-view="settings">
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
					<strong className="tom-display" style={{ fontSize: "18px" }}>
						{t("settingsTitle")}
					</strong>
					<span className="tom-status good">{t("settingsSubtitle")}</span>
					{savedFeedback ? <span className="tom-tag good">{t("savedNotice")}</span> : null}
				</div>
				<div className="tom-tools">
					<button
						type="button"
						className="tom-btn small"
						onClick={() => {
							actions.navigate("onboarding");
						}}
					>
						{t("rerunGuidedSetup")}
					</button>
					<button
						type="button"
						className="tom-btn main small"
						disabled={busy}
						onClick={() => {
							void handleHealthCheck();
						}}
					>
						{t("runHealthCheck")}
					</button>
				</div>
			</div>

			<div className="tom-grid-settings">
				<div className="tom-col">
					<div className="tom-box" data-name="3-tier storage paths">
						<div className="tom-box-head">
							<span>{t("settingsStoragePaths")}</span>
							<button
								type="button"
								className="tom-btn small"
								disabled={busy}
								onClick={() => {
									void handleSaveStorage();
								}}
							>
								{t("save")}
							</button>
						</div>
						<div className="tom-box-body">
							<label style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
								<span style={{ display: "flex", justifyContent: "space-between" }}>
									<strong>libraryDir</strong>
									<span className="tom-status good">{t("syncGit")}</span>
								</span>
								<input
									className="tom-input tom-mono"
									value={storage.libraryDir}
									onChange={(event) => {
										setStorageOverride({ ...storage, libraryDir: event.target.value });
									}}
								/>
							</label>
							<label style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
								<span style={{ display: "flex", justifyContent: "space-between" }}>
									<strong>recordingsDir</strong>
									<span className="tom-tag">{t("syncCloud")}</span>
								</span>
								<input
									className="tom-input tom-mono"
									value={storage.recordingsDir}
									onChange={(event) => {
										setStorageOverride({ ...storage, recordingsDir: event.target.value });
									}}
								/>
							</label>
							<label style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
								<span style={{ display: "flex", justifyContent: "space-between" }}>
									<strong>cacheDir</strong>
									<span className="tom-tag">{t("syncLocal")}</span>
								</span>
								<input
									className="tom-input tom-mono"
									value={storage.cacheDir}
									onChange={(event) => {
										setStorageOverride({ ...storage, cacheDir: event.target.value });
									}}
								/>
							</label>
						</div>
					</div>

					<div className="tom-box" data-name="Music-aware i18n settings">
						<div className="tom-box-head">
							<span>{t("settingsLanguage")} &amp; Notation</span>
							<span className="tom-tag">messages.ts</span>
						</div>

						<div className="tom-row">
							<span>
								<strong>{t("settingsTheme")}</strong>
							</span>
							<div className="tom-segment" data-tom-theme-selector="true">
								{(
									[
										{ value: "light", label: t("themeLight") },
										{ value: "dark", label: t("themeDark") },
										{ value: "system", label: t("themeSystem") },
									] as const
								).map((opt) => (
									<button
										key={opt.value}
										type="button"
										aria-pressed={snapshot.config.theme === opt.value}
										onClick={() => {
											void patchConfig({ ...snapshot.config, theme: opt.value });
										}}
									>
										{opt.label}
									</button>
								))}
							</div>
						</div>

						<div className="tom-row">
							<span>
								<strong>{t("settingsLanguage")}</strong>
							</span>
							<div className="tom-segment" data-tom-locale-selector="true">
								<button
									type="button"
									aria-pressed={snapshot.config.i18n.locale === "en"}
									onClick={() => {
										void patchConfig({
											...snapshot.config,
											i18n: { ...snapshot.config.i18n, locale: "en" },
										});
									}}
								>
									English
								</button>
								<button
									type="button"
									aria-pressed={snapshot.config.i18n.locale === "pt-BR"}
									onClick={() => {
										void patchConfig({
											...snapshot.config,
											i18n: { ...snapshot.config.i18n, locale: "pt-BR" },
										});
									}}
								>
									PT-BR
								</button>
							</div>
						</div>

						<div className="tom-row">
							<span>
								<strong>{t("settingsNoteNaming")}</strong>
							</span>
							<div className="tom-segment" data-tom-note-selector="true">
								{(
									[
										{ value: "letter", label: "C D E" },
										{ value: "solfege", label: "Dó Ré Mi" },
										{ value: "german", label: "H / B" },
									] as const
								).map((opt) => (
									<button
										key={opt.value}
										type="button"
										aria-pressed={snapshot.config.i18n.noteConvention === opt.value}
										onClick={() => {
											void patchConfig({
												...snapshot.config,
												i18n: {
													...snapshot.config.i18n,
													noteConvention: opt.value,
												},
											});
										}}
									>
										{opt.label}
									</button>
								))}
							</div>
						</div>

						<div className="tom-row">
							<div>
								<strong>{t("settingsChordStyle")}</strong>
								<div className="tom-muted tom-mono" data-tom-chord-preview="true">
									{translator.chord("Cmaj7")} · {translator.chord("Cm7(b5)")} · {translator.chord("Cdim7")}
								</div>
							</div>
							<div className="tom-segment" data-tom-chord-selector="true">
								{(
									[
										{ value: "international", label: "Cmaj7 · Cm7(b5)" },
										{ value: "brazilian", label: "C7M · Cø · C°" },
									] as const
								).map((opt) => (
									<button
										key={opt.value}
										type="button"
										aria-pressed={snapshot.config.i18n.chordConvention === opt.value}
										onClick={() => {
											void patchConfig({
												...snapshot.config,
												i18n: {
													...snapshot.config.i18n,
													chordConvention: opt.value,
												},
											});
										}}
									>
										{opt.label}
									</button>
								))}
							</div>
						</div>

						<div className="tom-row">
							<div>
								<strong>{t("settingsBilingualMode")}</strong>
								<div className="tom-muted" data-tom-bilingual-preview="true">
									{translator.term("secondary-dominant")}
								</div>
							</div>
							<input
								type="checkbox"
								className="tom-switch"
								aria-label={t("settingsBilingualMode")}
								checked={snapshot.config.i18n.bilingualMode.enabled}
								onChange={(event) => {
									const enabled = event.target.checked;

									void patchConfig({
										...snapshot.config,
										i18n: {
											...snapshot.config.i18n,
											bilingualMode: enabled
												? {
														enabled: true,
														secondaryLocale: snapshot.config.i18n.locale === "pt-BR" ? "en" : "pt-BR",
													}
												: { enabled: false },
										},
									});
								}}
							/>
						</div>
					</div>
				</div>

				<div className="tom-col">
					<div className="tom-box" data-name="Opt-in domain module toggles">
						<div className="tom-box-head">
							<span>{t("settingsDomains")}</span>
							<span className="tom-muted">Toggle anytime</span>
						</div>
						<div className="tom-grid-2" style={{ gap: 0 }}>
							{DOMAIN_TOGGLES.map((item) => (
								<div
									key={item.key}
									className="tom-row"
									style={{
										borderRight: "1px solid var(--tom-line)",
										borderBottom: "1px solid var(--tom-line)",
									}}
								>
									<span>{t(item.labelKey)}</span>
									<input
										type="checkbox"
										className="tom-switch"
										data-tom-module-toggle={item.key}
										aria-label={t(item.labelKey)}
										checked={snapshot.config.modules[item.key]}
										onChange={() => {
											void patchConfig({
												...snapshot.config,
												modules: {
													...snapshot.config.modules,
													[item.key]: !snapshot.config.modules[item.key],
												},
											});
										}}
									/>
								</div>
							))}
						</div>
					</div>

					<div className="tom-box" data-name="tom-audio uv tool health check">
						<div className="tom-box-head">
							<span>{t("toolHealthTitle")}</span>
							<span className={readyCount === totalCount ? "tom-status good" : "tom-status warn"}>
								{String(readyCount)}/{String(totalCount)} {t("toolStatusReady")}
							</span>
						</div>
						{snapshot.toolHealth.items.map((item) => (
							<div key={item.id} className="tom-row">
								<div>
									<strong>{item.name}</strong>{" "}
									<span className="tom-muted tom-mono">{item.version ?? item.detail}</span>
								</div>
								<span className={healthStatusClass(item.status)}>{t(healthStatusLabelKey(item.status))}</span>
							</div>
						))}
						<div className="tom-box-body">
							<div
								style={{
									display: "flex",
									justifyContent: "space-between",
									alignItems: "center",
									gap: "8px",
									padding: "8px 10px",
									background: "var(--tom-sunken)",
									border: "1px solid var(--tom-line)",
									borderRadius: "6px",
								}}
							>
								<code className="tom-mono" style={{ fontSize: "12px", overflowWrap: "anywhere" }}>
									{snapshot.toolHealth.recommendedCommand}
								</code>
								<button
									type="button"
									className="tom-btn quiet small"
									onClick={() => {
										void handleCopyCommand();
									}}
								>
									{copied ? t("copied") : t("copyCommand")}
								</button>
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}
