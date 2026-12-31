import {
	type FacetHost,
	method,
	nullable,
	obj,
	PersonId,
	type PiRoamPrincipal,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { tomPlugin } from "../../plugin.ts";

const SlotSchema = str({ min: 1, max: 160 });

const ChatRows = tomPlugin.table("chat-workspaces", {
	version: 1,
	columns: {
		person: PersonId,
		slot: str(),
		workspace: WorkspaceId,
		place: WorkspaceId,
	},
	key: ["person", "slot"],
});

const Kept = obj({ workspace: WorkspaceId, place: WorkspaceId });

export const TomChatStore = tomPlugin.local("chat-store", {
	version: 1,
	params: {},
	members: {
		workspaceOf: method(obj({ person: PersonId, slot: SlotSchema }), nullable(Kept)),
		keep: method(obj({ person: PersonId, slot: SlotSchema, workspace: WorkspaceId, place: WorkspaceId })),
	},
});

export function serveTomChatStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(TomChatStore, (_params, self) => {
		const rows = self.table(ChatRows);

		return {
			workspaceOf: async ({ person, slot }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(rows, { person, slot });

					return row === undefined ? null : { workspace: row.workspace, place: row.place };
				}, ctx),
			keep: async ({ person, slot, workspace, place }, ctx) =>
				self.tx(async (tx) => {
					tx.put(rows, { person, slot, workspace, place });

					return Promise.resolve(null);
				}, ctx),
		};
	});
}
