<script setup lang="ts">
import { StoryblokRichText, type StoryblokRichTextNode } from '@storyblok/vue';
import { type VNode, h } from 'vue';

import type { StoryblokRichtext } from '#types/component-types-sb.js';

import { useRouter } from '#composables/useRouter.ts';
import { $global } from '#stores/global.ts';
import { typesetDoc } from '#utils/typeset.ts';

/** A rich text of the CMS : its links followed within the site, those to a form opening it over the page */
const { doc } = defineProps<{ doc: StoryblokRichtext }>();

// Router :
const { location } = useRouter();

// Resolvers (RichText) :
// Storyblok expects a flat map of resolvers keyed by node/mark type.
// For marks, the already rendered content is given in `node.text` (not `node.children`).
const markResolvers = {
	textStyle: (node: StoryblokRichTextNode<VNode>) => {
		const color = node.attrs?.color?.trim();

		return h('span', color ? { style: { color } } : {}, node.text);
	},
	link: (node: StoryblokRichTextNode<VNode>) => {
		const { href: rawHref = '', anchor, linktype, target, story } = node.attrs || {};

		// Same href resolution as the default Storyblok link resolver :
		let href = linktype === 'email' ? `mailto:${rawHref}` : rawHref;
		if (linktype === 'story' && anchor) href = `${href}#${anchor}`;

		const currentPath = location.value.pathname.replace(/\/$/, '') || '/';
		let targetPath = href;
		let isInternal = !href.startsWith('http') && !href.startsWith('//') && !href.startsWith('mailto:');

		if (!isInternal) {
			try {
				const url = new URL(href, location.value.origin);
				if (url.origin === location.value.origin) {
					targetPath = url.pathname;
					isInternal = true;
				}
			} catch (e) {
				console.error(e);
			}
		}

		targetPath = targetPath.replace(/\/$/, '') || '/';

		const isCurrentPage = isInternal && currentPath === targetPath;
		const isForm =
			isInternal &&
			(story?.content?.component === 'Forms' || targetPath.includes('/forms/') || targetPath.endsWith('/forms'));

		const linkTarget = isForm ? undefined : target || undefined;

		return h(
			'a',
			{
				// (a form opens over the page, it has none of its own : an address there would lead the search engines to
				// a 404)
				...(isForm ? { role: 'button', tabindex: 0, style: { cursor: 'pointer' } } : { href }),
				target: linkTarget,
				rel: linkTarget === '_blank' ? 'noopener noreferrer' : undefined,
				onKeydown: (e: KeyboardEvent) => {
					if (!isForm || (e.key !== 'Enter' && e.key !== ' ')) return;
					e.preventDefault();
					(e.currentTarget as HTMLElement).click();
				},
				onClick: (e: MouseEvent) => {
					if (isCurrentPage) {
						e.preventDefault();
						return;
					}

					if (isForm) {
						e.preventDefault();
						$global.setKey('isContactToggled', true);

						const formId = story?.content?.id;
						if (formId) {
							$global.setKey('contactFormId', formId);
						} else {
							const parts = targetPath.split('/');
							const formsIndex = parts.indexOf('forms');
							if (formsIndex !== -1 && parts[formsIndex + 1]) {
								$global.setKey('contactFormId', parts[formsIndex + 1]);
							}
						}
					}
				}
			},
			node.text
		);
	}
};
</script>

<template>
	<div class="partials-rich-text">
		<StoryblokRichText v-if="Array.isArray(doc?.content)" :doc="typesetDoc(doc)" :resolvers="markResolvers" />
	</div>
</template>
