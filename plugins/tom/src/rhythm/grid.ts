import {
	parseRhythmPattern,
	type RhythmLane,
	type RhythmPattern,
	type RhythmStep,
	type RhythmSubdivision,
} from "../domain/index.ts";

export const GRID_CELL_STATES = ["rest", "hit", "accent", "ghost"] as const;
export type GridCellState = (typeof GRID_CELL_STATES)[number];

export type GridCellSymbol = "." | "o" | ">" | "x";

export type RhythmInstrumentPreset = "guitar" | "piano" | "percussion";

export interface ParsedMeter {
	readonly beatsPerBar: number;
	readonly beatUnit: number;
}

export interface RhythmGridLane {
	readonly id: string;
	readonly label: string;
	readonly subtitle: string;
	readonly role: string;
	readonly hitLabel: string;
	readonly steps: readonly GridCellState[];
}

export interface RhythmGrid {
	readonly id: string;
	readonly name: string;
	readonly description: string;
	readonly instrument: RhythmInstrumentPreset;
	readonly meter: string;
	readonly subdivision: RhythmSubdivision;
	readonly bars: number;
	readonly defaultBpm: number;
	readonly bpmRange: { readonly min: number; readonly max: number };
	readonly genreIds: readonly string[];
	readonly lanes: readonly RhythmGridLane[];
	readonly notes?: string;
}

export interface StepPosition {
	readonly stepIndex: number;
	readonly bar: number;
	readonly beat: number;
	readonly subIndex: number;
	readonly label: string;
	readonly isBeat: boolean;
	readonly isBarStart: boolean;
}

export interface GridStepTarget {
	readonly timeMs: number;
	readonly stepIndex: number;
	readonly bar: number;
	readonly beat: number;
	readonly label: string;
	readonly laneIds: readonly string[];
	readonly laneLabel: string;
}

const STATE_TO_SYMBOL: Readonly<Record<GridCellState, GridCellSymbol>> = {
	rest: ".",
	hit: "o",
	accent: ">",
	ghost: "x",
};

const SYMBOL_TO_STATE: Readonly<Record<GridCellSymbol, GridCellState>> = {
	".": "rest",
	o: "hit",
	">": "accent",
	x: "ghost",
};

const NEXT_STATE: Readonly<Record<GridCellState, GridCellState>> = {
	rest: "hit",
	hit: "accent",
	accent: "ghost",
	ghost: "rest",
};

export function cellStateToSymbol(state: GridCellState): GridCellSymbol {
	return STATE_TO_SYMBOL[state];
}

export function symbolToCellState(symbol: GridCellSymbol): GridCellState {
	return SYMBOL_TO_STATE[symbol];
}

export function cycleCellState(state: GridCellState): GridCellState {
	return NEXT_STATE[state];
}

export function toggleCellState(state: GridCellState): GridCellState {
	return state === "rest" ? "hit" : "rest";
}

export function parseStepPattern(pattern: string): readonly GridCellState[] {
	const states: GridCellState[] = [];

	for (const ch of pattern) {
		if (ch === " " || ch === "|") {
			continue;
		}

		if (ch === "." || ch === "o" || ch === ">" || ch === "x") {
			states.push(SYMBOL_TO_STATE[ch]);
		} else {
			throw new RangeError(`Unsupported rhythm cell symbol "${ch}"`);
		}
	}

	return states;
}

export function formatStepPattern(steps: readonly GridCellState[]): string {
	return steps.map((state) => STATE_TO_SYMBOL[state]).join("");
}

export function stepsPerBeat(subdivision: RhythmSubdivision): number {
	switch (subdivision) {
		case "eighth":
			return 2;
		case "sixteenth":
			return 4;
		case "triplet":
			return 3;
	}
}

export function parseMeter(meter: string): ParsedMeter {
	const match = /^(\d+)\s*\/\s*(\d+)$/.exec(meter.trim());

	if (match === null) {
		return { beatsPerBar: 4, beatUnit: 4 };
	}

	const beatsPerBar = Number(match[1]);
	const beatUnit = Number(match[2]);

	if (!Number.isInteger(beatsPerBar) || beatsPerBar < 1 || !Number.isInteger(beatUnit) || beatUnit < 1) {
		return { beatsPerBar: 4, beatUnit: 4 };
	}

	return { beatsPerBar, beatUnit };
}

