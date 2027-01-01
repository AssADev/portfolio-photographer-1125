/**
 * Informations about the business, used by the structured data (local SEO) and some SEO fallbacks.
 * They could be moved to the Storyblok site config to be editable from the CMS.
 */
export const business = {
	// Cities where the sessions take place (as mentioned in the titles & descriptions of the site) :
	areaServed: ['Metz', 'Nancy'],
	region: 'Grand Est',
	country: 'FR',
	currency: 'EUR',
	/**
	 * URL of the Google Business Profile, by its own id (the short links to share are only redirects to it).
	 * It's added to the `sameAs` of the structured data.
	 */
	googleBusinessProfile: 'https://www.google.com/search?kgmid=/g/11zz0k__xp'
};
