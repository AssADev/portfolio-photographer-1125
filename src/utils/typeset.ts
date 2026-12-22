import type { StoryblokRichtext } from '#types/component-types-sb.js';

/** A French « ? », « ! », « : », « ; » or « » » never starts a line alone : held to the word before it */
export const typeset = (text: string) => text.replace(/ (?=[?!:;»])/g, '\u00a0').replace(/« /g, '«\u00a0');

/** The same in a whole rich text */
export const typesetDoc = (doc: StoryblokRichtext): StoryblokRichtext => ({
	...doc,
	...(typeof doc.text === 'string' && { text: typeset(doc.text) }),
	...(doc.content && { content: doc.content.map(typesetDoc) })
});
