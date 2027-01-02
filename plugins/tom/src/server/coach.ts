import { createHash, randomUUID } from "node:crypto";
import {
	arr,
	type Ctx,
	type FacetHost,
	forbidden,
	invalid,
	method,
	nul,
	nullable,
	num,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	type Static,
	sessionOf,
	str,
	type WorkspaceId,
	WorkspaceId as WorkspaceIdSchema,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, type ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { TomAudioCovers } from "tom-audio/contract.ts";
import {
	type StageCommandSchema as CommandSchema,
	type ReadScoreInputSchema,
	type ScoreFixInputSchema,
	type ScoreFixSchema,
	StageCommandSchema,
	StageLiveSchema,
	type TabProposalInputSchema,
	TomStage,
	type VideoFramesInputSchema,
} from "../../contract.ts";
import { tomPlugin } from "../../plugin.ts";
import { SONG_SLOT_PREFIX, TomChatOpener } from "../chat/server.ts";
import { TomChatStore } from "../chat/store.ts";
import type { TomConfig } from "../config/index.ts";
import type { Song } from "../domain/index.ts";
import { diffLines } from "../library/diff.ts";
import { loadAlphaTabScore } from "../notation/index.ts";
import { ScoreFixEntry } from "../session/entries.ts";
import { assertSafeSegment, readTextIfExists, resolveInsideDir, writeJsonAtomic } from "../store/fs-utils.ts";
import { TomLibraryStore } from "../store/index.ts";
import { confined } from "./song-media.ts";
import { type ImportedTab, importTab, tabSyncPoints } from "./tab-import.ts";

type StageLive = Static<typeof StageLiveSchema>;
type StageCommand = Static<typeof CommandSchema>;
type ScoreFix = Static<typeof ScoreFixSchema>;

const STALE_MS = 6000;
const OPEN_STRINGS = /^([A-G][#b]?-?\d)(\s+[A-G][#b]?-?\d){5}$/u;
const ACK_MS = 10_000;
const AUTHOR = { kind: "plugin", plugin: tomPlugin.name, name: "Tom" } as const;

export const NO_STAGE =
	"No Stage is open for this song right now, so nothing changed. Ask the person to open the song's Stage (Library → the song → Open Stage) and try again.";

const NOT_COACH =
	"This chat isn't a song's Coach: Stage tools work only in the chat beside a song's Stage, which Tom opens per song.";

const CommandRow = obj({ session: WorkspaceIdSchema, id: str(), page: str(), command: StageCommandSchema });

const CoachLinks = tomPlugin.local("coach-links", {
	version: 1,
	params: {},
	members: {
		commands: arr(CommandRow),
		report: method(
			obj({
				session: WorkspaceIdSchema,
				person: PersonId,
				page: str(),
				activeAt: num({ min: 0 }),
				state: StageLiveSchema,
			}),
			nul(),
		),
		ack: method(
			obj({
				session: WorkspaceIdSchema,
				page: str(),
				command: str(),
				error: opt(str()),
				state: opt(StageLiveSchema),
			}),
			nul(),
		),
		leave: method(obj({ session: WorkspaceIdSchema, page: str() }), nul()),
		live: method(obj({ session: WorkspaceIdSchema }), nullable(StageLiveSchema)),
		send: method(obj({ session: WorkspaceIdSchema, command: StageCommandSchema }), nullable(StageLiveSchema)),
	},
});

interface Link {
	readonly page: string;
	readonly state: StageLive;
	readonly seenAt: number;
	readonly activeAt: number;
}

interface Waiter {
	readonly resolve: (state: StageLive) => void;
	readonly reject: (error: Error) => void;
}

export function serveCoach(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(CoachLinks, (_params, self) => {
		const links = new Map<WorkspaceId, Map<string, Link>>();
		const waiters = new Map<string, Waiter>();
		const commands = self.writable<Static<typeof CommandRow>[]>([]);

		const drop = (id: string): void => {
			commands.set(commands.value.filter((row) => row.id !== id));
		};

		const keep = (session: WorkspaceId, link: Link): void => {
			const pages = links.get(session) ?? new Map<string, Link>();

			pages.set(link.page, link);
			links.set(session, pages);
		};

		// The person may have the song's Stage open in several tabs: the Coach sees and drives the one they used last.
		const fresh = (session: WorkspaceId): Link | undefined => {
			const now = Date.now();
			let chosen: Link | undefined;

			for (const [page, link] of links.get(session) ?? []) {
				if (now - link.seenAt > STALE_MS) {
					links.get(session)?.delete(page);
				} else if (
					chosen === undefined ||
					link.activeAt > chosen.activeAt ||
					(link.activeAt === chosen.activeAt && link.seenAt > chosen.seenAt)
				) {
					chosen = link;
				}
			}

			return chosen;
		};

		return {
			commands: self.derive([commands], ([value]) => value),
			report: async ({ session, page, activeAt, state }) => {
				keep(session, { page, state, activeAt, seenAt: Date.now() });

				return Promise.resolve(null);
			},
			ack: async ({ session, page, command, error, state }) => {
				const row = commands.value.find((entry) => entry.id === command);
				const waiter = waiters.get(command);

				if (row?.session !== session || row.page !== page || waiter === undefined) {
					return Promise.resolve(null);
				}

				drop(command);
				waiters.delete(command);

				const link = links.get(session)?.get(page);

				if (state !== undefined && link !== undefined) {
					keep(session, { ...link, state, seenAt: Date.now() });
				}

				if (error !== undefined) {
					waiter.reject(new Error(error));
				} else if (state !== undefined) {
					waiter.resolve(state);
				} else {
					waiter.reject(new Error("the Stage answered without its state"));
				}

				return Promise.resolve(null);
			},
			leave: async ({ session, page }) => {
				links.get(session)?.delete(page);

				return Promise.resolve(null);
			},
			live: async ({ session }) => Promise.resolve(fresh(session)?.state ?? null),
			send: async ({ session, command }) => {
				const link = fresh(session);

				if (link === undefined) {
					return null;
				}

				const id = randomUUID();

				const answer = new Promise<StageLive>((resolve, reject) => {
					waiters.set(id, { resolve, reject });
				});

				commands.set([...commands.value, { session, id, page: link.page, command }]);

				const timer = setTimeout(() => {
					const waiter = waiters.get(id);

					if (waiter !== undefined) {
						waiters.delete(id);
						drop(id);
						waiter.reject(new Error("the open Stage didn't answer in time"));
					}
				}, ACK_MS);

				try {
					return await answer;
				} catch (error) {
					throw invalid("args", `Tom: ${error instanceof Error ? error.message : String(error)}`);
				} finally {
					clearTimeout(timer);
				}
			},
		};
	});

	host.serve(
		TomStage,
		({ session }, principal, _admitted, self) => {
			const person = (principal as Extract<PiRoamPrincipal, { kind: "person" }>).person;
			const links = self.get(CoachLinks, {});
			const store = self.get(TomChatStore, {});
			let owned: Promise<void> | undefined;

			const own = async (ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
				owned ??= store.sessionOf({ workspace: session }, ctx).then((row) => {
					if (row?.person !== person || !row.slot.startsWith(SONG_SLOT_PREFIX)) {
						throw forbidden("Tom: a Stage links only to its song's own Coach chat");
					}
				});

				try {
					await owned;
				} catch (error) {
					owned = undefined;
					throw error;
				}
			};

			return {
				commands: self.derive([links.commands], ([all]) =>
					all.filter((row) => row.session === session).map(({ id, page, command }) => ({ id, page, command })),
				),
				report: async ({ page, activeAt, state }, ctx) => {
					await own(ctx);

					return links.report({ session, person, page, activeAt, state }, ctx);
				},
				ack: async ({ page, command, error, state }, ctx) => {
					await own(ctx);

					return links.ack(
						{
							session,
							page,
							command,
							...(error === undefined ? {} : { error }),
							...(state === undefined ? {} : { state }),
						},
						ctx,
					);
				},
				leave: async ({ page }, ctx) => {
					await own(ctx);

					return links.leave({ session, page }, ctx);
				},
			};
		},
		{ admit: admitOwner },
	);
}

function clock(sec: number): string {
	const safe = Math.max(0, sec);
	const minutes = Math.floor(safe / 60);
	const seconds = safe - minutes * 60;

	return `${String(minutes)}:${seconds.toFixed(1).padStart(4, "0")}`;
}

function bars(startBar: number | undefined, endBar: number | undefined): string {
	if (startBar === undefined) {
		return "";
	}

	return startBar === endBar || endBar === undefined
		? `bar ${String(startBar)}`
		: `bars ${String(startBar)}–${String(endBar)}`;
}

const STAGE_NAMES: Readonly<Record<StageLive["stage"], string>> = {
	guitar: "Guitar Stage",
	piano: "Piano Stage",
	vocal: "Vocal Stage",
};

const LAYER_NAMES: Readonly<Record<string, string>> = {
	standardStaff: "standard staff",
	tab: "tab",
	chordSymbols: "chord symbols",
	romanNumerals: "roman numerals",
	fingerings: "fingerings",
	lyrics: "lyrics",
};

export function stageText(state: StageLive, song: Song | undefined): string {
	const section = song?.sections.find((entry) => entry.id === state.sectionId);

	const media =
		state.media === "none" ? "no recording or score to play" : `${state.media}${state.loaded ? "" : " (loading)"}`;

	const where = [
		`${state.playing ? "Playing" : "Paused"} at ${clock(state.timeSec)} of ${clock(state.durationSec)}`,
		...(state.bar === undefined ? [] : [`bar ${String(state.bar)}`]),
		...(section === undefined
			? []
			: [
					`section ${section.id} "${section.label}" (${[bars(section.startBar, section.endBar), `${clock(section.startSec)}–${clock(section.endSec)}`].filter((part) => part.length > 0).join(", ")})`,
				]),
	].join(", ");

	const loop =
		state.loop === null
			? "Loop: off."
			: `Loop: ${state.loop.label}${state.loop.sectionId === undefined ? "" : ` (section ${state.loop.sectionId})`}, ${[bars(state.loop.startBar, state.loop.endBar), `${clock(state.loop.startSec)}–${clock(state.loop.endSec)}`].filter((part) => part.length > 0).join(", ")}.`;

	const soloed = state.stems.filter((stem) => stem.solo).map((stem) => stem.id);

	const stems =
		state.stems.length === 0
			? "Stems: none on this Stage."
			: `Stems: ${state.stems.map((stem) => `${stem.id} ${String(stem.gain)}%${stem.muted ? " muted" : ""}${stem.solo ? " solo" : ""}`).join("; ")}${soloed.length > 0 ? ` (only soloed stems sound: ${soloed.join(", ")})` : ""}.`;

	const layers =
		state.layers === undefined
			? "Score: none shown."
			: `Score views: ${Object.entries(state.layers)
					.map(([key, on]) => `${LAYER_NAMES[key] ?? key} ${on ? "on" : "off"}`)
					.join(", ")}.`;

	return [
		`Open now: ${STAGE_NAMES[state.stage]}, media ${media}.`,
		`${where}.`,
		loop,
		`Speed: ${String(state.speedPercent)}%. Transpose: ${String(state.transpose)} semitones.`,
		stems,
		layers,
	].join("\n");
}

function countBars(score: string, format: "alphatex" | "musicxml"): number {
	try {
		return loadAlphaTabScore(score, format).masterBars.length;
	} catch {
		return 0;
	}
}

function scoreLine(song: Song, score: string | undefined): string {
	if (score === undefined) {
		return `Score: none${song.media?.transcriptionUnavailable === undefined ? "" : " (transcription was unavailable)"}.`;
	}

	const barCount = countBars(score, song.score?.format ?? "alphatex");

	if (song.media === undefined) {
		return `Score: ${String(barCount)} bars (${song.score?.fileName ?? "score"}).`;
	}

	return `Score: a draft transcription made automatically from the recording, ${String(barCount)} bars of alphaTex, one bar per line (${song.score?.fileName ?? "score.alphatex"}). Caveat: it is a machine draft from a mixed recording; notes, octaves and rhythm can be wrong, so treat it as a starting point, not the truth. Read it with tom_read_score (fromBar/toBar paginate); correct notes, rhythm or tuning only with tom_propose_score_fix, which the person accepts or drops.`;
}

export async function songText(libraryDir: string, song: Song): Promise<string> {
	const library = new TomLibraryStore(libraryDir);

	const logs = (await library.listPracticeLogs())
		.flatMap((entry) =>
			entry.blocks
				.filter((block) => block.itemId === song.id)
				.map((block) => ({ date: entry.date, block, source: entry.source })),
		)
		.slice(-10);

	const score = song.score === undefined ? undefined : await library.readSongScore(song.id, song.score.format);
	const stems = Object.keys(song.media?.stems ?? {});
	const bpm = song.bpmCurrent ?? song.bpmTarget;

	const lines = [
		`This chat is the Coach for the song "${song.title}"${song.artist.length > 0 ? ` by ${song.artist}` : ""} (library songs/${song.id}/). The person practises it on a Tom Stage beside this chat; answer about what they are doing there, using the live Stage state below.`,
		`Key: ${song.key === "?" || song.key.length === 0 ? "unknown" : `${song.key}${song.media === undefined ? "" : " (estimated from the draft's notes)"}`}. Tempo: ${bpm === undefined ? "unknown" : `${String(bpm)} BPM`}${song.bpmCurrent !== undefined && song.bpmTarget !== undefined ? ` (target ${String(song.bpmTarget)})` : ""}.${song.tuning === undefined ? "" : ` Tuning: ${song.tuning}${song.media?.tuningUncertain === true ? " (assumed: the recording's notes didn't tell it; the video may)" : ""}.`}${song.capo === undefined ? "" : ` Capo: ${String(song.capo)}.`} State: ${song.state}.`,
		song.sections.length === 0
			? "Sections: none known."
			: `Sections (id · label · bars · time):\n${song.sections
					.map(
						(section) =>
							`- ${section.id} · ${section.label} · ${bars(section.startBar, section.endBar) || "no bars"} · ${clock(section.startSec)}–${clock(section.endSec)}`,
					)
					.join("\n")}`,
		song.media === undefined
			? "Recording: none."
			: `Recording: learned from ${song.sourceUrl ?? "a file the person gave"}; ${song.media.videoPath === undefined ? "audio" : "video and audio"}${stems.length > 0 ? `, stems ${stems.join(", ")} (${song.media.stemBackend ?? "separated"})` : ", no stems"}.`,
		scoreLine(song, score),
		song.media === undefined
			? ""
			: "Reviewing the draft, when the person asks for it: read the score with tom_read_score (a page of bars at a time); look at the video with tom_video_frames at moments that show the hands (crop to the fretting hand to read strings and frets); re-hear a part with tom_transcribe_recording (songId, with the guitar stem or the audio) when you need to. Check the tuning (open strings that ring, where the hand sits for a pitch), the chords, the fingering and obvious wrong notes; the draft is a machine's and can be wrong anywhere. Propose each correction with tom_propose_score_fix (a tuning change through its tuning field), saying what you saw or heard; the person accepts or drops each one, and you never write the score yourself. Say so when the video and audio don't tell. If the person gives you a tab (screenshot, photo, PDF, Guitar Pro or MusicXML file), turn it into alphaTex with its tuning and chord names and propose it with tom_propose_tab, which aligns it to the recording; never fetch tabs from Songsterr or any site that forbids automated access.",
		logs.length === 0 && song.bpmHistory.length === 0
			? "Practice log for this song: nothing logged yet."
			: `Practice log for this song:\n${[
					...logs.map(
						({ date, block, source }) =>
							`- ${date.slice(0, 10)}: ${block.label}, ${String(block.durationMin)} min${block.bpmAchieved === undefined ? "" : ` at ${String(block.bpmAchieved)} BPM`}${block.notes === undefined ? "" : `: ${block.notes}`}${source === undefined ? "" : ` (${source})`}`,
					),
					...song.bpmHistory.slice(-5).map((entry) => `- ${JSON.stringify(entry)}`),
				].join("\n")}`,
		"Stage tools (tom_stage_seek, tom_stage_play, tom_stage_pause, tom_stage_loop, tom_stage_clear_loop, tom_stage_speed, tom_stage_stem, tom_stage_score_view) change the open Stage when the person asks; each answers the Stage's new state.",
	];

	return lines.filter((line) => line.length > 0).join("\n\n");
}

interface CoachDeps {
	readonly config: () => TomConfig;
	readonly runtime: { readonly value: ServerRuntime };
	readonly refresh: (ctx: Ctx<PiRoamPrincipal>) => Promise<unknown>;
}

function hash(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

interface StoredFix extends ScoreFix {
	readonly baseHash: string;
	readonly alphaTex: string;
	readonly session: string;
	readonly syncPoints?: readonly { readonly bar: number; readonly beat?: number; readonly timeSec: number }[];
}

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

// Open strings as the Stage and alphaTex's \tuning write them, highest first: "E4 C4 G3 D3 A2 E2".
function tuningText(midis: readonly number[]): string {
	return midis.map((midi) => `${NOTE_NAMES[midi % 12] ?? "C"}${String(Math.floor(midi / 12) - 1)}`).join(" ");
}

function fixPath(library: TomLibraryStore, songId: string, fix: string): string {
	return resolveInsideDir(
		library.rootDir,
		"songs",
		assertSafeSegment(songId, "song id"),
		"score-fixes",
		`${assertSafeSegment(fix, "fix id")}.json`,
	);
}

async function readFix(library: TomLibraryStore, songId: string, fix: string): Promise<StoredFix | undefined> {
	const raw = await readTextIfExists(fixPath(library, songId, fix));

	return raw === undefined ? undefined : (JSON.parse(raw) as StoredFix);
}

function shown({
	baseHash: _base,
	alphaTex: _text,
	session: _session,
	syncPoints: _sync,
	...fix
}: StoredFix): ScoreFix {
	return fix;
}

function applyEdits(text: string, edits: readonly { readonly old: string; readonly new: string }[]): string {
	let next = text;

	for (const [index, edit] of edits.entries()) {
		const first = next.indexOf(edit.old);

		if (first === -1) {
			throw invalid("args", `Tom: edit ${String(index + 1)}: its old text isn't in the score as it is now`);
		}

		if (next.includes(edit.old, first + 1)) {
			throw invalid(
				"args",
				`Tom: edit ${String(index + 1)}: its old text occurs more than once; include more of the bar so it is unique`,
			);
		}

		next = next.slice(0, first) + edit.new + next.slice(first + edit.old.length);
	}

	return next;
}

function personOf(ctx: Ctx<PiRoamPrincipal>): void {
	if (ctx.principal?.kind !== "person") {
		throw forbidden("Tom: only the person accepts or drops a score fix");
	}
}

export type CoachRpc = ReturnType<typeof buildCoachRpc>;

export function coachRpc(deps: CoachDeps): CoachRpc {
	return buildCoachRpc(deps);
}

function buildCoachRpc({ config, runtime, refresh }: CoachDeps) {
	const library = (): TomLibraryStore => new TomLibraryStore(config().storage.libraryDir);

	const callerSession = (ctx: Ctx<PiRoamPrincipal>): WorkspaceId => {
		if (ctx.principal?.kind !== "worker") {
			throw forbidden("Tom: the Coach's tools are for a Tom session's agent");
		}

		return ctx.principal.session;
	};

	const songOf = async (ctx: Ctx<PiRoamPrincipal>): Promise<{ session: WorkspaceId; song: Song } | undefined> => {
		const session = callerSession(ctx);
		const row = await (await ctx.get(TomChatStore, {})).sessionOf({ workspace: session }, ctx);

		if (row?.slot.startsWith(SONG_SLOT_PREFIX) !== true) {
			return undefined;
		}

		const song = await library().getSong(row.slot.slice(SONG_SLOT_PREFIX.length));

		return song === undefined ? undefined : { session, song };
	};

	const needSong = async (ctx: Ctx<PiRoamPrincipal>): Promise<{ session: WorkspaceId; song: Song }> => {
		const found = await songOf(ctx);

		if (found === undefined) {
			throw invalid("args", `Tom: ${NOT_COACH}`);
		}

		return found;
	};

	const live = async (session: WorkspaceId, ctx: Ctx<PiRoamPrincipal>): Promise<StageLive | null> =>
		(await ctx.get(CoachLinks, {})).live({ session }, ctx);

	const placeCard = async (
		session: WorkspaceId,
		song: Song,
		fix: string,
		ctx: Ctx<PiRoamPrincipal>,
	): Promise<boolean> =>
		runtime.value.host
			.root(
				async (root) =>
					(await root.get(SessionControl, { session: sessionOf(session) })).send(
						{
							text: `Tom showed the person a score fix for "${song.title}" (${fix}). They accept or drop it; nothing is written until they accept.`,
							author: AUTHOR,
							entry: { kind: ScoreFixEntry.kind, data: { songId: song.id, fix, title: song.title } },
							requestId: `score-fix:${fix}`,
							whenBusy: "steer",
						},
						root,
					),
				ctx,
			)
			.then(
				() => true,
				() => false,
			);

	const draftScore = async (song: Song): Promise<string> => {
		if (song.media === undefined || song.score?.format !== "alphatex") {
			throw invalid(
				"args",
				"Tom: only a draft alphaTex transcription of a recording the person learns from can be corrected here",
			);
		}

		const text = await library().readSongScore(song.id, "alphatex");

		if (text === undefined) {
			throw invalid("args", "Tom: this song has no score yet; the person can transcribe it from its Stage");
		}

		return text;
	};

	return {
		agentCoachContext: async (_input: Record<string, never>, ctx: Ctx<PiRoamPrincipal>) => {
			const found = await songOf(ctx);

			if (found === undefined) {
				return { song: null, stage: null };
			}

			const state = await live(found.session, ctx);

			return {
				song: await songText(config().storage.libraryDir, found.song),
				stage:
					state === null
						? "No Stage is open for this song right now: the Stage tools will say so. Ask the person to open it if they want you to change it."
						: stageText(state, found.song),
			};
		},
		agentStageState: async (_input: Record<string, never>, ctx: Ctx<PiRoamPrincipal>) => {
			const { session, song } = await needSong(ctx);
			const state = await (await ctx.get(CoachLinks, {})).send({ session, command: { op: "read" } }, ctx);

			return state === null ? { done: false, message: NO_STAGE } : { done: true, message: stageText(state, song) };
		},
		agentStageCommand: async (command: StageCommand, ctx: Ctx<PiRoamPrincipal>) => {
			const { session, song } = await needSong(ctx);
			const state = await (await ctx.get(CoachLinks, {})).send({ session, command }, ctx);

			return state === null ? { done: false, message: NO_STAGE } : { done: true, message: stageText(state, song) };
		},
		reviewDraft: async ({ songId, text }: { songId: string; text: string }, ctx: Ctx<PiRoamPrincipal>) => {
			if (ctx.principal?.kind !== "person") {
				throw forbidden("Tom: only a person asks the Coach to review a draft");
			}

			const song = await library().getSong(songId);
			if (song === undefined) {
				throw invalid("args", "Tom: no such song");
			}

			await draftScore(song);
			const opener = await ctx.get(TomChatOpener, { person: ctx.principal.person });
			const session = await opener.open({ song: songId }, ctx);
			const author = { kind: "person", person: ctx.principal.person, name: ctx.principal.name } as const;

			await runtime.value.host.root(async (root) => {
				await (await root.get(SessionControl, { session: sessionOf(session) })).send(
					{ text, author, requestId: `draft-review:${randomUUID()}` },
					root,
				);
			}, ctx);

			return { session };
		},
		agentVideoFrames: async (
			{ times, crop, width }: Static<typeof VideoFramesInputSchema>,
			ctx: Ctx<PiRoamPrincipal>,
		) => {
			const { song } = await needSong(ctx);
			const media = song.media;
			if (media?.videoPath === undefined) {
				throw invalid("args", "Tom: this song has no learned video");
			}

			const videoPath = await confined(media.videoPath, media, config().storage);
			if (videoPath === undefined) {
				throw forbidden("Tom: the video isn't inside this song's media folder");
			}

			if (crop !== undefined && (crop.x + crop.w > 1 || crop.y + crop.h > 1)) {
				throw invalid("args", "Tom: the crop must fit inside the frame");
			}

			return runtime.value.host.root(async (root) => {
				const audio = await root.get(TomAudioCovers, {});
				try {
					return {
						...(await audio.frames(
							{ videoPath, times, ...(crop === undefined ? {} : { crop }), width: width ?? 960 },
							root,
						)),
						message: `Frames of ${song.title}, at ${times.join(", ")} s.`,
					};
				} finally {
					audio.release();
				}
			}, ctx);
		},
		agentReadScore: async (
			{ fromBar = 1, toBar = fromBar + 23 }: Static<typeof ReadScoreInputSchema>,
			ctx: Ctx<PiRoamPrincipal>,
		) => {
			const { song } = await needSong(ctx);
			const text = await draftScore(song);
			const headerEnd = /\s\.(\s|$)/u.exec(text);
			const header = headerEnd === null ? "" : text.slice(0, headerEnd.index + 2).trim();

			const scoreBars = (headerEnd === null ? text : text.slice(headerEnd.index + 2))
				.split("|")
				.map((bar) => bar.trim())
				.filter((bar) => bar.length > 0);

			const last = Math.min(scoreBars.length, toBar);

			const page = scoreBars
				.slice(fromBar - 1, last)
				.map((bar, index) => `[bar ${String(fromBar + index)}] ${bar} |`);

			const more =
				last < scoreBars.length
					? ` Shown: bars ${String(fromBar)}–${String(last)}; read on with fromBar ${String(last + 1)}.`
					: "";

			return {
				done: true,
				message:
					`songs/${song.id}/${song.score?.fileName ?? "score.alphatex"}, ${String(scoreBars.length)} bars.${more} The [bar n] prefixes are not part of the file; leave them out of edits.\n\n${header}\n${page.join("\n")}`.slice(
						0,
						16_000,
					),
			};
		},
		agentProposeScoreFix: async (
			{ note, edits = [], tuning }: Static<typeof ScoreFixInputSchema>,
			ctx: Ctx<PiRoamPrincipal>,
		) => {
			const { session, song } = await needSong(ctx);
			const before = await draftScore(song);
			const after = applyEdits(before, edits);

			if (after === before && tuning === undefined) {
				throw invalid("args", "Tom: the edits change nothing");
			}

			try {
				loadAlphaTabScore(after, "alphatex");
			} catch (error) {
				throw invalid(
					"args",
					`Tom: the corrected score isn't valid alphaTex (${error instanceof Error ? error.message : String(error)}); nothing was proposed`,
				);
			}

			const lines = diffLines(before, after)
				.filter((line): line is { op: "add" | "remove"; text: string } => line.op !== "same")
				.slice(0, 400)
				.map((line) => ({ op: line.op, text: line.text.slice(0, 4000) }));

			if (tuning !== undefined && !OPEN_STRINGS.test(tuning.trim())) {
				throw invalid("args", "Tom: tuning must name six open strings with octaves, e.g. E4 C4 G3 D3 A2 E2");
			}

			const tuningChange = tuning === undefined ? undefined : { from: song.tuning ?? "standard", to: tuning.trim() };

			const fix: StoredFix = {
				id: `fix-${new Date().toISOString().replaceAll(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`,
				songId: song.id,
				title: song.title,
				note,
				status: "pending",
				proposedAt: new Date().toISOString(),
				lines,
				...(tuningChange === undefined ? {} : { tuning: tuningChange }),
				baseHash: hash(before),
				alphaTex: after,
				session,
			};

			await writeJsonAtomic(fixPath(library(), song.id, fix.id), fix);

			const cardPlaced = await placeCard(session, song, fix.id, ctx);

			return { fix: fix.id, cardPlaced, changedLines: lines.length };
		},
		agentProposeTab: async (
			{ note, format, content, track }: Static<typeof TabProposalInputSchema>,
			ctx: Ctx<PiRoamPrincipal>,
		) => {
			const { session, song } = await needSong(ctx);
			const media = song.media;

			if (media === undefined || (song.score !== undefined && song.score.format !== "alphatex")) {
				throw invalid("args", "Tom: a tab replaces the draft of a song learned from a recording only");
			}

			let tab: ImportedTab;

			try {
				tab = importTab({
					data: format === "guitarpro" ? new Uint8Array(Buffer.from(content, "base64")) : content,
					format,
					...(track === undefined ? {} : { track }),
				});
			} catch (error) {
				throw invalid(
					"args",
					`Tom: ${error instanceof Error ? error.message : String(error)}; nothing was proposed`,
				);
			}

			const audioPath = await confined(media.audioPath, media, config().storage);

			if (audioPath === undefined) {
				throw forbidden("Tom: the song's recording isn't inside its media folder");
			}

			const alignment = await runtime.value.host.root(async (root) => {
				const audio = await root.get(TomAudioCovers, {});

				try {
					return await audio.align(
						{
							job: `align-${randomUUID()}`,
							audioPath,
							notes: [...tab.notes],
							bpm: Math.max(10, Math.min(400, tab.bpm)),
							endQuarter: tab.endQuarter,
						},
						root,
					);
				} finally {
					audio.release();
				}
			}, ctx);

			if (!alignment.ok) {
				throw invalid("args", `Tom: the tab couldn't be aligned to the recording: ${alignment.message}`);
			}

			const syncPoints = tabSyncPoints(tab, alignment.quarterTimes);
			const before = song.score === undefined ? "" : await draftScore(song);

			const lines = diffLines(before, tab.alphaTex)
				.filter((line): line is { op: "add" | "remove"; text: string } => line.op !== "same")
				.slice(0, 400)
				.map((line) => ({ op: line.op, text: line.text.slice(0, 4000) }));

			const tuning = tab.tuning.length === 6 ? tuningText(tab.tuning) : undefined;
			const chords = [...new Set(tab.chords.map((chord) => chord.name))].slice(0, 24);

			const replacement = {
				bars: tab.barStarts.length,
				chords,
				medianMs: Math.round(alignment.onsetErrorMs.median),
				within50: Number(alignment.onsetErrorMs.within50.toFixed(3)),
			};

			const fix: StoredFix = {
				id: `tab-${new Date().toISOString().replaceAll(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`,
				songId: song.id,
				title: song.title,
				note,
				status: "pending",
				proposedAt: new Date().toISOString(),
				lines,
				...(tuning === undefined ? {} : { tuning: { from: song.tuning ?? "standard", to: tuning } }),
				replacement,
				baseHash: hash(before),
				alphaTex: tab.alphaTex,
				session,
				syncPoints,
			};

			await writeJsonAtomic(fixPath(library(), song.id, fix.id), fix);

			return {
				fix: fix.id,
				cardPlaced: await placeCard(session, song, fix.id, ctx),
				...replacement,
				...(tuning === undefined ? {} : { tuning }),
			};
		},
		readScoreFix: async (
			{ songId, fix }: { readonly songId: string; readonly fix: string },
			ctx: Ctx<PiRoamPrincipal>,
		) => {
			personOf(ctx);
			const stored = await readFix(library(), songId, fix);

			if (stored === undefined) {
				return null;
			}

			if (stored.status === "pending") {
				const song = await library().getSong(songId);

				const current =
					song === undefined ? undefined : ((await library().readSongScore(songId, "alphatex")) ?? "");

				if (current === undefined || hash(current) !== stored.baseHash) {
					return { ...shown(stored), status: "stale" as const };
				}
			}

			return shown(stored);
		},
		decideScoreFix: async (
			{ songId, fix, accept }: { readonly songId: string; readonly fix: string; readonly accept: boolean },
			ctx: Ctx<PiRoamPrincipal>,
		) => {
			personOf(ctx);
			const store = library();
			const stored = await readFix(store, songId, fix);

			if (stored === undefined) {
				throw invalid("args", `Tom: no score fix ${fix} for ${songId}`);
			}

			if (stored.status !== "pending") {
				throw invalid("args", `Tom: this score fix was already ${stored.status}`);
			}

			const decided = { decidedAt: new Date().toISOString() };

			if (!accept) {
				const dropped: StoredFix = { ...stored, ...decided, status: "dropped" };

				await writeJsonAtomic(fixPath(store, songId, fix), dropped);

				return shown(dropped);
			}

			const current = (await store.readSongScore(songId, "alphatex")) ?? "";

			if (hash(current) !== stored.baseHash) {
				throw invalid("args", "Tom: the score changed since this fix was proposed; ask the Coach for a new one");
			}

			const fileName = await store.saveSongScore(songId, "alphatex", stored.alphaTex);
			const song = await store.getSong(songId);

			// A tuning fix also retunes the Stage; a replacement tab also brings the bar times its alignment found.
			if (song !== undefined && (stored.tuning !== undefined || stored.syncPoints !== undefined)) {
				const { tuningUncertain: _assumed, ...media } = song.media ?? { tuningUncertain: undefined };

				await store.saveSong({
					...song,
					...(stored.tuning === undefined
						? {}
						: {
								tuning: stored.tuning.to,
								...(song.media === undefined ? {} : { media: media as NonNullable<Song["media"]> }),
							}),
					...(stored.syncPoints === undefined
						? {}
						: { score: { format: "alphatex" as const, fileName, syncPoints: stored.syncPoints } }),
					updatedAt: new Date().toISOString(),
				});
			}

			const accepted: StoredFix = { ...stored, ...decided, status: "accepted" };

			await writeJsonAtomic(fixPath(store, songId, fix), accepted);
			await refresh(ctx).catch(() => undefined);

			return shown(accepted);
		},
	};
}
