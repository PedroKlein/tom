import type { JSX, MouseEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RhythmSubdivision } from "../../domain/index.ts";
import {
	computeTimingStats,
	createDefaultMetronomeConfig,
	cycleGridCell,
	DEFAULT_POCKET_WINDOW_MS,
	describeStepPosition,
	describeTimingZone,
	detectAudioOnset,
	formatTimingOffset,
	type GridCellState,
	getActiveStepTargets,
	getCycleDurationMs,
	getPresetGroove,
	getTotalSteps,
	type MetronomeMode,
	type OffBeatTarget,
	POLYRHYTHM_RATIOS,
	type PolyrhythmRatio,
	PRESET_GROOVES,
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
	updateGridCell,
} from "../../rhythm/index.ts";
import "./rhythm-lab.css";

export interface RhythmLabViewProps {
	readonly initialGrooveId?: string;
	readonly initialTakeCurve?: readonly TakeOffsetPoint[];
	readonly initialMode?: MetronomeMode;
	readonly onOpenGenreLens?: (genreId: string) => void;
	readonly nowMs?: () => number;
}

const DEFAULT_SEEDED_TAKES: readonly TakeOffsetPoint[] = [
	{ takeNumber: 1, meanAbsOffsetMs: 14, meanSignedOffsetMs: 14, pocketPercent: 50, hitCount: 8 },
	{ takeNumber: 2, meanAbsOffsetMs: 12, meanSignedOffsetMs: 12, pocketPercent: 56, hitCount: 8 },
	{ takeNumber: 3, meanAbsOffsetMs: 11, meanSignedOffsetMs: 10, pocketPercent: 62, hitCount: 8 },
	{ takeNumber: 4, meanAbsOffsetMs: 9, meanSignedOffsetMs: 8, pocketPercent: 68, hitCount: 8 },
	{ takeNumber: 5, meanAbsOffsetMs: 10, meanSignedOffsetMs: 9, pocketPercent: 64, hitCount: 8 },
	{ takeNumber: 6, meanAbsOffsetMs: 8, meanSignedOffsetMs: 7, pocketPercent: 75, hitCount: 8 },
	{ takeNumber: 7, meanAbsOffsetMs: 7, meanSignedOffsetMs: 6, pocketPercent: 78, hitCount: 8 },
	{ takeNumber: 8, meanAbsOffsetMs: 7, meanSignedOffsetMs: 5, pocketPercent: 80, hitCount: 8 },
	{ takeNumber: 9, meanAbsOffsetMs: 6, meanSignedOffsetMs: 5, pocketPercent: 82, hitCount: 8 },
	{ takeNumber: 10, meanAbsOffsetMs: 5, meanSignedOffsetMs: 4, pocketPercent: 86, hitCount: 8 },
	{ takeNumber: 11, meanAbsOffsetMs: 4, meanSignedOffsetMs: 3, pocketPercent: 88, hitCount: 8 },
	{ takeNumber: 12, meanAbsOffsetMs: 3, meanSignedOffsetMs: 3, pocketPercent: 92, hitCount: 8 },
];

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

