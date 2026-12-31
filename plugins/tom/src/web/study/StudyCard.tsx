import { type JSX, useCallback, useMemo, useState } from "react";
import type { RenderBlockData, StudySpaceItem, TopicSpace } from "../../../contract.ts";
import { type Genre, parseGenre, parseSkill, type Skill } from "../../domain/index.ts";
import { type EarPrompt, playEarPromptAudio } from "../../drills/index.ts";
import type { MusicI18nPreferences } from "../../i18n/index.ts";
import { TomVisualHost } from "../../visual-sdk/TomVisualHost.tsx";
import type { TomTranslator } from "../i18n.ts";
import {
	type BlockContext,
	drillOf,
	earDrillOf,
	earPromptFor,
	ladderRungs,
	rhythmOf,
	StudyBlock,
} from "./StudyBlocks.tsx";

export const MAIN_FILE: Readonly<Record<StudySpaceItem["kind"], string | undefined>> = {
	genre: "genre.json",
	rhythm: "rhythm-pattern.json",
	technique: "drill.json",
	ear: "ear-drill.json",
	vocabulary: "motif.json",
	"skill-path": "skill-path.json",
	probe: "probe.json",
	explanation: "explanation.md",
	plan: "plan.json",
	visual: undefined,
};

const CARD_NAMES: Readonly<Record<StudySpaceItem["kind"], string>> = {
	genre: "Genre lens block",
	rhythm: "Groove grid block",
	technique: "Tempo ladder block",
	ear: "Check question block",
	vocabulary: "Vocabulary block",
	"skill-path": "Skill path block",
	probe: "Check question block",
	explanation: "Explanation block",
	plan: "Plan block",
	visual: "Bespoke visual block",
};

const KIND_ICONS: Readonly<Record<StudySpaceItem["kind"], string>> = {
	genre: "◎",
	rhythm: "▦",
	technique: "⇡",
	ear: "◌",
	vocabulary: "♪",
	"skill-path": "⤳",
	probe: "?",
	explanation: "¶",
	plan: "☰",
	visual: "✦",
};

const SKILL_CLASS = { held: "tom-status good", now: "tom-status main", next: "tom-status" } as const;
const CHECK_CLASS = { passed: "tom-status good", missed: "tom-status bad", untried: "tom-status warn" } as const;

function checkState(check: TopicSpace["checks"][number] | undefined): keyof typeof CHECK_CLASS {
	if (check === undefined) {
		return "untried";
	}

	return check.passed === true ? "passed" : "missed";
}

export interface StudyCardProps {
	readonly item: StudySpaceItem;
	readonly translator: TomTranslator;
	readonly music: MusicI18nPreferences;
	readonly theme: "light" | "dark";
	readonly check: TopicSpace["checks"][number] | undefined;
	readonly heldSkillIds: readonly string[];
	readonly cleanBpms: readonly number[];
	readonly titleOf: (studyId: string) => string | undefined;
	readonly onAnswer: BlockContext["onAnswer"];
	readonly onOpenLink: BlockContext["onOpenLink"];
	readonly onPractise?: () => void;
	readonly onLogRun?: BlockContext["onLogRun"];
}

function filesOf(item: StudySpaceItem): ReadonlyMap<string, string> {
	return new Map((item.accepted?.files ?? []).map((file) => [file.name, file.content]));
}

function safely<T>(fn: () => T): T | undefined {
	try {
		return fn();
	} catch {
		return undefined;
	}
}

function skillsOf(files: ReadonlyMap<string, string>): Skill[] {
	const raw = files.get("skill-path.json");

	if (raw === undefined) {
		return [];
	}

	const parsed = JSON.parse(raw) as { readonly skills?: readonly unknown[] };

	return (parsed.skills ?? []).map((skill, index) => parseSkill(skill, `skills[${String(index)}]`));
}

function skillStates(skills: readonly Skill[], held: readonly string[]): ("held" | "now" | "next")[] {
	let nowGiven = false;

	return skills.map((skill) => {
		if (held.includes(skill.id)) {
			return "held";
		}

		if (!nowGiven && skill.prerequisites.every((id) => held.includes(id))) {
			nowGiven = true;

			return "now";
		}

		return "next";
	});
}

function SkillPath({
	skills,
	held,
	translator,
}: {
	readonly skills: readonly Skill[];
	readonly held: readonly string[];
	readonly translator: TomTranslator;
}): JSX.Element {
	const { t } = translator;
	const states = skillStates(skills, held);
	const secondary = translator.locale === "pt-BR" ? "en" : "pt-BR";

	return (
		<ol className="tom-study-path">
			{skills.map((skill, index) => {
				const state = states[index] ?? "next";
				const term = skill.terms[secondary];

				return (
					<li key={skill.id} data-tom-skill-step={skill.id} data-state={state}>
						<span className={SKILL_CLASS[state]}>{t(`studySkill_${state}`)}</span>
						<span>{skill.title}</span>
						{translator.i18n.bilingualMode.enabled && term !== undefined ? (
							<span className="tom-study-prov">{term}</span>
						) : null}
					</li>
				);
			})}
		</ol>
	);
}

