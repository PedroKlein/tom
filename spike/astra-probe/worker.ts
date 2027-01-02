// Spike: one agent tool that posts a local audio file to OpenAI's Responses API (input_audio) with the credentials a
// held model provider's `authorize` gives for one request. The key never leaves this worker; results go to a file.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { request } from "node:http";
import { agentTool, defineFacet, num, obj, opt, str, withTicks } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { answered, defineTool, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";

type Auth = { auth: { apiKey?: string; headers?: Record<string, string | null>; baseUrl?: string }; source?: string };

function headersOf(a: Auth): Record<string, string> {
	const h: Record<string, string> = { "content-type": "application/json" };
	if (a.auth.apiKey) h.authorization = `Bearer ${a.auth.apiKey}`;
	for (const [k, v] of Object.entries(a.auth.headers ?? {})) if (v !== null) h[k.toLowerCase()] = v;
	return h;
}

async function run(a: Auth, body: object, out: string, override?: string): Promise<void> {
	const base = (override ?? a.auth.baseUrl ?? "https://api.openai.com/v1").replace(/\/$/, "");
	const started = Date.now();
	const log = async (x: object) => writeFile(out, JSON.stringify({ ...x, elapsedSec: (Date.now() - started) / 1000 }, null, 1));
	try {
		const res = await fetch(`${base}/responses`, { method: "POST", headers: headersOf(a), body: JSON.stringify({ ...body, store: false, stream: true }) });
		if (!res.ok || res.body === null) return void (await log({ status: res.status, error: await res.text() }));
		const decoder = new TextDecoder();
		let buffer = "";
		let text = "";
		let final: any = null;
		let events = 0;
		for await (const chunk of res.body as any) {
			buffer += decoder.decode(chunk, { stream: true });
			let cut: number;
			while ((cut = buffer.indexOf("\n\n")) >= 0) {
				const block = buffer.slice(0, cut);
				buffer = buffer.slice(cut + 2);
				const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
				if (!data || data === "[DONE]") continue;
				const ev = JSON.parse(data);
				events++;
				if (ev.type === "response.output_text.delta") text += ev.delta;
				if (ev.type === "response.completed" || ev.type === "response.failed" || ev.type === "response.incomplete") final = ev.response;
				if (ev.type === "error") final = { error: ev };
				if (events % 200 === 0) await log({ status: "streaming", events, textSoFar: text.length });
			}
		}
		await log({ status: final?.status ?? "ended", usage: final?.usage, error: final?.error, incomplete: final?.incomplete_details, text });
	} catch (error) {
		await log({ status: "failed", error: String(error) });
	}
}

async function runGemini(a: Auth, base: string, model: string, data: string, prompt: string, out: string, mime: string): Promise<void> {
	const started = Date.now();
	const log = async (x: object) => writeFile(out, JSON.stringify({ ...x, elapsedSec: (Date.now() - started) / 1000 }, null, 1));
	try {
		const headers: Record<string, string> = { "content-type": "application/json", "x-goog-api-key": a.auth.apiKey ?? "" };
		for (const [k, v] of Object.entries(a.auth.headers ?? {})) if (v !== null) headers[k.toLowerCase()] = v;
		const body = {
			contents: [{ role: "user", parts: [{ inlineData: { mimeType: mime, data } }, { text: prompt }] }],
			generationConfig: { thinkingConfig: { thinkingLevel: "high" }, maxOutputTokens: 65536 },
		};
		const payload = JSON.stringify(body);
		const res: any = await new Promise((resolve, reject) => {
			const r = request(`${base}/models/${model}:streamGenerateContent?alt=sse`, { method: "POST", headers: { ...headers, "content-length": Buffer.byteLength(payload) } }, resolve);
			r.on("error", reject);
			r.end(payload);
		});
		if (res.statusCode !== 200) {
			let err = "";
			for await (const c of res) err += c;
			return void (await log({ status: res.statusCode, error: err }));
		}
		res.body = res;
		res.ok = true;
		const decoder = new TextDecoder();
		let buffer = "";
		let text = "";
		let usage: unknown = null;
		let finish: unknown = null;
		for await (const chunk of res.body as any) {
			buffer += decoder.decode(chunk, { stream: true });
			let cut: number;
			while ((cut = buffer.search(/\r?\n\r?\n/)) >= 0) {
				const block = buffer.slice(0, cut);
				buffer = buffer.slice(cut).replace(/^\r?\n\r?\n/, "");
				const line = block.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
				if (!line) continue;
				const ev = JSON.parse(line);
				for (const c of ev.candidates ?? []) {
					for (const part of c.content?.parts ?? []) if (part.text && !part.thought) text += part.text;
					if (c.finishReason) finish = c.finishReason;
				}
				if (ev.usageMetadata) usage = ev.usageMetadata;
			}
		}
		await log({ status: "done", finish, usage, text });
	} catch (error) {
		await log({ status: "failed", error: String(error) });
	}
}

export default defineFacet((_host, self) => {
	thingHarness(self, ModelProvider, (things) => ({
		tools: [
			defineTool({
				name: agentTool(ModelProvider.name, "astra_probe"),
				description:
					"Spike. `check: 1` answers where a provider's request would go (no key). Else posts `audio` (a local mp3) " +
					"and `prompt` to `model` at `provider` in the background; the answer lands in `out` (a JSON file).",
				parameters: obj({
					provider: str(),
					model: str(),
					audio: opt(str()),
					prompt: opt(str()),
					out: opt(str()),
					effort: opt(str()),
					check: opt(num()),
					geminiBase: opt(str()),
					openaiBase: opt(str()),
				}),
				execute: async ({ provider, model, audio, prompt, out, effort, check, geminiBase, openaiBase }, _api, context) => {
					const held = things.find((t) => t.thing === provider);
					const use = held === undefined ? undefined : withTicks(held.ref, "use");
					if (use === undefined) return answered({ error: "provider not held with Use", held: things.map((t) => t.thing) });
					const a = (await use.authorize({}, context)) as Auth;
					if (check === 1) return answered({ baseUrl: a.auth.baseUrl ?? null, source: a.source ?? null, hasKey: Boolean(a.auth.apiKey), headerNames: Object.keys(a.auth.headers ?? {}) });
					if (!audio || !prompt || !out) return answered({ error: "audio, prompt and out are needed" });
					const data = (await readFile(audio)).toString("base64");
					await mkdir(dirname(out), { recursive: true });
					if (geminiBase) {
						void runGemini(a, geminiBase, model, data, prompt, out, audio.endsWith(".mp4") ? "video/mp4" : "audio/mp3");
						return answered({ started: true, out });
					}
					const body = {
						model,
						reasoning: { effort: effort ?? "high" },
						input: [{ role: "user", content: [check === 2 ? { type: "input_file", filename: "song.mp3", file_data: `data:audio/mpeg;base64,${data}` } : { type: "input_audio", audio_url: `data:audio/mpeg;base64,${data}` }, { type: "input_text", text: prompt }] }],
					};
					void run(a, body, out, openaiBase);
					return answered({ started: true, out });
				},
			}),
		],
	}));
});
