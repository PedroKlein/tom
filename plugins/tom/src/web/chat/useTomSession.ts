import { BACKGROUND_CONTEXT, type Context, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useState } from "react";
import { TomChat } from "../../../contract.ts";

const NO_READ = [] as const;

export interface TomTopicRef {
	readonly id: string;
	readonly title: string;
	readonly studyCount: number;
}

export type TomSessionState =
	| { readonly kind: "loading" }
	| { readonly kind: "ready"; readonly workspace: WorkspaceId }
	| { readonly kind: "failed"; readonly error: string };

export interface TomSession {
	readonly state: TomSessionState;
	readonly reset: ((ctx: Context) => Promise<void>) | undefined;
}

export interface TomChatTarget {
	readonly topic?: string;
	readonly song?: string;
}

function slotOf(target: TomChatTarget): string {
	if (target.song !== undefined) {
		return `song:${target.song}`;
	}

	return target.topic ?? "";
}

function inputOf(slot: string): TomChatTarget {
	if (slot.startsWith("song:")) {
		return { song: slot.slice("song:".length) };
	}

	return slot === "" ? {} : { topic: slot };
}

export function useTomSession(target: TomChatTarget, enabled: boolean): TomSession {
	const chat = useHeld(TomChat, {}, NO_READ);
	const open = chat.kind === "ready" && enabled ? chat.held.plain.open : undefined;
	const remake = chat.kind === "ready" ? chat.held.plain.reset : undefined;
	const slot = slotOf(target);
	const [made, setMade] = useState<Readonly<Record<string, WorkspaceId>>>({});
	const [failed, setFailed] = useState<Readonly<Record<string, string>>>({});
	const workspace = made[slot];

	useEffect(() => {
		if (open === undefined || workspace !== undefined) {
			return;
		}

		let current = true;

		open(inputOf(slot), BACKGROUND_CONTEXT).then(
			(session) => {
				if (current) {
					setMade((known) => ({ ...known, [slot]: session }));
				}
			},
			(error: unknown) => {
				if (current) {
					setFailed((known) => ({ ...known, [slot]: error instanceof Error ? error.message : String(error) }));
				}
			},
		);

		return () => {
			current = false;
		};
	}, [open, slot, workspace]);

	const resetSlot = useCallback(
		async (ctx: Context) => {
			if (remake === undefined) {
				return;
			}

			const session = await remake(inputOf(slot), ctx);

			setMade((known) => ({ ...known, [slot]: session }));
		},
		[remake, slot],
	);

	const reset = workspace === undefined || remake === undefined ? undefined : resetSlot;

	if (workspace !== undefined) {
		return { state: { kind: "ready", workspace }, reset };
	}

	const error = failed[slot] ?? (chat.kind === "failed" ? chat.error : undefined);

	if (error !== undefined || chat.kind === "unavailable") {
		return { state: { kind: "failed", error: error ?? "" }, reset };
	}

	return { state: { kind: "loading" }, reset };
}