function GenreLens({ genre, translator }: { readonly genre: Genre; readonly translator: TomTranslator }): JSX.Element {
	const { t } = translator;

	return (
		<div className="tom-study-genre" data-tom-genre={genre.id}>
			{genre.interpretationTraits.length > 0 ? (
				<div>
					<h4 className="tom-study-block-title">{t("studyGenreInterpretation")}</h4>
					<ul className="tom-study-list">
						{genre.interpretationTraits.map((trait) => (
							<li key={trait}>{trait}</li>
						))}
					</ul>
				</div>
			) : null}
			{genre.harmonyTemplates.length > 0 ? (
				<div>
					<h4 className="tom-study-block-title">{t("studyGenreHarmony")}</h4>
					{genre.harmonyTemplates.map((template) => (
						<div key={template.id} className="tom-study-harmony" data-tom-harmony={template.id}>
							<span>{template.name}</span>
							<span className="tom-study-chips">
								{template.romanNumerals.map((numeral, index) => (
									<span key={`${numeral}-${String(index)}`} className="tom-tag tom-mono">
										{numeral}
									</span>
								))}
							</span>
						</div>
					))}
				</div>
			) : null}
			{genre.productionTraits.length > 0 ? (
				<div>
					<h4 className="tom-study-block-title">{t("studyGenreProduction")}</h4>
					<ul className="tom-study-list">
						{genre.productionTraits.map((trait) => (
							<li key={trait}>{trait}</li>
						))}
					</ul>
				</div>
			) : null}
		</div>
	);
}

function PlanSteps({
	files,
	titleOf,
	onOpenLink,
}: {
	readonly files: ReadonlyMap<string, string>;
	readonly titleOf: (studyId: string) => string | undefined;
	readonly onOpenLink: BlockContext["onOpenLink"];
}): JSX.Element | null {
	const raw = files.get("plan.json");

	const steps =
		raw === undefined
			? []
			: ((JSON.parse(raw) as { readonly steps?: readonly { readonly studyId: string; readonly note?: string }[] })
					.steps ?? []);

	return steps.length === 0 ? null : (
		<ol className="tom-study-plan">
			{steps.map((step) => (
				<li key={step.studyId}>
					<button
						type="button"
						className="tom-study-link"
						data-tom-study-link={`studies/${step.studyId}`}
						onClick={() => {
							onOpenLink({ collection: "studies", id: step.studyId });
						}}
					>
						<span>{titleOf(step.studyId) ?? step.studyId}</span>
						{step.note !== undefined ? <span className="tom-study-prov">{step.note}</span> : null}
					</button>
				</li>
			))}
		</ol>
	);
}

function stateBadges(item: StudySpaceItem, translator: TomTranslator): JSX.Element[] {
	const { t } = translator;
	const badges: JSX.Element[] = [];

	if (item.creator === "human") {
		badges.push(
			<span key="yours" className="tom-status good">
				{t("studyStateYours")}
			</span>,
		);
	} else if (item.editedByPerson) {
		badges.push(
			<span key="edited" className="tom-status main" data-tom-study-state="edited">
				{t("studyStateEdited")}
			</span>,
		);
	} else {
		badges.push(
			<span key="accepted" className="tom-status good" data-tom-study-state="accepted">
				{t("studyStateAccepted")}
			</span>,
		);
	}

	if (item.pending !== undefined) {
		badges.push(
			<span key="pending" className="tom-status warn" data-tom-study-state="revision-waiting">
				{t("studyStateRevisionWaiting")}
			</span>,
		);
	}

	return badges;
}

function headerMeta(
	item: StudySpaceItem,
	files: ReadonlyMap<string, string>,
	props: StudyCardProps,
): string | JSX.Element | undefined {
	const { t } = props.translator;
	const main = MAIN_FILE[item.kind];

	switch (item.kind) {
		case "rhythm": {
			const pattern = safely(() => rhythmOf(files, main));

			return pattern === undefined ? undefined : t("studyBpmRange", pattern.bpmRange.min, pattern.bpmRange.max);
		}

		case "technique": {
			const ladder = safely(() => drillOf(files, main))?.tempoLadder;

			return ladder === undefined ? undefined : t("studyRepsPerStep", ladder.repsPerStep);
		}

		case "skill-path": {
			const skills = safely(() => skillsOf(files)) ?? [];
			const now = skillStates(skills, props.heldSkillIds).indexOf("now");

			return skills.length === 0 || now < 0 ? undefined : t("studyStepOf", now + 1, skills.length);
		}

		case "probe":
		case "ear": {
			const check = props.check;
			const state = checkState(check);

			return (
				<span className={CHECK_CLASS[state]} data-tom-check-state={state}>
					{t(`studyCheck_${state}`)}
				</span>
			);
		}

		case "explanation":
		case "genre":
		case "plan":
		case "visual":
		case "vocabulary":
			return undefined;
	}
}