export function getStepsPerBar(meter: string, subdivision: RhythmSubdivision): number {
	const { beatsPerBar } = parseMeter(meter);

	return beatsPerBar * stepsPerBeat(subdivision);
}

export function getTotalSteps(meter: string, subdivision: RhythmSubdivision, bars: number): number {
	return getStepsPerBar(meter, subdivision) * Math.max(1, Math.round(bars));
}

export function stepDurationMs(bpm: number, subdivision: RhythmSubdivision): number {
	const safeBpm = Math.max(20, Math.min(400, bpm));

	return 60_000 / safeBpm / stepsPerBeat(subdivision);
}

export function stepToTimeMs(stepIndex: number, bpm: number, subdivision: RhythmSubdivision): number {
	return stepIndex * stepDurationMs(bpm, subdivision);
}

export function getCycleDurationMs(grid: Pick<RhythmGrid, "meter" | "subdivision" | "bars">, bpm: number): number {
	return getTotalSteps(grid.meter, grid.subdivision, grid.bars) * stepDurationMs(bpm, grid.subdivision);
}

export function describeStepPosition(stepIndex: number, meter: string, subdivision: RhythmSubdivision): StepPosition {
	const spb = stepsPerBeat(subdivision);
	const perBar = getStepsPerBar(meter, subdivision);
	const bar = Math.floor(stepIndex / perBar) + 1;
	const indexInBar = stepIndex % perBar;
	const beat = Math.floor(indexInBar / spb) + 1;
	const subIndex = indexInBar % spb;

	let label: string;

	if (subIndex === 0) {
		label = String(beat);
	} else if (subdivision === "sixteenth") {
		if (subIndex === 1) {
			label = "e";
		} else if (subIndex === 2) {
			label = "&";
		} else {
			label = "a";
		}
	} else if (subdivision === "triplet") {
		label = subIndex === 1 ? "&" : "a";
	} else {
		label = "&";
	}

	return {
		stepIndex,
		bar,
		beat,
		subIndex,
		label,
		isBeat: subIndex === 0,
		isBarStart: indexInBar === 0,
	};
}

export function createInstrumentLanes(
	instrument: RhythmInstrumentPreset,
	stepCount: number,
): readonly RhythmGridLane[] {
	const empty: readonly GridCellState[] = Array.from({ length: stepCount }, () => "rest");

	switch (instrument) {
		case "guitar":
			return [
				{
					id: "p",
					label: "Thumb (p)",
					subtitle: "Bass · D3 / A2",
					role: "thumb",
					hitLabel: "p",
					steps: [...empty],
				},
				{
					id: "ima",
					label: "Fingers (i-m-a)",
					subtitle: "Chord pluck",
					role: "chord",
					hitLabel: "ima",
					steps: [...empty],
				},
			];
		case "piano":
			return [
				{
					id: "lh",
					label: "Left Hand (LH)",
					subtitle: "Bass / shell",
					role: "bass",
					hitLabel: "LH",
					steps: [...empty],
				},
				{
					id: "rh",
					label: "Right Hand (RH)",
					subtitle: "Comp voicing",
					role: "chord",
					hitLabel: "RH",
					steps: [...empty],
				},
			];
		case "percussion":
			return [
				{
					id: "surdo",
					label: "Surdo",
					subtitle: "Low pulse",
					role: "bass",
					hitLabel: "S",
					steps: [...empty],
				},
				{
					id: "tamborim",
					label: "Tamborim",
					subtitle: "Syncopated lead",
					role: "lead",
					hitLabel: "T",
					steps: [...empty],
				},
				{
					id: "shaker",
					label: "Shaker",
					subtitle: "Subdivision drive",
					role: "shaker",
					hitLabel: "sh",
					steps: [...empty],
				},
			];
	}
}

