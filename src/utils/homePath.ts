import locales from '#utils/locales.json';

/** The home of a language : `/` for the first one, `/en` for the others */
export const homePath = (language: string) => (language === locales[0] ? '/' : `/${language}`);
