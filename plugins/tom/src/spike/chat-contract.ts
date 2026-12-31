// Throwaway spike (branch spike/embedded-session-chat): Tom makes and finds its own chat sessions. Not for main.
import { editor, method, obj, opt, Server, str, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { tomPlugin } from "../../plugin.ts";

export const TomChatSpikeApp = tomPlugin.app("chat-spike");

export const TomPlaceSpike = tomPlugin.workspace("studio-place", {
	leaf: false,
	make: { atLeast: editor, for: "people" },
	input: obj({}),
});

export const TomChatSpike = tomPlugin.remote("chat-spike", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		open: method(obj({ topic: opt(str({ min: 1, max: 80 })) }), WorkspaceId),
	},
});
