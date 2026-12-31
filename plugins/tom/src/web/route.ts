import type { RouteShape } from "@earendil-works/pi-roam/v1/web";

export const TOM_VIEWS = [
	"home",
	"topic",
	"repertoire",
	"stage",
	"compositions",
	"drills",
	"rhythm",
	"probe",
	"skills",
	"genres",
	"mix-lab",
	"collab",
	"onboarding",
	"settings",
] as const;

export type TomViewId = (typeof TOM_VIEWS)[number];

const SEGMENT_TO_VIEW: Readonly<Record<string, TomViewId>> = {
	"~home": "home",
	"~topic": "topic",
	"~repertoire": "repertoire",
	"~stage": "stage",
	"~compositions": "compositions",
	"~drills": "drills",
	"~rhythm": "rhythm",
	"~probe": "probe",
	"~skills": "skills",
	"~genres": "genres",
	"~mix-lab": "mix-lab",
	"~collab": "collab",
	"~onboarding": "onboarding",
	"~settings": "settings",
};

const VIEW_TO_SEGMENT: Readonly<Record<TomViewId, string>> = {
	home: "~home",
	topic: "~topic",
	repertoire: "~repertoire",
	stage: "~stage",
	compositions: "~compositions",
	drills: "~drills",
	rhythm: "~rhythm",
	probe: "~probe",
	skills: "~skills",
	genres: "~genres",
	"mix-lab": "~mix-lab",
	collab: "~collab",
	onboarding: "~onboarding",
	settings: "~settings",
};

export const tomRoute: RouteShape<TomViewId | undefined> = {
	parse: ([first, ...inner]) => {
		if (first === undefined) {
			return { value: undefined, inner };
		}

		const mapped = SEGMENT_TO_VIEW[first];

		return mapped !== undefined ? { value: mapped, inner } : undefined;
	},
	format: (view) => (view === undefined ? [] : [VIEW_TO_SEGMENT[view]]),
};
