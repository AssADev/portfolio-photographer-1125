import { type AnchorHTMLAttributes } from 'vue';

import { t } from '#utils/i18n.ts';

import type { StoryblokMultilink } from '#types/component-types-sb.js';

export const getLinkAttributes = (
	link: { url?: string; target?: string; component?: string } | null | undefined,
	moreAttributes?: Partial<AnchorHTMLAttributes>
) => {
	if (!link?.url || typeof link.url !== 'string') return undefined;

	const attrs: Partial<Omit<AnchorHTMLAttributes, 'is' | 'type' | 'role'>> = { href: link.url, ...moreAttributes };

	if (link.target) Object.assign(attrs, { target: link.target, rel: 'noopener noreferrer' });
	if ('aria-label' in attrs && !isInternalLink(link.url)) {
		attrs['aria-label'] = attrs['aria-label'] + ', ' + t('linkNewWindow');
	}

	return attrs;
};

const isInternalLink = (url: string) => url.startsWith('/');

/** The id of the form a link opens, if it opens one */
export const formIdOf = (link?: StoryblokMultilink) => {
	const story = link?.story;
	const id = story && 'content' in story ? (story.content as { id?: unknown }).id : undefined;
	return typeof id === 'string' ? id : undefined;
};
