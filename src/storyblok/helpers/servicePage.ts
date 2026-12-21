import type { ISbStoryData } from '@storyblok/astro';

import { t } from '#utils/i18n.ts';
import { type TextRun, richTextRuns, starredRuns } from '#utils/richTextRuns.ts';
import { richTextToPlainText } from '#utils/richTextToPlainText.ts';
import { assetSize } from '#utils/storyblokImage.ts';

import type {
	StoryblokAsset,
	StoryblokLabelLink,
	StoryblokProject,
	StoryblokService,
	StoryblokServiceFAQSection,
	StoryblokServiceOffer,
	StoryblokSiteConfig
} from '#types/component-types-sb.js';

import { getProjectServiceUuids } from './getProjects';
import { type PondPicture, type PondProject, toPondPrint } from './pondPrints';
import { localizedSlug, picturesOf } from './projectPage';
import { inCities, isWrittenAlt, projectPictureAlt, projectSeo, sessionOf } from './projectSeo';

type Project = ISbStoryData<StoryblokProject>;
type Service = ISbStoryData<StoryblokService>;

/** A print on the page, that of a project (its page with it) or only a picture */
export type ServicePrint = PondPicture & Partial<PondProject>;

export type ServiceStep = { id: string; title: TextRun[]; text: string; link?: StoryblokLabelLink };
export type ServiceVoice = {
	id: string;
	author: string;
	paragraphs: TextRun[][];
	/** How long it is (letters) : the longer, the smaller it is written */
	length: number;
	pictures: PondPicture[];
};
export type ServiceOffer = {
	id: string;
	title: string;
	text: string;
	price: string;
	duration: string;
	/** The most picked : on cream, nothing more */
	isPopular: boolean;
	items: string[];
};
/** A part of the summary : its rows, each with a value by offer, the same for all (`same`), or none */
type ServiceSummaryPart = {
	title: string;
	text?: string;
	rows: { label: string; values?: string[]; same?: string }[];
};
type ServiceOther = PondPicture & { id: string; name: TextRun[]; line: string; href: string };

export type ServicePageData = {
	title: TextRun[];
	/** Its name, as plain words */
	name: string;
	/** What the service is and where, read by the search engines and the screen readers after its name */
	kind: string;
	summary: string;
	cover: ServicePrint | null;
	/** The two prints on either side of the cover */
	sides: ServicePrint[];
	/** Its lowest price, how long a session lasts, where : on the label of the first screen */
	from: { price: string; facts: { label: string; value: string }[] };
	steps: ServiceStep[];
	voices: ServiceVoice[];
	offers: { title: TextRun[]; text: string; items: ServiceOffer[] };
	overview: { title: TextRun[]; brochure?: string; parts: ServiceSummaryPart[] };
	faq: { title: TextRun[]; text: string; sections: StoryblokServiceFAQSection[]; link?: StoryblokLabelLink };
	others: { title: TextRun[]; items: ServiceOther[] };
	/** A few prints around the last label */
	souvenirs: ServicePrint[];
	booking?: StoryblokLabelLink;
};

/** How many prints lie on either side of the cover, and around the last label */
const SIDES = 2;
const SOUVENIRS = 6;

/** « est-elle » never cut at its hyphen */
const keepHyphens = (text: string) => text.replace(/(?<=\p{L})-(?=\p{L})/gu, '-\u2060');

/**
 * A title written as plain words in the CMS, one of them in italics : the one between asterisks, if there is one, else
 * the first of those the site's titles set apart (`serviceAccents`)
 */
const accented = (title: string, language: string) => {
	const text = keepHyphens(title);
	if (text.includes('*')) return starredRuns(text);
	const words = t('serviceAccents', {}, language).split(',').join('|');
	return starredRuns(text.replace(new RegExp(`(?<!\\p{L})(${words})(?!\\p{L})`, 'iu'), '*$1*'));
};

/** The name of a service : its « & » in italics, never left at the end of a line */
const nameRuns = (service: Service): TextRun[] => {
	const runs = (service.content.informations?.[0]?.name?.content ?? []).flatMap(richTextRuns);
	const name =
		runs
			.map(({ text }) => text)
			.join('')
			.trim() || service.name;
	return runs.some(({ em }) => em) ? runs : starredRuns(name.replace(/\s*&\s*/, ' *&*\u00a0'));
};

const pictureOf = (asset: StoryblokAsset | undefined | null, alt: string, story: ISbStoryData): PondPicture | null => {
	const size = assetSize(asset?.filename);
	if (!asset?.filename || !size) return null;
	return {
		file: asset.filename,
		...size,
		alt: isWrittenAlt(asset.alt ?? '', asset.filename, story) ? asset.alt! : alt
	};
};

/** « 1 heure », « 3 heures » */
const lastingOf = (hours: number, language: string) =>
	t(hours < 2 ? 'serviceHour' : 'serviceHoursSame', { least: hours }, language);

