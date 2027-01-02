import { BACKGROUND_CONTEXT, type Static, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useRef, useState } from "react";
import { type StageLiveSchema, TomStage } from "../../../contract.ts";
import type { StageHandler, StageLive } from "../../stages/stage-control.ts";
import type { StageControl } from "../stage/index.ts";

const REPORT_MS = 500;
const HEARTBEAT_MS = 2000;
const SETTLE_MS = 120;
const COMMANDS = ["commands"] as const;

export interface PageStageControl extends StageControl {
	readonly handler: () => StageHandler | undefined;
}

export function createStageControl(): PageStageControl {
	let current: StageHandler | undefined;

	return {
		attach: (handler) => {
			current = handler;

			return () => {
				if (current === handler) {
					current = undefined;
				}
			};
		},
		handler: () => current,
	};
}

function finite(value: number): number {
	return Number.isFinite(value) && value > 0 ? Math.round(value * 10) / 10 : 0;
}

function wire(state: StageLive): Static<typeof StageLiveSchema> {
	return {
		...state,
		stems: state.stems.map((stem) => ({ ...stem })),
		timeSec: finite(state.timeSec),
		durationSec: finite(state.durationSec),
		...(state.loop === null
			? {}
			: { loop: { ...state.loop, startSec: finite(state.loop.startSec), endSec: finite(state.loop.endSec) } }),
	};
}

// The open Stage reports what it is doing to the song's Coach session, and runs the Coach's commands addressed to this
// page. Nothing is reported for a Stage without a song session.
export function useCoachLink(session: WorkspaceId | undefined, control: PageStageControl): StageLive | undefined {
	const held = useHeld(TomStage, session === undefined ? undefined : { session }, COMMANDS);
	const stage = held.kind === "ready" ? held.held.plain : undefined;
	const commands = held.kind === "ready" ? held.held.data.commands : undefined;
	const page = useMemo(() => globalThis.crypto.randomUUID(), []);
	const [seen, setSeen] = useState<StageLive>();
	const handled = useRef(new Set<string>());
	const acks = useRef(new Set<ReturnType<typeof globalThis.setTimeout>>());

	useEffect(() => {
		const pending = acks.current;

		return () => {
			for (const timer of pending) {
				globalThis.clearTimeout(timer);
			}
		};
	}, []);

	useEffect(() => {
		if (stage === undefined) {
			return undefined;
		}

		let sent = "";
		let sentAt = 0;
		let activeAt = Date.now();
		const used = new AbortController();

		// Which of the person's open Stages the Coach follows: the one they touched last.
		const touch = (): void => {
			if (globalThis.document.visibilityState === "visible") {
				activeAt = Date.now();
				sentAt = 0;
			}
		};

		for (const kind of ["pointerdown", "keydown", "visibilitychange"] as const) {
			globalThis.document.addEventListener(kind, touch, { capture: true, signal: used.signal });
		}

		globalThis.addEventListener("focus", touch, { signal: used.signal });

		const tick = (): void => {
			const state = control.handler()?.read();

			if (state === undefined) {
				return;
			}

			const shown = wire(state);
			const text = JSON.stringify(shown);

			if (text !== sent) {
				setSeen(shown);
			}

			if (text !== sent || Date.now() - sentAt >= HEARTBEAT_MS) {
				sent = text;
				sentAt = Date.now();
				stage.report({ page, activeAt, state: shown }, BACKGROUND_CONTEXT).catch(() => undefined);
			}
		};

		tick();
		const timer = globalThis.setInterval(tick, REPORT_MS);

		return () => {
			used.abort();
			globalThis.clearInterval(timer);
			stage.leave({ page }, BACKGROUND_CONTEXT).catch(() => undefined);
		};
	}, [control, page, stage]);

	useEffect(() => {
		if (stage === undefined || commands === undefined) {
			return;
		}

		for (const row of commands) {
			if (row.page !== page || handled.current.has(row.id)) {
				continue;
			}

			handled.current.add(row.id);
			let error: string | undefined;

			try {
				const handler = control.handler();

				if (handler === undefined) {
					throw new Error("the Stage is still loading");
				}

				handler.run(row.command);
			} catch (caught) {
				error = caught instanceof Error ? caught.message : String(caught);
			}

			// The Stage's own state (its loop label, its score views) shows after React renders the change.
			const timer = globalThis.setTimeout(() => {
				acks.current.delete(timer);
				const state = control.handler()?.read();

				stage
					.ack(
						{
							page,
							command: row.id,
							...(error === undefined ? {} : { error }),
							...(state === undefined ? {} : { state: wire(state) }),
						},
						BACKGROUND_CONTEXT,
					)
					.catch(() => undefined);
			}, SETTLE_MS);

			acks.current.add(timer);
		}
	}, [commands, control, page, stage]);

	return session === undefined ? undefined : seen;
}
