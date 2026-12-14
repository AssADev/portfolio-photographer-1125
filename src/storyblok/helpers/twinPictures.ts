import type { ISbStoryData } from '@storyblok/astro';

import type { StoryblokProject } from '#types/component-types-sb.js';

/**
 * A film's thumbnail is often one of its project's photos, uploaded a second time : another address, the same file. The
 * files' own prints (their `etag`) tell it, asked for once each and kept
 */
const prints = new Map<string, string>();
const asking = new Map<string, Promise<void>>();
/** The page never waits longer for them (ms) : not known, a picture is taken to be one of its own */
const LONGEST_WAIT = 1200;

const ask = (file: string) => {
	if (prints.has(file)) return undefined;
	let asked = asking.get(file);
	if (!asked) {
		asked = fetch(file, { method: 'HEAD', signal: AbortSignal.timeout(LONGEST_WAIT) })
			.then((response) => {
				const print = response.ok && response.headers.get('etag');
				if (print) prints.set(file, print);
			})
			.catch(() => undefined)
			.finally(() => asking.delete(file));
		asking.set(file, asked);
	}
	return asked;
};

const sizeIn = (file: string) => file.match(/\/(\d+x\d+)\//)?.[1];

/** The photos of a project (its covers with them), and the thumbnails of its films */
const filesOf = ({ content }: ISbStoryData<StoryblokProject>) => {
	const informations = content.informations?.[0];
	const photos = [informations?.cover?.filename, informations?.coverMobile?.filename];
	const thumbnails: (string | null | undefined)[] = [];
	for (const block of content.body ?? []) {
		if (block.component !== 'ProjectLayout') continue;
		for (const item of block.items ?? [])
			if (item.component === 'ProjectItemPicture') photos.push(item.picture?.filename);
			else thumbnails.push(item.thumbnail?.filename);
	}
	const given = (files: (string | null | undefined)[]) => files.filter((file): file is string => !!file);
	return { photos: given(photos), thumbnails: given(thumbnails) };
};

/** Asks for what `twinsOf` needs to know of these projects (only the files of the same size can be the same) */
export const readTwins = async (projects: ISbStoryData<StoryblokProject>[]) => {
	const files = projects.flatMap((project) => {
		const { photos, thumbnails } = filesOf(project);
		return thumbnails.flatMap((thumbnail) => {
			const alike = photos.filter((photo) => photo !== thumbnail && sizeIn(photo) === sizeIn(thumbnail));
			return alike.length ? [thumbnail, ...alike] : [];
		});
	});
	await Promise.all([...new Set(files)].map(ask));
};

/** The thumbnails of a project's films that are one of its photos over again (once `readTwins` has asked) */
export const twinsOf = (project: ISbStoryData<StoryblokProject>) => {
	const { photos, thumbnails } = filesOf(project);
	const known = new Set(photos.map((photo) => prints.get(photo)).filter((print) => !!print));
	return new Set(thumbnails.filter((file) => !photos.includes(file) && known.has(prints.get(file))));
};
