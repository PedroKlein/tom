import {
	assertHumanCompositionAuthorship,
	assertNoAiCompositionFields,
	type CompositionAuthorship,
	HumanAuthorshipError,
} from "../domain/authorship.ts";
import type { CollabItemKind, CollabMode, CollabRole } from "./types.ts";

export type CollabAction =
	| "read"
	| "comment"
	| "propose-tab-edit"
	| "resolve-tab-edit"
	| "assign-practice"
	| "verify-skill"
	| "share-bundle"
	| "manage-members";

const ROLE_ACTIONS: Readonly<Record<CollabRole, ReadonlySet<CollabAction>>> = {
	viewer: new Set<CollabAction>(["read"]),
	bandmate: new Set<CollabAction>(["read", "comment", "propose-tab-edit", "share-bundle"]),
	teacher: new Set<CollabAction>([
		"read",
		"comment",
		"propose-tab-edit",
		"assign-practice",
		"verify-skill",
		"share-bundle",
	]),
	editor: new Set<CollabAction>([
		"read",
		"comment",
		"propose-tab-edit",
		"resolve-tab-edit",
		"assign-practice",
		"share-bundle",
		"manage-members",
	]),
	owner: new Set<CollabAction>([
		"read",
		"comment",
		"propose-tab-edit",
		"resolve-tab-edit",
		"assign-practice",
		"share-bundle",
		"manage-members",
	]),
};

export class CollabPermissionError extends Error {
	readonly role: CollabRole;
	readonly action: CollabAction;

	constructor(role: CollabRole, action: CollabAction, message?: string) {
		super(message ?? `Role "${role}" is not permitted to perform "${action}" in async collaboration.`);
		this.name = "CollabPermissionError";
		this.role = role;
		this.action = action;
	}
}

export class CollabModeError extends Error {
	constructor(mode: unknown) {
		super(
			`Collaboration mode must be "async" (received "${String(mode)}"); real-time online jamming is not supported.`,
		);

		this.name = "CollabModeError";
	}
}

export function canPerformCollabAction(role: CollabRole, action: CollabAction): boolean {
	return ROLE_ACTIONS[role].has(action);
}

export function assertCollabPermission(role: CollabRole, action: CollabAction): void {
	if (!canPerformCollabAction(role, action)) {
		throw new CollabPermissionError(role, action);
	}
}

export function getRoleCapabilities(role: CollabRole): readonly CollabAction[] {
	return [...ROLE_ACTIONS[role]];
}

export function assertAsyncOnlyMode(mode: unknown): CollabMode {
	if (mode !== "async") {
		throw new CollabModeError(mode);
	}

	return "async";
}

export function assertCollabCompositionGuardrail(
	itemKind: CollabItemKind,
	payload: Record<string, unknown>,
	field: string,
): CompositionAuthorship | undefined {
	if (itemKind !== "composition") {
		return undefined;
	}

	assertNoAiCompositionFields(payload, field);

	const rawAuthor = payload["author"];

	if (rawAuthor !== undefined && rawAuthor !== "human") {
		throw new HumanAuthorshipError(
			`${field}.author`,
			'shared compositions are strictly human-authored; AI suggestions are forbidden (author must be "human")',
		);
	}

	const rawAuthorship = payload["authorship"] ?? { author: "human", source: "human-written" };

	return assertHumanCompositionAuthorship(rawAuthorship, `${field}.authorship`);
}
