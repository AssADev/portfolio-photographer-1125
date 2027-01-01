export const pageContentTypes = ['Home', 'Biography', 'Service', 'Project', 'Links', 'Legal'];
/** The links' page and the legal ones : never in the search engines nor in the sitemap */
export const pagesNotIndexed = ['Links', 'Legal'];

export const HOME_SLUG = 'home';
export const configPrefix = 'config';
export const previewSlugs = [`${configPrefix}/site-config`];
export const forbiddenSlugs = [configPrefix, 'forms/'];

export const specialApiSlugs = ['api', 'sitemap.xml', 'robots.txt'];

export const removeHomeSlug = (path: string) => path.replace(new RegExp(`(^|/)${HOME_SLUG}/?$`), '');
