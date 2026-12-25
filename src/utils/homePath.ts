import locales from '#utils/locales.json';

/** The home of a language : `/` for the first one, `/en` for the others */
export const homePath = (language: string) => (language === locales[0] ? '/' : `/${language}`);

/** A page's address in a language : `/privacy`, `/en/privacy` */
export const pagePath = (slug: string, language: string) => `${homePath(language).replace(/\/$/, '')}/${slug}`;

/** A path without its locale nor its last slash (`/en/projects/x/` : `/projects/x` ; a home's : empty) */
const barePath = (url: URL) => {
	const path = url.pathname.replace(/\/$/, '');
	const locale = locales.slice(1).find((each) => path === `/${each}` || path.startsWith(`/${each}/`));
	return locale ? path.slice(locale.length + 1) : path;
};

/** Whether an address is a home's, whatever its language */
export const isHomeUrl = (url: URL) => barePath(url) === '';

/** Whether an address is a project's page */
export const isProjectUrl = (url: URL) => /^\/projects\/[^/]+$/.test(barePath(url));

/** Whether an address is the links' page, its path through the garden */
const isLinksUrl = (url: URL) => barePath(url) === '/links';

/** Whether its page lies on the garden's lawn : a home, the links' page, or a project's page, veiled over it */
export const isOnLawn = (url: URL) => isHomeUrl(url) || isLinksUrl(url) || isProjectUrl(url);

/** Whether its page lies on the pond : the biography, or a service's */
export const isOnPond = (url: URL) => /^\/(biography|services\/[^/]+)$/.test(barePath(url));
