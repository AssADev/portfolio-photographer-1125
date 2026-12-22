import type { StoryblokRichtext } from '#types/component-types-sb.js';

import { typeset } from './typeset.ts';

/** A stretch of words, set apart (in italics) or not */
export type TextRun = { text: string; em?: true };

/** Plain words, those between asterisks set apart (« Une *séance* ? ») */
export const starredRuns = (text: string): TextRun[] =>
	typeset(text)
		.split('*')
		.flatMap((part, index): TextRun[] => (part ? [index % 2 ? { text: part, em: true } : { text: part }] : []));

/** The words of a Storyblok rich text with those it sets apart (italics, or bold), on one line */
export const richTextRuns = (node: StoryblokRichtext): TextRun[] => {
	if (node.type === 'hard_break') return [{ text: ' ' }];
	if (node.type !== 'text') return (node.content ?? []).flatMap(richTextRuns);
	const em = node.marks?.some(({ type }) => type === 'italic' || type === 'bold');
	const text = typeset(node.text ?? '');
	return [em ? { text, em } : { text }];
};

/**
 * The same runs, those that meet inside a word (« naturelles, », « l'objectif », one part of it in italics) held together
 * as one : it never breaks there, whether or not its lines are taken apart
 */
export const heldRuns = (runs: TextRun[]): TextRun[][] => {
	const held: TextRun[][] = [];
	let open = false;
	runs.forEach(({ text, em }) => {
		const run = (part: string): TextRun => (em ? { text: part, em } : { text: part });
		// (its first word goes with the last of the run before, if no space parts them)
		const first = open ? (/^[^ ]+/.exec(text)?.[0] ?? '') : '';
		if (first) held.at(-1)!.push(run(first));
		const rest = text.slice(first.length);
		if (!rest) return;
		const last = /[^ ]+$/.exec(rest)?.[0] ?? '';
		const before = rest.slice(0, rest.length - last.length);
		if (before) held.push([run(before)]);
		if (last) held.push([run(last)]);
		open = !!last;
	});
	// (words of one run, parted for nothing : one again)
	return held.reduce<TextRun[][]>((all, parts) => {
		const previous = all.at(-1);
		if (parts.length === 1 && previous?.length === 1 && previous[0].em === parts[0].em)
			previous[0] = { ...previous[0], text: previous[0].text + parts[0].text };
		else all.push(parts);
		return all;
	}, []);
};
