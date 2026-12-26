<script setup lang="ts">
import { useStore, useVModel } from '@nanostores/vue';
import { useEventListener, useResizeObserver } from '@vueuse/core';
import gsap from 'gsap';
import { computed, onMounted, onUnmounted, provide, ref, useTemplateRef, watch, watchEffect } from 'vue';

import { animations } from '#utils/Animations.ts';
import { reducedMotion } from '#utils/device.ts';
import { homePath } from '#utils/homePath.ts';
import locales from '#utils/locales.json';

import IconPlusMinus from '#components/partials/IconPlusMinus.vue';
import Button from '#components/utils/Button.vue';
import Icon from '#components/utils/Icon.vue';
import ContactForms from '#components/widgets/ContactForms.vue';
import GardenControls from '#components/widgets/GardenControls.vue';
import Menu from '#components/widgets/Menu.vue';

import type { StoryblokSiteConfig } from '#types/component-types-sb.js';
import type { MenuServices } from '#types/menu.ts';
import type { LanguageAlternate } from '#types/seo.ts';

import { useLabelSwap } from '#composables/useLabelSwap.ts';
import { useRouter } from '#composables/useRouter.ts';
import { useTrap } from '#composables/useTrap.ts';
import { $garden } from '#stores/garden.ts';
import { $global } from '#stores/global.ts';
import { $pondOpening } from '#stores/pond.ts';

// Props :
const { siteConfig, menuServices, language, languageAlternates } = defineProps<{
	siteConfig: Pick<
		StoryblokSiteConfig,
		| 'identity'
		| 'email'
		| 'menuDescription'
		| 'titleContact'
		| 'descriptionContact'
		| 'menuLinks'
		| 'socials'
		| 'formsContact'
	>;
	menuServices?: MenuServices;
	language: string;
	languageAlternates?: LanguageAlternate[];
}>();

// Providers & Stores :
provide('siteConfig', siteConfig);

const { location } = useRouter();

const globalStore = useStore($global);
const garden = useStore($garden);
const pondOpening = useStore($pondOpening);

const contactFormId = useVModel($global, 'contactFormId');
const isContactToggled = useVModel($global, 'isContactToggled');
const isMenuToggled = useVModel($global, 'isMenuToggled');
const isAnimating = useVModel($global, 'isHeaderAnimating');

// Refs :
const interactionsRef = useTemplateRef('interactionsRef');
const contactLabelRef = useTemplateRef('contactLabelRef');
const iconPlusMinusRef = useTemplateRef('iconPlusMinusRef');
const menuIconRef = useTemplateRef('menuIconRef');

const scrollHide = ref(false);
const hidden = ref(false);

// Over the garden, the site's buttons only come once its lawn has spread over the screen : never over the bare paper
// ; once they have come, they stay, from page to page (the header is carried over : `transition:persist`)
const hydrated = ref(false);
const came = ref(false);
const away = computed(() => {
	if (!hydrated.value || came.value) return false;
	// (nor before the pond opens)
	if (pondOpening.value) return true;
	const { status, visible, grown, meadow, items, backdrop } = garden.value;
	if (status !== 'ready' || isContactToggled.value || isMenuToggled.value) return false;
	return meadow || (((visible && !!items?.length) || backdrop) && !grown);
});
watch(
	() => {
		const { grown, items, backdrop, meadow } = garden.value;
		const bare = !items?.length && !backdrop && !meadow;
		return hydrated.value && globalStore.value.isSiteLoaded && !away.value && (grown || bare);
	},
	(shown) => {
		if (shown) came.value = true;
	}
);
const containerRef = useTemplateRef<HTMLElement>('container');
type Animated = HTMLElement & { _gsapAnim?: gsap.core.Animation };
// Back from away, its buttons come anew : played again from scratch, not restarted (their letters, split then put
// back together the first time, would be gone from under the animation)
const REVEALS = [
	{ selector: '.identity-cta', type: 'reveal-header-identity', delay: 0 },
	{ selector: '.interactions-container', type: 'reveal-header-interactions', delay: 0 }
] as const;
watch(away, (isAway, wasAway) => {
	if (isAway || !wasAway) return;
	for (const { selector, type, delay } of REVEALS) {
		const element = containerRef.value?.querySelector<Animated>(selector);
		if (!element) continue;
		element._gsapAnim?.progress(1).kill();
		element._gsapAnim = animations[type](element, { delay });
	}
});

