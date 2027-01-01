import { bool, num, obj, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { defineMentionType } from "@earendil-works/pi-roam/v1/mentions";
import { tomPlugin } from "../../plugin.ts";

export const TakeSubject = obj({
	take: str({ min: 1, max: 80 }),
	durationSec: num({ min: 0, max: 86_400 }),
	mimeType: str({ min: 1, max: 100 }),
	recordedAt: str({ min: 1, max: 40 }),
	microphone: bool(),
	audio: opt(str({ min: 1, max: 80 })),
});

export type TakeSubject = Static<typeof TakeSubject>;

export const TakeMention = defineMentionType(tomPlugin.id("take"), TakeSubject);
