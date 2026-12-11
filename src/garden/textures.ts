import { ImageBitmapLoader, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, SRGBColorSpace, Texture, TextureLoader } from 'three/webgpu';

/**
 * The images the garden and the pond both draw with (the noise, the canopy, the frost, the painted atlases) : each
 * loaded and decoded once, the same texture for both (each renderer keeps its own copy of it on the GPU)
 */
const cache = new Map<string, Promise<Texture>>();

/** A tiling map of values (noise, canopy, frost), mipmapped, `anisotropy` its sharpness seen aslant */
export const loadTiled = (url: string, anisotropy = 1) => {
	const key = `${url}|tiled|${anisotropy}`;
	let made = cache.get(key);
	if (!made) {
		made = new TextureLoader().loadAsync(url).then((map) => {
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

/** A painted atlas (`colour` : its colours, else values), decoded off the main thread, mipmapped */
export const loadAtlas = (url: string, colour = true) => {
	const key = `${url}|atlas|${colour}`;
	let made = cache.get(key);
	if (!made) {
		const loader = new ImageBitmapLoader();
		loader.setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none' });
		made = loader.loadAsync(url).then((bitmap) => {
			const map = new Texture(bitmap as unknown as HTMLImageElement);
			map.flipY = false;
			map.colorSpace = colour ? SRGBColorSpace : NoColorSpace;
			map.generateMipmaps = true;
			map.minFilter = LinearMipmapLinearFilter;
			map.anisotropy = 8;
			map.needsUpdate = true;
			return map;
		});
		made.catch(() => cache.delete(key));
		cache.set(key, made);
	}
	return made;
};
