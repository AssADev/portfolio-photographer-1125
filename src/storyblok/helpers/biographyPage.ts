import type { ISbStoryData } from '@storyblok/astro';

import { t } from '#utils/i18n.ts';
import { type TextRun, richTextRuns } from '#utils/richTextRuns.ts';
import { richTextToPlainText } from '#utils/richTextToPlainText.ts';
import { assetSize } from '#utils/storyblokImage.ts';

import type {
	StoryblokBiography,
	StoryblokBiographyHero,
	StoryblokBiographyStrangersPortraits,
	StoryblokBiographyStrangersPortraitsVideo,
	StoryblokLabelLink,
	StoryblokProject,
	StoryblokRichtext
} from '#types/component-types-sb.js';

import { localizedSlug, picturesOf } from './projectPage';

/** A picture laid on the water */
export type BiographyPicture = { file: string; width: number; height: number; alt: string };
/** A print of a project, and its page */
export type BiographyPrint = BiographyPicture & { title: string; href: string };
/** A film : its first picture, the photo taken that day (none : the film alone), where it is watched */
export type BiographyFilm = {
	video: string;
	poster: string;
	photo: BiographyPicture | null;
	/** That day's project, if it has one */
	title: string;
	/** The film itself, where it was posted */
	link: { url: string; target?: string };
};
/** Its title as the CMS has it, its italics with it */
export type BiographyStory = { id: string; title: TextRun[]; text: string; films: BiographyFilm[] };

export type BiographyPageData = {
	portrait: BiographyPicture | null;
	prints: BiographyPrint[];
	stories: BiographyStory[];
	contact: StoryblokLabelLink | null;
};

type Project = ISbStoryData<StoryblokProject>;

const nameOf = (file?: string | null) => file?.split('/').pop() ?? '';

/**
 * The project a film belongs to : the one it links to, else the one that shows the same file, else the one shot that
 * day (its file says it : `…-28-11-2024.mp4`)
 */
const projectOf = ({ link, video }: StoryblokBiographyStrangersPortraitsVideo, projects: Project[]) => {
	const linked = link?.linktype === 'story' ? projects.find(({ uuid }) => uuid === link.id) : undefined;
	if (linked) return linked;
	const name = nameOf(video?.filename);
	const same = projects.find((project) =>
		picturesOf(project).some((picture) => picture.video && nameOf(picture.video) === name)
	);
	if (same) return same;
	const [, day, month, year] = name.match(/(\d{2})-(\d{2})-(\d{4})/) ?? [];
	const shot =
		year &&
		projects.filter(({ content }) => content.informations?.[0]?.date?.startsWith(`${year}-${month}-${day}`));
	return shot && shot.length === 1 ? shot[0] : undefined;
};

const titleOf = (project: Project) => richTextToPlainText(project.content.informations?.[0]?.name) || project.name;

/** The photo behind a film : upright as it is, if the project has one, else its cover */
const photoOf = (project: Project, title: string): BiographyPicture | null => {
	const photos = picturesOf(project).filter(({ video }) => !video);
	const photo = photos.find(({ width, height }) => height > width) ?? photos[0];
	return photo ? { file: photo.file, width: photo.width, height: photo.height, alt: title } : null;
};

/** The picture a project shows for a film : the same one's, else that of its only film */
const posterOf = (project: Project, video?: string | null) => {
	const films = picturesOf(project).filter((picture) => picture.video);
	return (films.find((film) => nameOf(film.video) === nameOf(video)) ?? (films.length === 1 ? films[0] : undefined))?.file;
};

const firstSentence = (text: string) => text.match(/^.*?[.!?…](?=\s|$)/s)?.[0] ?? text;

/** (a title in several paragraphs : their words kept apart) */
const titleRuns = (title?: StoryblokRichtext | null) =>
	(title?.content ?? []).flatMap((block, index) => [...(index ? [{ text: ' ' }] : []), ...richTextRuns(block)]);

/** What the biography shows on the pond : its words from the locales, its pictures and films from the CMS */
export function toBiographyPage(blok: StoryblokBiography, projects: Project[], language: string): BiographyPageData {
	const body = blok.body ?? [];
	const hero = body.find((each): each is StoryblokBiographyHero => each.component === 'BiographyHero');
	const strangers = body.find(
		(each): each is StoryblokBiographyStrangersPortraits => each.component === 'BiographyStrangersPortraits'
	);
	const sections = strangers?.sections ?? [];
	const explanations = sections.filter((each) => each.component === 'BiographyStrangersPortraitsExplanation');
	const videos = sections
		.filter((each) => each.component === 'BiographyStrangersPortraitsVideo')
		.filter(({ video }) => video?.filename);

	const found: Project[] = [];
	const films = videos.map((each): BiographyFilm => {
		const project = projectOf(each, projects);
		if (project && !found.includes(project)) found.push(project);
		const title = project ? titleOf(project) : '';
		return {
			video: each.video.filename ?? '',
			// (its project's own first : several of the biography's are no longer in the CMS)
			poster: (project && posterOf(project, each.video.filename)) ?? each.thumbnail?.filename ?? '',
			photo: project ? photoOf(project, title) : null,
			title,
			link: { url: each.link?.url ?? '', target: each.link?.target }
		};
	});

	// (the films shared out among the stories, in the CMS's order)
	const each = Math.ceil(films.length / Math.max(1, explanations.length));
	const stories = explanations.map((explanation, index): BiographyStory => {
		const key = `biographyStory${index + 1}`;
		const text = t(key, {}, language);
		return {
			id: explanation._uid,
			title: titleRuns(explanation.title),
			text: text === key ? firstSentence(explanation.description ?? '') : text,
			films: films.slice(index * each, (index + 1) * each)
		};
	});

	const prints = found.flatMap((project): BiographyPrint[] => {
		const [cover] = picturesOf(project);
		if (!cover) return [];
		const title = titleOf(project);
		return [
			{
				file: cover.file,
				width: cover.width,
				height: cover.height,
				alt: title,
				title,
				href: `/${localizedSlug(project.full_slug, language)}`
			}
		];
	});

	const size = assetSize(hero?.picturePrimary?.filename);
	return {
		portrait: size ? { file: hero!.picturePrimary.filename!, ...size, alt: hero!.picturePrimary.alt ?? '' } : null,
		prints,
		stories,
		contact: hero?.titleDescriptionAndCta?.[0]?.cta?.[0] ?? null
	};
}
