import { MathUtils, Vector2 } from 'three/webgpu';

import { ease } from '#utils/math.ts';

import { EXTRA, PATH, PRINT } from './config';
import { NOTE_LIFT, NOTE_LINE, noteTitle, tagWidth } from './world/noteTexture';

/** What the garden shows of a project */
export type GardenItem = {
	id: string;
	/** Its project's slug (the seed of its page's layout) and address */
	slug?: string;
	href: string;
	title: string;
	number: string;
	date: string;
	service: string;
	/** Its service's page (the tag under its name leads there) */
	serviceHref?: string;
	/** The cover (a URL the browser can load with CORS), its size */
	image: string;
	width: number;
	height: number;
	/** Its other pictures, smaller prints around its own */
	extras?: GardenPicture[];
	/** Where it lies, on a path that is not evenly spaced (the links' page) : on a wide screen, on a portrait one */
	at?: { wide: Spot; narrow: Spot };
	/** A product, cut out of its picture : photographed on a studio paper for its print */
	product?: boolean;
	/** What it is, on a coloured tag over its label's upper edge, instead of its number */
	line?: string;
	/** Which part of its picture its print shows, too tall for it (0 its foot, 1 its top ; its middle if not said) */
	crop?: number;
};

/** Its middle across and along the path (units), its scale, the side its label lies on */
export type Spot = { x: number; z: number; scale: number; side: 1 | -1 };

export type GardenPicture = { image: string; width: number; height: number };

/** A seeded random of an integer, in [0, 1) */
export const random = (seed: number) => {
	const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
	return x - Math.floor(x);
};

export type Placement = {
	/** The print's centre on the ground (x, z), its turn (radians) and size */
	print: Vector2;
	yaw: number;
	size: Vector2;
	photo: Vector2;
	/**
	 * Its name, a paper band : its centre, turn and size (by the name's length) ; on which side of the print it lies
	 * (1 right, -1 left)
	 */
	note: Vector2;
	noteYaw: number;
	noteSize: Vector2;
	/** Its name's lines on the band */
	noteLines: string[];
	side: number;
	/** Its service, a darker tag laid over the band's lower edge : its centre, turn and size */
	tag: Vector2;
	tagYaw: number;
	tagSize: Vector2;
	/** Its line, a coloured tag over the band's upper edge, at its left end : its centre, turn and size */
	line: Vector2;
	lineYaw: number;
	lineSize: Vector2;
};

/** How far across a portrait screen a product's label goes (units, from its middle) */
const PRODUCT_EDGE = 0.83;

/** The turn of a print's service tag from its label, clockwise (rad) : as on a project's page */
const TAG_TURN = (3 * Math.PI) / 180;
/** How far the tag's right edge is from the band's, a share of its width (the project label's `right: 12%`) */
const TAG_RIGHT = 0.12;
/** How far its centre is under the band's lower edge, a share of its height (seen on the band, about the label's 72 % off it) */
const TAG_BELOW = 0.45;
/**
 * On a label with a line (the links' page) : its line's tag, how far in from the band's left edge and its centre over
 * the upper one ; the service tag's centre under the lower one (both a share of their height : each about 72 % off
 * the band, a corner stuck on it, as on a project's label)
 */
const LINE_TAG = { left: 0.05, above: 0.69, below: 0.61 };

/** A print's photo (units) : a project's, upright or lying ; a product's square, but for the ones far from it */
export const photoOf = ({ width, height, product }: Pick<GardenItem, 'width' | 'height' | 'product'>) => {
	const aspect = width / height;
	const square = product && aspect > 0.6 && aspect < 1.9;
	return new Vector2(...(square ? PRINT.photoSquare : aspect > 1.05 ? PRINT.photoLandscape : PRINT.photoPortrait));
};

/**
 * Where each print lies along the path, and its note beside it. `portrait` moves the note under the print's corner
 * (the screen is too narrow for both side by side) ; `tagScale` : how much larger its service's tag is (a small screen) ;
 * `origin` : where on the lawn the path starts
 */
