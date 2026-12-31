export interface DiffLine {
	readonly op: "same" | "add" | "remove";
	readonly text: string;
}

export interface FileDiff {
	readonly name: string;
	readonly change: "added" | "removed" | "changed" | "same";
	readonly lines: readonly DiffLine[];
}

const MAX_LCS_CELLS = 4_000_000;

export function diffLines(before: string, after: string): DiffLine[] {
	const a = before.split("\n");
	const b = after.split("\n");

	if (a.length * b.length > MAX_LCS_CELLS) {
		return [
			...a.map((text) => ({ op: "remove" as const, text })),
			...b.map((text) => ({ op: "add" as const, text })),
		];
	}

	const table: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));

	for (let i = a.length - 1; i >= 0; i -= 1) {
		const row = table[i] ?? [];
		const below = table[i + 1] ?? [];

		for (let j = b.length - 1; j >= 0; j -= 1) {
			row[j] = a[i] === b[j] ? (below[j + 1] ?? 0) + 1 : Math.max(below[j] ?? 0, row[j + 1] ?? 0);
		}
	}

	const lines: DiffLine[] = [];
	let i = 0;
	let j = 0;

	while (i < a.length && j < b.length) {
		if (a[i] === b[j]) {
			lines.push({ op: "same", text: a[i] ?? "" });
			i += 1;
			j += 1;
		} else if ((table[i + 1]?.[j] ?? 0) >= (table[i]?.[j + 1] ?? 0)) {
			lines.push({ op: "remove", text: a[i] ?? "" });
			i += 1;
		} else {
			lines.push({ op: "add", text: b[j] ?? "" });
			j += 1;
		}
	}

	for (; i < a.length; i += 1) {
		lines.push({ op: "remove", text: a[i] ?? "" });
	}

	for (; j < b.length; j += 1) {
		lines.push({ op: "add", text: b[j] ?? "" });
	}

	return lines;
}

export function diffFiles(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): FileDiff[] {
	const names = [...new Set([...before.keys(), ...after.keys()])].sort((x, y) => x.localeCompare(y));

	return names.map((name) => {
		const oldText = before.get(name);
		const newText = after.get(name);

		if (oldText === undefined) {
			return { name, change: "added", lines: (newText ?? "").split("\n").map((text) => ({ op: "add", text })) };
		}

		if (newText === undefined) {
			return { name, change: "removed", lines: oldText.split("\n").map((text) => ({ op: "remove", text })) };
		}

		return { name, change: oldText === newText ? "same" : "changed", lines: diffLines(oldText, newText) };
	});
}
