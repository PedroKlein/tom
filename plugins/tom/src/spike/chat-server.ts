// Throwaway spike (branch spike/embedded-session-chat). The place and sessions are kept in memory: a real build stores
// them, as the onboarding plugin's OnboardingStore does, and checks that they were not archived.
import type { Ctx, FacetHost, PersonId, PiRoamPrincipal, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { admitOwner, makeThing, makeWorkspace, Things, workspaceServer } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { MusicSessionKind, TomApp } from "../../contract.ts";
import { TomChatSpike, TomPlaceSpike } from "./chat-contract.ts";

export function serveChatSpike(host: FacetHost<PiRoamPrincipal>): void {
	workspaceServer(host, TomPlaceSpike, {
		making: async () => Promise.resolve({ opensWith: { kind: "app", app: TomApp } }),
	});

	const places = new Map<PersonId, Promise<WorkspaceId>>();
	const sessions = new Map<string, Promise<WorkspaceId>>();

	host.serve(
		TomChatSpike,
		(_params, principal) => {
			const { person } = principal as Extract<PiRoamPrincipal, { kind: "person" }>;
			const by = { kind: "person", person } as const;

			const placeOf = async (ctx: Ctx<PiRoamPrincipal>) => {
				let place = places.get(person);
				if (place === undefined) {
					place = (async () => {
						const things = await ctx.get(Things, {});
						const pi = await things.pi({}, ctx);

						const { workspace } = await makeWorkspace(
							things,
							TomPlaceSpike,
							{ workspace: pi, name: "Tom", input: {}, by },
							ctx,
						);

						await makeThing(things, MusicSessionKind, { workspace, name: "Tom", input: {}, by }, ctx);

						return workspace;
					})();

					places.set(person, place);
				}

				return place;
			};

			return {
				open: async ({ topic }, ctx) => {
					const key = `${person}:${topic ?? ""}`;
					let session = sessions.get(key);
					if (session === undefined) {
						session = (async () => {
							const place = await placeOf(ctx);
							const things = await ctx.get(Things, {});

							const { workspace } = await makeWorkspace(
								things,
								SessionWorkspace,
								{ workspace: place, name: topic ?? "Tom home", input: {}, by },
								ctx,
							);

							return workspace;
						})();

						sessions.set(key, session);
					}

					return session;
				},
			};
		},
		{ admit: admitOwner },
	);
}