const contactFormsRef = ref<InstanceType<typeof ContactForms> | null>(null);
const menuRef = ref<InstanceType<typeof Menu> | null>(null);

const initialWidth = ref(0);
let tlHeader: gsap.core.Timeline | null = null;
let tlMenuIconSpin: gsap.core.Timeline | null = null;

// Variables :
const MENU_ICON_SPIN_INTERVAL = 8;
const MENU_ICON_SPIN_DURATION = 1.6;

const contactActionRef = useTemplateRef('contactActionRef');
const languagesRef = useTemplateRef('languagesRef');
const languageItemsRef = useTemplateRef('languageItemsRef');
const languageIconsRef = useTemplateRef('languageIconsRef');

// Computed :
const activeDrawer = computed(() => {
	if (isContactToggled.value) return contactFormsRef.value;
	if (isMenuToggled.value) return menuRef.value;
	return null;
});

// (a link from the first page on, even the home where it leads nowhere : the header stays from page to page)
const identityTo = homePath(language);

const isHome = computed(() => {
	const currentPath = location.value.pathname.replace(/\/$/, '') || '/';
	const targetPath = identityTo.replace(/\/$/, '') || '/';
	return currentPath === targetPath;
});

const orderedLocales = computed(() => {
	return [language, ...(locales as string[]).filter((locale) => locale !== language)];
});

// (its path alone : the alternates tell the site's own address, a visitor of its preview was sent off to it)
const pathIn = (locale: string) => {
	const alternate = languageAlternates?.find(({ hrefLang }) => hrefLang.split('-')[0] === locale);
	return alternate ? new URL(alternate.href).pathname : homePath(locale);
};

const isContactFormActive = computed(() => globalStore.value.isContactFormActive);

/** Its panels opening or closing (`animateHeader`), since when they were last asked to (ms) */
let turning = false;
let askedAt = 0;
/** Asked again while they turn, they take it (they hurry to it, `HURRY`), but for the second click of a double one (ms) */
const DOUBLE_CLICK = 500;
const HURRY = 3;
const isBusy = () => isAnimating.value && !(turning && performance.now() - askedAt > DOUBLE_CLICK);

const isInteractionToggled = computed<boolean>({
	get: () => isMenuToggled.value || isContactToggled.value,
	set: (val) => {
		if (!val) {
			if (isBusy() || isContactFormActive.value) return;

			isMenuToggled.value = false;
			isContactToggled.value = false;
		}
	}
});

// Composables :
// (Escape unheard while they can't close : let go of then, the focus would never be held again, nor Escape heard)
useTrap(interactionsRef, {
	model: isInteractionToggled,
	escapeDeactivates: () => !isBusy() && !isContactFormActive.value
});
watch(isInteractionToggled, (open) => document.body.classList.toggle('has-panel-open', open));
// (leaving for another page : the menu closes, wherever the visit goes)
const closeMenu = () => {
	if (isMenuToggled.value) isMenuToggled.value = false;
};
onMounted(() => document.addEventListener('astro:before-preparation', closeMenu));
onUnmounted(() => document.removeEventListener('astro:before-preparation', closeMenu));

// Methods :
const toggleContact = () => {
	if (isBusy()) return;

	if (isMenuToggled.value) {
		isMenuToggled.value = false;
		return;
	}

	isContactToggled.value = !isContactToggled.value;
};

const toggleMenu = () => {
	if (isBusy()) return;

	if (isContactToggled.value) {
		isContactToggled.value = false;
		return;
	}

	isMenuToggled.value = !isMenuToggled.value;
};

const onContactToggled = (val: boolean) => {
	if (isBusy()) return;
	if (!val && isContactFormActive.value) return;

	isContactToggled.value = val;
	if (!val) contactFormId.value = undefined;
};

const onMenuToggled = (val: boolean) => {
	if (isBusy()) return;
	isMenuToggled.value = val;
};

const handleContactAction = () => {
	if (isBusy() || isMenuToggled.value) return;

	if (isContactToggled.value) {
		if (isContactFormActive.value) {
			if (isAnimating.value) return;
			isAnimating.value = true;
			contactFormsRef.value?.backToChoices();
			return;
		}

		isContactToggled.value = false;
		return;
	}

	toggleContact();
};