export function updateGridCell(
	grid: RhythmGrid,
	laneId: string,
	stepIndex: number,
	nextState: GridCellState,
): RhythmGrid {
	return {
		...grid,
		lanes: grid.lanes.map((lane) => {
			if (lane.id !== laneId || stepIndex < 0 || stepIndex >= lane.steps.length) {
				return lane;
			}

			const nextSteps = [...lane.steps];
			nextSteps[stepIndex] = nextState;

			return { ...lane, steps: nextSteps };
		}),
	};
}

export function cycleGridCell(grid: RhythmGrid, laneId: string, stepIndex: number): RhythmGrid {
	const lane = grid.lanes.find((item) => item.id === laneId);
	const current = lane?.steps[stepIndex];

	if (current === undefined) {
		return grid;
	}

	return updateGridCell(grid, laneId, stepIndex, cycleCellState(current));
}

export function resizeGridSubdivision(grid: RhythmGrid, nextSubdivision: RhythmSubdivision): RhythmGrid {
	if (grid.subdivision === nextSubdivision) {
		return grid;
	}

	const oldTotal = getTotalSteps(grid.meter, grid.subdivision, grid.bars);
	const newTotal = getTotalSteps(grid.meter, nextSubdivision, grid.bars);

	return {
		...grid,
		subdivision: nextSubdivision,
		lanes: grid.lanes.map((lane) => {
			const nextSteps: GridCellState[] = Array.from({ length: newTotal }, () => "rest");

			for (let i = 0; i < lane.steps.length; i += 1) {
				const state = lane.steps[i];

				if (state === undefined || state === "rest") {
					continue;
				}

				const mapped = Math.min(newTotal - 1, Math.round((i / oldTotal) * newTotal));
				const existing = nextSteps[mapped];

				if (existing === undefined || existing === "rest" || state === "accent") {
					nextSteps[mapped] = state;
				}
			}

			return { ...lane, steps: nextSteps };
		}),
	};
}

export function getActiveStepTargets(grid: RhythmGrid, bpm: number, laneId?: string): readonly GridStepTarget[] {
	const total = getTotalSteps(grid.meter, grid.subdivision, grid.bars);
	const activeLanes = laneId !== undefined ? grid.lanes.filter((lane) => lane.id === laneId) : grid.lanes;
	const targets: GridStepTarget[] = [];

	for (let stepIndex = 0; stepIndex < total; stepIndex += 1) {
		const hitLanes = activeLanes.filter((lane) => {
			const cell = lane.steps[stepIndex];

			return cell !== undefined && cell !== "rest";
		});

		if (hitLanes.length === 0) {
			continue;
		}

		const pos = describeStepPosition(stepIndex, grid.meter, grid.subdivision);

		targets.push({
			timeMs: stepToTimeMs(stepIndex, bpm, grid.subdivision),
			stepIndex,
			bar: pos.bar,
			beat: pos.beat,
			label: `Bar ${String(pos.bar)} · ${pos.label}`,
			laneIds: hitLanes.map((lane) => lane.id),
			laneLabel: hitLanes.map((lane) => lane.hitLabel).join("+"),
		});
	}

	return targets;
}

function cellStateToRhythmStep(state: GridCellState): RhythmStep {
	switch (state) {
		case "rest":
			return 0;
		case "hit":
		case "ghost":
			return 1;
		case "accent":
			return 2;
	}
}

function rhythmStepToCellState(step: RhythmStep): GridCellState {
	switch (step) {
		case 0:
			return "rest";
		case 1:
			return "hit";
		case 2:
			return "accent";
	}
}

export function toRhythmPattern(
	grid: RhythmGrid,
	timestamps?: { readonly createdAt: string; readonly updatedAt: string },
): RhythmPattern {
	const now = new Date().toISOString();
	const createdAt = timestamps?.createdAt ?? now;
	const updatedAt = timestamps?.updatedAt ?? now;

	const lanes: RhythmLane[] = grid.lanes.map((lane) => ({
		id: lane.id,
		label: lane.label,
		role: lane.role,
		steps: lane.steps.map(cellStateToRhythmStep),
	}));

	return parseRhythmPattern({
		id: grid.id,
		name: grid.name,
		meter: grid.meter,
		subdivision: grid.subdivision,
		bars: grid.bars,
		bpmRange: { min: grid.bpmRange.min, max: grid.bpmRange.max },
		lanes,
		genreIds: [...grid.genreIds],
		...(grid.notes !== undefined ? { notes: grid.notes } : {}),
		createdAt,
		updatedAt,
	});
}

