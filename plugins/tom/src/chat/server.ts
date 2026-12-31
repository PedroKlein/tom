import type { Ctx, FacetHost, PiRoamPrincipal, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { admitOwner, makeThing, makeWorkspace, Things, workspaceServer } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { MusicSessionKind, TomApp, TomChat, TomPlace } from "../../contract.ts";
import { serveTomChatStore, TomChatStore } from "./store.ts";

const PLACE_SLOT = "place";
const HOME_SLOT = "home";
const HOME_NAME = "Tom";

function topicSlot(topic: string): string {
	return `topic:${topic}`;
}

async function isLive(workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const things = await ctx.get(Things, {});
	const [state] = await things.archivedOf({ workspaces: [workspace] }, ctx);

	return state?.archived === false;
}

export function serveTomChat(host: FacetHost<PiRoamPrincipal>): void {
	serveTomChatStore(host);

	workspaceServer(host, TomPlace, {
		making: async () => Promise.resolve({ opensWith: { kind: "app", app: TomApp } }),
	});

	host.serve(
		TomChat,
		(_params, principal, _admitted, self) => {
			const { person } = principal as Extract<PiRoamPrincipal, { kind: "person" }>;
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

			return {
				open: async ({ topic, title }, ctx) =>
					oneAtATime(async () =>
						topic === undefined ? open(HOME_SLOT, HOME_NAME, ctx) : open(topicSlot(topic), title ?? topic, ctx),
					),
			};
		},
		{ admit: admitOwner },
	);
}