const handleIdentityAction = (e: MouseEvent) => {
	if (isAnimating.value) e.preventDefault();
};

const { onLabelLeave, onLabelEnter } = useLabelSwap(isAnimating);

// Animation (Menu CTA idle spin) :
// While the menu is closed, the "+" icon does a half turn every 10s to invite the user to click on it.
const startMenuIconSpin = () => {
	if (tlMenuIconSpin || !menuIconRef.value) return;
	if (reducedMotion()) return;

	tlMenuIconSpin = gsap.timeline({
		delay: MENU_ICON_SPIN_INTERVAL,
		repeat: -1,
		repeatDelay: MENU_ICON_SPIN_INTERVAL - MENU_ICON_SPIN_DURATION
	});

	// The icon is symmetrical, so going back to 0deg on each repeat is invisible :
	tlMenuIconSpin.fromTo(
		menuIconRef.value,
		{ rotation: 0 },
		{ rotation: 180, duration: MENU_ICON_SPIN_DURATION, ease: 'power3.inOut' }
	);
};

const stopMenuIconSpin = () => {
	if (!tlMenuIconSpin) return;

	tlMenuIconSpin.kill();
	tlMenuIconSpin = null;

	// If a spin is in progress, finish the half turn instead of jumping back :
	const rotation = Number(gsap.getProperty(menuIconRef.value, 'rotation')) || 0;
	gsap.to(menuIconRef.value, {
		rotation: Math.ceil(rotation / 180) * 180,
		duration: rotation % 180 ? 0.4 : 0,
		ease: 'power2.out',
		overwrite: true,
		onComplete: () => {
			gsap.set(menuIconRef.value, { rotation: 0 });
		}
	});
};

// Watchers :
watchEffect(() => {
	hidden.value = scrollHide.value;
});

watch(
	() => !isInteractionToggled.value && globalStore.value.isSiteLoaded,
	(canSpin) => (canSpin ? startMenuIconSpin() : stopMenuIconSpin())
);

watch(isContactToggled, (val) => {
	if (val) return;
	contactFormId.value = undefined;
	$global.setKey('booking', undefined);
});

/** The panels' state last drawn : asked to change while it was moving, the header catches up once it has stopped */
let drawn: [boolean, boolean] = [false, false];

