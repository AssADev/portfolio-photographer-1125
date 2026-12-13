import type { ISbStoryData } from '@storyblok/astro';

import { formatDateMonthYear } from '#utils/formatDate.ts';
import { homePath } from '#utils/homePath.ts';
import locales from '#utils/locales.json';
import { richTextToPlainText } from '#utils/richTextToPlainText.ts';
import { assetSize } from '#utils/storyblokImage.ts';

import { type ProjectSeo, isWrittenAlt, projectPictureAlt, projectSeo, projectSummary } from '#storyblok/helpers/projectSeo.ts';

import type {
	StoryblokAsset,
	StoryblokHome,
	StoryblokHomeLayout,
	StoryblokProject,
	StoryblokProjectItemVideo,
	StoryblokProjectTestimonial,
	StoryblokRichtext,
	StoryblokService
} from '#types/component-types-sb.js';

/** A picture of a project (a video : its thumbnail, and the film) */
export type ProjectPicture = {
	/** Its Storyblok file (resized by `storyblokImage`) */
	file: string;
	width: number;
	height: number;
	alt: string;
	video?: string;
	/** Where else a film can be watched (only the networks given) */
	links?: Partial<Record<'instagram' | 'tiktok', string>>;
};

/** What a client said of a project : its paragraphs, the words put forward in the CMS (`em`) apart */
export type ProjectQuote = {
	id: string;
	paragraphs: { text: string; em?: true }[][];
	author: string;
	/** How many pictures come before it in the line */
	after: number;
};

/** What the page of a project shows */
export type ProjectPageData = {
	slug: string;
	href: string;
	title: string;
	number: string;
	service: string;
	serviceHref?: string;
	date: string;
	/** Where it was shot, if said */
	location: string;
	/** The home of its language (the way back to the garden) */
	home: string;
	pictures: ProjectPicture[];
	/** What its clients said of it, where they come among its pictures */
	quotes: ProjectQuote[];
	/** A few sentences about it, for the search engines and the screen readers (written from its data) */
	summary: string;
};

/** The address of a link field, if one is given */
const hrefOf = (link?: { url?: string; cached_url?: string }) => link?.url?.trim() || link?.cached_url?.trim() || undefined;

const toPicture = (
	asset: StoryblokAsset | undefined | null,
	video?: StoryblokProjectItemVideo
): ProjectPicture[] => {
	const size = assetSize(asset?.filename);
	if (!asset?.filename || !size) return [];
	const links = Object.fromEntries(
		Object.entries({ instagram: hrefOf(video?.link_instagram), tiktok: hrefOf(video?.link_tiktok) }).filter(
			([, href]) => href
		)
	);
	return [
		{
			file: asset.filename,
			...size,
			alt: asset.alt ?? '',
			video: video?.video?.filename || undefined,
			links: Object.keys(links).length ? links : undefined
		}
	];
};

/** The pictures of a project, in the order of the CMS : its cover first (the print of the home becomes it) */
export const picturesOf = (story: ISbStoryData<StoryblokProject>) => {
	const informations = story.content.informations?.[0];
	const cover = toPicture(
		[informations?.cover, informations?.coverMobile].find((candidate) => candidate?.filename && assetSize(candidate.filename))
	);
	const pictures: ProjectPicture[] = [];
	for (const block of story.content.body ?? []) {
		if (block.component !== 'ProjectLayout') continue;
		for (const item of block.items ?? []) {
			pictures.push(
				...(item.component === 'ProjectItemPicture'
					? toPicture(item.picture)
					: toPicture(item.thumbnail, item))
			);
		}
	}
	const seen = new Set<string>();
	return [...cover, ...pictures].filter((picture) => !seen.has(picture.file) && !!seen.add(picture.file));
};

const toQuote = (block: StoryblokProjectTestimonial, after: number): ProjectQuote[] => {
	const runsOf = (node: StoryblokRichtext): { text: string; em?: true }[] => {
		if (node.type === 'hard_break') return [{ text: ' ' }];
		if (node.type !== 'text') return (node.content ?? []).flatMap(runsOf);
		const em = node.marks?.some(({ type }) => type === 'italic' || type === 'bold');
		return [em ? { text: node.text ?? '', em } : { text: node.text ?? '' }];
	};
	const paragraphs = (block.testimonial?.content ?? [])
		.map(runsOf)
		.filter((runs) => runs.some(({ text }) => text.trim()));
	return paragraphs.length ? [{ id: block._uid, paragraphs, author: richTextToPlainText(block.author), after }] : [];
};

