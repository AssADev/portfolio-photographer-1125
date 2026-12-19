import type { ISbStoryData } from '@storyblok/astro';

import { richTextToPlainText } from '#utils/richTextToPlainText.ts';

import type { StoryblokProject } from '#types/component-types-sb.js';

import { localizedSlug, picturesOf } from './projectPage';

/** A picture laid on the water */
export type PondPicture = { file: string; width: number; height: number; alt: string };
/** A print of a project, and its page ; `isApart` : another of its pictures than its cover, which it opens on all the same */
export type PondProject = PondPicture & { title: string; href: string; isApart?: true };

export const titleOf = (project: ISbStoryData<StoryblokProject>) =>
	richTextToPlainText(project.content.informations?.[0]?.name) || project.name;

/** A project as its print on the water : its cover (or its picture `index`), its name, its page (nothing without one) */
export const toPondPrint = (
	project: ISbStoryData<StoryblokProject>,
	language: string,
	index = 0
): PondProject | null => {
	const picture = picturesOf(project)[index];
	if (!picture) return null;
	const title = titleOf(project);
	const { file, width, height } = picture;
	const href = `/${localizedSlug(project.full_slug, language)}`;
	return { file, width, height, alt: title, title, href, ...(index > 0 && { isApart: true }) };
};
