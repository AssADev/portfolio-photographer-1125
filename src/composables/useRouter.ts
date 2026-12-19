import { onMounted, onUnmounted, ref } from 'vue';

import { getState } from '#utils/astro-state.ts';

/** Where the visit is : for the islands kept from page to page */
export const useRouter = () => {
	const location = ref(import.meta.env.SSR ? new URL(getState('url') as string) : new URL(window.location.href));
	const update = () => (location.value = new URL(window.location.href));

	onMounted(() => document.addEventListener('astro:page-load', update));
	onUnmounted(() => document.removeEventListener('astro:page-load', update));

	return { location };
};
