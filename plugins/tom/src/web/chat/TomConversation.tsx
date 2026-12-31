import { sessionOf, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AgentConversation, SessionPresence } from "@earendil-works/pi-roam/v1/sessions";
import { ErrorLine, NotAvailable, type SidePartToken, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	AttachDrop,
	SessionComposer,
	type SessionComposerHandle,
	type SessionSide,
	SessionSideProvider,
	Transcript,
	TranscriptDock,
	useMarkRead,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type JSX, type ReactNode, type RefObject, useId, useMemo } from "react";

const NO_READ = [] as const;

export interface TomConversationProps {
	readonly workspace: WorkspaceId;
	readonly composer: RefObject<SessionComposerHandle | null>;
	readonly intro?: ReactNode;
	readonly belowComposer?: ReactNode;
	readonly onOpen: (thing: ThingId) => void;
	readonly onAnswered: () => void;
}

export function TomConversation({
	workspace,
	composer,
	intro,
	belowComposer,
	onOpen,
	onAnswered,
}: TomConversationProps): JSX.Element {
	const session = sessionOf(workspace);
	const area = useId();

	const side = useMemo<SessionSide>(
		() => ({
			area,
			open: (target: SidePartToken<unknown> | ThingId) => {
				if (typeof target === "string") {
					onOpen(target);
				}
			},
		}),
		[area, onOpen],
	);

	const mainHold = useMainConversation(session);
	const main = mainHold.kind === "ready" ? mainHold.main : undefined;
	const feed = useHeld(AgentConversation, main === undefined ? undefined : { session, conversation: main }, NO_READ);
	const writes = feed.kind === "ready" && feed.held.can.send !== undefined;
	const { onShown, error } = useMarkRead(session);

	useHeld(SessionPresence, { session }, NO_READ);

	return (
		<SessionSideProvider value={side}>
			<AttachDrop to={composer}>
				<section
					className="tom-chat-col"
					data-name="Tom chat"
					data-tom-chat-session={workspace}
					data-tom-chat-intro={intro === undefined ? undefined : "true"}
				>
					{error === undefined ? null : <ErrorLine text={error} />}
					{mainHold.kind === "failed" ? <ErrorLine text={mainHold.error} /> : null}
					{mainHold.kind === "unavailable" ? <NotAvailable /> : null}
					{intro}
					<div className="tom-chat-log">
						<Transcript
							conversation={main}
							onPickModel={writes ? () => composer.current?.pickModel() : undefined}
							onQuote={writes ? (quote) => composer.current?.quote(quote) : undefined}
							onShown={(answeredAt) => {
								onShown(answeredAt);
								onAnswered();
							}}
							session={session}
						/>
					</div>
					<TranscriptDock>
						{writes && main !== undefined ? (
							<SessionComposer conversation={main} key={main} ref={composer} session={session} />
						) : null}
						{belowComposer}
					</TranscriptDock>
				</section>
			</AttachDrop>
		</SessionSideProvider>
	);
}
