import {
	ImageBitmapLoader,
	LinearMipmapLinearFilter,
	NoColorSpace,
	RepeatWrapping,
	SRGBColorSpace,
	Texture
} from 'three/webgpu';

/**
 * The images the garden and the pond both draw with (the noise, the canopy, the frost) : each
 * loaded and decoded once, the same texture for both (each renderer keeps its own copy of it on the GPU)
 */
const cache = new Map<string, Promise<Texture>>();

/**
 * The images baked by `scripts/garden`, by name (`noise`, `litter-2k`…) : bundled, their names hashed, so a browser keeps
 * them for a year (left in `public`, each was asked for again at every visit)
 */
const baked = import.meta.glob<string>('../assets/garden/*.webp', { query: '?url', import: 'default', eager: true });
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
 * A painted atlas (`colour` : its colours, else values), decoded off the main thread, mipmapped ; `halved` : half as
 * wide, for a screen that never shows it finer. Once on the GPU its picture is let go of (both kept, five of them took
 * a phone two hundred megabytes) : so it is its asker's alone, never shared with another renderer
 */
export const loadAtlas = async (url: string, colour = true, halved = false) => {
	const loader = new ImageBitmapLoader();
	loader.setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none' });
	let bitmap = (await loader.loadAsync(url)) as ImageBitmap;
	if (halved) {
		const full = bitmap;
		bitmap = await createImageBitmap(full, {
			resizeWidth: Math.round(full.width / 2),
			resizeHeight: Math.round(full.height / 2),
			resizeQuality: 'high',
			premultiplyAlpha: 'none'
		});
		full.close();
	}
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
