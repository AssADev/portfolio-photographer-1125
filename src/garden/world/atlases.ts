import { floor, float, texture, vec2 } from 'three/tsl';
import {
	DataTexture,
	Texture
} from 'three/webgpu';

import { isHandheld } from '../../utils/device';
import type { Float, Vec2 } from '../shared';
import { loadAtlas } from '../textures';

/**
 * A transparent placeholder until an atlas is there, its own for each : three tells the textures of a shader apart by
 * what they hold as it is made, so two on the same placeholder stayed one (the leaves' relief read off their colours)
 */
const empty = () => {
	const map = new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
	map.needsUpdate = true;
	return map;
};

/**
 * The painted sheets of the garden, grids of cells baked by `scripts/garden` :
 * - foliage (4 × 4) : what the air carries (petals, leaves, a samara), with its detail (R relief, G thinness, B gloss) ;
 * - litter (5 × 5) : the leaves on the lawn, season by season, with its detail ;
 * - meadow (5 × 5) : the lawn's flowers, seen from above, with their relief (R, G the way they face, B how open) ;
 * - insects (4 × 4) : the wings and the bodies of what flies, the ladybirds.
 */
export const MEADOW_GRID = 5;
export const LITTER_GRID = 5;
export const atlases = {
	foliage: texture(empty()),
	foliageDetail: texture(empty()),
	litter: texture(empty()),
	litterDetail: texture(empty()),
	meadow: texture(empty()),
	meadowRelief: texture(empty()),
	insects: texture(empty())
};

const loaded: Texture[] = [];

const load = async (url: string, colour: boolean, halved: boolean) => {
	const map = await loadAtlas(url, colour, halved);
	loaded.push(map);
	return map;
};

/** Loads the atlases, for each garden made (`sharp` : at 4K, else 2K, half that on a phone : a leaf spans a hundred pixels there) ; each shows as soon as it is there */
export function loadAtlases(sharp: boolean) {
	disposeAtlases();
	const size = sharp ? '' : '-2k';
	const into = (node: (typeof atlases)[keyof typeof atlases], url: string, colour = true) =>
		load(url, colour, isHandheld())
			.then((map) => void (node.value = map))
			.catch((error) => console.warn(`[Garden] ${url} could not be loaded`, error));
	return Promise.all([
		into(atlases.foliage, `/assets/garden/foliage${size}.webp`),
		into(atlases.foliageDetail, '/assets/garden/foliage-detail.webp', false),
		into(atlases.litter, `/assets/garden/litter${size}.webp`),
		into(atlases.litterDetail, '/assets/garden/litter-detail.webp', false),
		into(atlases.meadow, `/assets/garden/meadow${size}.webp`),
		into(atlases.meadowRelief, '/assets/garden/meadow-relief.webp', false),
		into(atlases.insects, '/assets/garden/insects.webp')
	]);
}

export function disposeAtlases() {
	loaded.forEach((map) => map.dispose());
	loaded.length = 0;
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
