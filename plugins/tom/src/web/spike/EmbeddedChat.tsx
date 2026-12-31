// Throwaway spike (branch spike/embedded-session-chat): Tom's own app view showing a Tom-made session through Pi
// Roam's native transcript and composer, a topic switch moving to that topic's session. Not for main.
import { BACKGROUND_CONTEXT, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	AttachDrop,
	SessionComposer,
	type SessionComposerHandle,
	Transcript,
	TranscriptDock,
	useMarkRead,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type JSX, useEffect, useRef, useState } from "react";
import { TomChatSpike } from "../../spike/chat-contract.ts";

const NO_READ = [] as const;
const TOPICS = [undefined, "Bossa comping"] as const;

function Chat({ workspace }: { readonly workspace: WorkspaceId }): JSX.Element {
	const session = sessionOf(workspace);
	const hold = useMainConversation(session);
	const main = hold.kind === "ready" ? hold.main : undefined;
	const feed = useHeld(AgentConversation, main === undefined ? undefined : { session, conversation: main }, NO_READ);
	const writes = feed.kind === "ready" && feed.held.can.send !== undefined;
	const composer = useRef<SessionComposerHandle>(null);
	const { onShown } = useMarkRead(session);

	return (
		<AttachDrop to={composer}>
			<section
				data-spike-session={workspace}
				style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
			>
				<Transcript conversation={main} onShown={onShown} session={session} />
				<TranscriptDock>
					{writes && main !== undefined ? (
						<SessionComposer conversation={main} key={main} ref={composer} session={session} />
					) : null}
				</TranscriptDock>
			</section>
		</AttachDrop>
	);
}

export function EmbeddedChatSpike(): JSX.Element {
	const chat = useHeld(TomChatSpike, {}, NO_READ);
	const [topic, setTopic] = useState<string | undefined>(undefined);
	const [made, setMade] = useState<Readonly<Record<string, WorkspaceId>>>({});
	const [error, setError] = useState<string | undefined>(undefined);
	const open = chat.kind === "ready" ? chat.held.plain.open : undefined;
	const key = topic ?? "";
	const workspace = made[key];

	useEffect(() => {
		if (open === undefined || workspace !== undefined) {
			return;
		}

		open(topic === undefined ? {} : { topic }, BACKGROUND_CONTEXT).then(
			(session) => {
				setMade((known) => ({ ...known, [key]: session }));
			},
			(failed: unknown) => {
				setError(String(failed));
			},
		);
	}, [open, topic, key, workspace]);

	return (
		<main
			className="tom-root"
			data-spike-chat=""
			style={{ display: "flex", flexDirection: "column", height: "100%" }}
		>
			<nav style={{ display: "flex", gap: 8, padding: 8 }}>
				{TOPICS.map((value) => (
					<button
						data-spike-topic={value ?? "home"}
						key={value ?? "home"}
						onClick={() => {
							setTopic(value);
						}}
						type="button"
					>
						{value ?? "Home"}
					</button>
				))}
			</nav>
			{error === undefined ? null : <p role="alert">{error}</p>}
			{workspace === undefined ? null : <Chat key={workspace} workspace={workspace} />}
		</main>
	);
}
