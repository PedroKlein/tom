import type { FormatExample } from "./index.ts";

const INTERVAL_PAD_HTML = `<main class="pad">
	<style>
		.pad { padding: 16px; display: grid; gap: 10px; font-family: var(--tom-font); color: var(--tom-ink); }
		.pad h2 { font-family: var(--tom-font-display); font-size: 17px; margin: 0; }
		.pad .row { display: flex; gap: 8px; flex-wrap: wrap; }
		.pad button { border: 1px solid var(--tom-line-2); background: var(--tom-surface); color: var(--tom-ink); border-radius: 8px; padding: 6px 12px; cursor: pointer; }
	</style>
	<h2>Interval pad from D4</h2>
	<div class="row" id="intervals"></div>
	<script>
		var INTERVALS = [["m3", 3], ["M3", 4], ["P5", 7], ["m7", 10], ["M7", 11]];
		var row = document.getElementById("intervals");
		INTERVALS.forEach(function (entry) {
			var button = document.createElement("button");
			button.type = "button";
			button.textContent = entry[0];
			button.addEventListener("click", function () {
				if (!window.tomVisual) { return; }
				window.tomVisual.playNote(62, { durationSec: 0.6 }).then(function () {
					return window.tomVisual.playNote(62 + entry[1], { durationSec: 0.8 });
				});
			});
			row.appendChild(button);
		});
	</script>
</main>
`;

export const visualExamples: readonly FormatExample[] = [
	{
		kind: "visual",
		title: "Interval pad",
		note: "Tailored to a fictional learner who wanted to hear intervals one after another on demand, which no shared block does: a tiny pad that only calls window.tomVisual.playNote, with no network or file access.",
		files: [{ name: "interval-pad.html", content: INTERVAL_PAD_HTML }],
		blocks: [{ type: "visual", title: "Interval pad", file: "interval-pad.html" }],
	},
];
