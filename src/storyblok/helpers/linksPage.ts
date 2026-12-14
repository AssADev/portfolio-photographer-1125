import type { ISbStoryData } from '@storyblok/astro';

import { type TextRun, richTextRuns } from '#utils/richTextRuns.ts';
import { richTextToPlainText } from '#utils/richTextToPlainText.ts';
import { assetSize, storyblokImage } from '#utils/storyblokImage.ts';

import type {
	StoryblokLabelLink,
	StoryblokLinks,
	StoryblokLinksHero,
	StoryblokLinksMaterials,
	StoryblokLinksMaterialsItemProduct,
	StoryblokProject,
	StoryblokService
} from '#types/component-types-sb.js';

import type { GardenItem } from '../../garden/layout';
import type { LinksProduct, LinksPath, LinksProject } from '../../garden/linksPath';
import { toGardenItems } from './gardenItems';
import { localizedSlug } from './projectPage';

export type LinksContact = { id: string; label: string; detail: string; href: string };
export type LinksPageData = {
	/** Its owner's name, as the CMS has it, its italics with it */
	name: TextRun[];
	/** What they do, where : a line each */
	about: string[];
	contacts: LinksContact[];
	biography: string;
	path: LinksPath;
};

/** The widest a product's picture is asked at */
const OBJECT_WIDTH = 1100;

/** `@name` of an account, from its address */
const account = (url: string) => {
	const name = url.split('?')[0].replace(/\/$/, '').split('/').pop() ?? '';
	return name.startsWith('@') ? name : `@${name}`;
};

const toProject = ({ id, image, width, height, extras = [] }: GardenItem): LinksProject => ({
	id,
	image,
	width,
	height,
	extras
});

/** What the links' page shows in the garden : its words and its gear from the CMS, its pictures from the projects */
export function toLinksPage(
	blok: StoryblokLinks,
	projects: ISbStoryData<StoryblokProject>[],
	services: ISbStoryData<StoryblokService>[],
	{ identity, email, socials }: { identity: string; email?: string; socials?: StoryblokLabelLink[] },
	language: string
): LinksPageData {
	const body = blok.body ?? [];
	const hero = body.find((each): each is StoryblokLinksHero => each.component === 'LinksHero');
	const name = hero?.title ? richTextRuns(hero.title) : [];
	const biography = `/${localizedSlug('biography', language)}`;
	const mail = email ? `mailto:${email}` : biography;

	const accounts = (socials ?? []).flatMap(({ _uid, label, link }): LinksContact[] => {
		const url = 'url' in link ? link.url : undefined;
		return url && label ? [{ id: _uid, label, detail: account(url), href: url }] : [];
	});
	// (Instagram first : where the photos are)
	accounts.sort((a, b) => Number(b.label === 'Instagram') - Number(a.label === 'Instagram'));

	const items = toGardenItems(projects, language, services);
	const gear = body
		.filter((each): each is StoryblokLinksMaterials => each.component === 'LinksMaterials')
		.flatMap(({ materials }) => materials ?? [])
		.filter((each): each is StoryblokLinksMaterialsItemProduct => each.component === 'LinksMaterialsItemProduct')
		.flatMap(({ _uid, title, pretitle, link, picture }): LinksProduct[] => {
			const size = assetSize(picture?.filename);
			if (!size || !link?.url) return [];
			return [
				{
					id: _uid,
					title,
					line: pretitle,
					href: link.url,
					image: storyblokImage(picture.filename!, OBJECT_WIDTH),
					...size
				}
			];
		});

	const portrait = hero?.backgroundMobile?.filename ? hero.backgroundMobile : hero?.backgroundDesktop;
	const all = items.map(toProject);
	return {
		name: name.length ? name : [{ text: identity }],
		about: (hero?.description ?? '').split('\n').filter(Boolean),
		contacts: [...accounts, ...(email ? [{ id: 'email', label: 'email', detail: email, href: mail }] : [])],
		biography,
		path: {
			portrait: {
				title: identity,
				href: biography,
				image: storyblokImage(portrait?.filename ?? '', 1440),
				...(assetSize(portrait?.filename) ?? { width: 2, height: 3 })
			},
			services: services.flatMap((service) => {
				const href = `/${localizedSlug(service.full_slug, language)}`;
				const own = items.filter((item) => item.serviceHref === href).map(toProject);
				if (!own.length) return [];
				const title = richTextToPlainText(service.content.informations?.[0]?.name) || service.name;
				return [{ id: service.uuid, title, href, projects: own }];
			}),
			gear,
			contact: { href: mail, projects: all }
		}
	};
}
