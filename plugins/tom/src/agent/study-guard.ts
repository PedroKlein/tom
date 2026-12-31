import { HumanAuthorshipError } from "../domain/index.ts";

export interface StudyGuardInput {
	readonly texts: readonly { readonly field: string; readonly text: string }[];
	readonly compositionTitles: readonly string[];
}

const AUTHORING =
	/\b(write|writes|writing|rewrite|rewriting|compose|composing|continue|continuing|finish|finishing|complete|completing|extend|fill(?:\s+in)?|replace|replacing|fix|improve|harmoni[sz]e|reharmoni[sz]e|suggest|propose|draft|generate|invent|add)\b|\b(escrev\w*|reescrev\w*|compo[nr]\w*|continu\w*|termin\w*|complet\w*|substitu\w*|harmoniz\w*|rearmoniz\w*|sugir\w*|suger\w*|invent\w*|ger[ae]\w*)\b/iu;

const COMPOSITION_PART =
	/\b(lyrics?|verses?|chorus|refrain|bridge|hook|melod(?:y|ies)|harmon(?:y|ies)|chord progression|chords|section|ending|intro|outro|letra|estrofes?|refr[aã]o|ponte|melodias?|harmonias?|acordes|final)\b/iu;

const OWN_COMPOSITION =
	/\b(my|our)\s+(own\s+)?(compositions?|lyrics|demo)\b|\b(song|tune|piece)s?\s+(i'?m|i am|we'?re)\s+(writing|composing)\b|\b(minha|nossa|meu|nosso)s?\s+(pr[oó]prias?\s+)?(composi[cç](?:[aã]o|[oõ]es)|letras?)\b|\b(estou|estamos)\s+(compondo|escrevendo)\b/iu;

const OWN_SONG =
	/\b(my|our)\s+(own\s+)?(song|tune|piece|track)\b|\b(minha|nossa|meu|nosso)\s+(pr[oó]pria\s+)?(m[uú]sica|can[cç][aã]o|faixa|pe[cç]a)\b/iu;

const AI_AUTHORSHIP = /\bai[\s-]*(lyrics?|melod(?:y|ies)|harmon(?:y|ies)|songwrit(?:ing|er)|composition)\b/iu;

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function mentionsComposition(text: string, titles: readonly string[]): string | undefined {
	return titles.find(
		(title) =>
			title.trim().length >= 3 &&
			new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(title.trim())}($|[^\\p{L}\\p{N}])`, "iu").test(text),
	);
}

export function assertStudyIntent(input: StudyGuardInput): void {
	for (const { field, text } of input.texts) {
		if (AI_AUTHORSHIP.test(text)) {
			throw new HumanAuthorshipError(field, "Tom never makes AI-written compositions");
		}

		const authoring = AUTHORING.test(text);
		const ownComposition = OWN_COMPOSITION.test(text);
		const composition = mentionsComposition(text, input.compositionTitles);
		const target = ownComposition || OWN_SONG.test(text) || composition !== undefined;

		if (authoring && target && (COMPOSITION_PART.test(text) || composition !== undefined)) {
			throw new HumanAuthorshipError(
				field,
				`this reads as material for the person's own composition${composition !== undefined ? ` ("${composition}")` : ""}; compositions stay human-authored. Offer general study of the concept instead, or ask what they want to practise`,
			);
		}

		if (ownComposition && COMPOSITION_PART.test(text)) {
			throw new HumanAuthorshipError(
				field,
				"this request is about the person's own composition; ask whether they want general study of the concept before proposing anything",
			);
		}
	}
}
