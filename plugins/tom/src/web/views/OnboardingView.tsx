import { type JSX, useCallback, useEffect, useState } from "react";
import type { ObsidianImportSummary, ObsidianPreviewSummary, StudioSnapshot } from "../../../contract.ts";
import type { TomConfig, TomDomainModulesConfig } from "../../config/index.ts";
import type { InstrumentFamily } from "../../domain/index.ts";
import { createTomTranslator, type TomTranslator } from "../i18n.ts";
import { TomLogo } from "../theme/TomLogo.tsx";
import type { StudioActions } from "../types.ts";

interface OnboardingViewProps {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
}

interface PresetInstrument {
	readonly id: string;
	readonly name: string;
	readonly family: InstrumentFamily;
	readonly tuning: string;
	readonly description: string;
}

const PRESET_INSTRUMENTS: readonly PresetInstrument[] = [
	{
		id: "guitar-nylon",
		name: "Guitar (Violão)",
		family: "guitar",
		tuning: "E A D G B E",
		description: "Nylon Standard · alphaTab, p-i-m-a, fretboard & capo.",
	},
	{
		id: "piano-midi",
		name: "Piano / Keys",
		family: "piano",
		tuning: "A4 = 440 Hz",
		description: "61-key MIDI · Grand Staff, LH/RH & Wait Mode.",
	},
	{
		id: "vocals-main",
		name: "Vocals (Canto)",
		family: "vocal",
		tuning: "G2–E4",
		description: "Baritone / vocal range · stem mute, formant shift, pitchy.",
	},
	{
		id: "bass-4str",
		name: "Bass / Other",
		family: "bass",
		tuning: "E A D G",
		description: "4/5-string tab, bass clef, or custom instrument profile.",
	},
];

const MODULE_OPTIONS: readonly { readonly key: keyof TomDomainModulesConfig; readonly labelKey: string }[] = [
	{ key: "repertoire", labelKey: "repertoire" },
	{ key: "compositions", labelKey: "compositions" },
	{ key: "drills", labelKey: "drillsLab" },
	{ key: "earTraining", labelKey: "earLab" },
	{ key: "motifs", labelKey: "vocabularyLab" },
	{ key: "references", labelKey: "references" },
	{ key: "genres", labelKey: "genres" },
	{ key: "rhythm", labelKey: "rhythmLab" },
	{ key: "skills", labelKey: "skillsMap" },
	{ key: "mixReports", labelKey: "mixLab" },
];

interface HardwareStatus {
	readonly midiDevices: readonly string[];
	readonly micDevices: readonly string[];
	readonly checked: boolean;
}

async function probeBrowserHardware(): Promise<HardwareStatus> {
	const midiDevices: string[] = [];
	const micDevices: string[] = [];

	const nav = globalThis.navigator as unknown as {
		readonly requestMIDIAccess?: () => Promise<{ inputs: { values: () => Iterable<{ name?: string | null }> } }>;
		readonly mediaDevices?: {
			readonly enumerateDevices?: () => Promise<readonly MediaDeviceInfo[]>;
		};
	};

	if (typeof nav.requestMIDIAccess === "function") {
		try {
			const access = await nav.requestMIDIAccess();

			for (const input of access.inputs.values()) {
				if (typeof input.name === "string" && input.name.length > 0) {
					midiDevices.push(input.name);
				}
			}
		} catch {
			// MIDI access denied or unsupported in headless browser.
		}
	}

	if (nav.mediaDevices !== undefined && typeof nav.mediaDevices.enumerateDevices === "function") {
		try {
			const devices = await nav.mediaDevices.enumerateDevices();

			for (const device of devices) {
				if (device.kind === "audioinput") {
					micDevices.push(device.label.length > 0 ? device.label : "Audio Input");
				}
			}
		} catch {
			// Media enumeration blocked or unavailable.
		}
	}

	return { midiDevices, micDevices, checked: true };
}

