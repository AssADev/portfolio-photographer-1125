import { floor, float, texture, vec2 } from 'three/tsl';
import {
	DataTexture,
	ImageBitmapLoader,
	LinearMipmapLinearFilter,
	NoColorSpace,
	SRGBColorSpace,
	Texture
} from 'three/webgpu';

import type { Float, Vec2 } from '../shared';

/** A transparent placeholder until an atlas is there */
const EMPTY = new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
EMPTY.needsUpdate = true;

/**
 * The painted sheets of the garden, grids of cells baked by `scripts/garden` :
 * - foliage (4 × 4) : what the air carries (petals, leaves, a samara), with its detail (R relief, G thinness, B gloss) ;
 * - litter (5 × 5) : the leaves on the lawn, season by season, with its detail ;
 * - meadow (5 × 5) : the lawn's flowers, seen from above ;
 * - insects (4 × 4) : the wings and the bodies of what flies, the ladybirds.
 */
export const MEADOW_GRID = 5;
export const LITTER_GRID = 5;
export const atlases = {
	foliage: texture(EMPTY),
	foliageDetail: texture(EMPTY),
	litter: texture(EMPTY),
	litterDetail: texture(EMPTY),
	meadow: texture(EMPTY),
	insects: texture(EMPTY)
};

const loaded: Texture[] = [];
let loading: Promise<void> | null = null;

const load = async (url: string, colour: boolean) => {
	const loader = new ImageBitmapLoader();
	loader.setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none' });
	const bitmap = await loader.loadAsync(url);
	const map = new Texture(bitmap as unknown as HTMLImageElement);
	map.flipY = false;
	map.colorSpace = colour ? SRGBColorSpace : NoColorSpace;
	map.generateMipmaps = true;
	map.minFilter = LinearMipmapLinearFilter;
	map.anisotropy = 8;
	map.needsUpdate = true;
	loaded.push(map);
	return map;
};

/** Loads the atlases, once (`sharp` : at 4K, else 2K) ; each shows as soon as it is there */
export function loadAtlases(sharp: boolean) {
	const size = sharp ? '' : '-2k';
	const into = (node: (typeof atlases)[keyof typeof atlases], url: string, colour = true) =>
		load(url, colour)
			.then((map) => void (node.value = map))
			.catch((error) => console.warn(`[Garden] ${url} could not be loaded`, error));
	loading ??= Promise.all([
		into(atlases.foliage, `/assets/garden/foliage${size}.webp`),
		into(atlases.foliageDetail, '/assets/garden/foliage-detail.webp', false),
		into(atlases.litter, `/assets/garden/litter${size}.webp`),
		into(atlases.litterDetail, '/assets/garden/litter-detail.webp', false),
		into(atlases.meadow, `/assets/garden/meadow${size}.webp`),
		into(atlases.insects, '/assets/garden/insects.webp')
	]).then(() => undefined);
	return loading;
}

export function disposeAtlases() {
	loaded.forEach((map) => map.dispose());
	loaded.length = 0;
	loading = null;
}

/** The uv in an atlas of a point of a cell (`inCell` 0..1, its top up ; `cell` from 0, rows of `grid` from the top) */
export const cellUV = (cell: Float, inCell: Vec2, grid = 4) => {
	const row = floor(cell.add(0.01).div(grid));
	const column = cell.sub(row.mul(grid));
	return vec2(column.add(inCell.x).div(grid), float(1).sub(row.add(1).div(grid)).add(inCell.y.div(grid))) as Vec2;
};

/** Inside its cell, a hair in from its edges (no bleeding from the next one) */
export const insideCell = (inCell: Vec2) =>
	inCell.x
		.greaterThan(0.004)
		.and(inCell.x.lessThan(0.996))
		.and(inCell.y.greaterThan(0.004))
		.and(inCell.y.lessThan(0.996));
