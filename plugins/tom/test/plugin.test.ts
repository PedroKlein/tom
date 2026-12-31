import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tomPlugin } from "../plugin.ts";

describe("pedroklein.tom", () => {
	it("registers its plugin id", () => {
		assert.equal(tomPlugin.name, "pedroklein.tom");
	});
});
