<script setup lang="ts">
import gsap from 'gsap';
import { computed, inject, ref, useTemplateRef } from 'vue';

import { animations } from '#utils/Animations.ts';
import { nl2br } from '#utils/nl2br.ts';
import { trackNavigationClick } from '#utils/tracking.ts';

import DrawerMenu from '#components/partials/DrawerMenu.vue';

import type { StoryblokLabelLink, StoryblokSiteConfig } from '#types/component-types-sb.js';
import type { MenuServices } from '#types/menu.ts';

import { useRouter } from '#composables/useRouter.ts';

// Injections :
const siteConfig = inject<Pick<StoryblokSiteConfig, 'identity' | 'menuDescription' | 'menuLinks'>>('siteConfig')!;

// Props & Model :
const { services } = defineProps<{ services?: MenuServices }>();
const toggled = defineModel<boolean>('toggled', { default: false });

const { identity, menuDescription, menuLinks } = siteConfig;

// Composables :
const { location } = useRouter();

// Refs :
const drawerMenuRef = ref<InstanceType<typeof DrawerMenu> | null>(null);

const titleRef = useTemplateRef('titleRef');
const descriptionRef = useTemplateRef('descriptionRef');
const linksRef = useTemplateRef('linksRef');

let tl: gsap.core.Timeline | null = null;

// Computed :
const menuItems = computed(() => {
	return (
		menuLinks?.map((item: StoryblokLabelLink) => ({
			link: item.link.url,
			label: item.label || item.link.name || '',
			// (the link to the services' folder gives way to the services themselves)
			services: isServicesLink(item.link.url) ? services!.items : undefined
		})) || []
	);
});

const activeMenuItems = computed(() => {
	const activeItem = findActiveMenuItem(menuItems.value, location.value.pathname);
	const path = normalizePath(location.value.pathname);
	return menuItems.value.map((i) => ({
		...i,
		active: !i.services && i === activeItem,
		services: i.services?.map((service) => ({ ...service, active: normalizePath(service.link) === path }))
	}));
});

// Methods :
const normalizePath = (path: string) => path.replace(/^\/+|\/+$/g, '');

/** Whether a menu link leads to the services' folder (« services/ », « /en/services/ ») */
const isServicesLink = (url?: string) =>
	!!services?.folder &&
	!!services.items.length &&
	normalizePath(url ?? '')
		.split('/')
		.at(-1) === services.folder;

/**
 * Finds the most specific (closest) matching menu item for the current path
 */
const findActiveMenuItem = (menuItems: { link: string; label: string }[], currentPath: string) => {
	const normalizedCurrentPath = currentPath.replace(/\/$/, '');

	return menuItems.find((item) => {
		const normalizedMenuLink = item.link.replace(/\/$/, '');
		return normalizedMenuLink === normalizedCurrentPath;
	});
};

// Animatinon :
const onOpen = () => {
	tl?.kill();
	tl = gsap.timeline();

	if (titleRef.value) tl.add(animations['reveal-paragraphs'](titleRef.value, { delay: 0.45 }), 0);
	if (descriptionRef.value) tl.add(animations['reveal-paragraphs'](descriptionRef.value, { delay: 0.475 }), 0);

	linksRef.value?.forEach((form, index) => {
		const reverseIndex = linksRef.value!.length - 1 - index;

		const label = form.querySelector('span') as HTMLElement;
		const delay = 0.15 + reverseIndex * 0.1;

		// (a service's tile opens like a curtain, from its left, as its name rises)
		if (form.matches('.services-container a')) {
			tl!.fromTo(
				form,
				{ clipPath: 'inset(0% 100% 0% 0%)' },
				{ clipPath: 'inset(0% 0% 0% 0%)', duration: 0.8, ease: 'power3.out', delay, clearProps: 'clipPath' },
				0
			);
		}

		tl!.add(animations['reveal-paragraphs'](label, { delay }), 0);
	});

	return tl;
};

// Expose :
defineExpose({
	onOpen,
	drawerRef: computed(() => drawerMenuRef.value?.drawerRef),
	containerRef: computed(() => drawerMenuRef.value?.containerRef),
	openDrawer: () => drawerMenuRef.value?.openDrawer(),
	closeDrawer: () => drawerMenuRef.value?.closeDrawer()
});
</script>

