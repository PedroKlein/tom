export interface SampleVisualDescriptor {
	readonly id: string;
	readonly title: string;
	readonly summary: string;
	readonly html: string;
}

export function buildCircleOfFifthsVisualHtml(): string {
	return `<main class="cof-wrap" data-visual="circle-of-fifths">
	<style>
		.cof-wrap {
			padding: 18px;
			display: grid;
			grid-template-columns: 310px minmax(0, 1fr);
			gap: 18px;
			align-items: start;
		}
		.cof-card {
			background: var(--tom-surface);
			border: 1px solid var(--tom-line);
			border-radius: 12px;
			padding: 14px;
			display: flex;
			flex-direction: column;
			gap: 12px;
		}
		.cof-title {
			font-family: var(--tom-font-display);
			font-size: 18px;
			font-weight: 600;
			margin: 0;
		}
		.cof-sub {
			color: var(--tom-ink-2);
			font-size: 12.5px;
			margin: 0;
		}
		.cof-svg {
			width: 100%;
			max-width: 280px;
			margin: 0 auto;
			display: block;
		}
		.cof-node {
			cursor: pointer;
			transition: transform 0.12s ease;
		}
		.cof-node circle {
			fill: var(--tom-canvas);
			stroke: var(--tom-line-2);
			stroke-width: 1.5;
		}
		.cof-node text {
			fill: var(--tom-ink);
			font-family: var(--tom-font-mono);
			font-size: 11px;
			font-weight: 600;
			text-anchor: middle;
			dominant-baseline: central;
			pointer-events: none;
		}
		.cof-node[data-role="primary"] circle {
			fill: var(--tom-main);
			stroke: var(--tom-main-strong);
		}
		.cof-node[data-role="primary"] text {
			fill: var(--tom-on-main);
		}
		.cof-node[data-role="tritone"] circle {
			fill: var(--tom-main-soft);
			stroke: var(--tom-main);
			stroke-width: 2.2;
		}
		.cof-node[data-role="tritone"] text {
			fill: var(--tom-main-strong);
		}
		.cof-meta {
			display: flex;
			flex-wrap: wrap;
			gap: 8px;
			align-items: center;
		}
		.cof-pill {
			display: inline-flex;
			align-items: center;
			gap: 6px;
			padding: 4px 10px;
			border-radius: 99px;
			font-family: var(--tom-font-mono);
			font-size: 12px;
			background: var(--tom-sunken);
			border: 1px solid var(--tom-line);
		}
		.cof-pill.accent {
			background: var(--tom-main-soft);
			border-color: var(--tom-main);
			color: var(--tom-main-strong);
			font-weight: 600;
		}
		.cof-actions {
			display: flex;
			gap: 8px;
			flex-wrap: wrap;
		}
		.cof-btn {
			border: 1px solid var(--tom-line-2);
			background: var(--tom-surface);
			color: var(--tom-ink);
			border-radius: 8px;
			padding: 6px 12px;
			font-family: var(--tom-font);
			font-size: 12.5px;
			font-weight: 500;
			cursor: pointer;
		}
		.cof-btn.primary {
			background: var(--tom-main);
			border-color: var(--tom-main);
			color: var(--tom-on-main);
		}
		.cof-score {
			background: var(--tom-canvas);
			border: 1px solid var(--tom-line);
			border-radius: 10px;
			padding: 10px;
			min-height: 112px;
			overflow-x: auto;
		}
		.cof-score svg {
			max-width: 100%;
			height: auto;
			display: block;
		}
		@media (max-width: 700px) {
			.cof-wrap { grid-template-columns: 1fr; }
		}
	</style>

	<section class="cof-card">
		<div>
			<h2 class="cof-title">Circle of Fifths &amp; Tritone Sub</h2>
			<p class="cof-sub">Click any dominant 7th chord to highlight its tritone substitute, hear both voicings, and engrave them.</p>
		</div>
		<svg id="cof-wheel" class="cof-svg" viewBox="0 0 280 280" role="img" aria-label="Circle of Fifths">
			<circle cx="140" cy="140" r="102" fill="none" stroke="var(--tom-line)" stroke-width="1.5" />
			<line id="cof-tritone-line" x1="140" y1="140" x2="140" y2="140" stroke="var(--tom-main)" stroke-width="2" stroke-dasharray="5 4" opacity="0" />
			<g id="cof-nodes"></g>
		</svg>
	</section>

	<section class="cof-card">
		<div class="cof-meta">
			<span class="cof-pill accent" data-cof-primary="true">Primary: --</span>
			<span class="cof-pill accent" data-cof-tritone="true">Tritone Sub: --</span>
			<span class="cof-pill" data-cof-guides="true">Shared Guide Tones: --</span>
		</div>

		<div class="cof-actions">
			<button type="button" class="cof-btn primary" data-cof-play-pair="true">Play Primary + Tritone Sub</button>
			<button type="button" class="cof-btn" data-cof-play-cadence="true">Play ii → bII7 → Imaj7</button>
		</div>

		<div class="cof-score" id="cof-score" data-cof-score="true">
			<span class="cof-sub">Select a chord on the wheel (try G7) to engrave its tritone substitution voicing.</span>
		</div>
	</section>

	<script>
	(function () {
		var KEYS = [
			{ chord: "C7", sub: "Gb7", guides: "E & Bb (Fb & Bb)", alphaTex: ':2 (3.5 2.4 3.3 1.2) { ch "C7" } (2.6 2.4 3.3 2.2) { ch "Gb7" }' },
			{ chord: "G7", sub: "Db7", guides: "B & F (Cb & F)", alphaTex: ':2 (3.6 3.4 4.3 3.2) { ch "G7" } (4.5 3.4 4.3 2.2) { ch "Db7" }' },
			{ chord: "D7", sub: "Ab7", guides: "F# & C (Gb & C)", alphaTex: ':2 (5.5 4.4 5.3 3.2) { ch "D7" } (4.6 4.4 5.3 4.2) { ch "Ab7" }' },
			{ chord: "A7", sub: "Eb7", guides: "C# & G (Db & G)", alphaTex: ':2 (5.6 5.4 6.3 5.2) { ch "A7" } (6.5 5.4 6.3 4.2) { ch "Eb7" }' },
			{ chord: "E7", sub: "Bb7", guides: "G# & D (Ab & D)", alphaTex: ':2 (7.5 6.4 7.3 5.2) { ch "E7" } (6.6 6.4 7.3 6.2) { ch "Bb7" }' },
			{ chord: "B7", sub: "F7", guides: "D# & A (Eb & A)", alphaTex: ':2 (7.6 7.4 8.3 7.2) { ch "B7" } (8.5 7.4 8.3 6.2) { ch "F7" }' },
			{ chord: "Gb7", sub: "C7", guides: "Bb & Fb (Bb & E)", alphaTex: ':2 (2.6 2.4 3.3 2.2) { ch "Gb7" } (3.5 2.4 3.3 1.2) { ch "C7" }' },
			{ chord: "Db7", sub: "G7", guides: "F & Cb (F & B)", alphaTex: ':2 (4.5 3.4 4.3 2.2) { ch "Db7" } (3.6 3.4 4.3 3.2) { ch "G7" }' },
			{ chord: "Ab7", sub: "D7", guides: "C & Gb (C & F#)", alphaTex: ':2 (4.6 4.4 5.3 4.2) { ch "Ab7" } (5.5 4.4 5.3 3.2) { ch "D7" }' },
			{ chord: "Eb7", sub: "A7", guides: "G & Db (G & C#)", alphaTex: ':2 (6.5 5.4 6.3 4.2) { ch "Eb7" } (5.6 5.4 6.3 5.2) { ch "A7" }' },
			{ chord: "Bb7", sub: "E7", guides: "D & Ab (D & G#)", alphaTex: ':2 (6.6 6.4 7.3 6.2) { ch "Bb7" } (7.5 6.4 7.3 5.2) { ch "E7" }' },
			{ chord: "F7", sub: "B7", guides: "A & Eb (A & D#)", alphaTex: ':2 (8.5 7.4 8.3 6.2) { ch "F7" } (7.6 7.4 8.3 7.2) { ch "B7" }' }
		];

		var ns = "http://www.w3.org/2000/svg";
		var nodesGroup = document.getElementById("cof-nodes");
		var tritoneLine = document.getElementById("cof-tritone-line");
		var primaryEl = document.querySelector("[data-cof-primary]");
		var tritoneEl = document.querySelector("[data-cof-tritone]");
		var guidesEl = document.querySelector("[data-cof-guides]");
		var scoreEl = document.getElementById("cof-score");
		var playPairBtn = document.querySelector("[data-cof-play-pair]");
		var playCadenceBtn = document.querySelector("[data-cof-play-cadence]");
		var selectedIdx = 1;
		var coords = [];

		function selectKey(idx, shouldPlay) {
			selectedIdx = idx;
			var subIdx = (idx + 6) % 12;
			var entry = KEYS[idx];

			Array.prototype.forEach.call(nodesGroup.children, function (node, i) {
				if (i === idx) { node.setAttribute("data-role", "primary"); }
				else if (i === subIdx) { node.setAttribute("data-role", "tritone"); }
				else { node.removeAttribute("data-role"); }
			});

			tritoneLine.setAttribute("x1", String(coords[idx].x));
			tritoneLine.setAttribute("y1", String(coords[idx].y));
			tritoneLine.setAttribute("x2", String(coords[subIdx].x));
			tritoneLine.setAttribute("y2", String(coords[subIdx].y));
			tritoneLine.setAttribute("opacity", "1");

			primaryEl.textContent = "Primary: " + entry.chord;
			tritoneEl.textContent = "Tritone Sub: " + entry.sub;
			guidesEl.textContent = "Shared Guide Tones: " + entry.guides;

			if (window.tomVisual) {
				if (shouldPlay) {
					window.tomVisual.playChord(entry.chord, { durationSec: 0.9, octave: 3 }).then(function () {
						return window.tomVisual.playChord(entry.sub, { durationSec: 1.0, octave: 3 });
					});
				}
				window.tomVisual.renderAlphaTex(entry.alphaTex, { mode: "standard", width: 420 }).then(function (res) {
					if (res && res.svg) {
						scoreEl.innerHTML = res.svg;
						scoreEl.setAttribute("data-cof-rendered", entry.chord + "-" + entry.sub);
					}
				});
			}
		}

		KEYS.forEach(function (entry, idx) {
			var angle = (idx * 30 - 90) * (Math.PI / 180);
			var x = Math.round(140 + 102 * Math.cos(angle));
			var y = Math.round(140 + 102 * Math.sin(angle));
			coords.push({ x: x, y: y });

			var g = document.createElementNS(ns, "g");
			g.setAttribute("class", "cof-node");
			g.setAttribute("data-cof-chord", entry.chord);
			g.setAttribute("tabindex", "0");
			g.setAttribute("role", "button");
			g.setAttribute("aria-label", entry.chord);

			var circle = document.createElementNS(ns, "circle");
			circle.setAttribute("cx", String(x));
			circle.setAttribute("cy", String(y));
			circle.setAttribute("r", "21");

			var text = document.createElementNS(ns, "text");
			text.setAttribute("x", String(x));
			text.setAttribute("y", String(y));
			text.textContent = entry.chord;

			g.appendChild(circle);
			g.appendChild(text);
			g.addEventListener("click", function () { selectKey(idx, true); });
			nodesGroup.appendChild(g);
		});

		playPairBtn.addEventListener("click", function () {
			selectKey(selectedIdx, true);
		});

		playCadenceBtn.addEventListener("click", function () {
			if (!window.tomVisual) { return; }
			window.tomVisual.playChord("Dm7", { durationSec: 0.7, octave: 3 })
				.then(function () { return window.tomVisual.playChord("Db7", { durationSec: 0.7, octave: 3 }); })
				.then(function () { return window.tomVisual.playChord("Cmaj7", { durationSec: 1.1, octave: 3 }); });
		});
	})();
	</script>
</main>`;
}

