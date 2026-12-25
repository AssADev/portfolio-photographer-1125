import type { ModelRef, ShallowRef } from 'vue';

/** What a text field lets its form do with it : its focus taken, given back, its words cleared */
export function useTextInput(
	input: Readonly<ShallowRef<HTMLInputElement | HTMLTextAreaElement | null>>,
	model: ModelRef<string>
) {
	const blur = () => input.value?.blur();
	const focus = () => input.value?.focus();
	const clear = () => ((model.value = ''), focus());
	return { focus, blur, clear };
}
