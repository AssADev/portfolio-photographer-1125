import { onBeforeUnmount, onMounted, watch } from 'vue';

/** A little before it is in sight : scrolled quickly, it is there when it is looked at */
const AHEAD = '0px 0px 6% 0px';

/**
 * What comes in once it is in sight : each of `elements` the first time it enters the screen, as soon as `ready` (the
 * loader gone). It has `is-seen` as long as it is on screen
 */
export function useArrival(elements: () => HTMLElement[], ready: () => boolean, land: (element: HTMLElement) => void) {
	const seen = new Set<HTMLElement>();
	const landed = new Set<HTMLElement>();
	let observer: IntersectionObserver | undefined;

	const arrive = () => {
		if (!ready()) return;
		seen.forEach((element) => {
			if (landed.has(element)) return;
			landed.add(element);
			land(element);
		});
	};
	watch(ready, arrive);

	onMounted(() => {
		observer = new IntersectionObserver(
			(entries) => {
				entries.forEach(({ target, isIntersecting }) => {
					target.classList.toggle('is-seen', isIntersecting);
					if (isIntersecting) seen.add(target as HTMLElement);
					else seen.delete(target as HTMLElement);
				});
				arrive();
			},
			{ rootMargin: AHEAD }
		);
		elements().forEach((element) => observer!.observe(element));
	});
	onBeforeUnmount(() => observer?.disconnect());
}