const toOffer = (offer: StoryblokServiceOffer, language: string): ServiceOffer => ({
	id: offer._uid,
	title: offer.title,
	text: offer.description,
	price: t('servicePrice', { price: offer.price }, language),
	duration: lastingOf(Number(offer.duration), language),
	isPopular: !!offer.isPopular,
	items: [
		Number(offer.numberOfEditedPhotos) > 0 && t('offersEditedPhotos', { n: offer.numberOfEditedPhotos }, language),
		t('offersPrivateGallery', {}, language),
		Number(offer.numberOfBlackAndWhitePhotos) > 0 &&
			t('offersBlackAndWhitePhotos', { n: offer.numberOfBlackAndWhitePhotos }, language),
		offer.additionalOption
	].filter((item): item is string => !!item)
});

/** Everything the offers hold, side by side */
const toParts = (offers: StoryblokServiceOffer[], isEvents: boolean, language: string): ServiceSummaryPart[] => {
	const say = (key: string) => t(key, {}, language);
	const hasBlackAndWhite = offers.some(({ numberOfBlackAndWhitePhotos: count }) => Number(count) > 0);
	return [
		{
			title: say('offersComparisonTitleDetails'),
			rows: [
				{
					label: say('offersComparisonOffersDuration'),
					values: offers.map(({ duration }) => `${duration}h`)
				},
				{
					label: say('offersComparisonOffersNumberOfEditedPhotos'),
					values: offers.map(({ numberOfEditedPhotos }) => numberOfEditedPhotos)
				},
				...(hasBlackAndWhite
					? [
							{
								label: say('offersComparisonOffersNumberOfBlackAndWhitePhotos'),
								values: offers.map(
									({ numberOfBlackAndWhitePhotos }) => numberOfBlackAndWhitePhotos || '0'
								)
							}
						]
					: [])
			]
		},
		{
			title: say('offersComparisonTitleAdditionalServices'),
			text: say('offersComparisonDescriptionAdditionalServices'),
			rows: [
				...(isEvents ? [{ label: say('offersComparisonAdditionalHour'), same: say('offersHourPrice') }] : []),
				{ label: say('offersComparisonAdditionalPhoto'), same: say('offersPhotoPrice') },
				{ label: say('offersComparisonAdditionalPhotosPack'), same: say('offersPhotosPackPrice') },
				...(hasBlackAndWhite
					? [
							{
								label: say('offersComparisonAllBlackAndWhitePhotos'),
								same: say('offersAllBlackAndWhitePrice')
							}
						]
					: [])
			]
		},
		{
			title: say('offersComparisonTitleServicesOnDemand'),
			text: say('offersComparisonDescriptionServicesOnDemand'),
			rows: [{ label: say('offersComparisonDemandByEmail') }, { label: say('offersComparisonDemandFormats') }]
		}
	];
};

/** In an order drawn at random */
const shuffled = <Item>(items: Item[]): Item[] => {
	const drawn = [...items];
	for (let last = drawn.length - 1; last > 0; last--) {
		const pick = Math.floor(Math.random() * (last + 1));
		[drawn[last], drawn[pick]] = [drawn[pick], drawn[last]];
	}
	return drawn;
};

/** The projects shot for a service, and those its page puts forward : in another order at each visit */
const projectsOf = (service: Service, projects: Project[]) => {
	const { moduleProjectsHighlight, moduleProjectsExample } = service.content;
	const forward = [moduleProjectsHighlight, moduleProjectsExample]
		.flatMap((module) => module?.[0]?.projects ?? [])
		.map((project) => (typeof project === 'string' ? project : project.uuid));
	return shuffled(
		projects.filter(
			(project) => forward.includes(project.uuid) || getProjectServiceUuids(project).includes(service.uuid)
		)
	);
};

