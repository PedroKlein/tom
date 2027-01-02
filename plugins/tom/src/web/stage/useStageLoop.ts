import { useState } from "react";
import type { StemMixer } from "../../audio/index.ts";
import type { SongSection } from "../../domain/index.ts";
import type { BarLoopSelection, FocusBarRange } from "../../notation/index.ts";
import { type StageLoop, sectionAt } from "../../stages/stage-control.ts";

export interface StageLoopState {
	readonly range: FocusBarRange | null;
	readonly sectionId: string | null;
	readonly label: string | null;
	readonly looped: Omit<StageLoop, "startSec" | "endSec"> | null;
	readonly loopSection: (section: SongSection) => void;
	readonly loopBars: (selection: BarLoopSelection) => void;
	readonly focusBars: (range: FocusBarRange) => void;
	readonly set: (loop: StageLoop | null) => void;
	readonly toggleAt: (timeSec: number) => void;
}

export function useStageLoop(
	mixer: StemMixer,
	sections: readonly SongSection[],
	seek: (timeSec: number) => void,
	onLoop?: (startBar: number | undefined) => void,
): StageLoopState {
	const [range, setRange] = useState<FocusBarRange | null>(null);
	const [sectionId, setSectionId] = useState<string | null>(null);
	const [bounded, setBounded] = useState(false);

	const set = (loop: StageLoop | null): void => {
		setSectionId(loop?.sectionId ?? null);
		setBounded(loop !== null);

		setRange(
			loop?.startBar !== undefined && loop.endBar !== undefined
				? { startBar: loop.startBar, endBar: loop.endBar }
				: null,
		);

		if (loop !== null) {
			onLoop?.(loop.startBar);
			seek(loop.startSec);
		}

		mixer.setLoopBounds(loop === null ? null : { startSec: loop.startSec, endSec: loop.endSec });
	};

	const loopSection = (section: SongSection): void => {
		if (sectionId === section.id) {
			set(null);

			return;
		}

		set({
			label: section.label,
			startSec: section.startSec,
			endSec: section.endSec,
			sectionId: section.id,
			...(section.startBar !== undefined && section.endBar !== undefined
				? { startBar: section.startBar, endBar: section.endBar }
				: {}),
		});
	};

	const section = sections.find((entry) => entry.id === sectionId);
	let label: string | null = null;

	if (section !== undefined) {
		label = section.label;
	} else if (range !== null) {
		label = `${String(range.startBar)}–${String(range.endBar)}`;
	}

	return {
		range,
		sectionId,
		label,
		looped:
			label === null || !bounded ? null : { label, ...(range ?? {}), ...(sectionId === null ? {} : { sectionId }) },
		loopSection,
		set,
		loopBars: (selection) => {
			setSectionId(null);
			setBounded(true);
			setRange({ startBar: selection.startBar, endBar: selection.endBar });
			mixer.setLoopBounds({ startSec: selection.startSec, endSec: selection.endSec });
		},
		focusBars: (next) => {
			setSectionId(null);
			setBounded(false);
			setRange(next);
		},
		toggleAt: (timeSec) => {
			if (bounded || range !== null) {
				set(null);

				return;
			}

			const current = sectionAt(sections, timeSec) ?? sections.at(-1);

			if (current !== undefined) {
				loopSection(current);
			}
		},
	};
}