export function OnboardingView({ snapshot, actions }: OnboardingViewProps): JSX.Element {
	const [step, setStep] = useState<number>(1);
	const [draftConfig, setDraftConfig] = useState<TomConfig>(snapshot.config);

	const [selectedInstruments, setSelectedInstruments] = useState<readonly string[]>(() => {
		if (snapshot.instruments.length > 0) {
			return snapshot.instruments.map((inst) => inst.id);
		}

		return ["guitar-nylon", "piano-midi", "vocals-main"];
	});

	const [dailyBudget, setDailyBudget] = useState<number>(30);
	const [hardware, setHardware] = useState<HardwareStatus>({ midiDevices: [], micDevices: [], checked: false });
	const [vaultDir, setVaultDir] = useState<string>("");
	const [vaultPreview, setVaultPreview] = useState<ObsidianPreviewSummary | null>(null);
	const [vaultImportResult, setVaultImportResult] = useState<ObsidianImportSummary | null>(null);
	const [busy, setBusy] = useState<boolean>(false);
	const [errorText, setErrorText] = useState<string | null>(null);

	const draftTranslator = createTomTranslator(draftConfig.i18n);
	const { t } = draftTranslator;

	const runHardwareScan = useCallback(async () => {
		const result = await probeBrowserHardware();
		setHardware(result);
	}, []);

	useEffect(() => {
		let cancelled = false;

		void probeBrowserHardware().then((result) => {
			if (!cancelled) {
				setHardware(result);
			}
		});

		return () => {
			cancelled = true;
		};
	}, []);

	const toggleInstrument = (id: string): void => {
		setSelectedInstruments((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
	};

	const toggleModule = (key: keyof TomDomainModulesConfig): void => {
		setDraftConfig((prev) => ({
			...prev,
			modules: {
				...prev.modules,
				[key]: !prev.modules[key],
			},
		}));
	};

	const handleScanVault = async (): Promise<void> => {
		if (vaultDir.trim().length === 0) {
			return;
		}

		setBusy(true);
		setErrorText(null);

		try {
			const preview = await actions.scanObsidian(vaultDir.trim());
			setVaultPreview(preview);
			setVaultImportResult(null);
		} catch (err) {
			setErrorText(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	const handleImportVault = async (): Promise<void> => {
		if (vaultDir.trim().length === 0) {
			return;
		}

		setBusy(true);
		setErrorText(null);

		try {
			const result = await actions.importObsidian(vaultDir.trim());
			setVaultImportResult(result);
		} catch (err) {
			setErrorText(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	const handleFinish = async (): Promise<void> => {
		setBusy(true);
		setErrorText(null);

		try {
			await actions.saveConfig(draftConfig);

			for (const preset of PRESET_INSTRUMENTS) {
				if (selectedInstruments.includes(preset.id)) {
					await actions.saveInstrument({
						id: preset.id,
						name: preset.name,
						family: preset.family,
						tuning: preset.tuning,
					});
				}
			}

			actions.navigate("home");
		} catch (err) {
			setErrorText(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	const steps = [
		{ num: 1, title: t("onboardingStepPaths") },
		{ num: 2, title: t("onboardingStepInstruments") },
		{ num: 3, title: t("onboardingStepPreferences") },
		{ num: 4, title: t("onboardingStepImport") },
	];

	return (
		<div className="tom-ob-wrap" data-tom-view="onboarding">
			<aside className="tom-ob-rail" data-name="Onboarding steps rail">
				<div style={{ display: "flex", flexDirection: "column", gap: "var(--tom-s4)" }}>
					<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
						<TomLogo variant="lockup" label={t("app")} />
						<span className="tom-tag">{t("onboardingStepOf", step, 4)}</span>
					</div>

					<div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
						{steps.map((item) => {
							let state: "active" | "done" | "todo" = "todo";

							if (item.num === step) {
								state = "active";
							} else if (item.num < step) {
								state = "done";
							}

							return (
								<button
									key={item.num}
									type="button"
									className="tom-ob-step"
									data-state={state}
									onClick={() => {
										setStep(item.num);
									}}
								>
									<span className="tom-ob-num">{item.num < step ? "✓" : String(item.num)}</span>
									<span>{item.title}</span>
								</button>
							);
						})}
					</div>

					<div className="tom-week" data-name="Three-tier storage summary">
						<strong>{t("settingsStoragePaths")}</strong>
						<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
							<span
								className="tom-mono tom-muted"
								style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
							>
								{draftConfig.storage.libraryDir}
							</span>
							<span className="tom-tag good">{t("syncGit")}</span>
						</div>
						<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
							<span
								className="tom-mono tom-muted"
								style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
							>
								{draftConfig.storage.recordingsDir}
							</span>
							<span className="tom-tag">{t("syncCloud")}</span>
						</div>
						<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
							<span
								className="tom-mono tom-muted"
								style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
							>
								{draftConfig.storage.cacheDir}
							</span>
							<span className="tom-tag">{t("syncLocal")}</span>
						</div>
					</div>
				</div>

				<div className="tom-week" data-name="Obsidian read-only note">
					<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
						<strong>{t("onboardingObsidianImport")}</strong>
						<span className="tom-tag">Read-only</span>
					</div>
					<span className="tom-muted">{t("onboardingObsidianReadOnlyHint")}</span>
				</div>
			</aside>

			<main
				className="tom-main"
				style={{ padding: "var(--tom-s5) var(--tom-s6)", justifyContent: "space-between", gap: "var(--tom-s4)" }}
				data-name="Onboarding active step"
			>
				<div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px" }}>
					<div>
						<h1 className="tom-display" style={{ fontSize: "22px", margin: "0 0 4px" }}>
							{t("onboardingTitle")}
						</h1>
						<p className="tom-muted" style={{ margin: 0, fontSize: "13px" }}>
							{t("onboardingSubtitle")}
						</p>
					</div>
					<span className="tom-status good">{t("humanAuthoredReadOnly")}</span>
				</div>

				{errorText !== null ? (
					<div className="tom-status bad" role="alert">
						{errorText}
					</div>
				) : null}

				<div style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: "var(--tom-s4)" }}>
					{step === 1 ? (
						<div className="tom-box" data-tom-onboarding-step="1">
							<div className="tom-box-head">
								<span>{t("onboardingStepPaths")}</span>
								<span className="tom-tag">~/…</span>
							</div>
							<div className="tom-box-body">
								<label style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
									<span style={{ display: "flex", justifyContent: "space-between", fontWeight: 500 }}>
										<span>{t("onboardingLibraryDir")}</span>
										<span className="tom-tag good">{t("syncGit")}</span>
									</span>
									<input
										className="tom-input tom-mono"
										value={draftConfig.storage.libraryDir}
										onChange={(event) => {
											setDraftConfig((prev) => ({
												...prev,
												storage: { ...prev.storage, libraryDir: event.target.value },
											}));
										}}
									/>
								</label>

								<label style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
									<span style={{ display: "flex", justifyContent: "space-between", fontWeight: 500 }}>
										<span>{t("onboardingRecordingsDir")}</span>
										<span className="tom-tag">{t("syncCloud")}</span>
									</span>
									<input
										className="tom-input tom-mono"
										value={draftConfig.storage.recordingsDir}
										onChange={(event) => {
											setDraftConfig((prev) => ({
												...prev,
												storage: { ...prev.storage, recordingsDir: event.target.value },
											}));
										}}
									/>
								</label>

								<label style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
									<span style={{ display: "flex", justifyContent: "space-between", fontWeight: 500 }}>
										<span>{t("onboardingCacheDir")}</span>
										<span className="tom-tag">{t("syncLocal")}</span>
									</span>
									<input
										className="tom-input tom-mono"
										value={draftConfig.storage.cacheDir}
										onChange={(event) => {
											setDraftConfig((prev) => ({
												...prev,
												storage: { ...prev.storage, cacheDir: event.target.value },
											}));
										}}
									/>
								</label>
							</div>
						</div>
					) : null}

					{step === 2 ? (
						<div className="tom-grid-2" data-tom-onboarding-step="2">
							<div className="tom-col">
								<div className="tom-box">
									<div className="tom-box-head">
										<span>{t("onboardingStepInstruments")}</span>
										<span className="tom-muted">{String(selectedInstruments.length)} selected</span>
									</div>
									<div className="tom-box-body">
										<div className="tom-grid-2">
											{PRESET_INSTRUMENTS.map((inst) => {
												const picked = selectedInstruments.includes(inst.id);

												return (
													<button
														key={inst.id}
														type="button"
														className="tom-draft"
														style={{
															textAlign: "left",
															cursor: "pointer",
															borderColor: picked ? "var(--tom-main)" : "var(--tom-line)",
															background: picked ? "var(--tom-main-soft)" : "var(--tom-canvas)",
														}}
														onClick={() => {
															toggleInstrument(inst.id);
														}}
													>
														<div style={{ display: "flex", justifyContent: "space-between", gap: "6px" }}>
															<strong>{inst.name}</strong>
															<span className={picked ? "tom-status good" : "tom-tag"}>
																{picked ? "Selected" : t("add")}
															</span>
														</div>
														<span className="tom-muted">{inst.description}</span>
													</button>
												);
											})}
										</div>
									</div>
								</div>

								<div className="tom-box">
									<div className="tom-box-head">
										<span>{t("onboardingHardwareCheck")}</span>
										<button
											type="button"
											className="tom-btn quiet small"
											onClick={() => {
												void runHardwareScan();
											}}
										>
											{t("rescanHardware")}
										</button>
									</div>
									<div className="tom-row">
										<span>
											<strong>Web MIDI</strong>
											{hardware.midiDevices[0] !== undefined ? ` · ${hardware.midiDevices[0]}` : ""}
										</span>
										<span className={hardware.midiDevices.length > 0 ? "tom-status good" : "tom-tag"}>
											{hardware.midiDevices.length > 0
												? t("onboardingMidiReady")
												: t("onboardingMidiNotFound")}
										</span>
									</div>
									<div className="tom-row">
										<span>
											<strong>Microphone</strong>
											{hardware.micDevices[0] !== undefined ? ` · ${hardware.micDevices[0]}` : ""}
										</span>
										<span className={hardware.micDevices.length > 0 ? "tom-status good" : "tom-tag"}>
											{hardware.micDevices.length > 0 ? t("onboardingMicReady") : t("onboardingMicNotFound")}
										</span>
									</div>
								</div>
							</div>

							<div className="tom-box">
								<div className="tom-box-head">
									<span>{t("onboardingOptInDomains")}</span>
								</div>
								<div>
									{MODULE_OPTIONS.map((mod) => (
										<div key={mod.key} className="tom-row">
											<span>{t(mod.labelKey)}</span>
											<input
												type="checkbox"
												className="tom-switch"
												aria-label={t(mod.labelKey)}
												checked={draftConfig.modules[mod.key]}
												onChange={() => {
													toggleModule(mod.key);
												}}
											/>
										</div>
									))}
								</div>
							</div>
						</div>
					) : null}

					{step === 3 ? (
						<div className="tom-box" data-tom-onboarding-step="3">
							<div className="tom-box-head">
								<span>{t("onboardingStepPreferences")}</span>
								<span className="tom-tag">messages.ts</span>
							</div>
							<div className="tom-row">
								<span>
									<strong>{t("dailyBudget")}</strong>
								</span>
								<div className="tom-segment">
									{[15, 30, 45, 60].map((minutes) => (
										<button
											key={minutes}
											type="button"
											aria-pressed={dailyBudget === minutes}
											onClick={() => {
												setDailyBudget(minutes);
											}}
										>
											{t("dailyBudgetMinutes", minutes)}
										</button>
									))}
								</div>
							</div>
							<div className="tom-row">
								<span>
									<strong>{t("settingsLanguage")}</strong>
								</span>
								<div className="tom-segment">
									<button
										type="button"
										aria-pressed={draftConfig.i18n.locale === "en"}
										onClick={() => {
											setDraftConfig((prev) => ({
												...prev,
												i18n: { ...prev.i18n, locale: "en" },
											}));
										}}
									>
										English
									</button>
									<button
										type="button"
										aria-pressed={draftConfig.i18n.locale === "pt-BR"}
										onClick={() => {
											setDraftConfig((prev) => ({
												...prev,
												i18n: { ...prev.i18n, locale: "pt-BR" },
											}));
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
								<div className="tom-segment">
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
											aria-pressed={draftConfig.i18n.noteConvention === opt.value}
											onClick={() => {
												setDraftConfig((prev) => ({
													...prev,
													i18n: { ...prev.i18n, noteConvention: opt.value },
												}));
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
									<div className="tom-muted tom-mono">
										{draftTranslator.chord("Cmaj7")} · {draftTranslator.chord("Cm7(b5)")} ·{" "}
										{draftTranslator.chord("Cdim7")}
									</div>
								</div>
								<div className="tom-segment">
									{(
										[
											{ value: "international", label: "Cmaj7 · Cm7(b5)" },
											{ value: "brazilian", label: "C7M · Cø · C°" },
										] as const
									).map((opt) => (
										<button
											key={opt.value}
											type="button"
											aria-pressed={draftConfig.i18n.chordConvention === opt.value}
											onClick={() => {
												setDraftConfig((prev) => ({
													...prev,
													i18n: { ...prev.i18n, chordConvention: opt.value },
												}));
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
									<div className="tom-muted">{draftTranslator.term("secondary-dominant")}</div>
								</div>
								<input
									type="checkbox"
									className="tom-switch"
									aria-label={t("settingsBilingualMode")}
									checked={draftConfig.i18n.bilingualMode.enabled}
									onChange={(event) => {
										const enabled = event.target.checked;

										setDraftConfig((prev) => ({
											...prev,
											i18n: {
												...prev.i18n,
												bilingualMode: enabled
													? {
															enabled: true,
															secondaryLocale: prev.i18n.locale === "pt-BR" ? "en" : "pt-BR",
														}
													: { enabled: false },
											},
										}));
									}}
								/>
							</div>
						</div>
					) : null}

					{step === 4 ? (
						<div className="tom-grid-2" data-tom-onboarding-step="4">
							<div className="tom-box">
								<div className="tom-box-head">
									<span>{t("onboardingObsidianImport")}</span>
									<span className="tom-tag">Read-only</span>
								</div>
								<div className="tom-box-body">
									<p className="tom-muted" style={{ margin: 0 }}>
										{t("onboardingObsidianReadOnlyHint")}
									</p>
									<input
										className="tom-input tom-mono"
										placeholder={t("vaultPathPlaceholder")}
										value={vaultDir}
										onChange={(event) => {
											setVaultDir(event.target.value);
										}}
									/>
									<div className="tom-tools">
										<button
											type="button"
											className="tom-btn small"
											disabled={busy || vaultDir.trim().length === 0}
											onClick={() => {
												void handleScanVault();
											}}
										>
											{t("scanVaultReadOnly")}
										</button>
										{vaultPreview !== null ? (
											<button
												type="button"
												className="tom-btn main small"
												disabled={busy}
												onClick={() => {
													void handleImportVault();
												}}
											>
												{t("importVaultNow")}
											</button>
										) : null}
									</div>

									{vaultPreview !== null ? (
										<div className="tom-draft" data-tom-obsidian-preview="true">
											<strong>
												{String(vaultPreview.counts.songs)} songs ·{" "}
												{String(vaultPreview.counts.compositions)} compositions ·{" "}
												{String(vaultPreview.counts.chordGridBlocks)} chordgrid blocks
											</strong>
											<span className="tom-muted">
												Genres:{" "}
												{vaultPreview.genreNames.length > 0 ? vaultPreview.genreNames.join(", ") : "—"}
											</span>
										</div>
									) : null}

									{vaultImportResult !== null ? (
										<div className="tom-status good" data-tom-obsidian-imported="true">
											Imported {String(vaultImportResult.createdTotal)} new,{" "}
											{String(vaultImportResult.updatedTotal)} updated
										</div>
									) : null}
								</div>
							</div>

							<div className="tom-box">
								<div className="tom-box-head">
									<span>{t("onboardingUvCheck")}</span>
									<span className="tom-tag">
										{String(snapshot.toolHealth.readyCount)}/{String(snapshot.toolHealth.totalCount)}
									</span>
								</div>
								<div>
									{snapshot.toolHealth.items.map((item) => (
										<div key={item.id} className="tom-row">
											<span>
												<strong>{item.name}</strong> <span className="tom-muted">{item.detail}</span>
											</span>
											<span className={item.status === "ready" ? "tom-status good" : "tom-tag"}>
												{item.status === "ready" ? t("toolStatusReady") : t("toolStatusOptional")}
											</span>
										</div>
									))}
								</div>
							</div>
						</div>
					) : null}
				</div>

				<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: "8px" }}>
					<button
						type="button"
						className="tom-btn quiet"
						disabled={step === 1 || busy}
						onClick={() => {
							setStep((prev) => Math.max(1, prev - 1));
						}}
					>
						{t("back")}
					</button>

					<div className="tom-tools">
						<button
							type="button"
							className="tom-btn"
							disabled={busy}
							onClick={() => {
								void handleFinish();
							}}
						>
							{t("onboardingSkip")}
						</button>

						{step < 4 ? (
							<button
								type="button"
								className="tom-btn main"
								disabled={busy}
								onClick={() => {
									setStep((prev) => Math.min(4, prev + 1));
								}}
							>
								{t("next")}
							</button>
						) : (
							<button
								type="button"
								className="tom-btn main"
								disabled={busy}
								onClick={() => {
									void handleFinish();
								}}
							>
								{t("onboardingFinish")}
							</button>
						)}
					</div>
				</div>
			</main>
		</div>
	);
}
