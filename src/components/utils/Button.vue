<script setup lang="ts">
import { computed } from 'vue';

import Icon from '#components/utils/Icon.vue';

import type { StoryblokMultilink } from '#types/component-types-sb.js';

import { $global } from '#stores/global.ts';

// Props :
const { to, is, type, disabled, target, rel, theme, link, text } = defineProps<{
	/** `span` : only its look, where it leads nowhere itself (a place, a link around it) */
	is?: 'button' | 'a' | 'span';
	to?: string;
	disabled?: boolean;
	type?: 'button' | 'submit';
	text?: string;
	target?: string;
	rel?: string;
	theme?: 'dot-khaki' | 'dot-white' | 'dot-light' | 'dot-dark' | 'light' | 'dark';
	link?: StoryblokMultilink;
}>();

// Only the links to a story have a content :
const linkContent = link?.story && 'content' in link.story ? link.story.content : undefined;
const isFormLink = link?.component === 'Forms' || linkContent?.component === 'Forms';
const isStill = is === 'span';
const isAnchor = (is === 'a' || !!to || !!link) && !isFormLink && !isStill;

// Methods :
const getLinkHref = (value: {
	linktype?: string;
	url?: string;
	cached_url?: string;
	email?: string;
	anchor?: string;
}) => {
	if (value.linktype === 'email') return `mailto:${value.email || value.url}`;
	if (value.linktype === 'url' || value.linktype === 'asset') return value.url || value.cached_url || '';

	// The story links can already start with a slash (e.g. the localized ones) :
	const path: string = value.cached_url || value.url || '';
	const href = /^(https?:)?\/\//.test(path) ? path : `/${path.replace(/^\/+/, '')}`;

	return value.anchor ? `${href}#${value.anchor}` : href;
};

// Computed :
const href = computed(() => (link ? getLinkHref(link) : to));

const attrs = computed(() => ({
	href: isAnchor ? href.value : undefined,
	type: !isAnchor && !isStill ? type || 'button' : undefined,
	disabled: (disabled && !isAnchor) || undefined,
	'aria-disabled': disabled || undefined,
	target: target,
	rel: target === '_blank' ? rel || 'noopener noreferrer' : rel
}));

// Methods :
const handleClick = (e: Event) => {
	if (isFormLink) {
		e.preventDefault();
		$global.setKey('isContactToggled', true);
		$global.setKey('contactFormId', linkContent?.id);
	}
};
</script>

<template>
	<component
		:is="isStill ? 'span' : isAnchor ? 'a' : 'button'"
		v-bind="attrs"
		:class="[{ 'partials-button': !!theme }, theme && `theme-${theme}`]"
		@click="handleClick"
	>
		<div v-if="theme?.startsWith('dot')" class="dot-wrapper">
			<Icon name="square-small" />
			<span>{{ text }}</span>
			<Icon name="square-small" />
		</div>
		<slot v-else-if="text">
			<span>{{ text }}</span>
		</slot>
		<slot v-else></slot>
	</component>
</template>

<style lang="scss" scoped>
.partials-button {
	position: relative;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: fit-content;
	overflow: hidden;

	& > :deep(span) {
		position: relative;
	}

	:deep(svg) {
		flex-shrink: 0;
	}

	// Themes :
	//// Dot :
	@mixin dot-theme($text-color, $bg-color) {
		@include dot-button($text-color, $bg-color);

		@include hover {
			@include dot-button-hovered;
		}

		.dot-wrapper {
			display: flex;
		}
	}

	&.theme-dot-khaki {
		@include dot-theme($eerieBlack, $khaki);
	}

	&.theme-dot-white {
		@include dot-theme($eerieBlack, $white);
	}

	&.theme-dot-light {
		@include dot-theme($eerieBlack, $whiteChoco);
	}

	&.theme-dot-dark {
		@include dot-theme($white, $eerieBlack);
	}
}
</style>