function inferInstrumentFromLanes(lanes: readonly RhythmLane[]): RhythmInstrumentPreset {
	const ids = new Set(lanes.map((lane) => lane.id.toLowerCase()));

	if (ids.has("lh") || ids.has("rh")) {
		return "piano";
	}

	if (ids.has("surdo") || ids.has("tamborim") || ids.has("shaker")) {
		return "percussion";
	}

	return "guitar";
}

function inferHitLabel(lane: RhythmLane): string {
	switch (lane.id.toLowerCase()) {
		case "p":
			return "p";
		case "ima":
			return "ima";
		case "lh":
			return "LH";
		case "rh":
			return "RH";
		case "surdo":
			return "S";
		case "tamborim":
			return "T";
		case "shaker":
			return "sh";
		default:
			return lane.id.slice(0, 3);
	}
}

export function fromRhythmPattern(pattern: RhythmPattern): RhythmGrid {
	const parsed = parseRhythmPattern(pattern);
	const defaultBpm = Math.round((parsed.bpmRange.min + parsed.bpmRange.max) / 2);

	return {
		id: parsed.id,
		name: parsed.name,
		description: parsed.notes ?? `${parsed.meter} ${parsed.subdivision} · ${String(parsed.bars)} bars`,
		instrument: inferInstrumentFromLanes(parsed.lanes),
		meter: parsed.meter,
		subdivision: parsed.subdivision,
		bars: parsed.bars,
		defaultBpm,
		bpmRange: { min: parsed.bpmRange.min, max: parsed.bpmRange.max },
		genreIds: [...parsed.genreIds],
		lanes: parsed.lanes.map((lane) => ({
			id: lane.id,
			label: lane.label,
			subtitle: lane.role,
			role: lane.role,
			hitLabel: inferHitLabel(lane),
			steps: lane.steps.map(rhythmStepToCellState),
		})),
		...(parsed.notes !== undefined ? { notes: parsed.notes } : {}),
	};
}

