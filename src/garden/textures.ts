import {
	DataTexture,
	ImageBitmapLoader,
	LinearFilter,
	LinearMipmapLinearFilter,
	NoColorSpace,
	RepeatWrapping,
	SRGBColorSpace,
	Texture
} from 'three/webgpu';

import type { Renderer } from './Renderer';

/**
 * The images the garden and the pond both draw with (the noise, the canopy, the frost) : each
 * loaded and decoded once, the same texture for both (each renderer keeps its own copy of it on the GPU)
 */
const cache = new Map<string, Promise<Texture>>();

/**
 * The images baked by `scripts/garden`, by name (`noise`, `litter-2k`…) : bundled, their names hashed, so a browser keeps
 * them for a year (left in `public`, each was asked for again at every visit)
 */
const baked = import.meta.glob<string>(
	// (the 4K ones are what `scripts/garden/sizes.mjs` makes the others of : never sent)
	['../assets/garden/*.webp', '!../assets/garden/{foliage,litter,meadow}.webp'],
	{ query: '?url', import: 'default', eager: true }
);
export const gardenImage = (name: string) => {
	const url = baked[`../assets/garden/${name}.webp`];
	if (!url) throw new Error(`[Garden] no baked image ${name}`);
	return url;
};

/** A tiling map of values (noise, canopy, frost), mipmapped, `anisotropy` its sharpness seen aslant */
export const loadTiled = (url: string, anisotropy = 1) => {
	const key = `${url}|tiled|${anisotropy}`;
	let made = cache.get(key);
	if (!made) {
		// (decoded off the main thread : an `<img>` is only decoded as it is sent to the GPU, the page held meanwhile)
		const loader = new ImageBitmapLoader();
		loader.setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
		made = loader.loadAsync(url).then((bitmap) => {
			const map = new Texture(bitmap as unknown as HTMLImageElement);
			map.flipY = false;
			map.needsUpdate = true;
			map.wrapS = map.wrapT = RepeatWrapping;
			map.colorSpace = NoColorSpace;
			map.minFilter = LinearMipmapLinearFilter;
			map.generateMipmaps = true;
			map.anisotropy = anisotropy;
			return map;
		});
		made.catch(() => cache.delete(key));
		cache.set(key, made);
	}
	return made;
};

/**
 * One texel (0..255) standing in for a picture until it is there. Filtered as they are : three writes another shader for
 * a texture that isn't, all of them were made twice, the second time in plain sight, the page held as they compiled
 */
export const standIn = (...texel: [number, number, number, number]) => {
	const map = new DataTexture(new Uint8Array(texel), 1, 1);
	map.minFilter = map.magFilter = LinearFilter;
	map.needsUpdate = true;
	return map;
};

/**
 * A painted atlas (`colour` : its colours, else values), decoded off the main thread, mipmapped. Once on the GPU its
 * picture is let go of (both kept, five of them took a phone two hundred megabytes) : so it is its asker's alone, never
 * shared with another renderer
 */
export const loadAtlas = async (url: string, colour = true) => {
	const loader = new ImageBitmapLoader();
	loader.setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none' });
	const bitmap = (await loader.loadAsync(url)) as ImageBitmap;
	const map = new Texture(bitmap as unknown as HTMLImageElement);
	map.flipY = false;
	map.colorSpace = colour ? SRGBColorSpace : NoColorSpace;
	map.generateMipmaps = true;
	map.minFilter = LinearMipmapLinearFilter;
	map.anisotropy = 8;
	map.needsUpdate = true;
	map.onUpdate = () => bitmap.close();
	return map;
};

/** Sent one after the other, a frame each : seven at once, on a first visit, held the page for a second */
let sending: Promise<unknown> = Promise.resolve();
export const sendAtlas = (renderer: Renderer, map: Texture) =>
	(sending = sending.then(async () => {
		await new Promise((resolve) => setTimeout(resolve, 16));
		try {
			renderer.initTexture(map);
		} catch {
			// (its GPU lost meanwhile : nothing to send it to)
		}
	}));
