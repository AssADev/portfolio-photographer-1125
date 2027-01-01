import type { ISbStoryData } from '@storyblok/astro';

import { business } from '#utils/business.ts';
import { formatDateMonthYear } from '#utils/formatDate.ts';
import locales from '#utils/locales.json';
import { richTextToPlainText } from '#utils/richTextToPlainText.ts';

import type { StoryblokProject, StoryblokService } from '#types/component-types-sb.js';

import { generateAltText } from './extractImagesFromStory';

/**
 * What the search engines read of a project, written from its data (its name, its service, its place, its date) : its
 * title, a few sentences about it, the alt texts of its pictures
 */

type Kind = 'pets' | 'individual' | 'couples-and-families' | 'events';

/** The kind of session, by its service's slug (the same in every language) */
const KINDS: Record<Kind, Record<string, string>> = {
	pets: { fr: 'Séance photo animalière', en: 'Pet photo session' },
	individual: { fr: 'Séance photo individuelle', en: 'Portrait photo session' },
	'couples-and-families': { fr: 'Séance photo de couple et famille', en: 'Couple and family photo session' },
	events: { fr: "Reportage photo d'évènement", en: 'Event photography' }
};
/** The same, shorter : where the whole of it would not fit in a title */
const SHORT: Record<string, { events: string; session: string }> = {
	fr: { events: 'Reportage photo', session: 'Séance photo' },
	en: { events: 'Photography', session: 'Photo session' }
};
/** The country, left out of a place (the site's sessions are all in it) */
const COUNTRIES = ['france'];
/** The other countries gone to, as the CMS says them : never taken for a city, said in each language */
const ABROAD: Record<string, Record<string, string>> = { italie: { fr: 'Italie', en: 'Italy' } };
const abroad = (part: string) => ABROAD[part.trim().toLocaleLowerCase()];

/** A place as the CMS has it, its country said in the page's language (« Milan, Italie », « Milan, Italy ») */
export const placeIn = (location: string | undefined, language: string) =>
	(location ?? '')
		.split(',')
		.map((part) => abroad(part)?.[language] ?? part.trim())
		.filter(Boolean)
		.join(', ');

/** The places said « au », not « à » (« au Château de Thillombois ») */
const MASCULINE = /^(château|parc|domaine|jardin|lac|musée|théâtre|stade|centre|palais|port|moulin)(?!\p{L})/iu;

/** Past this length, the search engines cut a title */
const TITLE_MOST = 60;
/** Past this one, the kind of session is said shorter */
const TITLE_LONG = 65;

const isFrench = (language: string) => language === locales[0];

/** « à Nancy », « au Château de Thillombois », « in Nancy », « at L'Autre Canal, Nancy » ; nothing without a place */
const inPlace = (place: string, language: string, venue = MASCULINE.test(place)) => {
	if (!place) return '';
	if (!isFrench(language)) return `${venue ? 'at' : 'in'} ${place}`;
	return MASCULINE.test(place) ? `au ${place}` : `à ${place}`;
};

/** The kind of session a service is, by its slug (« Séance photo animalière ») */
export const sessionOf = (slug: string | undefined, language: string) => KINDS[slug as Kind]?.[language];

/** « à Metz et Nancy » : where the sessions take place */
export const inCities = (language: string) =>
	`${isFrench(language) ? 'à' : 'in'} ${business.areaServed.join(isFrench(language) ? ' et ' : ' and ')}`;

/** Whether a title says one of the cities of the sessions */
export const saysCity = (title: string) => business.areaServed.some((city) => title.includes(city));

/** A title, the cities after it (« Photographe de portraits à Metz et Nancy ») : as it is, if it says one already */
export const withCities = (title: string, language: string) =>
	saysCity(title) ? title : `${title} ${inCities(language)}`;

export type ProjectSeo = {
	name: string;
	kind?: Kind;
	/** The kind of session, as it is said (« Séance photo animalière ») */
	session: string;
	/** Its city (the last part of its place, its country left out : « L'Autre Canal, Nancy » → « Nancy ») */
	city: string;
	/** Its whole place, its country left out (« L'Autre Canal, Nancy ») */
	place: string;
	/** Whether its place is more than a city (a hall, a castle) */
	venue: boolean;
	/** Its month, in words (« juin 2026 ») */
	when: string;
	language: string;
	identity: string;
};

