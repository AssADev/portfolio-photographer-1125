import type { StoryblokRichtext } from '#types/component-types-sb.js';

/** A stretch of words, set apart (in italics) or not */
export type TextRun = { text: string; em?: true };

/** Plain words, those between asterisks set apart (« Une *séance* ? ») */
export const starredRuns = (text: string): TextRun[] =>
	text
		.split('*')
		.flatMap((part, index): TextRun[] => (part ? [index % 2 ? { text: part, em: true } : { text: part }] : []));

/** The words of a Storyblok rich text with those it sets apart (italics, or bold), on one line */
export const richTextRuns = (node: StoryblokRichtext): TextRun[] => {
	if (node.type === 'hard_break') return [{ text: ' ' }];
	if (node.type !== 'text') return (node.content ?? []).flatMap(richTextRuns);
	const em = node.marks?.some(({ type }) => type === 'italic' || type === 'bold');
	return [em ? { text: node.text ?? '', em } : { text: node.text ?? '' }];
};