export function buildBossaVoiceLeadingVisualHtml(): string {
	return `<main class="vl-wrap" data-visual="bossa-voice-leading">
	<style>
		.vl-wrap {
			padding: 18px;
			display: flex;
			flex-direction: column;
			gap: 14px;
		}
		.vl-card {
			background: var(--tom-surface);
			border: 1px solid var(--tom-line);
			border-radius: 12px;
			padding: 14px;
			display: flex;
			flex-direction: column;
			gap: 12px;
		}
		.vl-head {
			display: flex;
			justify-content: space-between;
			align-items: center;
			gap: 10px;
			flex-wrap: wrap;
		}
		.vl-title {
			font-family: var(--tom-font-display);
			font-size: 18px;
			font-weight: 600;
			margin: 0;
		}
		.vl-sub {
			color: var(--tom-ink-2);
			font-size: 12.5px;
			margin: 0;
		}
		.vl-bars {
			display: grid;
			grid-template-columns: repeat(4, minmax(0, 1fr));
			gap: 8px;
		}
		.vl-bar-btn {
			border: 1px solid var(--tom-line-2);
			background: var(--tom-canvas);
			color: var(--tom-ink);
			border-radius: 10px;
			padding: 10px;
			text-align: left;
			cursor: pointer;
			font-family: var(--tom-font);
		}
		.vl-bar-btn[data-active="true"] {
			border-color: var(--tom-main);
			background: var(--tom-main-soft);
		}
		.vl-bar-chord {
			font-family: var(--tom-font-mono);
			font-size: 14px;
			font-weight: 700;
			display: block;
		}
		.vl-bar-notes {
			font-family: var(--tom-font-mono);
			font-size: 11px;
			color: var(--tom-ink-2);
		}
		.vl-ribbon {
			width: 100%;
			background: var(--tom-canvas);
			border: 1px solid var(--tom-line);
			border-radius: 10px;
			display: block;
		}
		.vl-controls {
			display: flex;
			align-items: center;
			justify-content: space-between;
			gap: 10px;
			flex-wrap: wrap;
		}
		.vl-btn {
			border: 1px solid var(--tom-line-2);
			background: var(--tom-surface);
			color: var(--tom-ink);
			border-radius: 8px;
			padding: 6px 12px;
			font-family: var(--tom-font);
			font-size: 12.5px;
			font-weight: 500;
			cursor: pointer;
		}
		.vl-btn.primary {
			background: var(--tom-main);
			border-color: var(--tom-main);
			color: var(--tom-on-main);
		}
		.vl-status {
			font-family: var(--tom-font-mono);
			font-size: 12px;
			color: var(--tom-ink-2);
		}
		.vl-score {
			background: var(--tom-canvas);
			border: 1px solid var(--tom-line);
			border-radius: 10px;
			padding: 10px;
			min-height: 98px;
			overflow-x: auto;
		}
		.vl-score svg {
			max-width: 100%;
			height: auto;
			display: block;
		}
	</style>

	<section class="vl-card">
		<div class="vl-head">
			<div>
				<h2 class="vl-title">Bossa Nova 4-Voice Leading Ribbon</h2>
				<p class="vl-sub">Common-tone retention (<strong>F</strong> held across bars 1–3) &amp; chromatic inner voice (<strong>C → C# → B</strong>).</p>
			</div>
			<div style="display:flex;gap:8px;flex-wrap:wrap;">
				<button type="button" class="vl-btn primary" data-vl-loop-all="true">Loop Bars 1–4</button>
				<button type="button" class="vl-btn" data-vl-loop-inner="true">Loop Bars 1–3 (C → C# → B)</button>
			</div>
		</div>

		<svg class="vl-ribbon" viewBox="0 0 680 184" role="img" aria-label="4-voice leading pitch ribbon">
			<line x1="80" y1="36" x2="620" y2="36" stroke="var(--tom-line)" stroke-dasharray="3 4" />
			<line x1="80" y1="74" x2="620" y2="74" stroke="var(--tom-line)" stroke-dasharray="3 4" />
			<line x1="80" y1="112" x2="620" y2="112" stroke="var(--tom-line)" stroke-dasharray="3 4" />
			<line x1="80" y1="150" x2="620" y2="150" stroke="var(--tom-line)" stroke-dasharray="3 4" />

			<path d="M 110 36 L 270 36 L 430 48 L 590 48" fill="none" stroke="var(--tom-chart-2)" stroke-width="3" />
			<path d="M 110 74 L 270 74 L 430 74 L 590 86" fill="none" stroke="var(--tom-good)" stroke-width="4" />
			<path d="M 110 112 L 270 100 L 430 124 L 590 124" fill="none" stroke="var(--tom-main)" stroke-width="4" />
			<path d="M 110 150 L 270 162 L 430 166 L 590 154" fill="none" stroke="var(--tom-ink-3)" stroke-width="2.5" />

			<text x="16" y="40" fill="var(--tom-chart-2)" font-size="11" font-family="var(--tom-font-mono)">Top</text>
			<text x="16" y="78" fill="var(--tom-good)" font-size="11" font-family="var(--tom-font-mono)" font-weight="700">Common F</text>
			<text x="16" y="116" fill="var(--tom-main)" font-size="11" font-family="var(--tom-font-mono)" font-weight="700">C→C#→B</text>
			<text x="16" y="154" fill="var(--tom-ink-2)" font-size="11" font-family="var(--tom-font-mono)">Bass</text>

			<g font-family="var(--tom-font-mono)" font-size="11" text-anchor="middle">
				<circle cx="110" cy="74" r="6" fill="var(--tom-good)" /><text x="110" y="62" fill="var(--tom-ink)">F4</text>
				<circle cx="270" cy="74" r="6" fill="var(--tom-good)" /><text x="270" y="62" fill="var(--tom-ink)">F4</text>
				<circle cx="430" cy="74" r="6" fill="var(--tom-good)" /><text x="430" y="62" fill="var(--tom-ink)">F4</text>
				<circle cx="590" cy="86" r="6" fill="var(--tom-good)" /><text x="590" y="74" fill="var(--tom-ink)">E4</text>

				<circle cx="110" cy="112" r="6" fill="var(--tom-main)" /><text x="110" y="132" fill="var(--tom-main-strong)">C4</text>
				<circle cx="270" cy="100" r="6" fill="var(--tom-main)" /><text x="270" y="122" fill="var(--tom-main-strong)">C#4</text>
				<circle cx="430" cy="124" r="6" fill="var(--tom-main)" /><text x="430" y="144" fill="var(--tom-main-strong)">B3</text>
				<circle cx="590" cy="124" r="6" fill="var(--tom-main)" /><text x="590" y="144" fill="var(--tom-main-strong)">B3</text>
			</g>
		</svg>

		<div class="vl-bars" id="vl-bars"></div>

		<div class="vl-controls">
			<span class="vl-status" data-vl-transport="true">Loop: Off</span>
			<span class="vl-status" data-vl-active-bar="true">Click a bar to play its 4 voices</span>
		</div>

		<div class="vl-score" id="vl-score" data-vl-score="true">
			<span class="vl-sub">Bar notation renders here when you select a bar.</span>
		</div>
	</section>

	<script>
	(function () {
		var BARS = [
			{ bar: 1, chord: "Dm7", notes: ["D3", "C4", "F4", "A4"], alphaTex: ':1 (5.5 5.3 6.2 5.1) { ch "Dm7" }' },
			{ bar: 2, chord: "A7(b13)", notes: ["A2", "C#4", "F4", "A4"], alphaTex: ':1 (5.6 6.3 6.2 5.1) { ch "A7" }' },
			{ bar: 3, chord: "G7", notes: ["G2", "B3", "F4", "G4"], alphaTex: ':1 (3.6 4.3 6.2 3.1) { ch "G7" }' },
			{ bar: 4, chord: "Cmaj7", notes: ["C3", "B3", "E4", "G4"], alphaTex: ':1 (3.5 4.3 5.2 3.1) { ch "Cmaj7" }' }
		];

		var barsEl = document.getElementById("vl-bars");
		var transportEl = document.querySelector("[data-vl-transport]");
		var activeBarEl = document.querySelector("[data-vl-active-bar]");
		var scoreEl = document.getElementById("vl-score");
		var loopAllBtn = document.querySelector("[data-vl-loop-all]");
		var loopInnerBtn = document.querySelector("[data-vl-loop-inner]");

		function updateTransportText(state) {
			if (!state || !state.loop) {
				transportEl.textContent = "Loop: Off";
				return;
			}
			transportEl.textContent = "Loop: Bars " + String(state.loop.startBar) + "-" + String(state.loop.endBar);
		}

		if (window.tomVisual) {
			window.tomVisual.onTransportChange(updateTransportText);
		}

		function activateBar(item) {
			Array.prototype.forEach.call(barsEl.children, function (btn, idx) {
				btn.setAttribute("data-active", idx + 1 === item.bar ? "true" : "false");
			});
			activeBarEl.textContent = "Bar " + String(item.bar) + ": " + item.chord + " (" + item.notes.join(" - ") + ")";
			if (window.tomVisual) {
				window.tomVisual.playChord(item.notes, { durationSec: 1.0, strumSec: 0.03 });
				window.tomVisual.renderAlphaTex(item.alphaTex, { mode: "standard", width: 380 }).then(function (res) {
					if (res && res.svg) {
						scoreEl.innerHTML = res.svg;
						scoreEl.setAttribute("data-vl-rendered", item.chord);
					}
				});
			}
		}

		BARS.forEach(function (item) {
			var btn = document.createElement("button");
			btn.type = "button";
			btn.className = "vl-bar-btn";
			btn.setAttribute("data-vl-bar", String(item.bar));
			btn.innerHTML =
				'<span class="vl-bar-chord">Bar ' + String(item.bar) + ' · ' + item.chord + '</span>' +
				'<span class="vl-bar-notes">' + item.notes.join(" · ") + '</span>';
			btn.addEventListener("click", function () { activateBar(item); });
			barsEl.appendChild(btn);
		});

		loopAllBtn.addEventListener("click", function () {
			if (window.tomVisual) {
				window.tomVisual.setLoop(1, 4).then(updateTransportText);
			}
		});

		loopInnerBtn.addEventListener("click", function () {
			if (window.tomVisual) {
				window.tomVisual.setLoop(1, 3).then(updateTransportText);
			}
		});
	})();
	</script>
</main>`;
}

export const CIRCLE_OF_FIFTHS_VISUAL: SampleVisualDescriptor = {
	id: "circle-of-fifths-tritone",
	title: "Circle of Fifths & Tritone Substitution Wheel",
	summary:
		"Interactive 12-key wheel highlighting tritone substitutes, shared guide tones, Web Audio playback, and alphaTex voicings.",
	html: buildCircleOfFifthsVisualHtml(),
};

export const BOSSA_VOICE_LEADING_VISUAL: SampleVisualDescriptor = {
	id: "bossa-4-voice-leading",
	title: "Bossa Nova 4-Voice Leading Ribbon",
	summary:
		"Interactive pitch-ribbon highlighting common-tone F retention and chromatic inner-voice motion (C -> C# -> B) with playable bars and stem loop triggers.",
	html: buildBossaVoiceLeadingVisualHtml(),
};
