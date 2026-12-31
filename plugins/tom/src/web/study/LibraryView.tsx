import { type JSX, useCallback, useMemo, useState } from "react";
import type { LibraryIndex, StudioSnapshot } from "../../../contract.ts";
import type { TomTranslator } from "../i18n.ts";
import { STUDY_KIND_KEYS } from "../session/StudyCards.tsx";
import type { StudioActions } from "../types.ts";
import { useLoaded } from "./useLoaded.ts";
import "./study.css";

type Row = LibraryIndex["studies"][number];
type Filter = "all" | "waiting" | "dropped";

function stateOf(row: Row): "accepted" | "revision" | "proposed" | "dropped" | "yours" {
	if (row.status === "dropped") {
		return "dropped";
	}

	if (row.status === "proposed") {
		return "proposed";
	}

	if (row.pendingRevision !== undefined) {
		return "revision";
	}

	return row.creator === "human" ? "yours" : "accepted";
}

const STATE_CLASS: Readonly<Record<ReturnType<typeof stateOf>, string>> = {
	accepted: "tom-status good",
	yours: "tom-status good",
	revision: "tom-status main",
	proposed: "tom-status main",
	dropped: "tom-status",
};

function madeBy(row: Row, t: TomTranslator["t"]): string {
	if (row.creator === "human") {
		return t("libraryMadeByYou");
	}

	return row.editedByPerson ? t("libraryMadeByTomEdited") : t("libraryMadeByTom");
}

function revisionLine(row: Row, translator: TomTranslator): string {
	const { t } = translator;
	const label = t(STUDY_KIND_KEYS[row.kind]);
	const kind = label.charAt(0).toLocaleUpperCase(translator.locale) + label.slice(1);

	if (row.status === "dropped") {
		return `${kind} · ${t("libraryKeptForHistory")}`;
	}

	const parts = [kind];

	if (row.acceptedRevision !== undefined) {
		parts.push(row.editedByPerson ? t("libraryRevYours", row.acceptedRevision) : row.acceptedRevision);
	}

	if (row.pendingRevision !== undefined) {
		parts.push(t("libraryRevProposed", row.pendingRevision));
	}

	return parts.join(" · ");
}

export function LibraryStudyTable({
	rows,
	translator,
	selected,
	onSelect,
}: {
	readonly rows: readonly Row[];
	readonly translator: TomTranslator;
	readonly selected: string | undefined;
	readonly onSelect: (id: string) => void;
}): JSX.Element {
	const { t } = translator;

	if (rows.length === 0) {
		return <p className="tom-muted">{t("libraryNoItems")}</p>;
	}

	return (
		<table className="tom-library-table" data-tom-library-table="true">
			<thead>
				<tr>
					<th scope="col">{t("libraryColItem")}</th>
					<th scope="col">{t("libraryColMadeBy")}</th>
					<th scope="col">{t("libraryColState")}</th>
				</tr>
			</thead>
			<tbody>
				{rows.map((row) => {
					const state = stateOf(row);

					return (
						<tr
							key={row.id}
							aria-current={selected === row.id ? "true" : undefined}
							data-tom-library-row={row.id}
						>
							<td>
								<button
									type="button"
									className="tom-library-pick"
									onClick={() => {
										onSelect(row.id);
									}}
								>
									{row.title}
								</button>
								<div className="tom-study-prov">{revisionLine(row, translator)}</div>
							</td>
							<td className="tom-study-prov">{madeBy(row, t)}</td>
							<td>
								<span className={STATE_CLASS[state]} data-tom-library-state={state}>
									{t(`libraryState_${state}`)}
								</span>
							</td>
						</tr>
					);
				})}
			</tbody>
		</table>
	);
}

