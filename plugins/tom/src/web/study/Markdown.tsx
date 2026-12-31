import { type JSX, type ReactNode, useMemo } from "react";

const INLINE_RE = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*|_[^_]+_)/u;

function inline(text: string): ReactNode[] {
	return text
		.split(INLINE_RE)
		.filter((part) => part.length > 0)
		.map((part, index) => {
			const key = String(index);

			if (part.startsWith("**") && part.endsWith("**")) {
				return <strong key={key}>{part.slice(2, -2)}</strong>;
			}

			if (part.startsWith("`") && part.endsWith("`")) {
				return (
					<code key={key} className="tom-mono">
						{part.slice(1, -1)}
					</code>
				);
			}

			if ((part.startsWith("*") || part.startsWith("_")) && part.length > 2 && part.endsWith(part.charAt(0))) {
				return <em key={key}>{part.slice(1, -1)}</em>;
			}

			return part;
		});
}

type MdBlock =
	| { readonly kind: "heading"; readonly level: number; readonly text: string }
	| { readonly kind: "list"; readonly ordered: boolean; readonly items: readonly string[] }
	| { readonly kind: "paragraph"; readonly text: string };

interface Pending {
	paragraph: string[];
	list: { ordered: boolean; items: string[] } | null;
}

function flush(blocks: MdBlock[], pending: Pending): void {
	if (pending.paragraph.length > 0) {
		blocks.push({ kind: "paragraph", text: pending.paragraph.join(" ") });
		pending.paragraph = [];
	}

	if (pending.list !== null) {
		blocks.push({ kind: "list", ...pending.list });
		pending.list = null;
	}
}

function parseMarkdown(source: string): MdBlock[] {
	const blocks: MdBlock[] = [];
	const pending: Pending = { paragraph: [], list: null };

	for (const raw of source.split(/\r?\n/u)) {
		const line = raw.trim();
		const heading = /^(#{1,4})\s+(.*)$/u.exec(line);
		const item = /^[-*]\s+(.*)$/u.exec(line) ?? /^\d+[.)]\s+(.*)$/u.exec(line);

		if (line.length === 0) {
			flush(blocks, pending);
		} else if (heading !== null) {
			flush(blocks, pending);
			blocks.push({ kind: "heading", level: heading[1]?.length ?? 1, text: heading[2] ?? "" });
		} else if (item !== null) {
			const ordered = /^\d/u.test(line);

			if (pending.paragraph.length > 0 || pending.list?.ordered !== ordered) {
				flush(blocks, pending);
			}

			pending.list ??= { ordered, items: [] };
			pending.list.items.push(item[1] ?? "");
		} else {
			if (pending.list !== null) {
				flush(blocks, pending);
			}

			pending.paragraph.push(line);
		}
	}

	flush(blocks, pending);

	return blocks;
}

export function Markdown({ source }: { readonly source: string }): JSX.Element {
	const blocks = useMemo(() => parseMarkdown(source), [source]);

	return (
		<div className="tom-prose">
			{blocks.map((block, index) => {
				const key = String(index);

				if (block.kind === "heading") {
					return block.level <= 1 && index === 0 ? null : (
						<h4 key={key} className="tom-prose-h">
							{inline(block.text)}
						</h4>
					);
				}

				if (block.kind === "list") {
					const items = block.items.map((item, itemIndex) => <li key={String(itemIndex)}>{inline(item)}</li>);

					return block.ordered ? <ol key={key}>{items}</ol> : <ul key={key}>{items}</ul>;
				}

				return <p key={key}>{inline(block.text)}</p>;
			})}
		</div>
	);
}
