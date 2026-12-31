import type { JSX, MouseEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RhythmPattern, RhythmSubdivision } from "../../domain/index.ts";
import {
	computeTimingStats,
	createDefaultMetronomeConfig,
	cycleGridCell,
	DEFAULT_POCKET_WINDOW_MS,
	describeStepPosition,
	describeTimingZone,
	detectAudioOnset,
	formatTimingOffset,
	fromRhythmPattern,
	type GridCellState,
	getActiveStepTargets,
	getCycleDurationMs,
	getTotalSteps,
	type MetronomeMode,
	type OffBeatTarget,
	POLYRHYTHM_RATIOS,
	type PolyrhythmRatio,
	parseMidiNoteOn,
	type RhythmGrid,
	resizeGridSubdivision,
	SmartMetronomePlayer,
	shortTimingZoneLabel,
	type TakeOffsetPoint,
	type TimingInputSource,
	type TimingStats,
	TimingTracker,
	type TimingZone,
	toRhythmPattern,
	updateGridCell,
} from "../../rhythm/index.ts";
import "./rhythm-lab.css";

type Translate = (key: string, fallback: string, ...args: readonly unknown[]) => string;

interface LibraryPattern {
	readonly studyId: string;
	readonly revision: string;
	readonly title: string;
	readonly topicId?: string;
	readonly pattern: RhythmPattern;
}

export interface RhythmLabViewProps {
	readonly libraryPatterns: readonly LibraryPattern[];
	readonly initialStudyId?: string;
	readonly onOpenTopic?: (topicId: string) => void;
	readonly onAskTom?: () => void;
	readonly onSavePattern?: (studyId: string, revision: string, pattern: RhythmPattern) => Promise<void>;
	readonly onLogTake?: (
		studyId: string,
		revision: string,
		take: {
			readonly bpm: number;
			readonly meanOffsetMs: number;
			readonly pocketPercent: number;
			readonly hits: number;
			readonly durationMin: number;
		},
	) => Promise<void>;
	readonly translator?: { readonly t: (key: string, ...args: readonly unknown[]) => string };
	readonly initialMode?: MetronomeMode;
	readonly nowMs?: () => number;
}

function translate(
	props: Pick<RhythmLabViewProps, "translator">,
	key: string,
	fallback: string,
	...args: readonly unknown[]
): string {
	const translated = props.translator?.t(key, ...args);

	return translated === undefined || translated === key ? fallback : translated;
}

export function RhythmLabView(props: RhythmLabViewProps): JSX.Element {
	const [studyId, setStudyId] = useState(props.initialStudyId ?? "");
	const selected = props.libraryPatterns.find((item) => item.studyId === studyId);
	const { translator } = props;

	const t = useCallback(
		(key: string, fallback: string, ...args: readonly unknown[]): string =>
			translate({ translator }, key, fallback, ...args),
		[translator],
	);

	return (
		<div className="tom-rl-wrap" data-tom-view="rhythm-lab" data-tom-rhythm-lab="true">
			<div className="tom-rl-toolbar" data-tom-library-source="true">
				<div className="tom-rl-toolbar-group">
					<label htmlFor="tom-rl-pattern-select">{t("rhythmLabLibraryPattern", "Library pattern")}</label>
					<select
						id="tom-rl-pattern-select"
						className="tom-rl-select"
						data-tom-pattern-select="true"
						value={selected?.studyId ?? ""}
						onChange={(event) => {
							setStudyId(event.target.value);
						}}
					>
						<option value="">{t("rhythmLabPickPattern", "Pick from library")}</option>
						{props.libraryPatterns.map((item) => (
							<option key={item.studyId} value={item.studyId}>
								{item.title} · {t("rhythmLabRevision", `revision ${item.revision}`, item.revision)}
							</option>
						))}
					</select>
				</div>
				{selected !== undefined ? (
					<div className="tom-rl-toolbar-group">
						<span className="tom-muted tom-mono" data-tom-source-path="true">
							studies/{selected.studyId}/{selected.revision}/rhythm-pattern.json
						</span>
						{selected.topicId !== undefined && props.onOpenTopic !== undefined ? (
							<button
								type="button"
								className="tom-btn quiet small"
								data-tom-open-topic="true"
								onClick={() => selected.topicId !== undefined && props.onOpenTopic?.(selected.topicId)}
							>
								{t("rhythmLabOpenTopic", "Open topic")}
							</button>
						) : null}
					</div>
				) : null}
			</div>
			{selected === undefined ? (
				<div className="tom-box tom-rl-empty" data-tom-rhythm-empty="true">
					<h1>{t("rhythmLabTitle", "Rhythm Lab")}</h1>
					<p>{t("rhythmLabEmpty", "Choose an accepted pattern from your library to start practicing.")}</p>
					<button
						type="button"
						className="tom-btn main"
						data-tom-ask-pattern="true"
						disabled={props.onAskTom === undefined}
						onClick={props.onAskTom}
					>
						{t("rhythmLabAskPattern", "Ask Tom for a pattern")}
					</button>
				</div>
			) : (
				<RhythmPractice key={`${selected.studyId}:${selected.revision}`} {...props} source={selected} />
			)}
		</div>
	);
}

const GAP_PRESETS = [
	{ label: "3+1", play: 3, mute: 1 },
	{ label: "2+2", play: 2, mute: 2 },
	{ label: "1+1", play: 1, mute: 1 },
] as const;

const OFFBEAT_OPTIONS: readonly { readonly value: OffBeatTarget; readonly label: string }[] = [
	{ value: "2-and-4", label: "2 & 4" },
	{ value: "sixteenth-e", label: "16th e" },
	{ value: "sixteenth-a", label: "16th a" },
];

function clampBpm(bpm: number): number {
	return Math.max(40, Math.min(240, Math.round(bpm)));
}

