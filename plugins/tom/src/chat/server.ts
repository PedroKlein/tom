import {
	type Ctx,
	type FacetHost,
	invalid,
	method,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	Workspace,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, makeThing, makeWorkspace, Things, workspaceServer } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { MusicSessionKind, TomApp, TomChat, TomPlace, TopicIdSchema } from "../../contract.ts";
import { tomPlugin } from "../../plugin.ts";
import { StudyConflictError, TopicStore } from "../library/index.ts";
import { TomLibraryStore } from "../store/index.ts";
import { serveTomChatStore, TomChatStore } from "./store.ts";

const PLACE_SLOT = "place";
const HOME_SLOT = "home";
const HOME_NAME = "Tom";

function topicSlot(topic: string): string {
	return `topic:${topic}`;
}

export const SONG_SLOT_PREFIX = "song:";

function songSlot(song: string): string {
	return `${SONG_SLOT_PREFIX}${song}`;
}

async function isLive(workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const things = await ctx.get(Things, {});
	const [state] = await things.archivedOf({ workspaces: [workspace] }, ctx);

	return state?.archived === false;
}

async function noteSession(topics: TopicStore, id: string, sessionId: string): Promise<void> {
	for (let attempt = 0; ; attempt += 1) {
		const topic = await topics.getTopic(id);

		if (topic === undefined || topic.sessionId === sessionId) {
			return;
		}

		try {
			await topics.updateTopic(id, topic.revision, { sessionId });

			return;
		} catch (error) {
			if (!(error instanceof StudyConflictError) || attempt >= 2) {
				throw error;
			}
		}
	}
}

export const TomChatOpener = tomPlugin.local("chat-opener", {
	version: 1,
	params: { person: PersonId },
	members: {
		open: method(obj({ topic: opt(TopicIdSchema), song: opt(TopicIdSchema) }), WorkspaceId),
		reset: method(obj({ topic: opt(TopicIdSchema), song: opt(TopicIdSchema) }), WorkspaceId),
	},
});

export function serveTomChat(
	host: FacetHost<PiRoamPrincipal>,
	libraryDir: (ctx: Ctx<PiRoamPrincipal>) => Promise<string>,
): void {
	serveTomChatStore(host);

	workspaceServer(host, TomPlace, {
		making: async () => Promise.resolve({ opensWith: { kind: "app", app: TomApp } }),
	});

	host.serve(TomChatOpener, ({ person }, self) => {
		const by = { kind: "person", person } as const;
		const store = self.get(TomChatStore, {});
		// One open at a time for this person: two at once would each find nothing stored and make a place or session.
		let queue: Promise<unknown> = Promise.resolve();

		const oneAtATime = async <T>(fn: () => Promise<T>): Promise<T> => {
			const run = queue.then(fn);

			queue = run.then(
				() => undefined,
				() => undefined,
			);

			return run;
		};

		const placeOf = async (ctx: Ctx<PiRoamPrincipal>): Promise<WorkspaceId> => {
			const kept = await store.workspaceOf({ person, slot: PLACE_SLOT }, ctx);

			if (kept !== null && (await isLive(kept.workspace, ctx))) {
				return kept.workspace;
			}

			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);

			const { workspace } = await makeWorkspace(
				things,
				TomPlace,
				{ workspace: pi, name: HOME_NAME, input: {}, by },
				ctx,
			);

			await makeThing(things, MusicSessionKind, { workspace, name: HOME_NAME, input: {}, by }, ctx);
			await store.keep({ person, slot: PLACE_SLOT, workspace, place: pi }, ctx);

			return workspace;
		};

		const open = async (slot: string, name: string, ctx: Ctx<PiRoamPrincipal>): Promise<WorkspaceId> => {
			const place = await placeOf(ctx);
			const kept = await store.workspaceOf({ person, slot }, ctx);

			if (kept?.place === place && (await isLive(kept.workspace, ctx))) {
				await store.keep({ person, slot, workspace: kept.workspace, place }, ctx);

				return kept.workspace;
			}

			const things = await ctx.get(Things, {});

			const { workspace } = await makeWorkspace(
				things,
				SessionWorkspace,
				{ workspace: place, name, input: {}, by },
				ctx,
			);

			await store.keep({ person, slot, workspace, place }, ctx);

			return workspace;
		};

		const archive = async (slot: string, ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
			const kept = await store.workspaceOf({ person, slot }, ctx);

			if (kept === null || !(await isLive(kept.workspace, ctx))) {
				return;
			}

			const parent = await ctx.get(Workspace, { workspace: kept.place });

			try {
				const move = withTicks(parent, "move");

				if (move === undefined) {
					throw invalid("args", "Tom can't archive this chat here.");
				}

				await move.archiveWorkspace({ workspace: kept.workspace, archived: true }, ctx);
			} finally {
				parent.release();
			}
		};

		const openSong = async (id: string, fresh: boolean, ctx: Ctx<PiRoamPrincipal>): Promise<WorkspaceId> => {
			const song = await new TomLibraryStore(await libraryDir(ctx)).getSong(id);

			if (song === undefined) {
				throw invalid("args", `Tom has no song "${id}".`);
			}

			if (fresh) {
				await archive(songSlot(song.id), ctx);
			}

			return open(songSlot(song.id), song.title, ctx);
		};

		const openChat = async (
			{ topic, song }: { readonly topic?: string; readonly song?: string },
			fresh: boolean,
			ctx: Ctx<PiRoamPrincipal>,
		) =>
			oneAtATime(async () => {
				if (topic !== undefined && song !== undefined) {
					throw invalid("args", "Tom opens a topic's chat or a song's, not both.");
				}

				if (song !== undefined) {
					return openSong(song, fresh, ctx);
				}

				if (topic === undefined) {
					if (fresh) {
						await archive(HOME_SLOT, ctx);
					}

					return open(HOME_SLOT, HOME_NAME, ctx);
				}

				const topics = new TopicStore(await libraryDir(ctx));
				const found = await topics.getTopic(topic);

				if (found === undefined) {
					throw invalid("args", `Tom has no topic "${topic}".`);
				}

				if (fresh) {
					await archive(topicSlot(found.id), ctx);
				}

				const workspace = await open(topicSlot(found.id), found.title, ctx);

				await noteSession(topics, found.id, workspace);

				return workspace;
			});

		return {
			open: async (input, ctx) => openChat(input, false, ctx),
			reset: async (input, ctx) => openChat(input, true, ctx),
		};
	});

	host.serve(
		TomChat,
		(_params, principal, _admitted, self) => {
			const person = (principal as Extract<PiRoamPrincipal, { kind: "person" }>).person;
			const opener = self.get(TomChatOpener, { person });

			return {
				open: async (input, ctx) => opener.open(input, ctx),
				reset: async (input, ctx) => opener.reset(input, ctx),
			};
		},
		{ admit: admitOwner },
	);
}
