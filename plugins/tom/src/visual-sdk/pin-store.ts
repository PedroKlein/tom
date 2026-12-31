import type { TomLibraryStore } from "../store/library-store.ts";
import { wrapVisualHtmlDocument } from "./client.ts";
import {
	assertSafeVisualSegment,
	entityKindToCollection,
	type PinnedVisualSummary,
	type PinVisualInput,
	type VisualPinEntityKind,
	type VisualPinStorage,
	validatePinVisualInput,
} from "./protocol.ts";

export function createLibraryVisualPinStorage(store: TomLibraryStore): VisualPinStorage {
	return {
		async savePinnedVisual(rawInput: PinVisualInput): Promise<PinnedVisualSummary> {
			const input = validatePinVisualInput(rawInput);
			const collection = entityKindToCollection(input.entityKind);

			// For compositions, saveVisual writes strictly under compositions/<id>/visuals/<visualId>.html
			// and never mutates composition.json or human-authored lyrics-v*.md files.
			const standaloneHtml = wrapVisualHtmlDocument(input.html, {
				title: input.title,
				theme: "system",
			});

			const filePath = await store.saveVisual(collection, input.entityId, input.visualId, standaloneHtml);

			return {
				entityKind: input.entityKind,
				entityId: input.entityId,
				visualId: input.visualId,
				title: input.title,
				filePath,
			};
		},

		async readPinnedVisual(
			entityKind: VisualPinEntityKind,
			entityId: string,
			visualId: string,
		): Promise<string | null> {
			const collection = entityKindToCollection(entityKind);
			const safeEntityId = assertSafeVisualSegment(entityId, "entityId");
			const safeVisualId = assertSafeVisualSegment(visualId, "visualId");
			const content = await store.readVisual(collection, safeEntityId, safeVisualId);

			return content ?? null;
		},

		async listPinnedVisuals(entityKind: VisualPinEntityKind, entityId: string): Promise<readonly string[]> {
			const collection = entityKindToCollection(entityKind);
			const safeEntityId = assertSafeVisualSegment(entityId, "entityId");

			return store.listVisuals(collection, safeEntityId);
		},
	};
}