export function placeItem(
	item: GardenItem,
	index: number,
	portrait: number,
	tagScale = 1,
	origin = new Vector2()
): Placement {
	const spot = item.at?.[portrait ? 'narrow' : 'wide'];
	const photo = photoOf(item);
	const size = new Vector2(photo.x + PRINT.border * 2, photo.y + PRINT.border + PRINT.chin);
	if (spot) {
		photo.multiplyScalar(spot.scale);
		size.multiplyScalar(spot.scale);
	}
	const side = spot?.side ?? (index % 2 === 0 ? 1 : -1);

	const wide = new Vector2(Math.sin(index * 2.13 + 0.6) * PATH.meander * 0.55 - side * 0.32, index * PATH.spacing);
	const narrow = new Vector2(Math.sin(index * 2.13 + 0.6) * 0.06 - side * 0.04, index * PATH.spacing);
	const print = (spot ? new Vector2(spot.x, spot.z) : wide.lerp(narrow, portrait)).add(origin);

	// (the tag and the band as wide as their words, as drawn — guessed from their length until their font is there —
	// the band never narrower than the tag laid over it)
	const tagHeight = PRINT.tag * tagScale;
	const tagSize = new Vector2(
		tagWidth(item.service, tagHeight) ??
			MathUtils.clamp(0.065 + item.service.length * 0.0174, 0.14, 0.4) * tagScale,
		tagHeight
	);
	const lineSize = new Vector2(
		item.line ? (tagWidth(item.line, tagHeight, 'line') ?? (0.04 + item.line.length * 0.0174) * tagScale) : 0,
		tagHeight
	);
	// (a name too long for the widest band takes two lines, the band growing a line taller)
	const widest = (portrait ? 0.9 : 1.05) + PRINT.note.extra;
	const title = noteTitle(item.title, widest);
	const named = title?.width ?? 0.24 + item.title.length * 0.058 + PRINT.note.extra;
	const noteSize = new Vector2(
		MathUtils.clamp(Math.max(named, tagSize.x + 0.16, lineSize.x + 0.1, 0.42), 0.42, widest),
		PRINT.note.height + ((title?.lines.length ?? 1) - 1) * NOTE_LINE - (item.line ? NOTE_LIFT : 0)
	);
	const sideOffset = new Vector2(
		side * (size.x / 2 + noteSize.x / 2 + 0.14),
		-0.16 + (random(index + 7) - 0.5) * 0.2
	);
	const underOffset = new Vector2(side * (size.x * 0.2), size.y / 2 + noteSize.y * 0.2);
	const offset = sideOffset.lerp(underOffset, portrait);
	// (a product's close by it, level with its foot : they follow one another tightly)
	if (item.product && !portrait) offset.set(side * (size.x / 2 + noteSize.x / 2 + 0.05), size.y * 0.2);
	const note = print.clone().add(offset);
	// (never past the screen's edge)
	if (item.product && portrait) {
		const reach = PRODUCT_EDGE - noteSize.x / 2;
		note.x = origin.x + MathUtils.clamp(note.x - origin.x, -reach, reach);
	}
	const noteYaw = (random(index + 3) - 0.5) * 0.14 + side * 0.03;
	// (the tag : under the band's lower edge, toward its right end whatever its side — as on a project's label or the
	// 404's — turned a little the other way)
	// (where they are on the band, along its own axes : turned with it)
	const onBand = (x: number, y: number) =>
		new Vector2(x * Math.cos(noteYaw) + y * Math.sin(noteYaw), y * Math.cos(noteYaw) - x * Math.sin(noteYaw)).add(
			note
		);
	const tagAt = [
		noteSize.x * (0.5 - TAG_RIGHT) - tagSize.x / 2,
		noteSize.y / 2 + tagSize.y * (item.line ? LINE_TAG.below : TAG_BELOW)
	] as const;
	const tag = item.line ? onBand(...tagAt) : note.clone().add(new Vector2(...tagAt));
	const line = onBand(
		noteSize.x * (LINE_TAG.left - 0.5) + lineSize.x / 2,
		-noteSize.y / 2 - lineSize.y * LINE_TAG.above
	);

	return {
		print,
		yaw: (random(index) - 0.5) * (item.product ? 0.3 : 0.2),
		size,
		photo,
		note,
		noteYaw,
		noteSize,
		noteLines: title?.lines ?? [item.title],
		side,
		tag,
		// (two tags on one label, each turned its own way, read as lying in other planes than its : both along it)
		tagYaw: item.line ? noteYaw : noteYaw - TAG_TURN,
		tagSize,
		line,
		lineYaw: noteYaw,
		lineSize
	};
}