function zoneStatusClass(zone: TimingZone): "good" | "warn" | "bad" {
	switch (zone) {
		case "pocket":
			return "good";
		case "slight-rush":
		case "slight-drag":
			return "warn";
		case "rush":
		case "drag":
			return "bad";
	}
}

function dotColorVar(zone: TimingZone): string {
	switch (zone) {
		case "pocket":
			return "var(--tom-good)";
		case "slight-rush":
			return "var(--tom-chart-2)";
		case "slight-drag":
			return "var(--tom-warn)";
		case "rush":
		case "drag":
			return "var(--tom-bad)";
	}
}

function dotPercentPosition(deltaMs: number): number {
	const clamped = Math.max(-50, Math.min(50, deltaMs));

	return 50 + (clamped / 50) * 46;
}

function zoneTextColor(zoneClass: "good" | "warn" | "bad"): string {
	switch (zoneClass) {
		case "good":
			return "var(--tom-good-text)";
		case "warn":
			return "var(--tom-warn-text)";
		case "bad":
			return "var(--tom-bad-text)";
	}
}

function resolveActiveZone(stats: TimingStats): TimingZone {
	if (stats.lastHit !== null) {
		return stats.lastHit.zone;
	}

	if (Math.abs(stats.meanOffsetMs) <= DEFAULT_POCKET_WINDOW_MS) {
		return "pocket";
	}

	return stats.meanOffsetMs < 0 ? "slight-rush" : "slight-drag";
}

function inputSourceLabel(src: TimingInputSource, t: Translate): string {
	switch (src) {
		case "keyboard":
			return t("rhythmLabKeyboard", "Keyboard");
		case "midi":
			return t("rhythmLabMidi", "MIDI");
		case "mic":
			return t("rhythmLabMic", "Mic");
	}
}

function cellStateClass(state: GridCellState, isBassLane: boolean): string {
	switch (state) {
		case "rest":
			return "";
		case "ghost":
			return "ghost";
		case "accent":
			return isBassLane ? "bass-accent" : "chord-accent";
		case "hit":
			return isBassLane ? "bass-hit" : "chord-hit";
	}
}

function cellDisplayLabel(state: GridCellState, hitLabel: string): string {
	if (state === "rest") {
		return "";
	}

	return state === "ghost" ? "x" : hitLabel;
}

function buildCoachingTip(stats: TimingStats, grooveName: string, mode: MetronomeMode, t: Translate): string {
	if (stats.hitCount === 0) {
		return t(
			"rhythmLabCoachStart",
			`Press Start take or tap Space along with ${grooveName}. Switch to Gap-click (3+1) once the pattern feels settled to test your inner pulse.`,
			grooveName,
		);
	}

	if (Math.abs(stats.meanOffsetMs) <= DEFAULT_POCKET_WINDOW_MS && stats.pocketPercent >= 70) {
		return `Solid pocket (${String(stats.pocketPercent)}% inside ±${String(DEFAULT_POCKET_WINDOW_MS)} ms, mean ${stats.hitCount > 0 ? formatTimingOffset(stats.meanOffsetMs) : "…"}). Try ${mode === "gap-click" ? "increasing the silent gap to 2+2" : "enabling Gap-click 3+1"} to lock in your internal pulse.`;
	}

	if (stats.meanOffsetMs < -DEFAULT_POCKET_WINDOW_MS) {
		return `You are rushing by ${stats.hitCount > 0 ? formatTimingOffset(stats.meanOffsetMs) : "…"} on average. Relax your breathing, listen for the backbeat click, and let the thumb settle right on the center of each beat.`;
	}

	if (stats.meanOffsetMs > DEFAULT_POCKET_WINDOW_MS) {
		return `You are dragging by ${stats.hitCount > 0 ? formatTimingOffset(stats.meanOffsetMs) : "…"} on average. Try isolating the bass lane first with Gap-click, then layer the syncopated hits back in.`;
	}

	return `Mean offset is ${stats.hitCount > 0 ? formatTimingOffset(stats.meanOffsetMs) : "…"} with ±${String(stats.stdDevMs)} ms spread. Focus on even subdivision spacing before raising the tempo.`;
}

function OffsetCurveChart(props: { readonly points: readonly TakeOffsetPoint[]; readonly t: Translate }): JSX.Element {
	const { t } = props;
	const width = 320;
	const height = 112;
	const padLeft = 34;
	const padRight = 10;
	const padTop = 10;
	const padBottom = 22;
	const innerW = width - padLeft - padRight;
	const innerH = height - padTop - padBottom;

	const maxVal = Math.max(20, ...props.points.map((point) => Math.ceil(point.meanAbsOffsetMs / 5) * 5));
	const yTicks = [0, Math.round(maxVal / 3), Math.round((maxVal * 2) / 3), maxVal];

	const coords = props.points.map((point, idx) => {
		const denom = Math.max(1, props.points.length - 1);
		const x = padLeft + (props.points.length === 1 ? innerW / 2 : (idx / denom) * innerW);
		const y = padTop + innerH - (Math.min(maxVal, point.meanAbsOffsetMs) / maxVal) * innerH;

		return { x, y, point };
	});

	const polylinePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");

	return (
		<svg
			viewBox={`0 0 ${String(width)} ${String(height)}`}
			width="100%"
			height={height}
			role="img"
			aria-label={t("rhythmLabCurveLabel", "Mean absolute timing offset over 12 takes in milliseconds")}
			data-tom-offset-curve="true"
		>
			{yTicks.map((tick) => {
				const y = padTop + innerH - (tick / maxVal) * innerH;

				return (
					<g key={tick}>
						<line x1={padLeft} y1={y} x2={width - padRight} y2={y} stroke="var(--tom-line)" strokeWidth="1" />
						<text
							x={padLeft - 6}
							y={y + 3}
							textAnchor="end"
							fill="var(--tom-ink-3)"
							fontSize="10"
							fontFamily="var(--tom-font-mono)"
						>
							{String(tick)}ms
						</text>
					</g>
				);
			})}

			{coords.length === 0 ? (
				<text
					x={padLeft + innerW / 2}
					y={padTop + innerH / 2 + 4}
					textAnchor="middle"
					fill="var(--tom-ink-3)"
					fontSize="11"
					fontFamily="var(--tom-font)"
					data-tom-curve-empty="true"
				>
					{t("rhythmLabNoTakes", "No takes recorded yet. Tap or play to track your timing.")}
				</text>
			) : null}

			{coords.length > 1 ? (
				<polyline
					data-tom-curve-line="true"
					fill="none"
					stroke="var(--tom-main)"
					strokeWidth="2.2"
					strokeLinecap="round"
					strokeLinejoin="round"
					points={polylinePoints}
				/>
			) : null}

			{coords.map((coord, idx) => (
				<g key={coord.point.takeNumber}>
					<circle
						data-tom-curve-point={String(idx + 1)}
						data-tom-curve-ms={String(coord.point.meanAbsOffsetMs)}
						cx={coord.x}
						cy={coord.y}
						r={idx === coords.length - 1 ? 3.8 : 2.8}
						fill={idx === coords.length - 1 ? "var(--tom-main)" : "var(--tom-surface)"}
						stroke="var(--tom-main)"
						strokeWidth="1.8"
					/>
					{idx === 0 || idx === coords.length - 1 || idx % 3 === 0 ? (
						<text
							x={coord.x}
							y={height - 5}
							textAnchor="middle"
							fill="var(--tom-ink-3)"
							fontSize="10"
							fontFamily="var(--tom-font-mono)"
						>
							{String(coord.point.takeNumber)}
						</text>
					) : null}
				</g>
			))}
		</svg>
	);
}

