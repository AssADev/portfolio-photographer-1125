import { getState } from '#utils/astro-state.ts';
import locales from '#utils/locales.json';
import { arrayAt } from '#utils/polyfills.ts';

const byLanguage = (files: Record<string, Record<string, string>>) =>
	Object.fromEntries(
		Object.entries(files).map(([path, locale]) => [path.split('/').pop()!.replace('.json', ''), locale])
	);

// The keys of Storyblok's datasource (pulled at build), over the local ones (the keys the datasource doesn't have yet) :
const remote = byLanguage(
	import.meta.glob<true, string, Record<string, string>>('../assets/locales/*.json', {
		eager: true,
		import: 'default'
	})
);
const local = byLanguage(
	import.meta.glob<true, string, Record<string, string>>('../assets/locales/local/*.json', {
		eager: true,
		import: 'default'
	})
);
const translations = Object.fromEntries(
	[...new Set([...Object.keys(remote), ...Object.keys(local)])].map((language) => [
		language,
		{ ...local[language], ...remote[language] }
	])
);

const missingLocales = new Set<string>();

export const getLocale = () =>
	import.meta.env.SSR
		? (getState('language', locales[0]) as string)
		: arrayAt(document.documentElement.lang.split('-'), 0)!;

export function t(key: string, mapping: Record<string, unknown> = {}, language = getLocale()) {
	const translation = Object.entries(mapping).reduce(
		(acc, [_key, value]) => acc.replace(`{${_key}}`, String(value)),
		translations[language][key]?.replaceAll('\\n', '\n') || key
	);

	if (!import.meta.env.SSR && translation === key && !missingLocales.has(key)) {
		missingLocales.add(key);
		console.warn(`Missing translation for key ${key} in language ${language}`, missingLocales);
	}

	return translation;
}
