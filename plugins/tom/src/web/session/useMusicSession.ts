import { idOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { type MusicSessionContext, MusicSessionKind } from "../../../contract.ts";

const MUSIC_SESSION_FILTER = { kind: MusicSessionKind } as const;
const CONTEXT_READ = ["context"] as const;

export interface ActiveMusicSession {
	readonly active: boolean;
	readonly context: MusicSessionContext | undefined;
}

export function useMusicSession(workspace: WorkspaceId): ActiveMusicSession {
	const listed = useThings(workspace, MUSIC_SESSION_FILTER);

	const nearestId =
		listed.kind === "ready" ? listed.rows.flatMap((row) => idOf(MusicSessionKind, row) ?? []).at(-1) : undefined;

	const held = useThing(MusicSessionKind, workspace, nearestId, CONTEXT_READ);

	if (held.kind !== "ready") {
		return { active: false, context: undefined };
	}

	return {
		active: true,
		context: held.held.data.context,
	};
}