function RhythmPractice(props: RhythmLabViewProps & { readonly source: LibraryPattern }): JSX.Element {
	const initialGroove = fromRhythmPattern(props.source.pattern);
	const initialTakes: readonly TakeOffsetPoint[] = [];
	const { translator } = props;

	const t = useCallback(
		(key: string, fallback: string, ...args: readonly unknown[]): string =>
			translate({ translator }, key, fallback, ...args),
		[translator],
	);

	const [dirty, setDirty] = useState(false);
	const [saving, setSaving] = useState(false);
	const [saveError, setSaveError] = useState("");
	const [calibration, setCalibration] = useState({ midi: 0, mic: 0 });
	const { nowMs: customNowMs } = props;
	const getNowMs = useCallback(() => (customNowMs !== undefined ? customNowMs() : performance.now()), [customNowMs]);
	const [grid, setGrid] = useState<RhythmGrid>(initialGroove);
	const [bpm, setBpm] = useState<number>(initialGroove.defaultBpm);
	const [mode, setMode] = useState<MetronomeMode>(props.initialMode ?? "standard");
	const [gapPlayBars, setGapPlayBars] = useState<number>(3);
	const [gapMuteBars, setGapMuteBars] = useState<number>(1);
	const [offBeatTarget, setOffBeatTarget] = useState<OffBeatTarget>("2-and-4");
	const [polyrhythmRatio, setPolyrhythmRatio] = useState<PolyrhythmRatio>("3:2");
	const [inputSource, setInputSource] = useState<TimingInputSource>("keyboard");
	const [inputStatus, setInputStatus] = useState<string>(() => t("rhythmLabKeyboardReady", "Space / Enter ready"));
	const [playing, setPlaying] = useState<boolean>(false);
	const [playheadStep, setPlayheadStep] = useState<number>(0);
	const [silentBar, setSilentBar] = useState<boolean>(false);

	const trackerRef = useRef<TimingTracker>(new TimingTracker(initialTakes));
	const [stats, setStats] = useState<TimingStats>(() => computeTimingStats([], initialTakes));
	const startTimeRef = useRef<number | null>(null);
	const playerRef = useRef<SmartMetronomePlayer | null>(null);

	const totalSteps = getTotalSteps(grid.meter, grid.subdivision, grid.bars);
	const cycleDurationMs = getCycleDurationMs(grid, bpm);

	const stepPositions = useMemo(
		() => Array.from({ length: totalSteps }, (_, idx) => describeStepPosition(idx, grid.meter, grid.subdivision)),
		[totalSteps, grid.meter, grid.subdivision],
	);

	const targets = useMemo(() => getActiveStepTargets(grid, bpm), [grid, bpm]);

	const metronomeConfig = useMemo(
		() =>
			createDefaultMetronomeConfig({
				bpm,
				meter: grid.meter,
				mode,
				gapPlayBars,
				gapMuteBars,
				offBeatTarget,
				polyrhythmRatio,
			}),
		[bpm, grid.meter, mode, gapPlayBars, gapMuteBars, offBeatTarget, polyrhythmRatio],
	);

	useEffect(() => {
		if (playerRef.current !== null) {
			playerRef.current.update({
				config: metronomeConfig,
				subdivision: grid.subdivision,
				gridBars: grid.bars,
			});
		}
	}, [metronomeConfig, grid.subdivision, grid.bars]);

	useEffect(() => {
		return () => {
			playerRef.current?.dispose();
			playerRef.current = null;
		};
	}, []);

	const handleRecordOnset = useCallback(
		(source: TimingInputSource, explicitNowMs?: number) => {
			const now = explicitNowMs ?? getNowMs();

			startTimeRef.current ??= now;

			const elapsedMs = now - startTimeRef.current + (source === "keyboard" ? 0 : calibration[source]);

			const hit = trackerRef.current.recordOnset(elapsedMs, targets, source, {
				cycleDurationMs,
				pocketWindowMs: DEFAULT_POCKET_WINDOW_MS,
			});

			if (hit !== null) {
				setStats(trackerRef.current.getStats());
			}
		},
		[calibration, cycleDurationMs, getNowMs, targets],
	);

	const [takeNote, setTakeNote] = useState<string>();

	const logTake = (take: TakeOffsetPoint | null): void => {
		const started = startTimeRef.current;

		if (take === null || started === null || props.onLogTake === undefined) {
			return;
		}

		props
			.onLogTake(props.source.studyId, props.source.revision, {
				bpm,
				meanOffsetMs: take.meanSignedOffsetMs,
				pocketPercent: take.pocketPercent,
				hits: take.hitCount,
				durationMin: Math.max(0.1, (getNowMs() - started) / 60_000),
			})
			.then(
				() => {
					setTakeNote(t("rhythmLabTakeLogged", "Take logged to your practice log."));
				},
				(error: unknown) => {
					setTakeNote(error instanceof Error ? error.message : String(error));
				},
			);
	};

	const handleTogglePlay = () => {
		if (playing) {
			playerRef.current?.stop();
			setPlaying(false);
			setSilentBar(false);

			if (trackerRef.current.getStats().hitCount > 0) {
				logTake(trackerRef.current.commitTake());
				setStats(trackerRef.current.getStats());
			}

			return;
		}

		if (playerRef.current === null) {
			playerRef.current = new SmartMetronomePlayer({
				config: metronomeConfig,
				subdivision: grid.subdivision,
				gridBars: grid.bars,
				onTick: (info) => {
					setPlayheadStep(info.stepIndex);
					setSilentBar(info.silentBar);
				},
			});
		} else {
			playerRef.current.update({
				config: metronomeConfig,
				subdivision: grid.subdivision,
				gridBars: grid.bars,
			});
		}

		trackerRef.current.resetCurrentTake();
		setStats(trackerRef.current.getStats());
		startTimeRef.current = playerRef.current.start();
		setPlaying(true);
	};

	const handleFinishTake = (): void => {
		const committed = trackerRef.current.commitTake();

		if (committed !== null) {
			logTake(committed);
			trackerRef.current.resetCurrentTake();
			setStats(trackerRef.current.getStats());
		}
	};

	const handleResetTiming = useCallback(() => {
		trackerRef.current.resetCurrentTake();
		startTimeRef.current = playing ? getNowMs() : null;
		setStats(trackerRef.current.getStats());
	}, [getNowMs, playing]);

	const handleSubdivisionChange = (nextSub: RhythmSubdivision) => {
		setDirty(true);
		setGrid((prev) => resizeGridSubdivision(prev, nextSub));
		setPlayheadStep(0);
	};

	const handleCellClick = (laneId: string, stepIndex: number, event: MouseEvent<HTMLButtonElement>) => {
		setDirty(true);

		setGrid((prev) => {
			const lane = prev.lanes.find((item) => item.id === laneId);
			const current = lane?.steps[stepIndex];

			if (current === undefined) {
				return prev;
			}

			if (event.shiftKey) {
				const next: GridCellState = current === "accent" ? "rest" : "accent";

				return updateGridCell(prev, laneId, stepIndex, next);
			}

			if (event.altKey) {
				const next: GridCellState = current === "ghost" ? "rest" : "ghost";

				return updateGridCell(prev, laneId, stepIndex, next);
			}

			return cycleGridCell(prev, laneId, stepIndex);
		});
	};

	// Keyboard Space / Enter tap listener
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent): void => {
			const tagName = event.target instanceof HTMLElement ? event.target.tagName.toUpperCase() : "";

			if (tagName === "INPUT" || tagName === "SELECT" || tagName === "TEXTAREA") {
				return;
			}

			if (event.code === "Space" || event.key === " ") {
				event.preventDefault();
				handleRecordOnset("keyboard");
			} else if (event.code === "Enter" && tagName !== "BUTTON") {
				event.preventDefault();
				handleRecordOnset("keyboard");
			}
		};

		globalThis.addEventListener("keydown", onKeyDown);

		return () => {
			globalThis.removeEventListener("keydown", onKeyDown);
		};
	}, [handleRecordOnset]);

	// Optional Web MIDI input listener
	useEffect(() => {
		if (inputSource !== "midi") {
			return undefined;
		}

		let cancelled = false;

		if (typeof navigator.requestMIDIAccess !== "function") {
			return undefined;
		}

		let attachedInputs: MIDIInput[] = [];

		void navigator
			.requestMIDIAccess()
			.then((access) => {
				if (cancelled) {
					return;
				}

				attachedInputs = [...access.inputs.values()];

				for (const input of attachedInputs) {
					input.onmidimessage = (msg) => {
						if (msg.data !== null && parseMidiNoteOn(msg.data) !== null) {
							handleRecordOnset("midi");
						}
					};
				}

				setInputStatus(
					attachedInputs.length > 0
						? t(
								"rhythmLabMidiConnected",
								`MIDI connected (${String(attachedInputs.length)})`,
								attachedInputs.length,
							)
						: t("rhythmLabNoMidi", "No MIDI device · Space works"),
				);
			})
			.catch(() => {
				if (!cancelled) {
					setInputStatus(t("rhythmLabMidiDenied", "MIDI denied · Space works"));
				}
			});

		return () => {
			cancelled = true;

			for (const input of attachedInputs) {
				input.onmidimessage = null;
			}
		};
	}, [inputSource, handleRecordOnset, t]);

	// Optional Microphone RMS/flux onset listener
	useEffect(() => {
		if (inputSource !== "mic") {
			return undefined;
		}

		let cancelled = false;

		const mediaDevices = Reflect.get(navigator, "mediaDevices") as MediaDevices | undefined;

		if (mediaDevices === undefined || typeof AudioContext === "undefined") {
			return undefined;
		}

		let stream: MediaStream | null = null;
		let ctx: AudioContext | null = null;
		let rafId = 0;

		void mediaDevices
			.getUserMedia({ audio: true })
			.then((mediaStream) => {
				if (cancelled) {
					for (const track of mediaStream.getTracks()) {
						track.stop();
					}

					return;
				}

				stream = mediaStream;
				ctx = new AudioContext();
				const source = ctx.createMediaStreamSource(mediaStream);
				const analyser = ctx.createAnalyser();
				analyser.fftSize = 1024;
				source.connect(analyser);

				const buf = new Float32Array(analyser.fftSize);
				let prevRms = 0;
				let lastOnsetMs = 0;

				setInputStatus(t("rhythmLabMicListening", "Mic onset listening"));

				const tick = (): void => {
					if (cancelled) {
						return;
					}

					analyser.getFloatTimeDomainData(buf);
					const result = detectAudioOnset(buf, prevRms);
					prevRms = result.rms;

					const now = getNowMs();

					if (result.detected && now - lastOnsetMs > 90) {
						lastOnsetMs = now;
						handleRecordOnset("mic", now);
					}

					rafId = globalThis.requestAnimationFrame(tick);
				};

				rafId = globalThis.requestAnimationFrame(tick);
			})
			.catch(() => {
				if (!cancelled) {
					setInputStatus(t("rhythmLabMicDenied", "Mic permission denied · Space works"));
				}
			});

		return () => {
			cancelled = true;
			globalThis.cancelAnimationFrame(rafId);

			if (stream !== null) {
				for (const track of stream.getTracks()) {
					track.stop();
				}
			}

			if (ctx !== null) {
				void ctx.close();
			}
		};
	}, [getNowMs, handleRecordOnset, inputSource, t]);

	const activeZone = resolveActiveZone(stats);

	const liveCurvePoints = useMemo(() => {
		if (stats.hitCount === 0) {
			return stats.takeCurve;
		}

		const lastNum = stats.takeCurve[stats.takeCurve.length - 1]?.takeNumber ?? 0;

		const absSum = stats.recentHits.reduce((acc, hit) => acc + Math.abs(hit.deltaMs), 0);

		const livePoint: TakeOffsetPoint = {
			takeNumber: lastNum + 1,
			meanAbsOffsetMs: Math.round((absSum / Math.max(1, stats.recentHits.length)) * 10) / 10,
			meanSignedOffsetMs: stats.meanOffsetMs,
			pocketPercent: stats.pocketPercent,
			hitCount: stats.hitCount,
		};

		return [...stats.takeCurve.slice(-11), livePoint];
	}, [stats]);

	const playheadPos = stepPositions[playheadStep] ?? stepPositions[0];
	const laneGridTemplate = `118px repeat(${String(totalSteps)}, minmax(18px, 1fr))`;

	const handleSavePattern = async (): Promise<void> => {
		if (props.onSavePattern === undefined) {
			return;
		}

		setSaving(true);
		setSaveError("");
		try {
			await props.onSavePattern(
				props.source.studyId,
				props.source.revision,
				toRhythmPattern(grid, { createdAt: props.source.pattern.createdAt, updatedAt: new Date().toISOString() }),
			);

			setDirty(false);
		} catch (error) {
			setSaveError(error instanceof Error ? error.message : String(error));
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className="tom-rl-wrap">
			<div className="tom-rl-toolbar">
				<div className="tom-rl-toolbar-group">
					<div className="tom-segment">
						{(["keyboard", "midi", "mic"] as const).map((src) => (
							<button
								key={src}
								type="button"
								data-tom-input-source={src}
								aria-pressed={inputSource === src}
								onClick={() => {
									setInputSource(src);

									if (src === "keyboard") {
										setInputStatus(t("rhythmLabKeyboardReady", "Space / Enter ready"));
									} else if (src === "midi") {
										const hasMidi = typeof Reflect.get(navigator, "requestMIDIAccess") === "function";

										setInputStatus(
											hasMidi
												? t("rhythmLabMidiConnecting", "Connecting MIDI...")
												: t("rhythmLabMidiUnavailable", "Web MIDI unavailable · Space works"),
										);
									} else {
										const hasMic = typeof AudioContext !== "undefined" && "mediaDevices" in navigator;

										setInputStatus(
											hasMic
												? t("rhythmLabMicConnecting", "Connecting mic...")
												: t("rhythmLabMicUnavailable", "Mic unavailable · Space works"),
										);
									}
								}}
							>
								{inputSourceLabel(src, t)}
							</button>
						))}
					</div>
					<span className="tom-tag" data-tom-input-status="true">
						{inputStatus}
					</span>
					{inputSource !== "keyboard" ? (
						<label className="tom-rl-calibration">
							{t("rhythmLabCalibration", "Calibration offset (ms)")}
							<input
								type="number"
								min={-500}
								max={500}
								step={1}
								value={calibration[inputSource]}
								data-tom-calibration="true"
								onChange={(event) => {
									const offset = event.target.valueAsNumber;
									if (Number.isFinite(offset)) {
										setCalibration((prev) => ({
											...prev,
											[inputSource]: Math.max(-500, Math.min(500, offset)),
										}));
									}
								}}
							/>
						</label>
					) : null}
				</div>

				<div className="tom-rl-toolbar-group">
					<button
						type="button"
						className="tom-btn main small"
						data-tom-play-toggle="true"
						aria-pressed={playing}
						onClick={handleTogglePlay}
					>
						{playing
							? t("rhythmLabStop", `Stop take · ${String(bpm)} BPM`, bpm)
							: t("rhythmLabStart", `Start take · ${String(bpm)} BPM`, bpm)}
					</button>
				</div>
			</div>

			<div className="tom-rl-body">
				<div className="tom-rl-col">
					<div className="tom-rl-head">
						<div>
							<h1>{grid.name}</h1>
							<div className="tom-rl-meta">
								<span>
									{grid.meter} count in {grid.subdivision}s · {String(totalSteps)} steps
								</span>
								<span>{grid.description}</span>
							</div>
						</div>

						<div className="tom-segment">
							{(
								[
									{ value: "eighth", label: t("rhythmLabEighth", "8ths") },
									{ value: "sixteenth", label: t("rhythmLabSixteenth", "16ths") },
									{ value: "triplet", label: t("rhythmLabTriplet", "Triplets") },
								] as const
							).map((opt) => (
								<button
									key={opt.value}
									type="button"
									data-tom-subdivision={opt.value}
									disabled={saving}
									aria-pressed={grid.subdivision === opt.value}
									onClick={() => {
										handleSubdivisionChange(opt.value);
									}}
								>
									{opt.label}
								</button>
							))}
						</div>
					</div>

					<div className="tom-rl-toolbar-group">
						<span className="tom-muted">
							{t("rhythmLabHumanEdits", "Save edits as your revision. The accepted source stays unchanged.")}
						</span>
						<button
							type="button"
							className="tom-btn small"
							data-tom-save-pattern="true"
							disabled={!dirty || saving || props.onSavePattern === undefined}
							onClick={() => {
								void handleSavePattern();
							}}
						>
							{saving ? t("rhythmLabSaving", "Saving…") : t("rhythmLabSavePattern", "Save my revision")}
						</button>
						{saveError !== "" ? <span role="alert">{saveError}</span> : null}
					</div>
					<div className="tom-box" data-tom-subdivision-grid="true" inert={saving}>
						<div className="tom-box-head">
							<span>{t("rhythmLabGrid", "Subdivision grid")}</span>
							<span className="tom-muted">
								{t(
									"rhythmLabGridHelp",
									"Click to cycle (. → o → > → x) · Shift-click accent · Alt-click ghost",
								)}
							</span>
						</div>

						<div className="tom-rl-grid-scroll">
							<div className="tom-rl-grid-wrap">
								<div className="tom-rl-lane" style={{ gridTemplateColumns: laneGridTemplate }}>
									<div className="tom-rl-lane-name">{t("rhythmLabCount", "Count")}</div>
									{stepPositions.map((pos) => {
										const isNow = playing && playheadStep === pos.stepIndex;

										const classes = [
											"tom-rl-cell",
											"cnt",
											pos.isBeat ? "beat" : "",
											pos.isBarStart && pos.stepIndex > 0 ? "bar-start" : "",
											isNow ? "now" : "",
										]
											.filter(Boolean)
											.join(" ");

										return (
											<div
												key={pos.stepIndex}
												className={classes}
												data-tom-count-step={String(pos.stepIndex)}
												data-tom-playhead={isNow ? "true" : "false"}
											>
												{pos.label}
											</div>
										);
									})}
								</div>

								{grid.lanes.map((lane, laneIdx) => {
									const isBassLane = laneIdx === 0;

									return (
										<div
											key={lane.id}
											className="tom-rl-lane"
											data-tom-lane={lane.id}
											style={{ gridTemplateColumns: laneGridTemplate }}
										>
											<div className="tom-rl-lane-name">
												<strong>{lane.label}</strong>
												{lane.subtitle}
											</div>

											{stepPositions.map((pos) => {
												const state = lane.steps[pos.stepIndex] ?? "rest";
												const isNow = playing && playheadStep === pos.stepIndex;

												const classes = [
													"tom-rl-cell",
													pos.isBeat ? "beat" : "",
													pos.isBarStart && pos.stepIndex > 0 ? "bar-start" : "",
													cellStateClass(state, isBassLane),
													isNow ? "now" : "",
												]
													.filter(Boolean)
													.join(" ");

												return (
													<button
														key={`${lane.id}-${String(pos.stepIndex)}`}
														type="button"
														className={classes}
														data-tom-grid-cell={`${lane.id}:${String(pos.stepIndex)}`}
														data-tom-cell-state={state}
														aria-label={`${lane.label} bar ${String(pos.bar)} step ${String(pos.stepIndex + 1)} (${state})`}
														onClick={(event) => {
															handleCellClick(lane.id, pos.stepIndex, event);
														}}
													>
														{cellDisplayLabel(state, lane.hitLabel)}
													</button>
												);
											})}
										</div>
									);
								})}

								<div className="tom-rl-legend">
									<span>
										<span className="tom-rl-sw" style={{ background: "var(--tom-ink)" }} />
										{t("rhythmLabBass", "Bass / pulse")}
									</span>
									<span>
										<span
											className="tom-rl-sw"
											style={{
												background: "var(--tom-main-soft)",
												border: "1px solid var(--tom-main)",
											}}
										/>
										{t("rhythmLabHit", "Hit")}
									</span>
									<span>
										<span className="tom-rl-sw" style={{ background: "var(--tom-main)" }} />
										{t("rhythmLabAccent", "Accent")}
									</span>
									<span>
										<span className="tom-rl-sw" style={{ border: "1px dashed var(--tom-line-3)" }} />
										{t("rhythmLabGhost", "Muted / ghost")}
									</span>
									<span>
										<span className="tom-rl-sw" style={{ outline: "2px solid var(--tom-main)" }} />
										Playhead · bar {String(playheadPos?.bar ?? 1)}, step {String(playheadStep + 1)}
									</span>
									<span style={{ marginLeft: "auto" }}>
										{Array.from({ length: grid.bars }, (_, idx) => `Bar ${String(idx + 1)}`).join(" | ")}
									</span>
								</div>
							</div>
						</div>
					</div>

					<div className="tom-box" data-tom-smart-metronome="true">
						<div className="tom-box-head">
							<span>{t("rhythmLabMetronome", "Smart metronome")}</span>
							<span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
								{silentBar ? (
									<span className="tom-status warn" data-tom-silent-bar="true">
										{t("rhythmLabSilentBar", "Silent bar")}
									</span>
								) : null}
								<span className="tom-muted">{t("rhythmLabTempo", "Tempo")}</span>
								<button
									type="button"
									className="tom-btn small"
									data-tom-bpm-dec="true"
									aria-label={t("rhythmLabDecreaseTempo", "Decrease tempo")}
									onClick={() => {
										setBpm((prev) => clampBpm(prev - 4));
									}}
								>
									−
								</button>
								<span className="tom-mono" data-tom-bpm-value="true" style={{ fontSize: "15px" }}>
									{String(bpm)} BPM
								</span>
								<button
									type="button"
									className="tom-btn small"
									data-tom-bpm-inc="true"
									aria-label={t("rhythmLabIncreaseTempo", "Increase tempo")}
									onClick={() => {
										setBpm((prev) => clampBpm(prev + 4));
									}}
								>
									+
								</button>
							</span>
						</div>

						<div className="tom-rl-metro-modes">
							<div className="tom-segment">
								{(
									[
										{ value: "standard", label: t("rhythmLabStandard", "Standard") },
										{
											value: "gap-click",
											label: t(
												"rhythmLabGapMode",
												`Gap-click ${String(gapPlayBars)}+${String(gapMuteBars)}`,
												gapPlayBars,
												gapMuteBars,
											),
										},
										{ value: "off-beat", label: t("rhythmLabOffBeat", "Off-beat") },
										{
											value: "polyrhythm",
											label: t("rhythmLabPolyMode", `Polyrhythm ${polyrhythmRatio}`, polyrhythmRatio),
										},
									] as const
								).map((item) => (
									<button
										key={item.value}
										type="button"
										data-tom-metro-mode={item.value}
										aria-pressed={mode === item.value}
										onClick={() => {
											setMode(item.value);
										}}
									>
										{item.label}
									</button>
								))}
							</div>
							<span className="tom-muted">
								Range {String(grid.bpmRange.min)}–{String(grid.bpmRange.max)} BPM
							</span>
						</div>

						<div className="tom-rl-metro-grid">
							<div className="tom-rl-m-cell" data-active={mode === "gap-click" ? "true" : "false"}>
								<div className="tom-rl-m-top">
									<span>{t("rhythmLabGap", "Gap-click")}</span>
									<input
										type="checkbox"
										className="tom-switch"
										aria-label={t("rhythmLabEnableGap", "Enable Gap-click mode")}
										data-tom-gap-toggle="true"
										checked={mode === "gap-click"}
										onChange={(event) => {
											setMode(event.target.checked ? "gap-click" : "standard");
										}}
									/>
								</div>
								<div className="tom-rl-bars4">
									{Array.from({ length: gapPlayBars }, (_, idx) => (
										<span key={`p-${String(idx)}`}>{String(idx + 1)}</span>
									))}
									{Array.from({ length: gapMuteBars }, (_, idx) => (
										<span key={`m-${String(idx)}`} className="off">
											{t("rhythmLabSilent", "silent")}
										</span>
									))}
								</div>
								<div className="tom-rl-sub-pills">
									{GAP_PRESETS.map((preset) => (
										<button
											key={preset.label}
											type="button"
											className={
												gapPlayBars === preset.play && gapMuteBars === preset.mute
													? "tom-btn main small"
													: "tom-btn small"
											}
											data-tom-gap-preset={preset.label}
											onClick={() => {
												setGapPlayBars(preset.play);
												setGapMuteBars(preset.mute);
												setMode("gap-click");
											}}
										>
											{preset.label}
										</button>
									))}
								</div>
								<span>
									{String(gapPlayBars)} bars on, {String(gapMuteBars)} bar
									{gapMuteBars > 1 ? "s" : ""} silent. Tests your inner pulse.
								</span>
							</div>

							<div className="tom-rl-m-cell" data-active={mode === "off-beat" ? "true" : "false"}>
								<div className="tom-rl-m-top">
									<span>{t("rhythmLabOffBeatClick", "Off-beat click")}</span>
									<input
										type="checkbox"
										className="tom-switch"
										aria-label={t("rhythmLabEnableOffBeat", "Enable Off-beat click mode")}
										data-tom-offbeat-toggle="true"
										checked={mode === "off-beat"}
										onChange={(event) => {
											setMode(event.target.checked ? "off-beat" : "standard");
										}}
									/>
								</div>
								<div className="tom-rl-bars4">
									<span className="off">1</span>
									<span>2</span>
									<span className="off">3</span>
									<span>4</span>
								</div>
								<div className="tom-rl-sub-pills">
									{OFFBEAT_OPTIONS.map((opt) => (
										<button
											key={opt.value}
											type="button"
											className={offBeatTarget === opt.value ? "tom-btn main small" : "tom-btn small"}
											data-tom-offbeat-target={opt.value}
											onClick={() => {
												setOffBeatTarget(opt.value);
												setMode("off-beat");
											}}
										>
											{opt.label}
										</button>
									))}
								</div>
								<span>
									{t("rhythmLabOffBeatHelp", "Click on backbeats or 16th subdivisions for pocket stability.")}
								</span>
							</div>

							<div className="tom-rl-m-cell" data-active={mode === "polyrhythm" ? "true" : "false"}>
								<div className="tom-rl-m-top">
									<span>Polyrhythm {polyrhythmRatio}</span>
									<input
										type="checkbox"
										className="tom-switch"
										aria-label={t("rhythmLabEnablePoly", "Enable Polyrhythm mode")}
										data-tom-poly-toggle="true"
										checked={mode === "polyrhythm"}
										onChange={(event) => {
											setMode(event.target.checked ? "polyrhythm" : "standard");
										}}
									/>
								</div>
								<div className="tom-rl-bars4">
									<span>{polyrhythmRatio.split(":")[0]}</span>
									<span className="off">{t("rhythmLabAgainst", "against")}</span>
									<span>{polyrhythmRatio.split(":")[1]}</span>
								</div>
								<div className="tom-rl-sub-pills">
									{POLYRHYTHM_RATIOS.map((ratio) => (
										<button
											key={ratio}
											type="button"
											className={polyrhythmRatio === ratio ? "tom-btn main small" : "tom-btn small"}
											data-tom-poly-ratio={ratio}
											onClick={() => {
												setPolyrhythmRatio(ratio);
												setMode("polyrhythm");
											}}
										>
											{ratio}
										</button>
									))}
								</div>
								<span>
									{t(
										"rhythmLabPolyHelp",
										"Dual-voice cross-rhythm pulse for partido-alto and polyrhythmic feel.",
									)}
								</span>
							</div>
						</div>
					</div>

					<div className="tom-rl-bottom-row">
						<div className="tom-box">
							<div className="tom-box-head">
								<span>{t("rhythmLabOffsetTakes", "Offset over 12 takes")}</span>
								<span className="tom-muted">{t("rhythmLabCloserToZero", "ms, closer to 0 is better")}</span>
							</div>
							<div className="tom-rl-chart-wrap">
								<OffsetCurveChart points={liveCurvePoints} t={t} />
							</div>
						</div>

						<div className="tom-rl-coach" data-tom-coaching-tip="true">
							<div>
								<strong>Tom:</strong> {buildCoachingTip(stats, grid.name, mode, t)}
							</div>
							<div className="tom-muted">
								Target window ±{String(DEFAULT_POCKET_WINDOW_MS)} ms ·{" "}
								<span data-tom-hit-count="true">{String(stats.hitCount)}</span> hits recorded this take
							</div>
						</div>
					</div>
				</div>

				<div className="tom-rl-col">
					<div className="tom-box" data-tom-timing-panel="true">
						<div className="tom-box-head">
							<span>{t("rhythmLabFeedback", "Timing feedback")}</span>
							<span className={playing ? "tom-status good" : "tom-status"}>
								{playing ? t("rhythmLabListening", "Listening") : t("rhythmLabReady", "Ready")}
							</span>
						</div>

						<div className="tom-rl-fb-summary">
							<div>
								<div className="tom-muted">
									{stats.hitCount > 0
										? t("rhythmLabMeanHits", `Mean offset, ${String(stats.hitCount)} hits`, stats.hitCount)
										: t("rhythmLabAwaitingTaps", "Mean offset, awaiting taps")}
								</div>
								<div className="tom-rl-big-ms" data-tom-timing-readout="true">
									{stats.hitCount > 0 ? formatTimingOffset(stats.meanOffsetMs) : "…"}
								</div>
								<span
									className={`tom-status ${stats.hitCount > 0 ? zoneStatusClass(activeZone) : ""}`}
									data-tom-timing-zone="true"
								>
									{stats.hitCount > 0
										? t(`rhythmLabZone${activeZone}`, describeTimingZone(activeZone))
										: t("rhythmLabReady", "Ready")}
								</span>
							</div>
							<div style={{ textAlign: "right", fontSize: "12px", color: "var(--tom-ink-2)" }}>
								<div>
									Spread{" "}
									<span className="tom-mono" data-tom-spread-ms="true">
										±{String(stats.stdDevMs)} ms
									</span>
								</div>
								<div>
									Pocket{" "}
									<span className="tom-mono" data-tom-pocket-pct="true">
										{String(stats.pocketPercent)}%
									</span>
								</div>
								<div>Window ±{String(DEFAULT_POCKET_WINDOW_MS)} ms</div>
							</div>
						</div>

						<div className="tom-rl-fb-scale">
							<span>−35ms</span>
							<span>0</span>
							<span>+35ms</span>
						</div>

						<div className="tom-rl-fb-list">
							{stats.recentHits.length === 0 ? (
								<div className="tom-rl-fb-row">
									<span className="tom-muted" style={{ gridColumn: "1 / -1" }}>
										{t(
											"rhythmLabTapHelp",
											"Tap Space, press Tap below, or play MIDI / Mic to see millisecond rush/drag feedback.",
										)}
									</span>
								</div>
							) : (
								[...stats.recentHits]
									.reverse()
									.slice(0, 8)
									.map((hit) => {
										const zoneClass = zoneStatusClass(hit.zone);

										const textColor = zoneTextColor(zoneClass);

										return (
											<div key={hit.id} className="tom-rl-fb-row" data-tom-timing-row="true">
												<span>
													{hit.target.label}{" "}
													{hit.target.laneLabel !== undefined ? (
														<span style={{ color: "var(--tom-ink-3)" }}>{hit.target.laneLabel}</span>
													) : null}
												</span>
												<div className="tom-rl-fb-track">
													<div className="tom-rl-fb-pocket" />
													<div className="tom-rl-fb-mid" />
													<div
														className="tom-rl-fb-dot"
														style={{
															left: `${dotPercentPosition(hit.deltaMs).toFixed(1)}%`,
															background: dotColorVar(hit.zone),
														}}
													/>
												</div>
												<span className="tom-rl-fb-num" style={{ color: textColor }}>
													{hit.deltaMs > 0
														? `+${String(Math.round(hit.deltaMs))}`
														: String(Math.round(hit.deltaMs))}{" "}
													<span style={{ fontWeight: 400, color: "var(--tom-ink-2)" }}>
														{t(`rhythmLabShortZone${hit.zone}`, shortTimingZoneLabel(hit.zone))}
													</span>
												</span>
											</div>
										);
									})
							)}
						</div>

						<div className="tom-rl-fb-actions">
							<button
								type="button"
								className="tom-btn main small"
								data-tom-tap-btn="true"
								onClick={() => {
									handleRecordOnset("keyboard");
								}}
							>
								{t("rhythmLabTap", "Tap (Space)")}
							</button>
							<div style={{ display: "flex", gap: "6px" }}>
								<button
									type="button"
									className="tom-btn small"
									data-tom-finish-take="true"
									disabled={stats.hitCount === 0}
									onClick={handleFinishTake}
								>
									{t("rhythmLabSaveTake", "Save take")}
								</button>
								{takeNote !== undefined ? (
									<output className="tom-muted" data-tom-take-note="true">
										{takeNote}
									</output>
								) : null}
								<button
									type="button"
									className="tom-btn quiet small"
									data-tom-reset-timing="true"
									onClick={handleResetTiming}
								>
									{t("rhythmLabClear", "Clear")}
								</button>
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}