export const PRESET_GROOVES: readonly RhythmGrid[] = [
	{
		id: "bossa-nova-batida",
		name: "Bossa Nova batida",
		description: "João Gilberto 2-bar pattern · Thumb p on beats, fingers i-m-a syncopated",
		instrument: "guitar",
		meter: "4/4",
		subdivision: "sixteenth",
		bars: 2,
		defaultBpm: 92,
		bpmRange: { min: 76, max: 128 },
		genreIds: ["bossa-nova"],
		notes: "Used in Chega de Saudade, Corcovado, and Garota de Ipanema.",
		lanes: [
			{
				id: "p",
				label: "Thumb (p)",
				subtitle: "Bass · D3 / A2",
				role: "thumb",
				hitLabel: "p",
				steps: parseStepPattern("o... ..o. o... ..o. | o... ..o. o... ..o."),
			},
			{
				id: "ima",
				label: "Fingers (i-m-a)",
				subtitle: "Chord pluck",
				role: "chord",
				hitLabel: "ima",
				steps: parseStepPattern("..>. .o.. ..x. .>.. | ..>. .o.. ..x. .>.."),
			},
		],
	},
	{
		id: "samba-telecoteco",
		name: "Samba telecoteco",
		description: "Classic 2-bar samba tamborim phrase over surdo and shaker",
		instrument: "percussion",
		meter: "2/4",
		subdivision: "sixteenth",
		bars: 2,
		defaultBpm: 104,
		bpmRange: { min: 86, max: 136 },
		genreIds: ["samba"],
		notes: "Surdo marks beat 2; tamborim drives the syncopated 2-bar telecoteco clave.",
		lanes: [
			{
				id: "surdo",
				label: "Surdo",
				subtitle: "Muted 1 / open 2",
				role: "bass",
				hitLabel: "S",
				steps: parseStepPattern("x... >... | x... >..."),
			},
			{
				id: "tamborim",
				label: "Tamborim",
				subtitle: "Telecoteco phrase",
				role: "lead",
				hitLabel: "T",
				steps: parseStepPattern(">..o .o.> | .o.o >..o"),
			},
			{
				id: "shaker",
				label: "Shaker",
				subtitle: "16th swing drive",
				role: "shaker",
				hitLabel: "sh",
				steps: parseStepPattern("o.xo o.xo | o.xo o.xo"),
			},
		],
	},
	{
		id: "partido-alto",
		name: "Partido Alto",
		description: "2-bar syncopated Rio samba groove with strong 3:2 cross feel",
		instrument: "percussion",
		meter: "2/4",
		subdivision: "sixteenth",
		bars: 2,
		defaultBpm: 98,
		bpmRange: { min: 82, max: 124 },
		genreIds: ["samba", "partido-alto"],
		notes: "Emphasizes the anticipated off-beat accents across the barline.",
		lanes: [
			{
				id: "surdo",
				label: "Surdo",
				subtitle: "Low pulse",
				role: "bass",
				hitLabel: "S",
				steps: parseStepPattern("o..x >... | o..x >..."),
			},
			{
				id: "tamborim",
				label: "Tamborim",
				subtitle: "Partido alto accent",
				role: "lead",
				hitLabel: "T",
				steps: parseStepPattern("..>. .o.> | .o.. >..o"),
			},
			{
				id: "shaker",
				label: "Shaker",
				subtitle: "Ghost 16ths",
				role: "shaker",
				hitLabel: "sh",
				steps: parseStepPattern("oxox oxox | oxox oxox"),
			},
		],
	},
	{
		id: "baiao",
		name: "Baião",
		description: "Nordeste zabumba & violão cell · dotted-eighth bass with crisp off-beat",
		instrument: "guitar",
		meter: "2/4",
		subdivision: "sixteenth",
		bars: 2,
		defaultBpm: 108,
		bpmRange: { min: 88, max: 136 },
		genreIds: ["baiao"],
		notes: "Thumb outlines the zabumba 1 – a – & pattern while fingers snap the triangle accent.",
		lanes: [
			{
				id: "p",
				label: "Thumb (p)",
				subtitle: "Zabumba bass",
				role: "thumb",
				hitLabel: "p",
				steps: parseStepPattern(">..o ..o. | >..o ..o."),
			},
			{
				id: "ima",
				label: "Fingers (i-m-a)",
				subtitle: "Triangle / chord snap",
				role: "chord",
				hitLabel: "ima",
				steps: parseStepPattern("..x. >..x | ..x. >..x"),
			},
		],
	},
	{
		id: "jazz-swing-triplet",
		name: "Jazz Swing Triplet",
		description: "2-bar 4/4 triplet swing feel · LH walking pulse & RH syncopated comping",
		instrument: "piano",
		meter: "4/4",
		subdivision: "triplet",
		bars: 2,
		defaultBpm: 126,
		bpmRange: { min: 92, max: 190 },
		genreIds: ["jazz"],
		notes: "Triplet grid highlights the skip-beat 'a' of 2 and 4.",
		lanes: [
			{
				id: "lh",
				label: "Left Hand (LH)",
				subtitle: "Walking bass / roots",
				role: "bass",
				hitLabel: "LH",
				steps: parseStepPattern("o.. >.. o.. >.. | o.. >.. o.. >.."),
			},
			{
				id: "rh",
				label: "Right Hand (RH)",
				subtitle: "Charleston & skip comp",
				role: "chord",
				hitLabel: "RH",
				steps: parseStepPattern("..> ..o ..x .o. | .>. ..o ... ..>"),
			},
		],
	},
];

export function getPresetGroove(id: string): RhythmGrid | undefined {
	return PRESET_GROOVES.find((groove) => groove.id === id);
}
