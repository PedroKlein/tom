import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { createTomAudioServerHarness } from "../server.ts";
import {
	assembleAlphaTexScore,
	buildSectionInputsFromMediaPipeline,
	type CommandRunner,
	type CoverMediaPipelineResult,
	collectSectionGrounding,
	createMediaPipeHandAdapter,
	createMuScriptorAdapter,
	type GatewayModelClient,
	type GatewayTranscriptionRequest,
	type HandPositionGroundingAdapter,
	persistTranscriptionDraft,
	runTranscriptionPipeline,
	type SectionTranscriptionInput,
	STANDARD_GUITAR_TUNING,
	type SymbolicGroundingAdapter,
	synthesizeAlphaTexBars,
	type TranscriptionDraftReport,
	writeWavFile,
} from "../src/index.ts";
import { createTomAudioWorkerTools } from "../worker.ts";

const SAMPLE_RATE = 16_000;
const BPM = 120;
const TIME_SIG = { numerator: 4, denominator: 4 } as const;

async function writeSyntheticStem(filePath: string, bars: readonly string[]): Promise<void> {
	const barSec = (60 / BPM) * TIME_SIG.numerator;
	const durationSec = bars.length * barSec;

	const pcm = synthesizeAlphaTexBars(bars, {
		bpm: BPM,
		timeSignature: TIME_SIG,
		sampleRate: SAMPLE_RATE,
		durationSec,
		tuning: STANDARD_GUITAR_TUNING,
	});

	await writeWavFile(filePath, {
		sampleRate: SAMPLE_RATE,
		channelData: [pcm],
		bitDepth: 16,
	});
}

function makeGatewayJson(
	bars: readonly {
		readonly barNumber: number;
		readonly alphaTex: string;
		readonly confidence: number;
		readonly reviewNotes?: readonly string[];
	}[],
	sectionNotes?: readonly string[],
): string {
	return JSON.stringify({
		bars,
		...(sectionNotes !== undefined ? { sectionNotes } : {}),
	});
}