const animateHeader = async (
	[contactVal, menuVal]: [boolean, boolean],
	[oldContact, oldMenu]: [boolean | undefined, boolean | undefined]
) => {
	if (isAnimating.value) return;
	isAnimating.value = turning = true;
	drawn = [contactVal, menuVal];

	if (tlHeader) {
		tlHeader.getChildren(true, true, true).forEach((tween) => {
			if (tween.data && tween.data.split) {
				tween.data.split.revert();
			}
		});
		tlHeader.kill();
	}

	try {
		// Opening Logic :
		if (contactVal || menuVal) {
			tlHeader = gsap.timeline();

			// 1. Hide Contact label :
			tlHeader.add(() => {
				iconPlusMinusRef.value?.toggleMinus(true);
				animations['hide-letters-speed'](contactLabelRef.value!, {
					onComplete: () => gsap.set(contactLabelRef.value!, { visibility: 'hidden' })
				});
			}, 0);

			// 2. Expand width :
			const currentWidth = interactionsRef.value?.offsetWidth || 0;
			gsap.set(interactionsRef.value, { width: '100%' });

			const targetWidth = interactionsRef.value?.offsetWidth || 0;
			gsap.set(interactionsRef.value, { width: currentWidth });

			tlHeader.to(
				interactionsRef.value,
				{
					width: targetWidth,
					duration: 0.6,
					ease: 'power2.inOut',
					onComplete: () => {
						gsap.set(interactionsRef.value, { width: '100%' });
					}
				},
				0
			);

			// 3. Open drawer :
			const drawerTl = activeDrawer.value?.openDrawer?.();
			const onOpenTl = activeDrawer.value?.onOpen?.();

			if (drawerTl) tlHeader.add(drawerTl, '-=0.1');
			if (onOpenTl) tlHeader.add(onOpenTl, '<+0.1');

			// 4. Reveal new Header content :
			if (menuVal) {
				// Reveal Languages :
				tlHeader.set(languagesRef.value, { visibility: 'visible' }, 0.4);
				languageItemsRef.value?.forEach((item, index) => {
					tlHeader!.add(animations['reveal-letters'](item, { delay: 0.15 * index }), 0.4);
				}, 0);
				languageIconsRef.value?.forEach((icon, index) => {
					tlHeader!.add(
						animations['scale-up'](icon?.$el || icon, {
							delay: 0.15 + 0.15 * index,
							duration: 0.6,
							rotate: 90
						}),
						0.4
					);
				}, 0);
			} else {
				// Reveal Close/Back :
				tlHeader.set(contactActionRef.value, { visibility: 'visible' }, 0.4);
				const label = contactActionRef.value?.querySelector('.label-action span');
				if (label) tlHeader.add(animations['reveal-letters-speed'](label as HTMLElement, {}), 0.4);
			}

			await tlHeader;
		}
		// Closing Logic :
		else {
			const drawerToClose =
				oldContact === true || (oldContact === undefined && !contactVal && isContactToggled.value === false)
					? contactFormsRef.value
					: oldMenu === true || (oldMenu === undefined && !menuVal && isMenuToggled.value === false)
						? menuRef.value
						: null;

			let drawerTl;
			if (drawerToClose?.closeDrawer) drawerTl = drawerToClose.closeDrawer();

			tlHeader = gsap.timeline();

			// 1. Hide current Header content :
			if (oldMenu) {
				languageItemsRef.value?.forEach((item, index) => {
					tlHeader!.add(animations['hide-letters-speed'](item, { delay: 0.05 * index }), 0);
				}, 0);
				languageIconsRef.value?.forEach((icon, index) => {
					tlHeader!.add(
						animations['scale-down'](icon?.$el || icon, {
							delay: 0.05 + 0.05 * index,
							duration: 0.4,
							rotate: -90,
							reset: true
						}),
						0
					);
				}, 0);
				tlHeader.set(languagesRef.value, { visibility: 'hidden' }, 0.3);
			} else if (oldContact) {
				const label = contactActionRef.value?.querySelector('.label-action span');
				if (label) tlHeader.add(animations['hide-letters-speed'](label as HTMLElement, {}), 0);
				tlHeader.set(contactActionRef.value, { visibility: 'hidden' }, 0.3);
			}

			// 2. Shrink width :
			const currentClosingWidth = interactionsRef.value?.offsetWidth || 0;
			tlHeader.fromTo(
				interactionsRef.value,
				{ width: currentClosingWidth },
				{
					width: initialWidth.value,
					duration: 0.6,
					ease: 'power2.inOut',
					clearProps: 'width'
				}
			);

			// 3. Reveal original Contact Label :
			if (contactLabelRef.value) {
				tlHeader.add(
					animations['reveal-letters-speed'](contactLabelRef.value, {
						onStart: () => gsap.set(contactLabelRef.value!, { visibility: 'visible' })
					}),
					0.325
				);
			}

			if (iconPlusMinusRef.value) {
				tlHeader.add(() => iconPlusMinusRef.value?.toggleMinus(false), 0.625);
			}

			if (drawerTl) await drawerTl;
			await tlHeader;
		}
	} catch (e) {
		console.error('Header animation error:', e);
	} finally {
		isAnimating.value = turning = false;
		// (closed or opened while it moved, the menu leaving with the page for one : never left half open)
		const now: [boolean, boolean] = [isContactToggled.value, isMenuToggled.value];
		if (now[0] !== drawn[0] || now[1] !== drawn[1]) void animateHeader(now, drawn);
	}
};

watch([isContactToggled, isMenuToggled], (now, was) => {
	askedAt = performance.now();
	if (turning) tlHeader?.timeScale(HURRY);
	void animateHeader(now, was);
});

// Events :
useEventListener('scroll', () => {
	scrollHide.value = window.scrollY > 20;
});

useResizeObserver(interactionsRef, () => {
	if (!isContactToggled.value && !isMenuToggled.value && !isAnimating.value) {
		const width = interactionsRef.value?.offsetWidth || 0;
		if (width > 0) initialWidth.value = width;
	}
});

// Attach & Detach :
onMounted(() => {
	hydrated.value = true;
	if (!isInteractionToggled.value && globalStore.value.isSiteLoaded) startMenuIconSpin();
});

