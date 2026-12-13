import locales from '#utils/locales.json';

/** The home of a language : `/` for the first one, `/en` for the others */
export const homePath = (language: string) => (language === locales[0] ? '/' : `/${language}`);

/** A path without its locale nor its last slash (`/en/projects/x/` : `/projects/x` ; a home's : empty) */
export const barePath = (url: URL) => {
	const path = url.pathname.replace(/\/$/, '');
	const locale = locales.slice(1).find((each) => path === `/${each}` || path.startsWith(`/${each}/`));
	return locale ? path.slice(locale.length + 1) : path;
};

/** Whether an address is a home's, whatever its language */
export const isHomeUrl = (url: URL) => barePath(url) === '';