function formatWhen(iso: string, locale: string): string {
	const date = new Date(iso);

	return Number.isNaN(date.getTime())
		? iso
		: date.toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function Details({ row, translator }: { readonly row: Row; readonly translator: TomTranslator }): JSX.Element {
	const { t } = translator;

	const when = row.decidedAt === undefined ? undefined : formatWhen(row.decidedAt, translator.locale);
	const decidedKey = row.decidedBy === "external-edit" ? "libraryDecidedExternal" : "libraryDecidedByYou";
	const decided = when === undefined ? undefined : t(decidedKey, when);

	return (
		<>
			<div>
				<div className="tom-library-detail-title">{row.title}</div>
				<div className="tom-mono tom-study-prov">studies/{row.id}/</div>
			</div>
			<dl className="tom-library-kv">
				<dt>{t("libraryColMadeBy")}</dt>
				<dd>{row.creator === "human" ? t("libraryMadeByYou") : t("libraryMadeInChat")}</dd>
				{decided !== undefined ? (
					<>
						<dt>{row.status === "dropped" ? t("libraryState_dropped") : t("libraryState_accepted")}</dt>
						<dd>{decided}</dd>
					</>
				) : null}
				<dt>{t("libraryFiles")}</dt>
				<dd className="tom-mono">{["item.json", ...row.files].join(" · ")}</dd>
			</dl>
			<pre className="tom-library-json" data-name="item.json preview">
				{row.itemJson}
			</pre>
		</>
	);
}

export function LibraryView({
	snapshot,
	actions,
	translator,
}: {
	readonly snapshot: StudioSnapshot;
	readonly actions: StudioActions;
	readonly translator: TomTranslator;
}): JSX.Element {
	const { t } = translator;
	const load = useCallback(async (_version: StudioSnapshot) => actions.readLibraryIndex(), [actions]);
	const [index] = useLoaded(load, snapshot);
	const [filter, setFilter] = useState<Filter>("all");
	const [picked, setPicked] = useState<string>();
	const rows = useMemo(() => (index.kind === "ready" ? index.value.studies : []), [index]);
	const waiting = rows.filter((row) => row.status === "proposed" || row.pendingRevision !== undefined);
	const dropped = rows.filter((row) => row.status === "dropped");
	const shown = { all: rows, waiting, dropped }[filter];
	const selected = shown.find((row) => row.id === picked) ?? shown[0];
	const storage = snapshot.config.storage;
	const learnerFiles = index.kind === "ready" ? index.value.learnerFiles : [];

	const folders: readonly (readonly [string, number])[] = [
		["practice/", snapshot.practiceLogs.length],
		["topics/", snapshot.topics.length],
	];

	const music: readonly (readonly [string, number])[] = [
		["songs/", snapshot.songs.length],
		["compositions/", snapshot.compositions.length],
		["mix-reports/", snapshot.mixReports.length],
		["instruments/", snapshot.instruments.length],
	];

	return (
		<div className="tom-library" data-tom-view="library">
			<nav className="tom-library-tree tom-mono" data-name="Library folder tree" aria-label={t("libraryTree")}>
				<div className="tom-library-node">{storage.libraryDir}</div>
				<div className="tom-library-node" data-depth="1">
					learner/
				</div>
				{learnerFiles.map((name) => (
					<div key={name} className="tom-library-node" data-depth="2">
						{name}
					</div>
				))}
				{folders.map(([name, count]) => (
					<div key={name} className="tom-library-node" data-depth="1">
						<span>{name}</span>
						<span>{count}</span>
					</div>
				))}
				<div className="tom-library-node" data-depth="1" data-on="true">
					<span>studies/</span>
					<span>{rows.length}</span>
				</div>
				{rows.slice(0, 8).map((row) => (
					<button
						type="button"
						key={row.id}
						className="tom-library-node"
						data-depth="2"
						aria-current={selected?.id === row.id ? "true" : undefined}
						onClick={() => {
							setFilter("all");
							setPicked(row.id);
						}}
					>
						{row.id}/
					</button>
				))}
				{music.map(([name, count]) => (
					<div key={name} className="tom-library-node" data-depth="1">
						<span>{name}</span>
						<span>{count}</span>
					</div>
				))}
				<div className="tom-library-node tom-library-elsewhere">{t("libraryElsewhere")}</div>
				<div className="tom-library-node" data-depth="1" title={storage.recordingsDir}>
					{t("libraryRecordings", storage.recordingsDir)}
				</div>
				<div className="tom-library-node" data-depth="1" title={storage.cacheDir}>
					{t("libraryCache", storage.cacheDir)}
				</div>
			</nav>

			<section className="tom-library-list" data-name="Study items list" aria-labelledby="tom-library-title">
				<div>
					<h1 className="tom-display" id="tom-library-title">
						{t("libraryTitle")}
					</h1>
					<p className="tom-study-prov">{t("libraryIntro")}</p>
				</div>
				<fieldset className="tom-segment tom-study-fieldset">
					<legend className="tom-sr">{t("libraryFilter")}</legend>
					{(
						[
							["all", rows.length],
							["waiting", waiting.length],
							["dropped", dropped.length],
						] as const
					).map(([key, count]) => (
						<button
							type="button"
							key={key}
							aria-pressed={filter === key}
							data-tom-library-filter={key}
							onClick={() => {
								setFilter(key);
							}}
						>
							{t(`libraryFilter_${key}`, count)}
						</button>
					))}
				</fieldset>
				{index.kind === "ready" ? (
					<LibraryStudyTable rows={shown} translator={translator} selected={selected?.id} onSelect={setPicked} />
				) : (
					<p
						className={index.kind === "failed" ? undefined : "tom-muted"}
						role={index.kind === "failed" ? "alert" : undefined}
					>
						{index.kind === "failed" ? index.error : t("loading")}
					</p>
				)}
				{index.kind === "ready" && index.value.invalid.length > 0 ? (
					<p role="note" className="tom-study-warn">
						{t("libraryInvalid", index.value.invalid.map((entry) => `${entry.id}: ${entry.message}`).join("; "))}
					</p>
				) : null}
			</section>

			<aside className="tom-library-detail" data-name="Item file details">
				{selected !== undefined ? <Details row={selected} translator={translator} /> : null}
				<p className="tom-library-note" data-name="Format examples notice">
					{t("libraryExamplesNote")}
				</p>
			</aside>
		</div>
	);
}