export function StudyCard(props: StudyCardProps): JSX.Element {
	const { item, translator } = props;
	const { t } = translator;
	const files = useMemo(() => filesOf(item), [item]);
	const [bpm, setBpm] = useState<number>();
	const [step, setStep] = useState<number>();
	const [promptIndex, setPromptIndex] = useState<number>(0);

	const earPrompt = useMemo<EarPrompt | undefined>(() => {
		if (item.kind !== "ear") {
			return undefined;
		}

		const drill = safely(() => earDrillOf(files, MAIN_FILE.ear));

		return drill === undefined ? undefined : earPromptFor(drill, promptIndex, props.music);
	}, [files, item.kind, promptIndex, props.music]);

	const nextEarPrompt = useCallback(() => {
		setPromptIndex((index) => index + 1);
	}, []);

	const defaultBpm = useMemo(() => {
		if (item.kind !== "technique") {
			return undefined;
		}

		const drill = safely(() => drillOf(files, MAIN_FILE.technique));

		return drill === undefined
			? undefined
			: ladderRungs(drill, props.cleanBpms).find((rung) => rung.state === "now")?.bpm;
	}, [files, item.kind, props.cleanBpms]);

	const ctx: BlockContext = {
		item,
		files,
		translator,
		music: props.music,
		theme: props.theme,
		card: {
			bpm: bpm ?? defaultBpm,
			setBpm,
			step,
			setStep,
			earPrompt,
			nextEarPrompt: () => {
				nextEarPrompt();

				if (earPrompt !== undefined) {
					playEarPromptAudio(earPrompt);
				}
			},
		},
		cleanBpms: props.cleanBpms,
		checkPassed: props.check?.passed,
		onAnswer: props.onAnswer,
		onOpenLink: props.onOpenLink,
		...(props.onLogRun !== undefined ? { onLogRun: props.onLogRun } : {}),
	};

	const genre =
		item.kind === "genre" ? safely(() => parseGenre(JSON.parse(files.get("genre.json") ?? "null"))) : undefined;

	const skills = item.kind === "skill-path" ? (safely(() => skillsOf(files)) ?? []) : [];
	const blocks: readonly RenderBlockData[] = item.accepted?.blocks ?? [];
	const meta = headerMeta(item, files, props);
	const changed = item.accepted?.changedFiles ?? [];

	return (
		<article
			className="tom-box tom-study-card"
			data-name={CARD_NAMES[item.kind]}
			data-tom-study={item.id}
			data-tom-study-kind={item.kind}
			id={`study-${item.id}`}
			tabIndex={-1}
			aria-labelledby={`study-${item.id}-title`}
		>
			<header className="tom-box-head tom-study-head">
				<h3 className="tom-study-title" id={`study-${item.id}-title`}>
					<span aria-hidden="true" className="tom-study-icon">
						{KIND_ICONS[item.kind]}
					</span>
					{item.title}
				</h3>
				<span className="tom-study-meta">
					{item.kind === "visual" ? <span className="tom-tag">{t("studyVisualSdk")}</span> : null}
					{stateBadges(item, translator)}
					{typeof meta === "string" ? <span className="tom-mono">{meta}</span> : meta}
				</span>
			</header>
			<div className="tom-box-body tom-study-body">
				{changed.length > 0 ? (
					<p role="note" className="tom-study-warn">
						{t("studyChangedOnDisk", changed.join(", "))}
					</p>
				) : null}
				{genre !== undefined ? <GenreLens genre={genre} translator={translator} /> : null}
				{skills.length > 0 ? <SkillPath skills={skills} held={props.heldSkillIds} translator={translator} /> : null}
				{item.kind === "plan" ? (
					<PlanSteps files={files} titleOf={props.titleOf} onOpenLink={props.onOpenLink} />
				) : null}
				{blocks.map((block, index) => (
					<StudyBlock key={`${block.type}-${String(index)}`} ctx={ctx} block={block} />
				))}
				{item.pinnedVisuals.map((visual) => (
					<section key={visual.id} className="tom-study-block" data-tom-block="pinned-visual">
						<h4 className="tom-study-block-title">{t("studyPinnedVisual", visual.id)}</h4>
						<div className="tom-study-visual">
							<TomVisualHost
								bare
								title={visual.id}
								html={visual.html}
								visualId={visual.id}
								entityKind="study"
								entityId={item.id}
								theme={props.theme}
								height={240}
								i18n={props.music}
							/>
						</div>
					</section>
				))}
				{props.onPractise !== undefined ? (
					<div className="tom-study-row">
						<button
							type="button"
							className="tom-btn small"
							data-tom-study-practise={item.id}
							onClick={props.onPractise}
						>
							{t("stagePractise")}
						</button>
					</div>
				) : null}
				<footer className="tom-study-prov tom-study-foot">
					{item.accepted?.uncertainty !== undefined ? (
						<span data-tom-uncertainty="true">{item.accepted.uncertainty} · </span>
					) : null}
					<span className="tom-mono">
						studies/{item.id}/{item.accepted?.id ?? ""}
					</span>
				</footer>
			</div>
		</article>
	);
}
