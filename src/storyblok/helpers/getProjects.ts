import { useStoryblokApi } from '@storyblok/astro';
import type { ISbStoriesParams, ISbStoryData } from '@storyblok/astro';

import locales from '#utils/locales.json';

import type { StoryblokProject } from '#types/component-types-sb.js';

import logger from '#lib/logger.ts';
import normalizeStory from '#storyblok/helpers/normalizeStory';
import resolvedRelations from '#storyblok/helpers/resolvedRelations';

/**
 * Returns the uuids of the services related to a project :
 */
export const getProjectServiceUuids = (project: ISbStoryData<StoryblokProject>) =>
	(project.content.informations?.[0]?.service ?? []).map((s) => (typeof s === 'string' ? s : s.uuid));

/**
 * Fetches all projects from Storyblok.
 *
 * @param language - The language to fetch projects in.
 * @param isPreviewMode - Whether to fetch draft or published projects.
 * @returns An array of projects.
 */
export async function getProjects(language = locales[0], isPreviewMode: boolean) {
	const storyblokApi = useStoryblokApi();

	const queryBaseParams: ISbStoriesParams = {
		language,
		version: isPreviewMode ? 'draft' : 'published',
		content_type: 'Project',
		resolve_relations: resolvedRelations,
		per_page: 100
	};

	try {
		const response = await storyblokApi.get('cdn/stories', queryBaseParams);

		const allProjects: ISbStoryData<StoryblokProject>[] = normalizeStory(response.data.stories || []);

		return { projects: allProjects };
	} catch (error) {
		logger.error('Error fetching projects', error);
		return {
			projects: []
		};
	}
}
