<script setup lang="ts">
import gsap from 'gsap';
import { SplitText } from 'gsap/SplitText';
import { onBeforeUnmount, useTemplateRef } from 'vue';

import { animations } from '#utils/Animations.ts';
import { reducedMotion } from '#utils/device.ts';
import { CARD_LEAN, useLean } from '#utils/lean.ts';
import { trackNavigationClick } from '#utils/tracking.ts';

import Button from '#components/utils/Button.vue';

import type { LinksContact } from '#storyblok/helpers/linksPage.ts';

/**
 * Where to find them, on a single museum's label : what they do, then a line for each network and for the mail, their
 * names in the serif, a tag to their biography at its foot. It comes blank from under the screen, then its words rise
 */
defineProps<{ about: string[]; contacts: LinksContact[]; biography: string }>();

const rootRef = useTemplateRef<HTMLElement>('root');
const sheetRef = useTemplateRef<HTMLElement>('sheet');
const { onMove, onLeave } = useLean(sheetRef, { ...CARD_LEAN, x: 5, y: 6 });

let timeline: gsap.core.Timeline | undefined;
let split: SplitText | undefined;

const enter = () => {
	const root = rootRef.value;
	if (!root) return;
	if (reducedMotion()) return void gsap.set(root, { autoAlpha: 1 });
	split = new SplitText(root.querySelectorAll('.links-card-about, .links-card-label, .links-card-detail'), {
		type: 'lines',
		mask: 'lines',
		linesClass: 'links-card-line'
	});
	const rules = root.querySelectorAll('.links-card-rule');
	const tag = root.querySelector<HTMLElement>('.partials-button');
	gsap.set(split.lines, { yPercent: 130 });
	gsap.set(rules, { scaleX: 0, transformOrigin: '0 50%' });
	const below = Math.max(innerHeight - root.getBoundingClientRect().top, 0) + 60;
	timeline = gsap
		.timeline()
		.set(root, { autoAlpha: 1, y: below, rotation: -7 })
		.to(root, { y: 0, duration: 1.7, ease: 'power3.out' }, 0)
		.to(root, { rotation: 0, duration: 2, ease: 'power2.out' }, 0)
		.to(
			split.lines,
			{ yPercent: 0, duration: 1.1, ease: 'power4.out', stagger: 0.07, onComplete: () => split?.revert() },
			0.65
		)
		.to(rules, { scaleX: 1, duration: 1.1, ease: 'power3.inOut', stagger: 0.1 }, 0.6);
	if (tag) timeline.add(animations['reveal-button-dot'](tag, {}), 1.2);
};

/** Off by the way it came */
const leave = () => {
	const root = rootRef.value;
	if (!root || reducedMotion()) return;
	timeline?.progress(1).kill();
	const below = Math.max(innerHeight - root.getBoundingClientRect().top, 0) + 60;
	gsap.to(root, { y: below, rotation: 5, duration: 0.85, ease: 'power2.in' });
};

onBeforeUnmount(() => {
	timeline?.kill();
	split?.kill();
});

defineExpose({ enter, leave });
</script>

<template>
	<div ref="root" class="links-card">
		<div ref="sheet" class="links-card-sheet" @pointermove="onMove" @pointerleave="onLeave">
			<p v-if="about.length" class="links-card-about">
				<span v-for="line in about" :key="line">{{ line }}</span>
			</p>
			<ul class="links-card-contacts">
				<li v-for="{ id, label, detail, href } in contacts" :key="id" class="links-card-contact">
					<span class="links-card-rule" aria-hidden="true" />
					<a
						class="links-card-link"
						:href="href"
						:target="id === 'email' ? undefined : '_blank'"
						:rel="id === 'email' ? undefined : 'noopener noreferrer'"
						@click="trackNavigationClick"
					>
						<span class="links-card-label">{{ id === 'email' ? $t('linksMail') : label }}</span>
						<span class="links-card-detail">{{ detail }}</span>
					</a>
				</li>
			</ul>
			<div class="links-card-tag">
				<Button :to="biography" theme="dot-dark" :text="$t('linksAbout')" @click="trackNavigationClick" />
			</div>
		</div>
	</div>
</template>

<style lang="scss" scoped>
.links-card {
	visibility: hidden;
	pointer-events: auto;

	@media (scripting: none) {
		visibility: visible;
	}
}

.links-card-sheet {
	@include museum-card(5px, (0 2px 6px rgb(16 22 4 / 22%), 0 26px 50px -18px rgb(16 22 4 / 60%)));

	position: relative;
	padding: max(18px, var(--unit) * 0.066) max(20px, var(--unit) * 0.07) max(16px, var(--unit) * 0.056);
	color: $ink;
	rotate: 2deg;
}

.links-card-about {
	@include roobert-16;

	margin: 0 0 max(10px, var(--unit) * 0.04);
	font-size: max(15px, var(--unit) * 0.049);
	color: $mute;

	span {
		display: block;
	}
}

.links-card-contacts {
	padding: 0;
	margin: 0;
	list-style: none;
}

.links-card-contact {
	position: relative;
}

.links-card-rule {
	position: absolute;
	inset: 0 0 auto;
	height: 1px;
	background: rgba($ink, 0.2);
}

.links-card-link {
	display: flex;
	gap: 18px;
	align-items: baseline;
	justify-content: space-between;
	padding-block: max(7px, var(--unit) * 0.028) max(8px, var(--unit) * 0.034);
	color: inherit;
	text-decoration: none;
}

.links-card-label {
	@include romie(400);

	font-size: max(26px, var(--unit) * 0.092);
	line-height: 1.1;
	letter-spacing: -0.015em;
	white-space: nowrap;
}

.links-card-detail {
	@include roobert-16;

	font-size: max(15px, var(--unit) * 0.049);
	color: $mute;
	white-space: nowrap;
	transition: color 0.3s $power2Out;

	.links-card-link:hover & {
		color: $ink;
	}
}

.links-card-contact .links-card-label {
	transition: translate 0.5s $power3Out;
}

// (a line's mask room for its accents and tails, given back by its margins : each word's baseline stays where it is
// once the lines are gone, its row lined up the same way ; a column, so that these margins add up instead of
// overlapping)
.links-card-about,
.links-card-label,
.links-card-detail {
	display: flex;
	flex-direction: column;
}

.links-card-sheet :deep(.links-card-line-mask) {
	padding: 0.14em 0.1em 0.2em;
	margin: -0.14em -0.1em -0.2em;
}

.links-card-tag {
	@include label-tag(9%);
	@include label-tag-sheet(58%);

	display: flex;
}
</style>