/** What the page of a service shows on the pond */
export function toServicePage(
	story: Service,
	services: Service[],
	projects: Project[],
	config: StoryblokSiteConfig,
	language: string
): ServicePageData {
	const { content } = story;
	const { identity } = config;
	const informations = content.informations?.[0];
	const offers = content.offers ?? [];
	const booking = config.serviceBookingFormLink?.[0];
	const session = sessionOf(story.slug, language) ?? story.name;
	const by = language === 'fr' ? 'par' : 'by';
	const said = session.toLocaleLowerCase(language);

	// The prints of its projects, each leading to its own : their covers, then their other photos, upright ones first, one
	// project after the other
	const own = projectsOf(story, projects);
	const printOf = (project: Project, index: number): PondProject[] => {
		const print = toPondPrint(project, language, index);
		const seo = projectSeo(project, language, identity, services);
		return print ? [{ ...print, alt: projectPictureAlt(seo, index, picturesOf(project).length) }] : [];
	};
	const turns = own.map((project) => {
		const photos = shuffled(picturesOf(project).map((picture, index) => ({ ...picture, index })))
			.filter(({ video, index }) => index > 0 && !video)
			.sort((one, other) => Number(other.height > other.width) - Number(one.height > one.width));
		return [0, ...photos.map(({ index }) => index)].flatMap((index) => printOf(project, index));
	});

	const picture = pictureOf(informations?.cover, `${session} ${inCities(language)}, ${by} ${identity}`, story);
	const coverOf = turns.findIndex((prints) => prints.some(({ file }) => file === picture?.file));
	const cover = picture && { ...turns[coverOf]?.find(({ file }) => file === picture.file), ...picture };
	// (covers before all : beside it, those of other projects than its own, upright ones first ; other photos only once all
	// the covers are out)
	const isOut = ({ file }: PondPicture) => file === cover?.file;
	const others = turns.filter((_, index) => index !== coverOf).flatMap((prints) => prints.slice(0, 1));
	const upright = others.filter(({ width, height }) => height > width).slice(0, SIDES);
	const covers = [
		...upright,
		...shuffled([...others.filter((print) => !upright.includes(print)), ...(turns[coverOf]?.slice(0, 1) ?? [])])
	];
	const rest = Array.from({ length: SIDES + SOUVENIRS }, (_, turn) =>
		turns.flatMap((prints) => prints[turn + 1] ?? [])
	).flat();
	const prints = [...covers, ...rest].filter((print) => !isOut(print));
	const sides = prints.slice(0, SIDES);
	const souvenirs = prints.slice(SIDES, SIDES + SOUVENIRS);

	const voices = (content.moduleTestimonials?.[0]?.testimonials ?? []).map((item): ServiceVoice => {
		const author = richTextToPlainText(item.author);
		const paragraphs = (item.testimonial?.content ?? [])
			.map(richTextRuns)
			.filter((runs) => runs.some(({ text }) => text.trim()));
		const pictures = item.pictures ?? [];
		return {
			id: item._uid,
			author,
			paragraphs,
			length: paragraphs.flat().reduce((sum, { text }) => sum + text.length, 0),
			pictures: pictures.flatMap(({ picture: asset }, index) => {
				const rank = `(image ${index + 1} ${language === 'fr' ? 'sur' : 'of'} ${pictures.length})`;
				return pictureOf(asset, `${author}, ${said} ${by} ${identity} ${rank}`, story) ?? [];
			})
		};
	});

	const prices = offers.map(({ price }) => Number(price)).filter(Boolean);
	const hours = offers.map(({ duration }) => Number(duration)).filter(Boolean);
	const [least, most] = [Math.min(...hours), Math.max(...hours)];
	const lasting =
		hours.length && (least === most ? lastingOf(least, language) : t('serviceHours', { least, most }, language));

	const otherServices = content.moduleOtherServices?.[0];
	const excluded = [
		story.uuid,
		...(otherServices?.services ?? []).map((service) => (typeof service === 'string' ? service : service.uuid))
	];

	const title = nameRuns(story);

	return {
		title,
		name: title
			.map(({ text }) => text)
			.join('')
			.replace(/\s+/g, ' '),
		kind: `${said} ${inCities(language)}`,
		summary: keepHyphens(informations?.summary ?? ''),
		cover,
		sides,
		from: {
			price: prices.length ? t('servicePrice', { price: Math.min(...prices) }, language) : '',
			facts: [
				...(lasting ? [{ label: t('serviceDuration', {}, language), value: lasting }] : []),
				{ label: t('servicePlace', {}, language), value: t('serviceWhere', {}, language) }
			]
		},
		steps: (content.moduleSteps?.[0]?.steps ?? []).map((step) => ({
			id: step._uid,
			title: accented(step.title, language),
			text: step.description,
			link: step.cta?.[0]
		})),
		voices,
		offers: {
			title: richTextRuns(config.serviceOffersTitle),
			text: config.serviceOffersDescription,
			items: offers.map((offer) => toOffer(offer, language))
		},
		overview: {
			// (« en un coup d'œil » kept on one line)
			title: richTextRuns(config.serviceOffersComparisonTitle).map((run) => ({
				...run,
				text: run.text.replace(/(?<= )(\p{L}{1,3}) /gu, '$1\u00a0')
			})),
			brochure: content.moduleOffersComparison?.[0]?.brochure?.filename || undefined,
			parts: toParts(offers, story.slug === 'events', language)
		},
		faq: {
			title: richTextRuns(config.faqTitle),
			text: config.faqDescription,
			sections: [...(content.moduleFAQ?.[0]?.sections ?? []), ...(config.faqSections ?? [])].filter(
				({ questions }) => questions?.length
			),
			link: config.faqLink?.[0]
		},
		others: {
			title: accented(otherServices?.title ?? t('myServices', {}, language), language),
			items: services
				.filter(({ uuid }) => !excluded.includes(uuid))
				.sort((a, b) => a.position - b.position)
				.flatMap((service): ServiceOther[] => {
					const kind = sessionOf(service.slug, language) ?? service.name;
					const print = pictureOf(
						service.content.informations?.[0]?.cover,
						`${kind} ${inCities(language)}, ${by} ${identity}`,
						service
					);
					if (!print) return [];
					const key = `serviceFor-${service.slug}`;
					const line = t(key, {}, language);
					return [
						{
							...print,
							id: service.uuid,
							name: nameRuns(service),
							line: line === key ? '' : line,
							href: `/${localizedSlug(service.full_slug, language)}`
						}
					];
				})
		},
		souvenirs,
		booking
	};
}
