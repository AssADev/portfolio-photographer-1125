/**
 * The pictures of the projects, as Storyblok's image service serves them : one way to ask for them, everywhere (the
 * garden's prints, the pages of the projects, their previews).
 */

/** The quality the pictures are served at : WebP 95, as fine as 100 to the eye at a third of its weight */
export const IMAGE_QUALITY = 95;

/** The widths a project's pictures are served at on its page (px) */
export const PROJECT_WIDTHS = [480, 768, 1080, 1440, 1920, 2560];

/** The width to serve a picture shown `shown` px wide at, on this screen */
export const projectWidth = (shown: number) => {
	const wanted = shown * (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);
	return PROJECT_WIDTHS.find((width) => width >= wanted) ?? PROJECT_WIDTHS.at(-1)!;
};

/** A Storyblok image, `width` px wide, on the host that sends the CORS headers the garden's canvas needs */
export const storyblokImage = (file: string, width: number) =>
	`${file.replace('//a.storyblok.com/', '//a2.storyblok.com/')}/m/${width}x0/filters:quality(${IMAGE_QUALITY}):format(webp)`;

/** The same picture at another width (an address made by `storyblokImage`) */
export const resized = (url: string, width: number) => url.replace(/\/m\/\d+x0\//, `/m/${width}x0/`);

/** The size of an asset, from its address (…/f/space/WIDTHxHEIGHT/…) ; null when it does not say */
export const assetSize = (filename?: string | null) => {
	const match = filename?.match(/\/(\d+)x(\d+)\//);
	return match ? { width: Number(match[1]), height: Number(match[2]) } : null;
};
