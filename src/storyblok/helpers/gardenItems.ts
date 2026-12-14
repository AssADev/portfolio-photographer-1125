import type { ISbStoryData } from '@storyblok/astro';

import locales from '#utils/locales.json';
import { assetSize, storyblokImage } from '#utils/storyblokImage.ts';
import { seededRandom } from '#utils/seededRandom.ts';
import { richTextToPlainText } from '#utils/richTextToPlainText.ts';

import type { StoryblokAsset, StoryblokProject, StoryblokService } from '#types/component-types-sb.js';

import type { GardenItem } from '../../garden/layout';
import { localizedSlug } from './projectPage';
import { twinsOf } from './twinPictures';

/**
 * The widths the garden's items name their pictures at : the largest it may ever show them (it asks for the size its
 * screen needs, never more : `resized`)
 */
const COVER_WIDTH = 2560;
const EXTRA_WIDTH = 1440;

/**
 * How many of a project's other pictures lie around its print : three to five, each project its own number (drawn from
 * its slug : the same at every visit)
 */
const EXTRAS = [3, 5];
const extrasCount = (slug: string) => EXTRAS[0] + Math.floor(seededRandom(slug)() * (EXTRAS[1] - EXTRAS[0] + 1));

/**
 * The other pictures of a project (its layouts' pictures and video thumbnails), each once : its covers left out, and
 * a picture the project shows several times kept once (a film's thumbnail may be one of its photos : `twinsOf`)
 */
const extrasOf = (story: ISbStoryData<StoryblokProject>, covers: string[]) => {
	const assets: StoryblokAsset[] = [];
	const seen = new Set([...covers, ...twinsOf(story)]);
	for (const block of story.content.body ?? []) {
		if (block.component !== 'ProjectLayout') continue;
		for (const item of block.items ?? []) {
			const asset = item.component === 'ProjectItemPicture' ? item.picture : item.thumbnail;
			if (!asset?.filename || seen.has(asset.filename)) continue;
			seen.add(asset.filename);
			assets.push(asset);
		}
	}
	// (spread over the project : not only its first layout)
	const count = extrasCount(story.slug);
	const step = Math.max(1, Math.floor(assets.length / count));
	return assets
		.filter((_, index) => index % step === 0)
		.slice(0, count)
		.flatMap((asset) => {
			const size = assetSize(asset.filename);
			return size ? [{ image: storyblokImage(asset.filename ?? '', EXTRA_WIDTH), ...size }] : [];
		});
};

/**
 * The projects of the home, as the garden lays them : in the order of the home, numbered down to 1, each print its
 * project's cover. `numbers` : the site's numbering (`projectNumbers`), the same as on the projects' pages.
 */
export function toGardenItems(
	projects: (ISbStoryData<StoryblokProject> | string)[],
	language = locales[0],
	services: ISbStoryData<StoryblokService>[] = [],
	numbers?: Map<string, string>
) {
	const servicesByUuid = new Map(services.map((service) => [service.uuid, service]));
	const stories = projects.filter((p): p is ISbStoryData<StoryblokProject> => typeof p !== 'string');
	const unique = [...new Map(stories.map((story) => [story.uuid, story])).values()];

	return unique
		.map((story): GardenItem | null => {
			const informations = story.content.informations?.[0];
			if (!informations) return null;

			// Always its cover (its mobile cover only if it has none)
			const asset = [informations.cover, informations.coverMobile].find(
				(candidate) => candidate?.filename && assetSize(candidate.filename)
			);
			const size = assetSize(asset?.filename);
			if (!asset || !size) return null;

			const relation = informations.service?.[0];
			const service = typeof relation === 'string' ? servicesByUuid.get(relation) : relation;
			const date = informations.date ? new Date(informations.date.replace(' ', 'T')) : null;
			const prefixed = localizedSlug(story.full_slug, language);

			return {
				id: story.uuid,
				slug: story.slug,
				href: `/${prefixed}`,
				title: richTextToPlainText(informations.name) || story.name,
				number: '',
				date:
					date && !isNaN(date.getTime())
						? `${String(date.getMonth() + 1).padStart(2, '0')}.${date.getFullYear()}`
						: '',
				service: richTextToPlainText(service?.content?.informations?.[0]?.name) || service?.name || '',
				serviceHref: service?.full_slug ? `/${localizedSlug(service.full_slug, language)}` : undefined,
				image: storyblokImage(asset.filename ?? '', COVER_WIDTH),
				width: size.width,
				height: size.height,
				extras: extrasOf(
					story,
					[informations.cover?.filename, informations.coverMobile?.filename].filter(
						(filename): filename is string => !!filename
					)
				)
			};
		})
		.filter((item): item is GardenItem => item !== null)
		.map((item, index, all) => ({
			...item,
			number: numbers?.get(item.id) ?? String(all.length - index).padStart(2, '0')
		}));
}