onUnmounted(() => {
	tlMenuIconSpin?.kill();
	tlMenuIconSpin = null;
});
</script>

<template>
	<header
		id="header"
		:class="{ hidden, 'is-away': away, 'header-dark': globalStore.headerTheme === 'dark' }"
		:inert="away"
		data-allow-mismatch="class"
	>
		<GardenControls />
		<div ref="container" class="header-container">
			<Button
				is="a"
				v-animate="{ type: 'reveal-header-identity', options: { delay: 0 } }"
				:to="isHome ? undefined : identityTo"
				class="identity-cta"
				:disabled="isAnimating || isHome"
				@click="handleIdentityAction"
			>
				<div class="label-identity">
					<span>{{ siteConfig.identity }}</span>
				</div>
			</Button>

			<div
				ref="interactionsRef"
				v-animate="{ type: 'reveal-header-interactions', options: { delay: 0 } }"
				class="interactions-container"
				:class="{ 'is-contact-open': isContactToggled, 'is-menu-open': isMenuToggled }"
			>
				<div class="contact-cta-wrapper" :class="{ 'is-disabled': isMenuToggled }">
					<Button
						class="contact-trigger"
						:disabled="isMenuToggled"
						aria-controls="site-contact"
						:aria-expanded="isContactToggled"
						:aria-label="
							!isContactToggled
								? $t('contactLabel')
								: isContactFormActive
									? $t('backToChoices')
									: $t('close')
						"
						@click="handleContactAction"
					></Button>
					<span ref="contactLabelRef" class="label-contact">{{ $t('contactLabel') }}</span>
					<div ref="languagesRef" class="languages-wrapper">
						<ul class="languages-selector-container">
							<template v-for="(locale, index) in orderedLocales" :key="locale">
								<li>
									<span v-if="locale === language" ref="languageItemsRef">{{ locale }}</span>
									<Button v-else :to="pathIn(locale)">
										<span ref="languageItemsRef">{{ locale }}</span>
									</Button>
								</li>
								<Icon
									v-if="index < orderedLocales.length - 1"
									ref="languageIconsRef"
									name="square-small"
								/>
							</template>
						</ul>
					</div>

					<div ref="contactActionRef" class="label-action-wrapper">
						<transition mode="out-in" :css="false" @leave="onLabelLeave" @enter="onLabelEnter">
							<div :key="isContactFormActive ? 'back' : 'close'" class="label-action">
								<span>{{ isContactFormActive ? $t('backToChoices') : $t('close') }}</span>
							</div>
						</transition>
					</div>
				</div>

				<Button
					class="menu-cta"
					:aria-label="$t(isMenuToggled ? 'closeMenu' : 'openMenu')"
					aria-controls="site-menu"
					:aria-expanded="isMenuToggled"
					@click="toggleMenu"
				>
					<span ref="menuIconRef" class="menu-icon">
						<IconPlusMinus ref="iconPlusMinusRef" />
					</span>
				</Button>

				<Menu
					ref="menuRef"
					:toggled="isMenuToggled"
					:services="menuServices"
					:language="language"
					:language-alternates="languageAlternates"
					@update:toggled="onMenuToggled"
				/>
				<ContactForms
					ref="contactFormsRef"
					:toggled="globalStore.isContactToggled"
					:language="language"
					:form-id="globalStore.contactFormId"
					@update:toggled="onContactToggled"
				/>
			</div>
		</div>
	</header>
</template>

<style scoped lang="scss">
#header {
	position: fixed;
	bottom: 0;
	left: 0;
	z-index: 30;
	width: 100%;
	pointer-events: none;
}

.header-container {
	position: relative;
	height: var(--header-height);
	margin: var(--gutter);

	// (back from away at once : its buttons unroll anew, `reveal-ui`, nothing fading or sliding under them)
	.is-away & {
		pointer-events: none;
		opacity: 0;
		translate: 0 18px;
		transition:
			opacity 0.5s $power2In,
			translate 0.6s $power3In;

		& > * {
			pointer-events: none;
		}
	}

	& > * {
		pointer-events: auto;
	}
}

a,
button {
	display: flex;
	align-items: center;
	justify-content: center;
	height: 100%;
	overflow: hidden;
}