function inputSourceLabel(src: TimingInputSource): string {
	switch (src) {
		case "keyboard":
			return "Keyboard";
		case "midi":
			return "MIDI";
		case "mic":
			return "Mic";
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

function buildCoachingTip(stats: TimingStats, grooveName: string, mode: MetronomeMode): string {
	if (stats.hitCount === 0) {
		return `Press Start take or tap Space along with ${grooveName}. Switch to Gap-click (3+1) once the pattern feels settled to test your inner pulse.`;
	}

	if (Math.abs(stats.meanOffsetMs) <= DEFAULT_POCKET_WINDOW_MS && stats.pocketPercent >= 70) {
		return `Solid pocket (${String(stats.pocketPercent)}% inside ±${String(DEFAULT_POCKET_WINDOW_MS)} ms, mean ${formatTimingOffset(stats.meanOffsetMs)}). Try ${mode === "gap-click" ? "increasing the silent gap to 2+2" : "enabling Gap-click 3+1"} to lock in your internal pulse.`;
	}

	if (stats.meanOffsetMs < -DEFAULT_POCKET_WINDOW_MS) {
		return `You are rushing by ${formatTimingOffset(stats.meanOffsetMs)} on average. Relax your breathing, listen for the backbeat click, and let the thumb settle right on the center of each beat.`;
	}

	if (stats.meanOffsetMs > DEFAULT_POCKET_WINDOW_MS) {
		return `You are dragging by ${formatTimingOffset(stats.meanOffsetMs)} on average. Try isolating the bass lane first with Gap-click, then layer the syncopated hits back in.`;
	}

	return `Mean offset is ${formatTimingOffset(stats.meanOffsetMs)} with ±${String(stats.stdDevMs)} ms spread. Focus on even subdivision spacing before raising the tempo.`;
}

function OffsetCurveChart(props: { readonly points: readonly TakeOffsetPoint[] }): JSX.Element {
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
			aria-label="Mean absolute timing offset over 12 takes in milliseconds"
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

export function RhythmLabView(props: RhythmLabViewProps): JSX.Element {
	const initialGroove = getPresetGroove(props.initialGrooveId ?? "bossa-nova-batida") ?? PRESET_GROOVES[0];

	if (initialGroove === undefined) {
		throw new Error("PRESET_GROOVES must contain at least one groove");
	}

	const initialTakes = props.initialTakeCurve ?? DEFAULT_SEEDED_TAKES;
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
	const [inputStatus, setInputStatus] = useState<string>("Space / Enter ready");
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

			const elapsedMs = Math.max(0, now - startTimeRef.current);

			const hit = trackerRef.current.recordOnset(elapsedMs, targets, source, {
				cycleDurationMs,
				pocketWindowMs: DEFAULT_POCKET_WINDOW_MS,
			});

			if (hit !== null) {
				setStats(trackerRef.current.getStats());
			}
		},
		[cycleDurationMs, getNowMs, targets],
	);

	const handleTogglePlay = useCallback(() => {
		if (playing) {
			playerRef.current?.stop();
			setPlaying(false);
			setSilentBar(false);

			if (trackerRef.current.getStats().hitCount > 0) {
				trackerRef.current.commitTake();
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
	}, [grid.bars, grid.subdivision, metronomeConfig, playing]);

	const handleFinishTake = useCallback(() => {
		const committed = trackerRef.current.commitTake();

		if (committed !== null) {
			trackerRef.current.resetCurrentTake();
			setStats(trackerRef.current.getStats());
		}
	}, []);

	const handleResetTiming = useCallback(() => {
		trackerRef.current.resetCurrentTake();
		startTimeRef.current = playing ? getNowMs() : null;
		setStats(trackerRef.current.getStats());
	}, [getNowMs, playing]);

	const handleSelectGroove = useCallback((grooveId: string) => {
		const next = getPresetGroove(grooveId);

		if (next === undefined) {
			return;
		}

		setGrid(next);
		setBpm(next.defaultBpm);
		setPlayheadStep(0);
	}, []);

	const handleSubdivisionChange = useCallback((nextSub: RhythmSubdivision) => {
		setGrid((prev) => resizeGridSubdivision(prev, nextSub));
		setPlayheadStep(0);
	}, []);

	const handleCellClick = useCallback((laneId: string, stepIndex: number, event: MouseEvent<HTMLButtonElement>) => {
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
	}, []);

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
						? `MIDI connected (${String(attachedInputs.length)})`
						: "No MIDI device · Space works",
				);
			})
			.catch(() => {
				if (!cancelled) {
					setInputStatus("MIDI denied · Space works");
				}
			});

		return () => {
			cancelled = true;

			for (const input of attachedInputs) {
				input.onmidimessage = null;
			}
		};
	}, [inputSource, handleRecordOnset]);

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

				setInputStatus("Mic onset listening");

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
					setInputStatus("Mic permission denied · Space works");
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
	}, [getNowMs, handleRecordOnset, inputSource]);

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

	return (
		<div className="tom-rl-wrap" data-tom-view="rhythm-lab" data-tom-rhythm-lab="true">
			<div className="tom-rl-toolbar">
				<div className="tom-rl-toolbar-group">
					<label className="tom-muted" htmlFor="tom-rl-groove-select">
						Groove
					</label>
					<select
						id="tom-rl-groove-select"
						className="tom-rl-select"
						data-tom-groove-select="true"
						value={grid.id}
						onChange={(event) => {
							handleSelectGroove(event.target.value);
						}}
					>
						{PRESET_GROOVES.map((preset) => (
							<option key={preset.id} value={preset.id}>
								{preset.name} ({preset.meter} · {preset.subdivision})
							</option>
						))}
					</select>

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
										setInputStatus("Space / Enter ready");
									} else if (src === "midi") {
										const hasMidi = typeof Reflect.get(navigator, "requestMIDIAccess") === "function";
										setInputStatus(hasMidi ? "Connecting MIDI..." : "Web MIDI unavailable · Space works");
									} else {
										const hasMic = typeof AudioContext !== "undefined" && "mediaDevices" in navigator;

										setInputStatus(hasMic ? "Connecting mic..." : "Mic unavailable · Space works");
									}
								}}
							>
								{inputSourceLabel(src)}
							</button>
						))}
					</div>
					<span className="tom-tag" data-tom-input-status="true">
						{inputStatus}
					</span>
				</div>

				<div className="tom-rl-toolbar-group">
					{props.onOpenGenreLens !== undefined && grid.genreIds[0] !== undefined ? (
						<button
							type="button"
							className="tom-btn small"
							onClick={() => {
								const primaryGenre = grid.genreIds[0];

								if (primaryGenre !== undefined) {
									props.onOpenGenreLens?.(primaryGenre);
								}
							}}
						>
							Genre lens
						</button>
					) : null}

					<button
						type="button"
						className="tom-btn main small"
						data-tom-play-toggle="true"
						aria-pressed={playing}
						onClick={handleTogglePlay}
					>
						{playing ? `Stop take · ${String(bpm)} BPM` : `Start take · ${String(bpm)} BPM`}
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
									{ value: "eighth", label: "8ths" },
									{ value: "sixteenth", label: "16ths" },
									{ value: "triplet", label: "Triplets" },
								] as const
							).map((opt) => (
								<button
									key={opt.value}
									type="button"
									data-tom-subdivision={opt.value}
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

					<div className="tom-box" data-tom-subdivision-grid="true">
						<div className="tom-box-head">
							<span>Subdivision grid</span>
							<span className="tom-muted">
								Click to cycle (. → o → &gt; → x) · Shift-click accent · Alt-click ghost
							</span>
						</div>

						<div className="tom-rl-grid-scroll">
							<div className="tom-rl-grid-wrap">
								<div className="tom-rl-lane" style={{ gridTemplateColumns: laneGridTemplate }}>
									<div className="tom-rl-lane-name">Count</div>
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
										Bass / pulse
									</span>
									<span>
										<span
											className="tom-rl-sw"
											style={{
												background: "var(--tom-main-soft)",
												border: "1px solid var(--tom-main)",
											}}
										/>
										Hit
									</span>
									<span>
										<span className="tom-rl-sw" style={{ background: "var(--tom-main)" }} />
										Accent
									</span>
									<span>
										<span className="tom-rl-sw" style={{ border: "1px dashed var(--tom-line-3)" }} />
										Muted / ghost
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
							<span>Smart metronome</span>
							<span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
								{silentBar ? (
									<span className="tom-status warn" data-tom-silent-bar="true">
										Silent bar
									</span>
								) : null}
								<span className="tom-muted">Tempo</span>
								<button
									type="button"
									className="tom-btn small"
									data-tom-bpm-dec="true"
									aria-label="Decrease tempo"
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
									aria-label="Increase tempo"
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
										{ value: "standard", label: "Standard" },
										{ value: "gap-click", label: `Gap-click ${String(gapPlayBars)}+${String(gapMuteBars)}` },
										{ value: "off-beat", label: "Off-beat" },
										{ value: "polyrhythm", label: `Polyrhythm ${polyrhythmRatio}` },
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
									<span>Gap-click</span>
									<input
										type="checkbox"
										className="tom-switch"
										aria-label="Enable Gap-click mode"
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
											silent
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
									<span>Off-beat click</span>
									<input
										type="checkbox"
										className="tom-switch"
										aria-label="Enable Off-beat click mode"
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
								<span>Click on backbeats or 16th subdivisions for pocket stability.</span>
							</div>

							<div className="tom-rl-m-cell" data-active={mode === "polyrhythm" ? "true" : "false"}>
								<div className="tom-rl-m-top">
									<span>Polyrhythm {polyrhythmRatio}</span>
									<input
										type="checkbox"
										className="tom-switch"
										aria-label="Enable Polyrhythm mode"
										data-tom-poly-toggle="true"
										checked={mode === "polyrhythm"}
										onChange={(event) => {
											setMode(event.target.checked ? "polyrhythm" : "standard");
										}}
									/>
								</div>
								<div className="tom-rl-bars4">
									<span>{polyrhythmRatio.split(":")[0]}</span>
									<span className="off">against</span>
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
								<span>Dual-voice cross-rhythm pulse for partido-alto and polyrhythmic feel.</span>
							</div>
						</div>
					</div>

					<div className="tom-rl-bottom-row">
						<div className="tom-box">
							<div className="tom-box-head">
								<span>Offset over 12 takes</span>
								<span className="tom-muted">ms, closer to 0 is better</span>
							</div>
							<div className="tom-rl-chart-wrap">
								<OffsetCurveChart points={liveCurvePoints} />
							</div>
						</div>

						<div className="tom-rl-coach" data-tom-coaching-tip="true">
							<div>
								<strong>Tom:</strong> {buildCoachingTip(stats, grid.name, mode)}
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
							<span>Timing feedback</span>
							<span className={playing ? "tom-status good" : "tom-status"}>
								{playing ? "Listening" : "Ready"}
							</span>
						</div>

						<div className="tom-rl-fb-summary">
							<div>
								<div className="tom-muted">
									{stats.hitCount > 0
										? `Mean offset, ${String(stats.hitCount)} hits`
										: "Mean offset, awaiting taps"}
								</div>
								<div className="tom-rl-big-ms" data-tom-timing-readout="true">
									{formatTimingOffset(stats.meanOffsetMs)}
								</div>
								<span className={`tom-status ${zoneStatusClass(activeZone)}`} data-tom-timing-zone="true">
									{describeTimingZone(activeZone)}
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
										Tap Space, press Tap below, or play MIDI / Mic to see millisecond rush/drag feedback.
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
														{shortTimingZoneLabel(hit.zone)}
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
								Tap (Space)
							</button>
							<div style={{ display: "flex", gap: "6px" }}>
								<button
									type="button"
									className="tom-btn small"
									data-tom-finish-take="true"
									disabled={stats.hitCount === 0}
									onClick={handleFinishTake}
								>
									Save take
								</button>
								<button
									type="button"
									className="tom-btn quiet small"
									data-tom-reset-timing="true"
									onClick={handleResetTiming}
								>
									Clear
								</button>
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}
