import { type FacetHost, method, nullable, obj, type PiRoamPrincipal, str } from "@earendil-works/pi-roam/v1";
import { tomPlugin } from "../../plugin.ts";

const DEFAULT_LIBRARY_DIR = "~/Tom/library";

const ActiveLibraryRows = tomPlugin.table("active-library", {
	version: 1,
	columns: { slot: str(), libraryDir: str() },
	key: ["slot"],
});

export const TomActiveLibrary = tomPlugin.local("active-library", {
	version: 1,
	params: {},
	members: {
		libraryDir: method(obj({}), str()),
		choose: method(obj({ libraryDir: str({ min: 1, max: 1000 }) }), nullable(str())),
	},
});

function fromEnv(): string | undefined {
	const envDir = process.env["TOM_LIBRARY_DIR"]?.trim();

	return envDir !== undefined && envDir.length > 0 ? envDir : undefined;
}

export function initialLibraryDir(): string {
	return fromEnv() ?? DEFAULT_LIBRARY_DIR;
}

export function serveActiveLibrary(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(TomActiveLibrary, (_params, self) => {
		const rows = self.table(ActiveLibraryRows);

		return {
			libraryDir: async (_input, ctx) =>
				self.tx(async (tx) => (await tx.get(rows, { slot: "active" }))?.libraryDir ?? initialLibraryDir(), ctx),
			choose: async ({ libraryDir }, ctx) =>
				self.tx(async (tx) => {
					tx.put(rows, { slot: "active", libraryDir });

					return Promise.resolve(null);
				}, ctx),
		};
	});
}
