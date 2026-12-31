import { BACKGROUND_CONTEXT, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { TomChat } from "../../../contract.ts";

const NO_READ = [] as const;

export interface TomTopicRef {
	readonly id: string;
	readonly title: string;
}

export type TomSessionState =
	| { readonly kind: "loading" }
	| { readonly kind: "ready"; readonly workspace: WorkspaceId }
	| { readonly kind: "failed"; readonly error: string };

export function useTomSession(topic: TomTopicRef | undefined): TomSessionState {
	const chat = useHeld(TomChat, {}, NO_READ);
	const open = chat.kind === "ready" ? chat.held.plain.open : undefined;
	const slot = topic?.id ?? "";
	const title = topic?.title;
	const [made, setMade] = useState<Readonly<Record<string, WorkspaceId>>>({});
	const [failed, setFailed] = useState<Readonly<Record<string, string>>>({});
	const workspace = made[slot];

	useEffect(() => {
		if (open === undefined || workspace !== undefined) {
			return;
		}

		let current = true;
		const input = slot === "" ? {} : { topic: slot, ...(title === undefined ? {} : { title }) };

		open(input, BACKGROUND_CONTEXT).then(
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
	}, [open, slot, title, workspace]);

	if (workspace !== undefined) {
		return { kind: "ready", workspace };
	}

	const error = failed[slot] ?? (chat.kind === "failed" ? chat.error : undefined);

	if (error !== undefined || chat.kind === "unavailable") {
		return { kind: "failed", error: error ?? "" };
	}

	return { kind: "loading" };
}
