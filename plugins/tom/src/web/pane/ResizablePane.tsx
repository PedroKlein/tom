import { nullable, num } from "@earendil-works/pi-roam/v1";
import { plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import {
	type CSSProperties,
	type JSX,
	type KeyboardEvent,
	type PointerEvent,
	type ReactNode,
	useRef,
	useState,
} from "react";
import "./pane.css";

const PaneWidth = plugin("pedroklein.tom").pageSlot<number | null>("pane-width", {
	initial: null,
	stored: { version: 1, schema: nullable(num()) },
});

const KEY_STEP = 16;
const KEY_STEP_LARGE = 64;

export interface ResizablePaneProps {
	readonly id: string;
	readonly label: string;
	readonly defaultWidth: number;
	readonly minWidth: number;
	readonly maxWidth: number;
	readonly children: ReactNode;
}

export function ResizablePane({
	id,
	label,
	defaultWidth,
	minWidth,
	maxWidth,
	children,
}: ResizablePaneProps): JSX.Element {
	const [kept, keep] = usePageSlot(PaneWidth, id);
	const [dragged, setDragged] = useState<number | undefined>(undefined);
	const pane = useRef<HTMLDivElement>(null);
	const clamp = (px: number): number => Math.round(Math.min(maxWidth, Math.max(minWidth, px)));
	const width = clamp(dragged ?? kept ?? defaultWidth);

	const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
		if (event.button !== 0 || pane.current === null) {
			return;
		}

		event.preventDefault();
		const handle = event.currentTarget;
		handle.focus();
		handle.setPointerCapture(event.pointerId);
		const from = event.clientX;
		const start = pane.current.getBoundingClientRect().width;
		const at = (clientX: number): number => clamp(start - (clientX - from));

		const move = (moved: globalThis.PointerEvent): void => {
			setDragged(at(moved.clientX));
		};

		const end = (ended: globalThis.PointerEvent): void => {
			handle.removeEventListener("pointermove", move);
			handle.removeEventListener("pointerup", end);
			handle.removeEventListener("pointercancel", end);
			keep(at(ended.clientX));
			setDragged(undefined);
		};

		handle.addEventListener("pointermove", move);
		handle.addEventListener("pointerup", end);
		handle.addEventListener("pointercancel", end);
	};

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
		const step = event.shiftKey ? KEY_STEP_LARGE : KEY_STEP;

		const next = {
			ArrowLeft: width + step,
			ArrowRight: width - step,
			Home: minWidth,
			End: maxWidth,
		}[event.key];

		if (next === undefined) {
			return;
		}

		event.preventDefault();
		keep(clamp(next));
	};

	return (
		<div
			ref={pane}
			className="tom-pane"
			data-tom-pane={id}
			style={{ "--tom-pane-width": `${String(width)}px` } as CSSProperties}
		>
			{/* biome-ignore lint/a11y/useSemanticElements: a focusable separator is the ARIA splitter pattern; <hr> takes no focus. */}
			<div
				className="tom-pane-handle"
				role="separator"
				tabIndex={0}
				aria-label={label}
				aria-orientation="vertical"
				aria-valuemin={minWidth}
				aria-valuemax={maxWidth}
				aria-valuenow={width}
				data-tom-pane-handle={id}
				data-name={label}
				data-dragging={dragged === undefined ? undefined : "true"}
				onPointerDown={onPointerDown}
				onKeyDown={onKeyDown}
			/>
			{children}
		</div>
	);
}