export type ExtraPlacement = {
	/** Its centre on the ground (x, z) ; aside, clear of its print once it rises ; its turn, its sheet and photo (units) */
	ground: Vector2;
	cleared: Vector2;
	yaw: number;
	size: Vector2;
	photo: Vector2;
	/** Its frame : left/right and top, bottom (units) */
	border: Vector2;
	chin: number;
	/** Lying on the print's edge, or slid under it */
	over: boolean;
};

/**
 * Where the other pictures of a project lie : around its print, on the side away from its note (and away from the
 * note under it on a portrait screen), some slid under the print's edge, some lying over it ; an instant film, a
 * square one or a bare lab print, each its size and turn
 */
export function placeExtras(item: GardenItem, index: number, placement: Placement, portrait: number) {
	const extras = item.extras ?? [];
	const { print, size, side, yaw } = placement;
	const half = new Vector2(size.x / 2, size.y / 2);
	const anchors = portrait ? EXTRA.portraitAnchors : EXTRA.anchors;
	const cos = Math.cos(yaw);
	const sin = Math.sin(yaw);
	/** Where the ones already laid lie, and how they are turned */
	const laid: { at: Vector2; turn: number }[] = [];

	return extras.slice(0, anchors.length).map((picture, k): ExtraPlacement => {
		const seed = index * 7.3 + k * 3.1;
		const landscape = picture.width > picture.height * 1.05;
		const format = EXTRA.formats[Math.floor(random(seed + 1) * EXTRA.formats.length)];
		const scale = MathUtils.lerp(EXTRA.scale[0], EXTRA.scale[1], random(seed + 2));
		const [pw, ph] = format.photo;
		const photo = new Vector2(...(landscape ? [Math.max(pw, ph), Math.min(pw, ph)] : [pw, ph])).multiplyScalar(
			scale
		);
		const border = new Vector2(format.border, format.border).multiplyScalar(scale);
		const chin = format.chin * scale;
		const sheet = new Vector2(photo.x + border.x * 2, photo.y + border.y + chin);

		// Its anchor around the print (in the print's frame, its note's side mirrored away), a little jittered
		const [ax, az, over] = anchors[k];
		const reach = EXTRA.reach[over ? 0 : 1];
		const local = new Vector2(
			side * (ax * half.x + Math.sign(ax) * sheet.x * reach * Math.abs(ax) + (random(seed + 3) - 0.5) * 0.1),
			az * half.y + Math.sign(az) * sheet.y * reach * Math.abs(az) + (random(seed + 4) - 0.5) * 0.1
		);
		// Aside : pushed out along the way it already leans, until clear of the print (as it looks lifted, bigger)
		const grown = half.clone().multiplyScalar(1 + EXTRA.liftGrowth);
		const reachOut = Math.max(sheet.x, sheet.y) / 2 + EXTRA.clearance;
		const alongX = Math.abs(local.x) / grown.x >= Math.abs(local.y) / grown.y;
		const out = local.clone();
		if (alongX) out.x = Math.sign(local.x || 1) * Math.max(Math.abs(local.x), grown.x + reachOut);
		else out.y = Math.sign(local.y || 1) * Math.max(Math.abs(local.y), grown.y + reachOut);
		// (the print turns about y : its x axis on the ground is (cos, -sin), its z axis (sin, cos))
		const toGround = (v: Vector2) => new Vector2(print.x + v.x * cos + v.y * sin, print.y - v.x * sin + v.y * cos);
		const ground = toGround(local);
		// Its turn : never the same as a neighbour's (two side by side turned alike read as one sheet) ; drawn again
		// until it differs enough from the ones lying near it
		const alike = (turn: number) =>
			laid.some((other) => other.at.distanceTo(local) < EXTRA.near && Math.abs(other.turn - turn) < EXTRA.apart);
		let turn = (random(seed + 5) - 0.5) * EXTRA.turn;
		for (let attempt = 1; attempt <= 8 && alike(turn); attempt++)
			turn = (random(seed + 5 + attempt * 1.7) - 0.5) * EXTRA.turn * 1.2;
		laid.push({ at: local.clone(), turn });
		return {
			ground,
			cleared: toGround(out),
			yaw: yaw + turn,
			size: sheet,
			photo,
			border,
			chin,
			over: Boolean(over)
		};
	});
}

/**
 * Index along the path for a scroll progress in [0, count - 1] : each print lingers a little in front of the camera
 */
export function dwell(progress: number) {
	const index = Math.floor(progress);
	const local = progress - index;
	const eased = ease(local);
	return index + MathUtils.lerp(local, eased, 0.3);
}