.identity-cta {
	position: absolute;
	bottom: 0;
	left: 0;
	justify-content: flex-start;
	padding-inline: var(--header-padding-inline);
	white-space: nowrap;
	background: $eerieBlack;
	border-radius: var(--border-radius);

	span {
		@include roobert-14-uppercase;

		color: $white;
	}

	.label-identity {
		display: flex;
		white-space: nowrap;
	}
}

.interactions-container {
	position: absolute;
	right: 0;
	bottom: 0;
	display: flex;
	align-items: center;
	width: fit-content;
	height: 100%;

	@include mq($until: tablet) {
		max-width: calc(100vw - var(--gutter) * 2);
	}

	@include mq(tablet) {
		max-width: var(--drawer-max-width);
	}

	&.is-contact-open {
		.contact-cta-wrapper {
			border-radius: 0 0 var(--border-radius) var(--border-radius);
			transition:
				background 0.3s $power2InOut,
				border-radius 0.3s $power2InOut 0.5125s;
		}

		.menu-cta {
			background: $whiteChoco;
			transition: background 0.3s $power2InOut 0.275s;

			&::before {
				transform: translate(0, 0);
				transition: transform 0.55s $power2InOut;
			}

			span {
				color: $eerieBlack;
				transition: color 0.25s $power2Out 0.25s;
			}

			:deep(.partials-icon-plus-minus) {
				.inner-container {
					& > div {
						background: $eerieBlack;
						transition:
							transform 0.6s $power2Out,
							background 0.25s $power2Out 0.25s;
					}
				}
			}
		}
	}

	&.is-menu-open {
		.contact-cta-wrapper {
			background: $eerieBlack;
			border-radius: 0 0 var(--border-radius) var(--border-radius);
			transition:
				background 0.3s $power2InOut 0.5125s,
				border-radius 0.3s $power2InOut 0.5125s;

			&::before {
				transform: translate(0, 0);
				transition: transform 0.625s $power2InOut;
			}

			span {
				color: $white;
				transition: color 0.4s $power2Out 0.2s;
			}
		}
	}

	.contact-cta-wrapper {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: flex-start;
		width: 100%;
		height: 100%;
		padding-inline: var(--header-padding-inline) 54px;
		overflow: hidden;
		background: $whiteChoco;
		border-radius: var(--border-radius);
		transition:
			background 0.3s $power2Out,
			border-radius 0.3s $power2Out 0.5125s;

		&::before {
			content: '';
			position: absolute;
			inset: 0;
			pointer-events: none;
			background: $eerieBlack;
			border-radius: inherit;
			transform: translate(100%, 0);
			transition: transform 0.85s $power2InOut;
		}

		.contact-trigger {
			position: absolute;
			inset: 0;
			z-index: 1;
		}

		.label-contact,
		.label-action,
		.languages-wrapper {
			@include roobert-14-uppercase;

			position: relative;
			color: $eerieBlack;
			transition: color 0.25s $power2Out 0.275s;
		}

		.label-action-wrapper,
		.languages-wrapper {
			position: absolute;
			top: 50%;
			left: var(--header-padding-inline);
			visibility: hidden;
			transform: translate(0, -50%);
		}

		.label-action {
			display: flex;
			align-items: center;
		}

		.languages-selector-container {
			display: flex;
			gap: 5px;
			align-items: center;
			color: $white;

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
					pointer-events: all;
					opacity: 0.5;
					transition: opacity 0.4s $power2Out;
				}

				span {
					@include roobert-12-uppercase;
				}
			}
		}
	}

	.menu-cta {
		position: absolute;
		right: 0;
		z-index: 2;
		aspect-ratio: 1/1;
		background: $eerieBlack;
		border-radius: var(--border-radius);
		transition: background 0.3s $power2Out 0.6125s;

		&::before {
			content: '';
			position: absolute;
			inset: 0;
			pointer-events: none;
			background: $whiteChoco;
			border-radius: inherit;
			transform: translate(-100%, 0);
			transition: transform 0.425s $power2InOut 0.7s;
		}

		span {
			@include roobert-14-uppercase;

			position: relative;
			color: $white;
			transition: color 0.25s $power2Out 0.8s;
		}

		.menu-icon {
			display: flex;
		}

		:deep(.partials-icon-plus-minus) {
			.inner-container {
				& > div {
					transition:
						transform 0.6s $power2Out,
						background 0.25s $power2Out 0.85s;
				}
			}
		}
	}
}
</style>