describe("tom-audio pluggable cover transcription & synthesis self-check", () => {
	it("fuses optional MuScriptor and MediaPipe grounding into Gateway prompts and skips unavailable adapters cleanly", async () => {
		const tmpDir = await mkdtemp(path.join(os.tmpdir(), "tom-transcription-grounding-"));

		try {
			const stemPath = path.join(tmpDir, "intro-guitar.wav");
			const trueBars = ["0.6.4 2.5.4 2.4.4 1.3.4", "3.6.4 2.5.4 0.4.4 0.3.4"];
			await writeSyntheticStem(stemPath, trueBars);

			const section: SectionTranscriptionInput = {
				sectionIndex: 0,
				id: "sec-1-intro",
				label: "Intro",
				startSec: 0,
				endSec: 4,
				startBar: 1,
				bpm: BPM,
				timeSignature: TIME_SIG,
				downbeats: [0, 2],
				audioClipPath: stemPath,
				stemAudioPath: stemPath,
				videoClipPath: path.join(tmpDir, "intro.mp4"),
				fretboardCropPath: path.join(tmpDir, "intro-fretboard.mp4"),
				keyframePaths: [path.join(tmpDir, "kf-001.png")],
				instrument: "guitar",
				tuning: STANDARD_GUITAR_TUNING,
				key: "Em",
			};

			const symbolicAdapter: SymbolicGroundingAdapter = {
				name: "muscriptor",
				isAvailable: async () => await Promise.resolve(true),
				extract: async () =>
					await Promise.resolve({
						source: "muscriptor",
						alphaTexHint: "0.6.4 2.5.4 2.4.4 1.3.4 | 3.6.4 2.5.4 0.4.4 0.3.4",
						notes: [{ startSec: 0, durationSec: 0.5, midi: 40, string: 6, fret: 0 }],
						confidence: 0.84,
					}),
			};

			const handPositionAdapter: HandPositionGroundingAdapter = {
				name: "mediapipe",
				isAvailable: async () => await Promise.resolve(true),
				extract: async () =>
					await Promise.resolve({
						source: "mediapipe",
						confidence: 0.78,
						hints: [{ timeSec: 0.1, bar: 1, fretRange: [0, 3], confidence: 0.82, notes: "open position" }],
					}),
			};

			const capturedRequests: GatewayTranscriptionRequest[] = [];

			const client: GatewayModelClient = {
				complete: async (request) => {
					capturedRequests.push(request);

					return await Promise.resolve({
						text: makeGatewayJson([
							{
								barNumber: 1,
								alphaTex: trueBars[0] ?? "",
								confidence: 0.91,
								reviewNotes: ["Open E minor shape"],
							},
							{ barNumber: 2, alphaTex: trueBars[1] ?? "", confidence: 0.88 },
						]),
						model: "gateway:custom-heavy-alias",
					});
				},
			};

			const result = await runTranscriptionPipeline({
				title: "Bossa Etude",
				artist: "Tom Test",
				instrument: "guitar",
				bpm: BPM,
				timeSignature: TIME_SIG,
				tuning: STANDARD_GUITAR_TUNING,
				sections: [section],
				gatewayClient: client,
				gatewayAlias: "music-heavy-2",
				symbolicAdapter,
				handPositionAdapter,
				minScore: 0.75,
				maxRetries: 2,
			});

			assert.equal(capturedRequests.length, 1);
			const req = capturedRequests[0];
			assert.ok(req !== undefined);
			assert.equal(req.alias, "music-heavy-2");
			assert.match(req.userPrompt, /Symbolic grounding \(muscriptor/);
			assert.match(req.userPrompt, /Hand\/fret position grounding \(mediapipe/);
			assert.ok(req.attachments.some((a) => a.kind === "video" && a.label === "fretboard-crop"));
			assert.ok(req.attachments.some((a) => a.kind === "image" && a.label === "keyframe"));

			const sec0 = result.report.sections[0];
			assert.ok(sec0 !== undefined);
			assert.equal(sec0.attempts, 1);
			assert.equal(sec0.selfCheck.passed, true);

			assert.ok(
				result.report.overallScore >= 0.85,
				`Expected high score, got ${String(result.report.overallScore)}`,
			);

			assert.ok(result.report.bars.every((bar) => !bar.verified));

			const missingRunner: CommandRunner = async () =>
				await Promise.resolve({ exitCode: 127, stdout: "", stderr: "not found", notFound: true });

			const skippedGrounding = await collectSectionGrounding(
				{ ...section, videoClipPath: undefined, fretboardCropPath: undefined },
				{
					symbolicAdapter: createMuScriptorAdapter({ runner: missingRunner }),
					handPositionAdapter: createMediaPipeHandAdapter({ runner: missingRunner }),
				},
			);

			assert.equal(skippedGrounding.symbolicHints, undefined);
			assert.equal(skippedGrounding.handPositionHints, undefined);
			assert.equal(skippedGrounding.skippedAdapters.length, 2);
		} finally {
			await rm(tmpDir, { recursive: true, force: true });
		}
	});

	it("retries mismatched bars with self-check discrepancy feedback and converges when refined", async () => {
		const tmpDir = await mkdtemp(path.join(os.tmpdir(), "tom-transcription-retry-"));

		try {
			const stemPath = path.join(tmpDir, "verse-guitar.wav");
			const trueBars = ["0.6.4 2.5.4 2.4.4 1.3.4", "5.6.4 7.5.4 7.4.4 5.3.4"];
			const wrongBar2 = "1.6.4 3.5.4 3.4.4 2.3.4";
			await writeSyntheticStem(stemPath, trueBars);

			const section: SectionTranscriptionInput = {
				sectionIndex: 0,
				id: "sec-1-verse",
				label: "Verse",
				startSec: 0,
				endSec: 4,
				startBar: 1,
				bpm: BPM,
				timeSignature: TIME_SIG,
				downbeats: [0, 2],
				audioClipPath: stemPath,
				stemAudioPath: stemPath,
				instrument: "guitar",
				tuning: STANDARD_GUITAR_TUNING,
			};

			const requests: GatewayTranscriptionRequest[] = [];

			const client: GatewayModelClient = {
				complete: async (request) => {
					requests.push(request);

					if (request.attempt === 1) {
						return await Promise.resolve({
							text: makeGatewayJson([
								{ barNumber: 1, alphaTex: trueBars[0] ?? "", confidence: 0.9 },
								{ barNumber: 2, alphaTex: wrongBar2, confidence: 0.72 },
							]),
						});
					}

					return await Promise.resolve({
						text: makeGatewayJson([
							{ barNumber: 1, alphaTex: trueBars[0] ?? "", confidence: 0.92 },
							{
								barNumber: 2,
								alphaTex: trueBars[1] ?? "",
								confidence: 0.89,
								reviewNotes: ["Refined to fret 5 barre"],
							},
						]),
					});
				},
			};

			const result = await runTranscriptionPipeline({
				title: "Retry Convergence",
				instrument: "guitar",
				bpm: BPM,
				timeSignature: TIME_SIG,
				tuning: STANDARD_GUITAR_TUNING,
				sections: [section],
				gatewayClient: client,
				minScore: 0.78,
				maxRetries: 2,
			});

			assert.equal(requests.length, 2);
			assert.match(requests[1]?.userPrompt ?? "", /SELF-CHECK REFINEMENT/);
			assert.match(requests[1]?.userPrompt ?? "", /Bar 2/);
			const sec0 = result.report.sections[0];
			assert.ok(sec0 !== undefined);
			assert.equal(sec0.attempts, 2);
			assert.equal(sec0.selfCheck.passed, true);
			assert.equal(result.report.bars[1]?.alphaTex, trueBars[1]);
			assert.equal(result.report.flaggedBars.length, 0);
		} finally {
			await rm(tmpDir, { recursive: true, force: true });
		}
	});

	it("keeps the highest-scoring draft and flags mismatched bars for human review when retries do not converge", async () => {
		const tmpDir = await mkdtemp(path.join(os.tmpdir(), "tom-transcription-flag-"));

		try {
			const stemPath = path.join(tmpDir, "solo-guitar.wav");
			const trueBars = ["0.6.4 2.5.4 2.4.4 1.3.4", "5.6.4 7.5.4 7.4.4 5.3.4"];
			await writeSyntheticStem(stemPath, trueBars);

			const section: SectionTranscriptionInput = {
				sectionIndex: 0,
				id: "sec-1-solo",
				label: "Solo",
				startSec: 0,
				endSec: 4,
				startBar: 1,
				bpm: BPM,
				timeSignature: TIME_SIG,
				downbeats: [0, 2],
				audioClipPath: stemPath,
				stemAudioPath: stemPath,
				instrument: "guitar",
				tuning: STANDARD_GUITAR_TUNING,
			};

			const client: GatewayModelClient = {
				complete: async (request) => {
					if (request.attempt === 1) {
						return await Promise.resolve({
							text: makeGatewayJson([
								{ barNumber: 1, alphaTex: trueBars[0] ?? "", confidence: 0.9 },
								{ barNumber: 2, alphaTex: "1.6.4 1.5.4 1.4.4 1.3.4", confidence: 0.65 },
							]),
						});
					}

					return await Promise.resolve({
						text: makeGatewayJson([
							{ barNumber: 1, alphaTex: "1.6.4 1.5.4 1.4.4 1.3.4", confidence: 0.5 },
							{ barNumber: 2, alphaTex: "1.6.4 1.5.4 1.4.4 1.3.4", confidence: 0.5 },
						]),
					});
				},
			};

			const result = await runTranscriptionPipeline({
				title: "Unconverged Solo",
				instrument: "guitar",
				bpm: BPM,
				timeSignature: TIME_SIG,
				tuning: STANDARD_GUITAR_TUNING,
				sections: [section],
				gatewayClient: client,
				minScore: 0.85,
				maxRetries: 1,
			});

			const sec0 = result.report.sections[0];
			assert.ok(sec0 !== undefined);
			assert.equal(sec0.attempts, 2);
			assert.equal(sec0.selfCheck.passed, false);
			assert.equal(result.report.bars[0]?.alphaTex, trueBars[0]);
			assert.ok(result.report.flaggedBars.includes(2));
			const bar2 = result.report.bars[1];
			assert.ok(bar2 !== undefined);
			assert.equal(bar2.needsHumanReview, true);
			assert.equal(bar2.verified, false);
			assert.ok(bar2.reviewNotes.some((n) => n.startsWith("Self-check:")));
		} finally {
			await rm(tmpDir, { recursive: true, force: true });
		}
	});

	it("assembles score.alphatex, persists to libraryDir, and preserves human-verified bars on re-run", async () => {
		const tmpDir = await mkdtemp(path.join(os.tmpdir(), "tom-transcription-persist-"));

		try {
			const libraryDir = path.join(tmpDir, "library");
			const stem1Path = path.join(tmpDir, "intro.wav");
			const stem2Path = path.join(tmpDir, "verse.wav");
			const introBars = ["0.6.4 2.5.4 2.4.4 1.3.4"];
			const verseBars = ["3.6.4 2.5.4 0.4.4 0.3.4"];
			await writeSyntheticStem(stem1Path, introBars);
			await writeSyntheticStem(stem2Path, verseBars);

			const sections: readonly SectionTranscriptionInput[] = [
				{
					sectionIndex: 0,
					id: "sec-1-intro",
					label: "Intro",
					startSec: 0,
					endSec: 2,
					startBar: 1,
					bpm: BPM,
					timeSignature: TIME_SIG,
					downbeats: [0],
					audioClipPath: stem1Path,
					stemAudioPath: stem1Path,
					instrument: "guitar",
					tuning: STANDARD_GUITAR_TUNING,
				},
				{
					sectionIndex: 1,
					id: "sec-2-verse",
					label: "Verse",
					startSec: 2,
					endSec: 4,
					startBar: 2,
					bpm: BPM,
					timeSignature: TIME_SIG,
					downbeats: [2],
					audioClipPath: stem2Path,
					stemAudioPath: stem2Path,
					stemSliceMode: "section-clip",
					instrument: "guitar",
					tuning: STANDARD_GUITAR_TUNING,
				},
			];

			const firstClient: GatewayModelClient = {
				complete: async (request) => {
					const bar = request.sectionId === "sec-1-intro" ? (introBars[0] ?? "") : (verseBars[0] ?? "");
					const barNumber = request.sectionId === "sec-1-intro" ? 1 : 2;

					return await Promise.resolve({
						text: makeGatewayJson([{ barNumber, alphaTex: bar, confidence: 0.9 }]),
					});
				},
			};

			const firstRun = await runTranscriptionPipeline({
				title: "Corcovado Study",
				artist: "Tom Jobim",
				instrument: "guitar",
				bpm: BPM,
				timeSignature: TIME_SIG,
				tuning: STANDARD_GUITAR_TUNING,
				sections,
				gatewayClient: firstClient,
				libraryDir,
				songSlug: "corcovado-study",
			});

			assert.ok(firstRun.persisted !== undefined);
			const draftPath = firstRun.persisted.draftReportPath;
			const scorePath = firstRun.persisted.scorePath;
			assert.equal(path.basename(scorePath), "score.alphatex");
			assert.equal(path.basename(draftPath), "transcription-draft.json");

			const savedDraft = JSON.parse(await readFile(draftPath, "utf8")) as TranscriptionDraftReport;
			const humanEditedAlphaTex = "5.5.4 7.4.4 7.3.4 5.2.4";

			const humanVerifiedReport: TranscriptionDraftReport = {
				...savedDraft,
				verifiedBars: [1],
				bars: savedDraft.bars.map((bar) =>
					bar.barNumber === 1
						? {
								...bar,
								alphaTex: humanEditedAlphaTex,
								verified: true,
								needsHumanReview: false,
								reviewNotes: ["Verified on fretboard at fret 5"],
							}
						: bar,
				),
			};

			await writeFile(draftPath, `${JSON.stringify(humanVerifiedReport, null, 2)}\n`, "utf8");

			const secondClient: GatewayModelClient = {
				complete: async (request) => {
					if (request.sectionId === "sec-1-intro") {
						return await Promise.resolve({
							text: makeGatewayJson([{ barNumber: 1, alphaTex: "0.6.4 0.5.4 0.4.4 0.3.4", confidence: 0.85 }]),
						});
					}

					return await Promise.resolve({
						text: makeGatewayJson([{ barNumber: 2, alphaTex: verseBars[0] ?? "", confidence: 0.94 }]),
					});
				},
			};

			const secondRun = await runTranscriptionPipeline({
				title: "Corcovado Study",
				artist: "Tom Jobim",
				instrument: "guitar",
				bpm: BPM,
				timeSignature: TIME_SIG,
				tuning: STANDARD_GUITAR_TUNING,
				sections,
				gatewayClient: secondClient,
				libraryDir,
				songSlug: "corcovado-study",
				maxRetries: 0,
			});

			assert.deepEqual(secondRun.persisted?.preservedVerifiedBars, [1]);
			const firstBar = secondRun.report.bars[0];
			assert.ok(firstBar !== undefined);
			assert.equal(firstBar.alphaTex, humanEditedAlphaTex);
			assert.equal(firstBar.verified, true);
			assert.equal(secondRun.report.bars[1]?.verified, false);
			assert.deepEqual(secondRun.report.verifiedBars, [1]);

			const writtenAlphaTex = await readFile(scorePath, "utf8");
			assert.match(writtenAlphaTex, /\\title "Corcovado Study"/);
			assert.match(writtenAlphaTex, /\\section "Intro" 5\.5\.4 7\.4\.4 7\.3\.4 5\.2\.4 \|/);
			assert.match(writtenAlphaTex, /\\section "Verse" 3\.6\.4 2\.5\.4 0\.4\.4 0\.3\.4 \|/);
			assert.equal(secondRun.report.syncPoints.length, 2);
			assert.equal(secondRun.report.syncPoints[1]?.timeSec, 2);
		} finally {
			await rm(tmpDir, { recursive: true, force: true });
		}
	});

	it("wires transcribeCover into server and worker harnesses and maps CoverMediaPipelineResult sections", async () => {
		const tmpDir = await mkdtemp(path.join(os.tmpdir(), "tom-transcription-wiring-"));

		try {
			const stemPath = path.join(tmpDir, "guitar.wav");
			const bars = ["0.6.4 2.5.4 2.4.4 1.3.4"];
			await writeSyntheticStem(stemPath, bars);

			const mockMedia: CoverMediaPipelineResult = {
				sourceKey: "test-cover",
				sourceDir: tmpDir,
				manifestPath: path.join(tmpDir, "manifest.json"),
				manifest: {
					schemaVersion: 1,
					sourceKey: "test-cover",
					sourceUrl: "https://example.com/cover",
					createdAt: "2026-01-01T00:00:00.000Z",
					updatedAt: "2026-01-01T00:00:00.000Z",
				},
				fetch: {
					sourceUrl: "https://example.com/cover",
					sourceKey: "test-cover",
					audioPath: stemPath,
					metadata: { durationSec: 2 },
					cached: true,
				},
				structure: {
					bpm: BPM,
					beats: [0, 0.5, 1, 1.5],
					downbeats: [0],
					sections: [{ label: "Intro", rawLabel: "intro", startSec: 0, endSec: 2 }],
					beatsPath: path.join(tmpDir, "beats.json"),
					cached: true,
				},
				stems: {
					backend: "mlx-audio-separator",
					model: "BS-RoFormer-SW",
					stems: {
						vocals: stemPath,
						drums: stemPath,
						bass: stemPath,
						guitar: stemPath,
						piano: stemPath,
						other: stemPath,
					},
					cached: true,
				},
			};

			const sectionInputs = buildSectionInputsFromMediaPipeline(mockMedia, {
				instrument: "guitar",
				tuning: STANDARD_GUITAR_TUNING,
			});

			assert.equal(sectionInputs.length, 1);
			assert.equal(sectionInputs[0]?.stemAudioPath, stemPath);

			const client: GatewayModelClient = {
				complete: async () =>
					await Promise.resolve({
						text: makeGatewayJson([{ barNumber: 1, alphaTex: bars[0] ?? "", confidence: 0.91 }]),
					}),
			};

			const serverHarness = createTomAudioServerHarness({
				defaultCacheDir: tmpDir,
				defaultGatewayClient: client,
				defaultGatewayAlias: "heavy-1",
			});

			const workerTools = createTomAudioWorkerTools({
				defaultGatewayClient: client,
				defaultGatewayAlias: "heavy-1",
			});

			const serverResult = await serverHarness.transcribeCover({
				title: "Server Wired",
				instrument: "guitar",
				bpm: BPM,
				sections: sectionInputs,
			});

			const workerResult = await workerTools.transcribeCover({
				title: "Worker Wired",
				instrument: "guitar",
				bpm: BPM,
				sections: sectionInputs,
			});

			assert.equal(serverResult.report.gatewayAlias, "heavy-1");
			assert.equal(workerResult.report.gatewayAlias, "heavy-1");

			const assembled = assembleAlphaTexScore({
				title: "Direct Assemble",
				instrument: "guitar",
				bpm: BPM,
				timeSignature: TIME_SIG,
				bars: serverResult.report.bars,
			});

			assert.match(assembled.alphaTex, /\\title "Direct Assemble"/);

			const persisted = await persistTranscriptionDraft({
				libraryDir: path.join(tmpDir, "lib"),
				songSlug: "wired-song",
				report: workerResult.report,
			});

			assert.equal(persisted.report.songSlug, "wired-song");
		} finally {
			await rm(tmpDir, { recursive: true, force: true });
		}
	});
});
