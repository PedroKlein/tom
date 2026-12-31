import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tomAudioPlugin } from "../plugin.ts";

describe("pedroklein.tom-audio", () => {
	it("registers its plugin id", () => {
		assert.equal(tomAudioPlugin.name, "pedroklein.tom-audio");
	});
});
