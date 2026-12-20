import type { ISbStoryData } from '@storyblok/astro';

import { richTextToPlainText } from '#utils/richTextToPlainText.ts';

import type { StoryblokProject } from '#types/component-types-sb.js';

import { localizedSlug, picturesOf } from './projectPage';

/** A picture laid on the water */
export type PondPicture = { file: string; width: number; height: number; alt: string };
/** A print of a project, and its page ; `isApart` : another of its pictures than its cover, which it opens on all the same */
export type PondProject = PondPicture & { title: string; href: string; isApart?: true };

/**
 * A photo shown whole, in its own shape : how much wider than its place it lies (`--fit`), to take as much room as one of
 * the shape the place was drawn for (`ratio`, width / height)
 */
export const fitIn = ({ width, height }: Pick<PondPicture, 'width' | 'height'>, ratio = 0.8) =>
	Math.round(Math.sqrt(width / height / ratio) * 1000) / 1000;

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