<template>
	<DrawerMenu id="site-menu" ref="drawerMenuRef" v-model:toggled="toggled" theme="dark" label="Menu">
		<template v-if="identity || menuDescription" #title>
			<p v-if="identity" ref="titleRef" class="title">{{ identity }}</p>
			<p v-if="menuDescription" ref="descriptionRef" class="description" v-html="nl2br(menuDescription)"></p>
		</template>
		<ul v-if="menuLinks" class="links-container">
			<li
				v-for="item in activeMenuItems"
				:key="item.label"
				:class="{ active: item.active, 'is-services': item.services }"
			>
				<template v-if="item.services">
					<p ref="linksRef" class="services-label">
						<span>{{ item.label }}</span>
					</p>
					<ul class="services-container">
						<li v-for="service in item.services" :key="service.link" :class="{ active: service.active }">
							<a
								ref="linksRef"
								:href="service.link"
								role="menuitem"
								:aria-current="service.active ? 'page' : undefined"
								@click="trackNavigationClick"
							>
								<span>{{ service.label }}</span>
							</a>
						</li>
					</ul>
				</template>
				<a
					v-else
					ref="linksRef"
					:href="item.link"
					role="menuitem"
					:aria-current="item.active ? 'page' : undefined"
					@click="trackNavigationClick"
				>
					<span>{{ item.label }}</span>
				</a>
			</li>
		</ul>
	</DrawerMenu>
</template>

<style scoped lang="scss">
@use 'sass:map';

$border: 1px solid rgba($white, 0.08);

.links-container {
	display: flex;
	flex-direction: column;
	border-top: $border;

	@include hover-child-not-self('> li.active') {
		&::before {
			opacity: 0;
			transform: translate3d(-50%, 0, 0);
		}
	}

	& > li {
		position: relative;
		border-bottom: $border;

		&:last-child {
			border-bottom: none;
		}

		@include hover {
			&::before {
				opacity: 1;
				transform: translate3d(0, 0, 0);
				transition:
					opacity 0.4s $power2Out,
					transform 0.4s $power2Out;
			}

			& > a {
				opacity: 1;
			}
		}

		&.active {
			&::before {
				opacity: 1;
				transform: translate3d(0, 0, 0);
				transition:
					opacity 0.4s $power2Out,
					transform 0.4s $power2Out;
			}

			& > a {
				pointer-events: none;
				opacity: 1;
			}
		}

		&::before {
			content: '';
			position: absolute;
			inset: 0;
			pointer-events: none;
			background: map.get($gradients, 'menu-white');
			opacity: 0;
			transform: translate3d(-50%, 0, 0);
			transition:
				opacity 0.4s $power2Out,
				transform 0.4s $power2Out 0.3s;
		}

		& > a {
			@include roobert-20-uppercase;

			display: block;
			width: 100%;
			height: 100%;
			padding: 24px var(--menu-padding-inline);
			opacity: 0.6;
			transition: opacity 0.4s $power2Out;
		}

		// (the services' tiles bring their own highlight)
		&.is-services::before {
			display: none;
		}
	}
}

// The services, as tiles two by two, under their folder's label :
.services-label {
	@include roobert-12-uppercase;

	padding: 18px var(--menu-padding-inline) 10px;
	opacity: 0.5;
}

.services-container {
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 6px;
	padding: 0 var(--menu-padding-inline) 14px;

	@include hover-child-not-self('li.active') {
		&::before {
			opacity: 0;
			transform: translate3d(-50%, 0, 0);
		}

		span {
			opacity: 0.6;
		}
	}

	li {
		display: flex;

		@include hover {
			a {
				&::before {
					opacity: 1;
					transform: translate3d(0, 0, 0);
					transition:
						opacity 0.4s $power2Out,
						transform 0.4s $power2Out;
				}

				span {
					opacity: 1;
				}
			}
		}

		&.active a {
			pointer-events: none;

			&::before {
				opacity: 1;
				transform: translate3d(0, 0, 0);
				transition:
					opacity 0.4s $power2Out,
					transform 0.4s $power2Out;
			}

			span {
				opacity: 1;
			}
		}
	}

	a {
		@include a11y-focus($pseudo: 'after');
		@include roobert-14-uppercase;

		position: relative;
		width: 100%;
		padding: 16px 12px;
		overflow: hidden;
		background: rgba($white, 0.04);
		border-radius: var(--border-radius);

		// (the light sweeping in from the left, as on the menu's rows)
		&::before {
			content: '';
			position: absolute;
			inset: 0;
			pointer-events: none;
			background: linear-gradient(90deg, rgba($white, 0.12) 0%, rgba($white, 0) 100%);
			opacity: 0;
			transform: translate3d(-50%, 0, 0);
			transition:
				opacity 0.4s $power2Out,
				transform 0.4s $power2Out 0.3s;
		}

		span {
			position: relative;
			display: block;
			opacity: 0.6;
			transition: opacity 0.4s $power2Out;
		}
	}
}

.languages-selector-container {
	display: flex;
	gap: 5px;
	align-items: center;

	li {
		@include hover {
			a {
				opacity: 1;
			}
		}

		& > * {
			display: flex;
		}

		a {
			@include a11y-focus;
			@include roobert-12-uppercase;

			position: relative;
			opacity: 0.5;
			transition: opacity 0.4s $power2Out;
		}

		span {
			@include roobert-12-uppercase;
		}
	}
}
</style>
