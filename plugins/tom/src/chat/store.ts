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

const SessionRows = tomPlugin.table("chat-sessions", {
	version: 1,
	columns: { workspace: WorkspaceId, person: PersonId, slot: str(), continuedTo: str() },
	key: ["workspace"],
});

const Kept = obj({ workspace: WorkspaceId, place: WorkspaceId });

export const TomChatStore = tomPlugin.local("chat-store", {
	version: 1,
	params: {},
	members: {
		sessionOf: method(
			obj({ workspace: WorkspaceId }),
			nullable(obj({ person: PersonId, slot: str(), continuedTo: nullable(WorkspaceId) })),
		),
		continueTo: method(obj({ workspace: WorkspaceId, to: WorkspaceId })),
		workspaceOf: method(obj({ person: PersonId, slot: SlotSchema }), nullable(Kept)),
		keep: method(obj({ person: PersonId, slot: SlotSchema, workspace: WorkspaceId, place: WorkspaceId })),
	},
});

export function serveTomChatStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(TomChatStore, (_params, self) => {
		const rows = self.table(ChatRows);
		const sessions = self.table(SessionRows);

		return {
			sessionOf: async ({ workspace }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(sessions, { workspace });

					return row === undefined
						? null
						: {
								person: row.person,
								slot: row.slot,
								continuedTo: row.continuedTo.length > 0 ? (row.continuedTo as typeof workspace) : null,
							};
				}, ctx),
			continueTo: async ({ workspace, to }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(sessions, { workspace });
					if (row !== undefined) {
						tx.put(sessions, { ...row, continuedTo: to });
					}

					return null;
				}, ctx),
			workspaceOf: async ({ person, slot }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(rows, { person, slot });

					return row === undefined ? null : { workspace: row.workspace, place: row.place };
				}, ctx),
			keep: async ({ person, slot, workspace, place }, ctx) =>
				self.tx(async (tx) => {
					tx.put(rows, { person, slot, workspace, place });

					if (slot !== "place" && (await tx.get(sessions, { workspace })) === undefined) {
						tx.put(sessions, { person, slot, workspace, continuedTo: "" });
					}

					return null;
				}, ctx),
		};
	});
}