/** A few sentences about a project (`projectSummary`), its pictures and films counted */
export const summaryOf = (story: ISbStoryData<StoryblokProject>, seo: ProjectSeo) => {
	const all = picturesOf(story);
	return projectSummary(seo, all.length, all.filter(({ video }) => video).length);
};

/** What its clients said of a project, each where the CMS has it among its pictures (its cover always first) */
export const quotesOf = (story: ISbStoryData<StoryblokProject>) => {
	const body = story.content.body ?? [];
	return body.flatMap((block, index) =>
		block.component === 'ProjectTestimonial'
			? toQuote(
					block,
					Math.max(1, picturesOf({ ...story, content: { ...story.content, body: body.slice(0, index) } }).length)
				)
			: []
	);
};

/** The path of a story in a language : its slug, under the language's own folder but for the first one */
export const localizedSlug = (fullSlug: string, language: string) => {
	const slug = fullSlug.replace(/^\/+/, '');
	return language !== locales[0] && !slug.startsWith(`${language}/`) ? `${language}/${slug}` : slug;
};

/** The projects the home shows, in its order (each once), among `projects` */
export function homeProjects(
	projects: ISbStoryData<StoryblokProject>[],
	home?: ISbStoryData<StoryblokHome> | null
): ISbStoryData<StoryblokProject>[] {
	const byUuid = new Map(projects.map((project) => [project.uuid, project]));
	const onHome = (home?.content.body ?? [])
		.filter((block): block is StoryblokHomeLayout => block.component === 'HomeLayout')
		.flatMap((block) => block.projects ?? [])
		.map((project) => byUuid.get(typeof project === 'string' ? project : project.uuid))
		.filter((project): project is ISbStoryData<StoryblokProject> => !!project);
	return [...new Set(onHome)];
}

/**
 * The order the projects are walked in, and numbered by (the last one is N° 01) : the home's, then the others by
 * their date, the newest first
 */
export function projectsOrder(
	projects: ISbStoryData<StoryblokProject>[],
	home?: ISbStoryData<StoryblokHome> | null
): ISbStoryData<StoryblokProject>[] {
	const ordered = homeProjects(projects, home);
	const others = projects
		.filter((project) => !ordered.includes(project))
		.sort((a, b) =>
			(b.content.informations?.[0]?.date ?? '').localeCompare(a.content.informations?.[0]?.date ?? '')
		);
	return [...ordered, ...others];
}

/** The number of each project (its uuid → « 07 ») : the last one of the order is N° 01, on every page */
export const projectNumbers = (order: ISbStoryData<StoryblokProject>[]) =>
	new Map(order.map((project, index) => [project.uuid, String(order.length - index).padStart(2, '0')]));

/** The page of a project ; `limit` : only its first pictures (the preview of the next one) */
export function toProjectPage(
	story: ISbStoryData<StoryblokProject>,
	order: ISbStoryData<StoryblokProject>[],
	services: ISbStoryData<StoryblokService>[],
	language = locales[0],
	identity = '',
	limit = Infinity
): ProjectPageData {
	const informations = story.content.informations?.[0];
	const relation = informations?.service?.[0];
	const service = typeof relation === 'string' ? services.find((candidate) => candidate.uuid === relation) : relation;
	const seo = projectSeo(story, language, identity, services);
	// (the alt texts not written in the CMS are said from the project, not from the pictures' filenames)
	const all = picturesOf(story);
	const pictures = all.map((picture, index) =>
		isWrittenAlt(picture.alt, picture.file, story) ? picture : { ...picture, alt: projectPictureAlt(seo, index, all.length) }
	);

	return {
		slug: story.slug,
		href: `/${localizedSlug(story.full_slug, language)}`,
		title: richTextToPlainText(informations?.name) || story.name,
		number: projectNumbers(order).get(story.uuid) ?? '00',
		service: richTextToPlainText(service?.content?.informations?.[0]?.name) || service?.name || '',
		serviceHref: service?.full_slug ? `/${localizedSlug(service.full_slug, language)}` : undefined,
		date: informations?.date ? formatDateMonthYear(informations.date.replace(' ', 'T'), language) : '',
		location: informations?.location?.trim() ?? '',
		home: homePath(language),
		pictures: pictures.slice(0, limit),
		quotes: limit < all.length ? [] : quotesOf(story),
		summary: summaryOf(story, seo)
	};
}

/** The project after `story` in the order (after the last one, the first) */
export const nextProject = (story: ISbStoryData<StoryblokProject>, order: ISbStoryData<StoryblokProject>[]) => {
	if (order.length < 2) return null;
	const index = order.findIndex((project) => project.uuid === story.uuid);
	return order[(index + 1) % order.length] ?? null;
};
