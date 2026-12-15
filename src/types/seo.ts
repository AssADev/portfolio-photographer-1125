import type { HTMLAttributes } from 'astro/types';

export type LanguageAlternate = {
	hrefLang: string;
	href: URL | string;
};

export type OpenGraphBasicTagsType = {
	title: string;
	type?: string;
	image?: string | null;
	imageWidth?: number;
	imageHeight?: number;
	imageAlt?: string;
	url?: URL | string;
};

export type OpenGraphOptionalTagsType = {
	audio?: string;
	description?: string;
	determiner?: string;
	locale?: string;
	localeAlternate?: string[];
	siteName?: string;
	video?: string;
};

type Link = HTMLAttributes<'link'>;
type Meta = HTMLMetaElement & {
	property: string;
};

export type ExtendedTagsType = {
	link?: Partial<Link>[];
	meta?: Partial<Meta>[];
};
