import { float, floor, texture, vec2 } from 'three/tsl';
import type { Texture } from 'three/webgpu';

import type { Renderer } from '../Renderer';
import type { Float, Vec2 } from '../shared';
import { gardenImage, loadAtlas, sendAtlas, standIn } from '../textures';

/**
 * A transparent placeholder until an atlas is there, its own for each : three tells the textures of a shader apart by
 * what they hold as it is made, so two on the same placeholder stayed one (the leaves' relief read off their colours)
 */
const empty = () => standIn(0, 0, 0, 0);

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

/**
 * Loads the atlases, for each garden made ; each shows as soon as it is there. `fine` (a dense screen) : those of the
 * lawn at 2K, a flower a hundred and seventy pixels wide there out of a cell of four hundred ; all the rest at 1K
 */
export function loadAtlases(renderer: Renderer, fine: boolean) {
	disposeAtlases();
	const into = async (node: (typeof atlases)[keyof typeof atlases], name: string, colour = true) => {
		try {
			const map = await loadAtlas(gardenImage(name), colour);
			loaded.push(map);
			await sendAtlas(renderer, map);
			node.value = map;
		} catch (error) {
			console.warn(`[Garden] ${name} could not be loaded`, error);
		}
	};
	const lawn = fine ? '-2k' : '-1k';
	return Promise.all([
		into(atlases.litter, `litter${lawn}`),
		into(atlases.litterDetail, 'litter-detail-1k', false),
		into(atlases.meadow, `meadow${lawn}`),
		into(atlases.meadowRelief, 'meadow-relief-1k', false),
		into(atlases.foliage, 'foliage-1k'),
		into(atlases.foliageDetail, 'foliage-detail-1k', false),
		into(atlases.insects, 'insects-1k')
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