/** The service of a project, if its relation is resolved */
const serviceOf = (story: ISbStoryData<StoryblokProject>, services: ISbStoryData<StoryblokService>[] = []) => {
	const relation = story.content.informations?.[0]?.service?.[0];
	return typeof relation === 'string' ? services.find((service) => service.uuid === relation) : relation;
};

export const projectSeo = (
	story: ISbStoryData<StoryblokProject>,
	language: string,
	identity: string,
	services?: ISbStoryData<StoryblokService>[]
): ProjectSeo => {
	const informations = story.content.informations?.[0];
	const slug = serviceOf(story, services)?.slug as Kind | undefined;
	const parts = (informations?.location ?? '')
		.split(',')
		.map((part) => part.trim())
		.filter((part) => part && !COUNTRIES.includes(part.toLocaleLowerCase()));
	const cities = parts.filter((part) => !abroad(part));
	const date = informations?.date ? formatDateMonthYear(informations.date.replace(' ', 'T'), language) : '';
	return {
		name: richTextToPlainText(informations?.name) || story.name,
		kind: slug && slug in KINDS ? slug : undefined,
		session: sessionOf(slug, language) || (SHORT[language] ?? SHORT.fr).session,
		city: cities.at(-1) ?? '',
		place: placeIn(parts.join(), language),
		venue: cities.length > 1 || MASCULINE.test(cities[0] ?? ''),
		// (the months are written in lowercase in French only)
		when: isFrench(language) ? date.toLocaleLowerCase(language) : date,
		language,
		identity
	};
};

/**
 * « Tiphanie & Umex · Séance photo animalière à Nancy », the photographer's name after it if it still fits ; too long,
 * the kind of session said shorter
 */
export const projectTitle = ({ name, kind, session, city, language, identity }: ProjectSeo) => {
	const titled = (what: string) => `${name} · ${[what, inPlace(city, language)].filter(Boolean).join(' ')}`;
	const title = titled(session);
	if (title.length > TITLE_LONG)
		return titled((SHORT[language] ?? SHORT.fr)[kind === 'events' ? 'events' : 'session']);
	const signed = `${title} | ${identity}`;
	return signed.length <= TITLE_MOST ? signed : title;
};

/** A few sentences about the project : what it was, where and when, by whom, what there is to see */
export const projectSummary = (seo: ProjectSeo, pictures: number, films: number) => {
	const { name, kind, session, place, venue, when, language, identity } = seo;
	// (« à L'Autre Canal, Nancy, en octobre 2026 »)
	const where = inPlace(place, language, venue) + (place.includes(',') ? ',' : '');
	const cities = inCities(language);
	if (isFrench(language)) {
		const done = [where, when && `en ${when}`, `par ${identity}, photographe ${cities}`];
		const film = films ? (films > 1 ? `, dont ${films} vidéos` : ', dont une vidéo') : '';
		// (« un reportage », « une séance »)
		const made = kind === 'events' ? 'réalisé' : 'réalisée';
		return `${session} : ${name}, ${made} ${done.filter(Boolean).join(' ')}. ${pictures} images à découvrir${film}, au fil du projet.`;
	}
	const done = [where, when && `in ${when}`, `by ${identity}, photographer ${cities}`];
	const film = films ? (films > 1 ? `, ${films} of them videos` : ', one of them a video') : '';
	return `${session}: ${name}, shot ${done.filter(Boolean).join(' ')}. ${pictures} images to discover${film}, one after the other.`;
};

/** The alt text of its print : « Suzane à Nancy, reportage photo d'évènement par Téo Gravel » */
export const projectAlt = ({ name, session, city, language, identity }: ProjectSeo) => {
	const what = [name, inPlace(city, language)].filter(Boolean).join(' ');
	return `${what}, ${session.toLocaleLowerCase(language)} ${isFrench(language) ? 'par' : 'by'} ${identity}`;
};

/** The alt text of its picture `index` (from 0) of `total`, when none was written in the CMS */
export const projectPictureAlt = (seo: ProjectSeo, index: number, total: number) =>
	`${projectAlt(seo)} (image ${index + 1} ${isFrench(seo.language) ? 'sur' : 'of'} ${total})`;

/** Whether an asset's alt text is the one made from its filename (none was written in the CMS) */
export const isWrittenAlt = (alt: string | undefined, filename: string, story: ISbStoryData) =>
	!!alt?.trim() && alt !== generateAltText({ filename }, story);
