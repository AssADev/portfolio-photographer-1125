import {
	Euler,
	Group,
	LinearMipmapLinearFilter,
	MathUtils,
	Matrix4,
	Mesh,
	type PerspectiveCamera,
	PlaneGeometry,
	Quaternion,
	SRGBColorSpace,
	Texture,
	Vector2,
	Vector3,
	Vector4
} from 'three/webgpu';

import { ease } from '#utils/math.ts';
import { type Spring, spring } from '#utils/spring.ts';
import { resized } from '#utils/storyblokImage.ts';

import { PATH, PRINT, frameOf } from '../config';
import { drawnBySoftware } from '../gpu';
import {
	type ExtraPlacement,
	type GardenItem,
	type GardenPicture,
	type Placement,
	placeExtras,
	placeItem,
	random
} from '../layout';
import { nearestOf } from '../path';
import { MAX_RECTS, u } from '../shared';
import { standIn } from '../textures';
import { drawNote, drawTag, loadNoteFonts } from './noteTexture';
import { type Paper, createPaper, discard, disposePapers, photoCrop, wear } from './paperMaterial';
import { printLook } from './printLook';
import { drawProduct } from './productPhoto';

const geometry = new PlaneGeometry(1, 1, 18, 28);

const _quaternion = new Quaternion();
const _tilt = new Quaternion();
const _euler = new Euler();
const _lying = new Quaternion();
const _held = new Quaternion();
const _turn = new Quaternion();
const _toCamera = new Vector3();
const _corner = new Vector3();
const _slid = new Vector2();
const _away = new Vector2();
const _shadowAt = new Vector2();
const _toSheet = new Vector3();
const _tagReach = new Vector2();
const _right = new Vector3();
const _upward = new Vector3();
const _yawAxis = new Vector3(0, 1, 0);
const _xAxis = new Vector3(1, 0, 0);
const _pinned = new Vector3();
const _pinnedTurn = new Quaternion();
const _undo = new Quaternion();
const _lean = new Quaternion();
const _fromEye = new Vector3();
const _lower = new Vector3();
const _facing = new Vector3();
const _toPrint = new Vector3();
/** Where a note lies laid out, not slid nor leant : what its tag is pinned to */
const _noteAtRest = new Mesh();
const _toScreen = new Matrix4();
const _flier = new Vector3();
const _flierEye = new Vector3();
/** How far round a note an insect counts as over it (units) : its wings, and the time its words take to change hands */
const FLOWN_MARGIN = 0.32;

/** A dark placeholder until the photo arrives */
const placeholder = standIn(40, 34, 30, 255);
placeholder.colorSpace = SRGBColorSpace;

/** Photos load at the size shown, never larger (a whole-screen file would cost twenty times the memory), in steps so like screens share files */
const WIDTH_STEP = 160;
const WIDTH_MIN = 320;
const WIDTH_MAX = 1920;
/** A little more than what shows : the print is still sharp as it springs up */
const WIDTH_MARGIN = 1.5;
/** The pictures on the lawn are farther than the print held up : this share of its detail */
const EXTRA_DETAIL = 0.8;
/**
 * Loaded for the prints this near along the path, let go of past `KEEP` (their files still on their way, given up : flung
 * past, they held up those of the prints reached). Farther ahead the quicker it goes, by `LEAD` (s of its way), up to `FAR`
 */
const LOAD = 3.6;
const KEEP = 5.2;
const LEAD = 0.5;
const FAR = 5;
const ANISOTROPY = 4;
/** A print serves again while the screen shows it at most this much larger than its photos were loaded for */
const DETAIL_KEPT = 1.2;

/** A Storyblok image at the width shown : its service resizes it (…/m/WIDTHx0/…) */
const sized = (url: string, natural: Vector2, frame: Vector2, detail: number) => {
	// (it covers its frame : wider than it when its own shape is)
	const across = Math.max(frame.x, (frame.y * natural.x) / natural.y);
	const wanted = Math.ceil((across * detail * WIDTH_MARGIN) / WIDTH_STEP) * WIDTH_STEP;
	const width = Math.min(MathUtils.clamp(wanted, WIDTH_MIN, WIDTH_MAX), Math.max(natural.x, WIDTH_MIN));
	return resized(url, width);
};
const _natural = new Vector2();

/** A photo, right way up for the GPU, and the file it came in (some hundred kB : what flies from its print, at once) */
const loadPhoto = async (url: string, signal: AbortSignal) => {
	const answer = await fetch(url, { signal });
	if (!answer.ok) throw new Error(`${answer.status} ${url}`);
	const file = await answer.blob();
	return { file, bitmap: await createImageBitmap(file, { imageOrientation: 'flipY', premultiplyAlpha: 'none' }) };
};

/** The four corners of a sheet on screen (CSS px : clockwise from top left), for the links above it */
export type ScreenQuad = {
	index: number;
	/** Which of its print's other pictures (an `extra`) */
	extra?: number;
	/**
	 * `line` : a label's coloured tag, over its upper edge (its words only : it leads nowhere) ; `lawn` : the whole first
	 * screen, as it lies on the lawn (what the links' page writes there follows it)
	 */
	kind: 'print' | 'note' | 'tag' | 'line' | 'extra' | 'lawn';
	points: [number, number][];
	depth: number;
	/** A print's photo, its four corners as the curled sheet holds them (where a picture flying to it lands) */
	photo?: [number, number][];
	/** A note's words, drawn by the page over it (sharp), as much as they are (0..1) : left out of its sheet as much */
	ink?: {
		amount: number;
		width: number;
		height: number;
		/** A note's name, on its lines */
		lines?: string[];
		/** Its sheet's own corners, where the quad reaches further out (a tag's, to be pointed at) */
		points?: [number, number][];
	};
};

const ARRIVAL = 4.2;
/** Over the lawn ; before it where the processor draws : the grass they hide is then never coloured */
const sheetOrder = () => (drawnBySoftware() ? 0.5 : 2);
/** Back from a project : how much quicker its print's note and pictures come out, and the prints around come in */
const RETURN_PACE = { taken: 2, around: 1.35 };
/** Back from a project : where its print's arrival takes up (its note and its pictures still under it) */
const RETURN_FROM = 0.4;
/** ... and how long the fireflies' light takes to come over it (s) */
const GLOW_BACK = 1.8;
export const DEPARTURE = 1.15;
/** How long a photo late takes to come out of its paper (s) ; the path flung along (prints a second), it hurries */
const DEVELOP = { calm: 2.2, hurried: 0.6, from: 1.5 };
/** Where the lamp hangs by night, from the middle of the print in front (units) */
export const LAMP = { x: 0.3, z: 0.55 };

/** How far a stage still is (1 away, 0 laid down), easing out slowly */
const away = (progress: number, from: number, to: number) => {
	const t = MathUtils.clamp((progress - from) / (to - from), 0, 1);
	// (a soft start, never a jump ; slower and slower into place)
	return (1 - t) ** 3 * (1 + 3 * t);
};

const STAGES = {
	print: [0, 0.46],
	// (from its impact on : the lawn bursts from under it then, its note and its pictures with it)
	under: [0.36, 0.92],
	over: [0.4, 0.95],
	note: [0.38, 0.9],
	noteTaken: [0.74, 0.98]
} as const;

/**
 * A note's way out from under its print, in one motion : it slides out past its place, as far as `past` of its height
 * (all of it clear of the print there), and eases back onto it, laid over the print's lower edge ; it rises over the
 * print while it is clear, from `rise` of that far on. Never through the photo : risen where it lay over it, it popped
 * over it ; in two moves, it stopped between them
 */
const NOTE_OUT = { past: 0.8, rise: 0.7 } as const;

/**
 * Along its way (0 under the print, 1 in place) : how far it is, as a share of the way from the print to its place,
 * going `beyond` past it at most, on one smooth curve ; and when it is past `beyond × rise` the first time, furthest, and the last
 */
const noteWay = (beyond: number) => {
	// (a quadratic curve from 0 to 1 through `control` : at its furthest 1 + beyond)
	const most = 1 + beyond;
	const control = most + Math.sqrt(most * most - most);
	const peak = control / (2 * control - 1);
	const at = (u: number) => 2 * u * (1 - u) * control + u * u;
	// (the first time it is that far, and the last : the curve's two roots there)
	const target = 1 + beyond * NOTE_OUT.rise;
	const a = 1 - 2 * control;
	const root = Math.sqrt(Math.max(0, 4 * control * control + 4 * a * target));
	const rising = MathUtils.clamp((-2 * control + root) / (2 * a), 0, peak);
	const falling = MathUtils.clamp((-2 * control - root) / (2 * a), peak, 1);
	return { at, rising, peak, falling };
};

/** How far from a print the path may go and it stays held up in front (a share of the way to the next) */
const FOCUS_HELD = 0.12;

const sliding = (progress: number, from: number, to: number) => {
	const t = MathUtils.clamp((progress - from) / (to - from), 0, 1);
	return 1 - t * t * t * (t * (t * 6 - 15) + 10);
};

export const SURROUNDINGS_START = Math.min(STAGES.under[0], STAGES.note[0]) * ARRIVAL;

/**
 * In sRGB, with mips, already the right way up. Once on the GPU, its picture is let go of (as `loadAtlas` does : those
 * along the path, kept decoded too, took a phone a hundred and fifty megabytes)
 */
const photoTexture = (bitmap: ImageBitmap | HTMLCanvasElement, anisotropy: number) => {
	const texture = new Texture(bitmap as unknown as HTMLImageElement);
	texture.colorSpace = SRGBColorSpace;
	texture.flipY = false;
	texture.generateMipmaps = true;
	texture.minFilter = LinearMipmapLinearFilter;
	texture.anisotropy = anisotropy;
	texture.needsUpdate = true;
	// (a picture closed has no size left)
	texture.userData.pixels = bitmap.width * bitmap.height;
	texture.onUpdate = () => (bitmap as Partial<ImageBitmap>).close?.();
	return texture;
};

const release = (texture: Texture | null) => {
	if (!texture) return;
	(texture.image as Partial<ImageBitmap> | null)?.close?.();
	texture.dispose();
};

/** A sheet and its photo : late, in sight before it, the photo comes out of the paper over `late` (s ; 0, there at once) */
type Developing = { loaded: boolean; late: number; develop: number };
const develop = (sheet: Developing, inSight: boolean, delta: number, speed: number) => {
	if (!sheet.loaded && inSight) sheet.late ||= DEVELOP.calm;
	if (sheet.late && Math.abs(speed) > DEVELOP.from) sheet.late = DEVELOP.hurried;
	if (!sheet.loaded) sheet.develop = 0;
	else sheet.develop = sheet.late ? Math.min(1, sheet.develop + delta / sheet.late) : 1;
	return sheet.develop;
};

class Extra {
	public readonly mesh: Mesh;
	public placement: ExtraPlacement | null = null;
	public loaded = false;
	public late = 0;
	public develop = 0;
	public readonly aside: Spring = { value: 0, velocity: 0 };
	public fall = 0;
	public readonly ground = new Vector2();
	private photo: Texture | null = null;
	/** Its photo on its way : given up once let go of */
	private loading: AbortController | null = null;
	public failed = false;
	private readonly paper: Paper;

	constructor(
		public readonly picture: GardenPicture,
		seed: number,
		press: Texture
	) {
		this.paper = createPaper(placeholder, 'print', press);
		this.mesh = new Mesh(geometry);
		wear(this.mesh, this.paper);
		this.mesh.visible = false;
		this.mesh.renderOrder = sheetOrder();
		this.paper.uniforms.seed.value = random(seed) * 10;
		// (barely curled : stacked under the print and one another, they must never cross)
		this.paper.uniforms.curl.value = 0.04 + random(seed + 1) * 0.08;
		this.paper.uniforms.bow.value = (random(seed + 2) - 0.5) * 0.2;
	}

	public get uniforms() {
		return this.paper.uniforms;
	}

	public place(placement: ExtraPlacement | null) {
		this.placement = placement;
		if (!placement) return;
		const { size, photo, border, chin } = placement;
		const p = this.paper.uniforms;
		p.size.value.copy(size);
		p.photoRect.value.set(border / size.x, chin / size.y, 1 - border / size.x, 1 - border / size.y);
		p.photoCrop.value.copy(photoCrop(photo, this.picture.width / this.picture.height));
	}

	public async load(maxAnisotropy: number, detail: number) {
		if (!this.placement || this.loading) return;
		const { signal } = (this.loading = new AbortController());
		try {
			const natural = _natural.set(this.picture.width, this.picture.height);
			const { bitmap } = await loadPhoto(
				sized(this.picture.image, natural, this.placement.photo, detail * EXTRA_DETAIL),
				signal
			);
			// (let go of meanwhile : the path has moved on)
			if (signal.aborted) return bitmap.close();
			const texture = photoTexture(bitmap, maxAnisotropy);
			this.photo = texture;
			this.paper.map.value = texture;
			this.loaded = true;
		} catch (error) {
			if (signal.aborted) return;
			this.failed = true;
			console.warn('[Garden] A picture could not be loaded', error);
		}
	}

	public get pixels() {
		return (this.photo?.userData.pixels as number | undefined) ?? 0;
	}

	public unload() {
		this.loading?.abort();
		this.loading = null;
		this.paper.map.value = placeholder;
		release(this.photo);
		this.photo = null;
		this.loaded = false;
		this.failed = false;
		this.late = this.develop = 0;
	}

	/** As new, its picture kept */
	public renew() {
		this.mesh.visible = false;
		this.late = this.develop = 0;
		this.fall = 0;
		this.aside.value = this.aside.velocity = 0;
	}

	public dispose() {
		this.loading?.abort();
		release(this.photo);
		discard(this.mesh);
	}
}

class Print {
	public readonly print: Mesh;
	public readonly note: Mesh;
	public readonly tag: Mesh;
	/** What it is, a coloured tag over its label's upper edge */
	public readonly line: Mesh;
	public readonly extras: Extra[];
	public placement!: Placement;
	/** How far along the path it lies, in spacings (evenly spaced : its index) */
	public along: number;
	/** No name : its print alone, no label by it */
	public readonly bare: boolean;
	/** Placed again once its label's font is there */
	private placed: [number, number, Vector2] = [0, 1, new Vector2()];
	public readonly lift: Spring = { value: 0, velocity: 0 };
	/** Turning toward the pointer over it, held up (lying in the grass, it stays still) */
	public readonly tiltX: Spring = { value: 0, velocity: 0 };
	public readonly tiltY: Spring = { value: 0, velocity: 0 };
	/** Its note leaning toward the pointer over it (and its tag with it) */
	public readonly noteTiltX: Spring = { value: 0, velocity: 0 };
	public readonly noteTiltY: Spring = { value: 0, velocity: 0 };
	public hover = 0;
	/** Warmed by the pointer (0..1) : winter's rime thaws on it, slowly, and comes back slower still */
	public thaw = 0;
	/** How much of the fireflies' light lies on it (0..1) : it comes slowly over a picture just landed */
	public glow = 1;
	public readonly screen = new Vector4(0, 0, 1, 1);
	public drop = 1;
	public from: 'top' | 'below' = 'below';
	public landedOnce = true;
	public dropDelay = 0;
	public develop = 0;
	public loaded = false;
	public late = 0;
	/** `taken` : its own print is gone (it flies to its project page) */
	public leaving = false;
	/** How much its note's words are the page's (sharp) : still, in place, on the print looked at ; its tag's */
	public ink = 0;
	public tagInk = 0;
	/** An insect flies over its note now ; how much its words are left to the sheet, under it (the page's are over the scene) */
	public flownOver = false;
	public overflown = 0;
	/** The page draws its words, sharp, once it lies still */
	public inked = false;
	public taken = false;
	/** Its note lies over it (not sliding under it, nor clear of it on its way there) */
	public noteOver = false;
	/** Laid by `settle` : it lies in its place already, whatever its arrival says */
	public resting = false;
	/** How much faster than the first time it comes in (back from a project, the way is known) */
	public pace = 1;
	private photoReady: Promise<void> | null = null;
	private photo: Texture | null = null;
	/** Its photo's file, as it came */
	public file: Blob | null = null;
	/** Leaving, it stays where it lies until its photo has taken off (`take`) */
	public held = false;
	private failed = false;
	private loading: AbortController | null = null;
	private detail = 400;
	private noteMap: Texture | null = null;
	private tagMap: Texture | null = null;
	private tagPaper: Paper | null = null;
	private lineMap: Texture | null = null;
	private linePaper: Paper | null = null;
	public tagHover = 0;
	/** Springs, as the site's buttons */
	public readonly dotLeft: Spring = { value: 1, velocity: 0 };
	public readonly dotRight: Spring = { value: 0, velocity: 0 };
	public readonly printPaper: Paper;
	private notePaper: Paper | null = null;

	constructor(
		public readonly item: GardenItem,
		public readonly index: number,
		private readonly maxAnisotropy: number,
		press: Texture
	) {
		this.along = index;
		this.bare = !item.title;
		this.printPaper = createPaper(placeholder, 'print', press);
		this.print = new Mesh(geometry);
		wear(this.print, this.printPaper);
		this.note = new Mesh(geometry);
		wear(this.note, this.printPaper);
		this.tag = new Mesh(geometry);
		wear(this.tag, this.printPaper);
		this.tag.name = `Tag ${item.number}`;
		this.tag.visible = false;
		this.tag.renderOrder = sheetOrder();
		this.line = new Mesh(geometry);
		wear(this.line, this.printPaper);
		this.line.name = `Line ${item.number}`;
		this.line.visible = false;
		this.line.renderOrder = sheetOrder();
		this.print.name = `Print ${item.number}`;
		this.note.name = `Note ${item.number}`;
		this.print.visible = this.note.visible = false;
		this.print.renderOrder = sheetOrder();
		this.note.renderOrder = sheetOrder();
		this.printPaper.uniforms.seed.value = random(index) * 10;
		this.extras = (item.extras ?? []).map((picture, k) => new Extra(picture, index * 13 + k * 5, press));
	}

	/** `origin` : where on the lawn the path starts */
	public place(portrait: number, tagScale: number, origin: Vector2) {
		this.placed = [portrait, tagScale, origin];
		this.placement = placeItem(this.item, this.index, portrait, tagScale, origin);
		const spot = this.item.at?.[portrait ? 'narrow' : 'wide'];
		// (one laid before the path's start is faced from there)
		this.along = spot ? Math.max(0, spot.z / PATH.spacing) : this.index;
		const { size, photo } = this.placement;
		const p = this.printPaper.uniforms;
		p.size.value.copy(size);
		const { border, chin } = frameOf(photo.x, photo.y);
		p.photoRect.value.set(border / size.x, chin / size.y, 1 - border / size.x, 1 - border / size.y);
		p.photoCrop.value.copy(
			photoCrop(photo, this.item.product ? photo.x / photo.y : this.item.width / this.item.height, this.item.crop)
		);
		p.curl.value = 0.15 + random(this.index + 11) * 0.25;
		p.bow.value = (random(this.index + 13) - 0.5) * 0.4;
		this.notePaper?.uniforms.size.value.copy(this.placement.noteSize);
		this.tagPaper?.uniforms.size.value.copy(this.placement.tagSize);
		this.linePaper?.uniforms.size.value.copy(this.placement.lineSize);
		const extras = placeExtras(this.item, this.index, this.placement, portrait);
		this.extras.forEach((extra, k) => extra.place(extras[k] ?? null));
		if (this.loaded) this.extras.forEach((extra) => void extra.load(this.maxAnisotropy, this.detail));
	}

	public load(detail: number) {
		if (!this.photoReady) {
			this.detail = detail;
			this.photoReady = this.loadAll();
		}
		return this.photoReady;
	}

	public pixels() {
		const own = (this.photo?.userData.pixels as number | undefined) ?? 0;
		return [own, ...this.extras.map((extra) => extra.pixels)].filter(Boolean);
	}

	public unload() {
		if (!this.photoReady) return;
		this.loading?.abort();
		this.photoReady = null;
		this.printPaper.map.value = placeholder;
		release(this.photo);
		this.photo = null;
		this.file = null;
		this.loaded = false;
		this.late = this.develop = 0;
		this.extras.forEach((extra) => extra.unload());
	}

	private async loadAll() {
		const { signal } = (this.loading = new AbortController());
		await loadNoteFonts();
		if (signal.aborted) return;
		// (its label as wide as its name, measured now its font is there)
		if (!this.notePaper && !this.bare) this.place(...this.placed);
		const { noteSize, noteLines, tagSize, lineSize, photo } = this.placement;
		// (its words sharp are the page's, once it lies still : drawn here for it moving — a smaller canvas, quicker to draw
		// and to send to the GPU, though finer than the screen, or they read blurred as it scrolls)
		const scale = MathUtils.clamp(this.detail * 1.7, 700, this.inked ? 1000 : 1600);
		if (!this.notePaper && !this.bare) {
			this.noteMap = drawNote(this.item, noteLines, noteSize.x, noteSize.y, scale);
			this.notePaper = createPaper(this.noteMap, 'note');
			this.notePaper.uniforms.size.value.copy(noteSize);
			this.notePaper.uniforms.curl.value = 0.08;
			this.notePaper.uniforms.seed.value = random(this.index + 5) * 10;
			wear(this.note, this.notePaper);
		}
		if (this.item.service && !this.tagPaper) {
			this.tagMap = drawTag(this.item, 'service', tagSize.x, tagSize.y, Math.max(scale, 900));
			this.tagPaper = createPaper(this.tagMap, 'tag');
			this.tagPaper.uniforms.size.value.copy(tagSize);
			this.tagPaper.uniforms.curl.value = 0.03;
			this.tagPaper.uniforms.seed.value = random(this.index + 6) * 10;
			wear(this.tag, this.tagPaper);
		}
		if (this.item.line && !this.bare && !this.linePaper) {
			this.lineMap = drawTag(this.item, 'line', lineSize.x, lineSize.y, Math.max(scale, 900));
			this.linePaper = createPaper(this.lineMap, 'tag');
			this.linePaper.uniforms.size.value.copy(lineSize);
			this.linePaper.uniforms.curl.value = 0.03;
			this.linePaper.uniforms.seed.value = random(this.index + 8) * 10;
			// (no dot : it is no button)
			this.linePaper.uniforms.dots.value.set(0, 0, 0);
			wear(this.line, this.linePaper);
		}

		try {
			const source = sized(this.item.image, _natural.set(this.item.width, this.item.height), photo, this.detail);
			const { bitmap, file } = await loadPhoto(source, signal);
			if (signal.aborted) return bitmap.close();
			this.file = file;
			const texture = photoTexture(
				this.item.product ? drawProduct(bitmap, photo.x / photo.y) : bitmap,
				this.maxAnisotropy
			);
			this.photo = texture;
			this.printPaper.map.value = texture;
			this.loaded = true;
		} catch (error) {
			if (signal.aborted) return;
			this.failed = true;
			console.warn(`[Garden] The photo of ${this.item.title} could not be loaded`, error);
		}
		void Promise.all(this.extras.map((extra) => extra.load(this.maxAnisotropy, this.detail)));
	}

	/** Whether it can serve again for `item` at `index` : the same, its photos there and large enough for `detail` */
	public suits(item: GardenItem, index: number, inked: boolean, detail: number) {
		if (index !== this.index || inked !== this.inked) return false;
		if (this.failed || this.extras.some((extra) => extra.failed)) return false;
		// (the screen grown since : its photos, its labels would be soft)
		if (this.photoReady && detail > this.detail * DETAIL_KEPT) return false;
		return JSON.stringify(item) === JSON.stringify(this.item);
	}

	/** As new : its sheets, its photos and its labels kept, where it was and what it was doing forgotten */
	public renew() {
		for (const state of [this.lift, this.tiltX, this.tiltY, this.noteTiltX, this.noteTiltY, this.dotRight])
			state.value = state.velocity = 0;
		this.dotLeft.value = 1;
		this.dotLeft.velocity = 0;
		this.hover =
			this.tagHover =
			this.thaw =
			this.ink =
			this.tagInk =
			this.overflown =
			this.develop =
			this.late =
			this.dropDelay =
				0;
		this.drop = this.pace = 1;
		this.from = 'below';
		this.landedOnce = true;
		this.leaving = this.flownOver = this.taken = this.resting = false;
		this.screen.set(0, 0, 1, 1);
		this.print.visible = this.note.visible = this.tag.visible = this.line.visible = false;
		this.extras.forEach((extra) => extra.renew());
	}

	public get paper() {
		return this.printPaper.uniforms;
	}

	public get tagPaperUniforms() {
		return this.tagPaper?.uniforms;
	}

	public get linePaperUniforms() {
		return this.linePaper?.uniforms;
	}

	public get notePaperUniforms() {
		return this.notePaper?.uniforms;
	}

	public dispose() {
		this.loading?.abort();
		release(this.photo);
		this.noteMap?.dispose();
		this.tagMap?.dispose();
		this.lineMap?.dispose();
		[this.print, this.note, this.tag, this.line].forEach(discard);
		this.extras.forEach((extra) => extra.dispose());
	}
}

type PrintsFrame = {
	camera: PerspectiveCamera;
	position: number;
	delta: number;
	time: number;
	pointer: Vector2;
	cursor: Vector2;
	hovered: number | null;
	hoveredTag: number | null;
	/** The note under the pointer, and where on it the pointer is (-1..1 across and down) */
	hoveredNote: number | null;
	noteCursor: Vector2;
	speed: number;
	winter: number;
};

/** How much of its print's turn toward the pointer a note follows */
const NOTE_TILT = 0.4;

/** Every print of the path and its note : laid in the grass, the one in front lifted toward the camera on a spring, turning toward the pointer over it. Those in the grass lie still. */
export class Prints {
	public readonly group = new Group();
	/** The page draws the notes' words over them (the home) : left out of their sheets where it does */
	public inking = false;
	/** The scene's canvas on screen (CSS pixels) : where the sheets are, as the page lays its links */
	public readonly viewport = { width: 1, height: 1 };
	private prints: Print[] = [];
	/** The last ones, off the lawn (a project's page) : put back as they were on the way home */
	private aside: Print[] = [];
	private portrait = 0;
	private tagScale = 1;
	/** How much the path rests (0..1) */
	private calm = 0;
	/** Where on the lawn the path starts (`shift`) */
	private readonly origin = new Vector2();
	private readonly landed: ((x: number, z: number) => void)[] = [];
	/** The sheets coming from below start under the screen */
	private readonly eye = new Vector3();
	private readonly up = new Vector3(0, 1, 0);

	/** Device px per unit on the print held up in front : its photos' size */
	public detail = 400;
	private readonly maxAnisotropy: number;

	/** `press` : where the sheets lie on the lawn (`Field`) */
	constructor(
		private readonly press: Texture,
		maxAnisotropy = ANISOTROPY
	) {
		this.maxAnisotropy = Math.min(maxAnisotropy, ANISOTROPY);
		this.group.name = 'Prints';
	}

	public fileOf(index: number) {
		return this.prints[index]?.file ?? null;
	}

	public get memory() {
		let bytes = 0;
		let count = 0;
		for (const print of this.prints) {
			for (const pixels of print.pixels()) {
				bytes += pixels * 4 * 1.34;
				count++;
			}
		}
		return { bytes, count };
	}

	public get count() {
		return this.prints.length;
	}

	/** Its prints lie where each was told to (the links' page), not evenly spaced (the home) */
	public get free() {
		return !!this.prints[0]?.item.at;
	}

	/** How far along the path the last one lies */
	public get end() {
		return this.prints.at(-1)?.along ?? 0;
	}

	/** Where the path starts on the lawn */
	public get start() {
		return this.origin;
	}

	/** The print lying nearest to `position` */
	public nearest(position: number) {
		return this.free
			? nearestOf(this.prints, position)
			: MathUtils.clamp(Math.round(position), 0, Math.max(0, this.count - 1));
	}

	/** How far along the path the print `index` lies */
	public along(index: number) {
		return this.prints[index]?.along ?? index;
	}

	/**
	 * The same prints serve again : made anew at each page change, their photos were sent to the GPU, their labels drawn
	 * and their shaders built again, in the middle of the transition
	 */
	public setItems(items: GardenItem[]) {
		const before = this.prints.length ? this.prints : this.aside;
		this.group.clear();
		if (!items.length) {
			before.forEach((print) => print.renew());
			this.aside = before;
			this.prints = [];
			return;
		}
		this.aside = [];
		const kept = new Set<Print>();
		this.prints = items.map((item, index) => {
			const same = before[index];
			if (!same?.suits(item, index, this.inking, this.detail)) {
				const made = new Print(item, index, this.maxAnisotropy, this.press);
				made.inked = this.inking;
				return made;
			}
			same.renew();
			kept.add(same);
			return same;
		});
		before.forEach((print) => !kept.has(print) && print.dispose());
		this.prints.forEach((print) => {
			print.place(this.portrait, this.tagScale, this.origin);
			this.group.add(print.print, print.note, print.tag, print.line, ...print.extras.map((extra) => extra.mesh));
		});
	}

	/** The whole path moved over the lawn, by `way` (units) */
	public shift(way: Vector2) {
		if (way.lengthSq() < 1e-10) return;
		this.origin.add(way);
		this.prints.forEach((print) => print.place(this.portrait, this.tagScale, this.origin));
	}

	/** `portrait` : 1 on a portrait screen ; `pixels` : CSS px per unit (a small screen has larger tags) */
	public setScreen(portrait: number, pixels: number) {
		const tagScale =
			Math.round(MathUtils.clamp(PRINT.tagScreen / Math.max(pixels, 1), 1, PRINT.tagGrowth) * 20) / 20;
		if (portrait === this.portrait && tagScale === this.tagScale) return;
		this.portrait = portrait;
		this.tagScale = tagScale;
		this.prints.forEach((print) => print.place(portrait, tagScale, this.origin));
	}

	/** Known before it falls : the loader stands where it will land */
	public landing(index: number, camera: PerspectiveCamera) {
		const print = this.prints[index];
		if (!print) return null;
		camera.getWorldQuaternion(_quaternion);
		const { placement } = print;
		this.placeSheet(print.print, placement.print, placement.yaw, PATH.rest + 0.02, 1, 0, print, camera, 1);
		const { points, photo } = this.project(print.print, placement.size, index, 'print', camera);
		return { points, photo: photo! };
	}

	/**
	 * How the print `index` shows its photo, its sheet as it is now (or as `landing` has just laid it, `resting` : the
	 * lamp over it by then) ; `vignette` : the scene's
	 */
	public look(
		index: number,
		camera: PerspectiveCamera,
		vignette: number,
		resting: boolean,
		halos: readonly Vector4[]
	) {
		const print = this.prints[index];
		if (!print) return null;
		const { print: at, size } = print.placement;
		_toScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
		return printLook(
			{ matrix: print.print.matrixWorld, size, paper: print.printPaper.uniforms },
			{
				eye: camera.position,
				toScreen: _toScreen,
				aspect: camera.aspect,
				vignette,
				lamp: resting ? { x: at.x + LAMP.x, z: at.y + LAMP.z } : u.lamp.value,
				// (once at rest there, they will have moved : their light comes over it then, slowly, as its rime does)
				fireflies: resting ? null : { lights: u.glows.array as Vector4[], halos }
			}
		);
	}

	/** The sheets held up now (a print and its label) : centre (x, z) and half sizes on the ground, into `out` */
	public held(out: Vector4[]) {
		let slot = 0;
		const add = (mesh: Mesh, size: Vector2, there = mesh.visible) => {
			if (slot >= out.length || !there) return;
			const e = mesh.matrixWorld.elements;
			out[slot++].set(
				e[12],
				e[14],
				(Math.abs(e[0]) * size.x + Math.abs(e[4]) * size.y) / 2,
				(Math.abs(e[2]) * size.x + Math.abs(e[6]) * size.y) / 2
			);
		};
		for (const print of this.prints) {
			if (print.lift.value < 0.12) continue;
			// (its picture flying back onto it, too : a flower stood through it the moment it showed)
			add(print.print, print.placement.size, print.print.visible || (print.taken && !print.leaving));
			add(print.note, print.placement.noteSize);
		}
		for (; slot < out.length; slot++) out[slot].set(0, 0, 0, 0);
	}

	public distance(index: number, camera: PerspectiveCamera) {
		const print = this.prints[index];
		return print?.print.visible ? print.print.position.distanceTo(camera.position) : null;
	}

	public placement(index: number) {
		return this.prints[index]?.placement;
	}

	public onLanded(callback: (x: number, z: number) => void) {
		this.landed.push(callback);
	}

	public preload(index: number) {
		const print = this.prints[index];
		return print ? print.load(this.detail) : Promise.resolve();
	}

	/**
	 * Every sheet goes off by the edge it lies nearest, the path resting on `position` : those before it by the top, those
	 * after it by the bottom, none crossing the screen (the way it came is of no help : the path has moved since). `taken` :
	 * that print's sheet is gone at once (its photo flies to its project page) ; `held` : it goes once its photo has taken
	 * off (`take`)
	 */
	public dismiss(position: number, taken: number | null = null, held: number | null = null) {
		const front = this.nearest(position);
		this.prints.forEach((print) => {
			// (still falling, or going already : it keeps its way, never thrown to the other side)
			if (!print.leaving && print.drop >= STAGES.print[1]) print.from = print.index <= front ? 'top' : 'below';
			// (sent off again while going : the one whose photo flew off stays gone)
			print.taken = print.index === taken || (taken === null && print.leaving && print.taken);
			print.leaving = true;
			print.held = print.index === held;
		});
	}

	/** The print `index` is gone at once (its photo flies to its project page) */
	public take(index: number) {
		const print = this.prints.find((candidate) => candidate.index === index);
		if (!print) return;
		print.taken = true;
		print.held = false;
	}

	/** The prints around `position` are held above the screen, until `drop` lets them fall */
	public hold(position: number) {
		const front = this.nearest(position);
		this.prints.forEach((print) => {
			print.leaving = false;
			if (Math.abs(print.index - front) > 2) return;
			print.drop = 0;
			print.landedOnce = false;
			print.from = print.index <= front ? 'top' : 'below';
			print.dropDelay = Infinity;
		});
	}

	public drop(position: number, delay = 0) {
		const front = this.nearest(position);
		this.prints.forEach((print) => {
			print.leaving = false;
			print.taken = false;
			print.resting = false;
			print.pace = 1;
			const order = Math.abs(print.index - front);
			if (order > 2) {
				print.drop = 1;
				return;
			}
			print.drop = 0;
			print.landedOnce = false;
			// (those above come in from the top, those below from the bottom : none crosses another)
			print.from = order === 0 || print.index < front ? 'top' : 'below';
			print.dropDelay = order === 0 ? delay : delay + 1.7 + (order - 1) * 0.7 + (print.index < front ? 0.35 : 0);
		});
	}

	/**
	 * Back from a project : `taken` lies in place, its sheet unseen (its picture flies back onto it), its note and its
	 * pictures sliding out from behind it at once ; the others come in around it meanwhile
	 */
	public settle(position: number, taken: number) {
		this.drop(position, -1.7);
		// (all of it quicker than the first time : it comes back in one go)
		for (const other of this.prints) other.pace = RETURN_PACE.around;
		const print = this.prints.find((candidate) => candidate.index === taken);
		if (!print) return;
		print.pace = RETURN_PACE.taken;
		print.taken = true;
		// (warm from the hands, as its picture flying back : winter's rime creeps back over it slowly, never there at once)
		print.thaw = 1;
		// (held up as it will be, still : the picture lands on it, not after it)
		print.lift.value = MathUtils.smoothstep(1 - Math.abs(print.along - position) * 1.25, 0, 1);
		print.lift.velocity = 0;
		// (from where its note is about to show from under it : what is hidden under it is skipped)
		print.drop = RETURN_FROM;
		print.resting = true;
		print.landedOnce = true;
		print.dropDelay = 0;
	}

	/** Whether the note of the print `index` lies over it */
	public noteOver(index: number) {
		const print = this.prints[index];
		return !!print?.note.visible && print.noteOver;
	}

	/** How much of the fireflies' halos shows over the print `index` (all, while it is not there) */
	public haloOver(index: number) {
		const print = this.prints[index];
		return !print || print.taken ? 1 : ease(print.glow);
	}

	/** The print laid by `settle` shows : its picture has landed on it */
	public reveal(index: number) {
		const print = this.prints.find((candidate) => candidate.index === index);
		if (print) print.taken = false;
	}

	public update(frame: PrintsFrame, quads: ScreenQuad[]) {
		const { camera, position, delta } = frame;
		camera.getWorldQuaternion(_quaternion);
		this.eye.copy(camera.position);
		this.up.setFromMatrixColumn(camera.matrixWorld, 1);
		let rect = 0;
		// (several labels read at once on a free path : their words sharp whenever it rests)
		const still = Math.abs(frame.speed) < 0.015;
		this.calm = MathUtils.clamp(this.calm + (still ? delta / 0.25 : -delta / 0.06), 0, 1);
		const lead = Math.min(LOAD + Math.abs(frame.speed) * LEAD, FAR);

		for (const print of this.prints) {
			const distance = print.along - position;
			const near = Math.abs(distance) < 3.2;
			// (gone off the screen : not drawn, wherever the path goes then)
			const shown = near && !(print.leaving && print.drop <= 0);
			print.note.visible = shown && !print.bare;
			print.print.visible = shown && !print.taken;
			print.tag.visible = shown && !!print.tagPaperUniforms;
			print.line.visible = shown && !!print.linePaperUniforms;
			for (const extra of print.extras) extra.mesh.visible = shown && !!extra.placement;
			if (Math.abs(distance) < (distance * frame.speed > 0 ? lead : LOAD)) void print.load(this.detail);
			else if (Math.abs(distance) > KEEP) print.unload();
			if (!near) continue;

			// (held up while the path is near it, a nudge of the scroll never lowering it ; following it without a bounce :
			// a looser spring had the front prints bob at each small scroll)
			const focus = MathUtils.smoothstep(1 - Math.max(0, Math.abs(distance) - FOCUS_HELD) * 1.3, 0, 1);
			spring(print.lift, focus, delta, 1.25, 0.9);
			const lift = MathUtils.clamp(print.lift.value, -0.1, 1.15);
			// (its picture still flying back onto it : it waits for it flat, and turns only once there)
			const hovered = frame.hovered === print.index && !print.taken;
			print.hover = MathUtils.damp(print.hover, hovered ? 1 : 0, 6, delta);
			const across = hovered ? (frame.cursor.x - print.screen.x) / print.screen.z : 0;
			const upward = hovered ? (frame.cursor.y - print.screen.y) / print.screen.w : 0;
			spring(print.tiltX, -MathUtils.clamp(upward, -1.2, 1.2) * 0.2, delta, 1.4, 0.9);
			spring(print.tiltY, MathUtils.clamp(across, -1.2, 1.2) * 0.34, delta, 1.4, 0.9);
			if (print.leaving) {
				const least = print.held ? Math.min(print.drop, STAGES.print[1]) : 0;
				print.drop = Math.max(least, print.drop - delta / DEPARTURE);
			} else if (print.drop < 1) {
				print.dropDelay -= delta;
				if (print.dropDelay <= 0) print.drop = Math.min(1, print.drop + (delta * print.pace) / ARRIVAL);
			}
			if (print.resting && (print.leaving || print.drop >= STAGES.print[1])) print.resting = false;
			const fall = print.resting ? 0 : away(print.drop, ...STAGES.print);
			// Its photo flown off to its project, nothing is left to slide under : its note, its tag and its pictures go
			// off together instead, as the prints around do
			// (the print taken flies off at once : its note must be under it before the photo has moved away)
			const noteFall =
				print.taken && print.leaving
					? sliding(print.drop, ...STAGES.noteTaken)
					: sliding(print.drop, ...STAGES.note);
			if (!print.landedOnce && fall < 0.02) {
				print.landedOnce = true;
				this.landed.forEach((callback) => callback(print.placement.print.x, print.placement.print.y));
			}

			print.paper.develop.value = develop(print, print.print.visible && print.drop > 0, delta, frame.speed);
			print.paper.lying.value = 1 - MathUtils.clamp(lift, 0, 1);
			print.paper.tucked.value = MathUtils.clamp(1 - lift * 6 - fall * 8, 0, 1);
			print.paper.lift.value = print.hover;
			// (still warm while its picture flies back onto it : it cools only once it shows)
			print.thaw = print.taken
				? print.thaw
				: MathUtils.clamp(print.thaw + (hovered ? delta / 2.4 : -delta / 9), 0, 1);
			const rime = frame.winter * (1 - ease(print.thaw));
			print.paper.frost.value = rime;
			print.glow = print.taken ? 0 : Math.min(1, print.glow + delta / GLOW_BACK);
			print.paper.glow.value = ease(print.glow);
			print.paper.flex.value = MathUtils.clamp(Math.abs(frame.speed) * 0.5 + fall * 0.9, 0, 1.2) * (0.3 + lift);

			const { placement } = print;
			this.placeSheet(
				print.print,
				placement.print,
				placement.yaw,
				PATH.rest + 0.02,
				lift,
				fall,
				print,
				camera,
				1
			);
			const slide = noteFall;
			_away.subVectors(placement.note, placement.print);
			const apart = _away.length();
			const way = noteWay(apart > 1e-4 ? (placement.noteSize.y * NOTE_OUT.past) / apart : 0);
			const along = 1 - noteFall;
			_slid.copy(placement.print).addScaledVector(_away, way.at(along));
			this.placeSheet(
				print.note,
				_slid,
				MathUtils.lerp(placement.noteYaw, placement.yaw, slide),
				PATH.rest + 0.07,
				lift * MathUtils.lerp(0.94, 1, slide),
				0,
				print,
				camera,
				NOTE_TILT
			);
			// (wider than a portrait print, it shrinks as it slides under it, its tag with it : none of it ever shows past
			// the print's edges)
			const { size, noteSize, tagSize } = placement;
			const fits = Math.min(1, (size.x * 0.86) / noteSize.x, (size.y * 0.86) / (noteSize.y + tagSize.y * 2));
			// (under the print while it slides out, over it once clear of it : it rises along the eye's ray, never up the
			// screen)
			// (over all its way clear of the print, out and back : in a few frames, its depth leapt, its blur and shading
			// with it)
			const under = 1 - MathUtils.smoothstep(along, way.rising, way.falling);
			this.sink(print.note, 0.08 * under, print.print);
			print.noteOver = along > way.peak;
			print.note.scale.multiplyScalar(MathUtils.lerp(1, fits, MathUtils.smoothstep(slide, 0.1, 0.9)));
			print.note.updateMatrixWorld();
			const leaning = frame.hoveredNote === print.index && noteFall < 0.02;
			// (as much as the project page's label : `CARD_LEAN`)
			spring(print.noteTiltX, leaning ? frame.noteCursor.y * 0.14 : 0, delta, 1.4, 0.9);
			spring(print.noteTiltY, leaning ? frame.noteCursor.x * 0.19 : 0, delta, 1.4, 0.9);
			if (Math.abs(print.noteTiltX.value) + Math.abs(print.noteTiltY.value) > 1e-4) {
				_right.setFromMatrixColumn(camera.matrixWorld, 0);
				_upward.setFromMatrixColumn(camera.matrixWorld, 1);
				print.note.quaternion
					.premultiply(_lean.setFromAxisAngle(_upward, print.noteTiltY.value))
					.premultiply(_lean.setFromAxisAngle(_right, print.noteTiltX.value));
				camera.getWorldDirection(_toCamera).negate();
				const amount = Math.min(1, Math.hypot(print.noteTiltX.value, print.noteTiltY.value) * 4);
				print.note.position.addScaledVector(_toCamera, amount * 0.025);
				print.note.updateMatrixWorld();
			}
			if (noteFall > 0.999) print.note.visible = print.tag.visible = print.line.visible = false;
			const tagUniforms = print.tagPaperUniforms;
			if (tagUniforms) {
				const over = frame.hoveredTag === print.index;
				print.tagHover = MathUtils.damp(print.tagHover, over ? 1 : 0, 7, delta);
				spring(print.dotLeft, over ? 0 : 1, delta, over ? 2.4 : 2.8, over ? 1 : 0.42);
				spring(print.dotRight, over ? 1 : 0, delta, over ? 2.8 : 2.4, over ? 0.42 : 1);
				tagUniforms.dots.value.set(
					MathUtils.clamp(print.dotLeft.value, 0, 1.3),
					MathUtils.clamp(print.dotRight.value, 0, 1.3),
					print.tagHover
				);
				this.pin(print.tag, placement.tag, placement.tagYaw, lift, print, camera);
				camera.getWorldDirection(_toCamera).negate();
				print.tag.position.addScaledVector(_toCamera, print.tagHover * 0.006);
				print.tag.updateMatrixWorld();
				tagUniforms.lying.value = 1 - MathUtils.clamp(lift, 0, 1);
				tagUniforms.lift.value = 0;
			}
			const lineUniforms = print.linePaperUniforms;
			if (lineUniforms) {
				this.pin(print.line, placement.line, placement.lineYaw, lift, print, camera);
				lineUniforms.lying.value = 1 - MathUtils.clamp(lift, 0, 1);
			}
			print.print.scale.set(1, 1, 1);
			const noteUniforms = print.notePaperUniforms;
			if (noteUniforms) {
				noteUniforms.lying.value = 1 - MathUtils.clamp(lift, 0, 1);
				// (its ripple only once it is out from under the print : it would cross it, a white line through the photo)
				noteUniforms.flex.value = noteFall * 0.7 * (1 - MathUtils.smoothstep(noteFall, 0.35, 0.75));
				noteUniforms.frost.value = rime;
				// (its words drawn by the page, sharp, once it lies still in place on the print looked at : never while
				// it moves, where the page's drawing would trail it by a frame)
				print.ink =
					print.note.visible && !print.leaving && !print.taken
						? (1 - MathUtils.smoothstep(noteFall, 0.002, 0.03)) *
							(this.free
								? // (one gone by may lie under the next, held up over it : its words are its sheet's again ;
									// at once, or the path resting halfway would leave them pale)
									this.calm *
									(1 - MathUtils.smoothstep(distance, 1, 1.015)) *
									MathUtils.smoothstep(distance, -0.4, -0.385)
								: // (one off the middle too, the path left halfway between two : as sharp, once all is still)
									Math.max(this.calm, 1 - MathUtils.smoothstep(Math.abs(distance), 0.04, 0.14)))
						: 0;
				print.overflown = MathUtils.damp(
					print.overflown,
					print.flownOver ? 1 : 0,
					print.flownOver ? 16 : 6,
					frame.delta
				);
				print.flownOver = false;
				print.ink *= 1 - MathUtils.smoothstep(print.overflown, 0.02, 0.9);
				noteUniforms.inkless.value = this.inking ? print.ink : 0;
				// (its tag's too, but while hovered : its words slide then, the sheet's own)
				print.tagInk = print.ink * (1 - MathUtils.smoothstep(print.tagHover, 0.01, 0.1));
				if (print.tagPaperUniforms) print.tagPaperUniforms.inkless.value = this.inking ? print.tagInk : 0;
				if (lineUniforms) lineUniforms.inkless.value = this.inking ? print.ink : 0;
			}

			print.extras.forEach((extra, k) => {
				if (!extra.placement) return;
				const [from] = extra.placement.over ? STAGES.over : STAGES.under;
				const turn = from + 0.02 + k * 0.05 + random(print.index * 5.1 + k) * 0.03;
				const extraFall = sliding(print.drop, turn, Math.min(1, turn + 0.42));
				extra.fall = extraFall;
				// (slid under it : not there before it has landed on them)
				if (!extra.placement.over && extraFall > 0.999) extra.mesh.visible = false;
				extra.aside.value = 0;
				this.placeExtra(extra, print, k, extraFall);
				const uniforms = extra.uniforms;
				uniforms.develop.value = develop(extra, extra.mesh.visible, delta, frame.speed);
				uniforms.lying.value = 1;
				uniforms.tucked.value = extra.placement.over ? 0 : MathUtils.clamp(1 - extraFall * 12, 0, 1);
				uniforms.lift.value = print.hover * 0.5;
				uniforms.frost.value = rime;
				// (no ripple while it slides out from under the print : it would cross it)
				uniforms.flex.value = extra.placement.over ? extraFall * 0.9 : 0;
			});

			// (a note or picture still behind its print casts nothing : the print's own shadow covers it)
			const settledOf = (still: number) => MathUtils.clamp(1 - still * 5, 0, 1);
			if (rect + 2 + print.extras.length <= MAX_RECTS && Math.abs(distance) < 2.6) {
				// (falling, its shadow follows it : where the eye's ray through it meets the ground, never left waiting
				// where it will land, far off it)
				_toSheet.subVectors(print.print.position, this.eye);
				const along = (PATH.rest - this.eye.y) / Math.min(_toSheet.y, -1e-3);
				_shadowAt.set(this.eye.x + _toSheet.x * along, this.eye.z + _toSheet.z * along);
				if (fall <= 0) _shadowAt.copy(placement.print);
				this.setRect(rect++, _shadowAt, placement.size, placement.yaw, lift, settledOf(fall));
				// (the grass lies down under them little by little as they slide out : a lawn pushed aside in a blink
				// read as a bug)
				if (!print.bare)
					this.setRect(
						rect++,
						_slid,
						placement.noteSize,
						MathUtils.lerp(placement.noteYaw, placement.yaw, slide),
						Math.max(lift * 0.94, ease(noteFall)),
						noteFall > 0.995 ? 0 : 1 - ease(noteFall),
						true
					);
				for (const extra of print.extras) {
					if (!extra.placement) continue;
					const { size, yaw } = extra.placement;
					this.setRect(
						rect++,
						extra.ground,
						size,
						yaw,
						ease(extra.fall),
						extra.fall > 0.995 ? 0 : 1 - ease(extra.fall),
						true
					);
				}
			}

			if (Math.abs(distance) < 2.2) {
				quads.push(this.project(print.print, placement.size, print.index, 'print', camera));
				if (print.bare) continue;
				const noteQuad = this.project(print.note, placement.noteSize, print.index, 'note', camera);
				if (this.inking && print.ink > 0)
					noteQuad.ink = {
						amount: print.ink,
						lines: placement.noteLines,
						width: placement.noteSize.x,
						height: placement.noteSize.y
					};
				quads.push(noteQuad);
				// (a little larger than it, to be easy to point at : it is small)
				if (print.tag.visible) {
					const tagQuad = this.project(
						print.tag,
						_tagReach.copy(placement.tagSize).multiplyScalar(1.3),
						print.index,
						'tag',
						camera
					);
					if (this.inking && print.tagInk > 0)
						tagQuad.ink = {
							amount: print.tagInk,
							width: placement.tagSize.x,
							height: placement.tagSize.y,
							points: this.project(print.tag, placement.tagSize, print.index, 'tag', camera).points
						};
					quads.push(tagQuad);
				}
				if (print.line.visible && this.inking && print.ink > 0) {
					const lineQuad = this.project(print.line, placement.lineSize, print.index, 'line', camera);
					lineQuad.ink = { amount: print.ink, width: placement.lineSize.x, height: placement.lineSize.y };
					quads.push(lineQuad);
				}
				for (const [k, extra] of print.extras.entries()) {
					if (extra.placement) {
						const quad = this.project(extra.mesh, extra.placement.size, print.index, 'extra', camera);
						quads.push({ ...quad, extra: k });
					}
				}
			}
		}

		u.rectCount.value = rect;
		for (; rect < MAX_RECTS; rect++) {
			(u.rects.array[rect] as Vector4).set(0, 0, 0, 0);
		}
	}

	/**
	 * A tag pinned to its note : laid where it lies on it, then carried along as the note slides, turns and leans ; down
	 * onto it as it goes under the print, under it as the note is
	 */
	private pin(tag: Mesh, at: Vector2, yaw: number, lift: number, print: Print, camera: PerspectiveCamera) {
		const { placement, note } = print;
		this.placeSheet(
			_noteAtRest,
			placement.note,
			placement.noteYaw,
			PATH.rest + 0.07,
			lift * 0.94,
			0,
			print,
			camera,
			NOTE_TILT
		);
		// (laid at the note's own height : any height between them, once pinned, would slide it up the note)
		this.placeSheet(tag, at, yaw, PATH.rest + 0.07, lift * 0.94, 0, print, camera, NOTE_TILT);
		_undo.copy(_noteAtRest.quaternion).invert();
		_pinned.subVectors(tag.position, _noteAtRest.position).applyQuaternion(_undo);
		// (flat on it, as on a project's page : as its leaning turns it, the tag stays on it, never hovering off it ;
		// above the note's curl at its edge, which would show through it)
		_pinned.z = 0.007;
		_pinnedTurn.copy(_undo).multiply(tag.quaternion);
		// (turned in its plane only : tipped from it the least, its far end went through it)
		_pinnedTurn.set(0, 0, _pinnedTurn.z, _pinnedTurn.w).normalize();
		tag.position.copy(_pinned.applyQuaternion(note.quaternion).multiplyScalar(note.scale.x)).add(note.position);
		tag.scale.copy(note.scale);
		tag.quaternion.copy(note.quaternion).multiply(_pinnedTurn);
		tag.updateMatrixWorld();
	}

	/** A point on a print's frame where something may land : its top border or chin (`along` -1..1), followed as it moves */
	public frameSpot(index: number, edge: 'top' | 'chin', along: number) {
		const print = this.prints[index];
		if (!print || !print.print.visible || print.drop < 1 || !print.loaded) return null;
		const { size, photo } = print.placement;
		const { border, chin } = frameOf(photo.x, photo.y);
		const y = edge === 'top' ? size.y / 2 - border / 2 : -size.y / 2 + chin * 0.45;
		const x = along * (size.x / 2 - 0.09);
		return { mesh: print.print, local: new Vector3(x, y, 0.004), size };
	}

	public landable(position: number) {
		return this.prints
			.filter(
				(print) =>
					print.print.visible && print.drop >= 1 && print.loaded && Math.abs(print.along - position) < 1.6
			)
			.map((print) => print.index);
	}

	/**
	 * Whether a print's edge is bare there (`from`..`to`, -1..1 along it), its note not lying over it (a phone's does, over
	 * its chin) : what landed under it would stick out through it
	 */
	public bareEdge(index: number, edge: 'top' | 'chin', from: number, to = from) {
		const ends = [this.frameSpot(index, edge, from), this.frameSpot(index, edge, to)];
		const print = this.prints[index];
		if (!print || !ends[0] || !ends[1]) return false;
		if (!print.note.visible) return true;
		const { noteSize } = print.placement;
		const box = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
		for (const [x, y] of [
			[-1, -1],
			[1, -1],
			[1, 1],
			[-1, 1]
		]) {
			const corner = print.print.worldToLocal(
				print.note.localToWorld(_flier.set((x * noteSize.x) / 2, (y * noteSize.y) / 2, 0))
			);
			box.x0 = Math.min(box.x0, corner.x);
			box.x1 = Math.max(box.x1, corner.x);
			box.y0 = Math.min(box.y0, corner.y);
			box.y1 = Math.max(box.y1, corner.y);
		}
		const [a, b] = ends.map((end) => end!.local);
		const wings = 0.2;
		return (
			Math.max(a.x, b.x) < box.x0 - wings ||
			Math.min(a.x, b.x) > box.x1 + wings ||
			a.y < box.y0 - wings ||
			a.y > box.y1 + wings
		);
	}

	/** The sheets an insect has to fly round, about the print looked at : each print, its note, its tag */
	public sheets(position: number, out: { mesh: Mesh; size: Vector2 }[]) {
		out.length = 0;
		for (const { print, note, tag, line, placement, along } of this.prints) {
			if (Math.abs(along - position) > 1.6) continue;
			if (print.visible) out.push({ mesh: print, size: placement.size });
			if (note.visible) out.push({ mesh: note, size: placement.noteSize });
			if (tag.visible) out.push({ mesh: tag, size: placement.tagSize });
			if (line.visible) out.push({ mesh: line, size: placement.lineSize });
		}
		return out;
	}

	/** An insect at `point`, seen from `eye` : before a note, its words are drawn on its sheet, under it */
	public flyOver(point: Vector3, eye: Vector3, position: number) {
		for (const print of this.prints) {
			if (!print.note.visible || Math.abs(print.along - position) > 1) continue;
			const { noteSize } = print.placement;
			const from = print.note.worldToLocal(_flier.copy(point));
			if (from.z <= 0) continue;
			const seen = print.note.worldToLocal(_flierEye.copy(eye));
			if (seen.z <= from.z) continue;
			const t = from.z / (seen.z - from.z);
			const [x, y] = [from.x - (seen.x - from.x) * t, from.y - (seen.y - from.y) * t];
			if (Math.abs(x) < noteSize.x / 2 + FLOWN_MARGIN && Math.abs(y) < noteSize.y / 2 + FLOWN_MARGIN)
				print.flownOver = true;
		}
	}

	public screenOf(index: number) {
		return this.prints[index]?.screen;
	}

	public dispose() {
		[...this.prints, ...this.aside].forEach((print) => print.dispose());
		this.prints = this.aside = [];
		disposePapers();
	}

	private placeSheet(
		mesh: Mesh,
		ground: Vector2,
		yaw: number,
		height: number,
		lift: number,
		fall: number,
		print: Print,
		camera: PerspectiveCamera,
		tiltShare: number
	) {
		// (barely tipped : its edges stay above the pictures under it)
		const rest = _corner.set(ground.x, height, ground.y);
		const lying = _lying.setFromAxisAngle(_yawAxis, yaw);
		lying.multiply(_tilt.setFromAxisAngle(_xAxis, -Math.PI / 2 + 0.025));

		camera.getWorldDirection(_toCamera).negate();
		const held = _held.copy(_quaternion);
		// (at rest turned a little away from its note ; hovered it faces the camera)
		_euler.set(
			0.08 + print.tiltX.value * tiltShare,
			-0.11 * print.placement.side * (1 - print.hover * tiltShare) + print.tiltY.value * tiltShare,
			yaw * 0.6
		);
		held.multiply(_turn.setFromEuler(_euler));

		const amount = MathUtils.clamp(lift, 0, 1);
		mesh.quaternion.slerpQuaternions(lying, held, ease(amount));
		const hover = print.hover * tiltShare * amount;
		mesh.position.copy(rest).addScaledVector(_toCamera, lift * PATH.lift + hover * 0.42);
		if (hover > 0) {
			_right.setFromMatrixColumn(camera.matrixWorld, 0);
			_upward.setFromMatrixColumn(camera.matrixWorld, 1);
			mesh.position.addScaledVector(_right, print.tiltY.value * 0.12 * tiltShare);
			mesh.position.addScaledVector(_upward, -print.tiltX.value * 0.12 * tiltShare);
		}

		if (fall > 0) {
			const seed = print.index * 1.7;
			if (print.from === 'top') this.fromTop(mesh, fall, seed, camera);
			else this.fromBelow(mesh, fall, seed);
		}
		mesh.updateMatrixWorld();
	}

	private placeExtra(extra: Extra, print: Print, k: number, fall: number) {
		const { ground, cleared, yaw, over } = extra.placement!;
		const mesh = extra.mesh;
		const aside = MathUtils.clamp(extra.aside.value, -0.1, 1.1);
		extra.ground.lerpVectors(ground, cleared, aside);
		// (each its own layer, well apart : the print's edges above the first, each under the one before)
		const height = PATH.rest + (over ? 0.035 : -0.04 - k * 0.012);
		if (over || fall <= 0) {
			mesh.position.set(extra.ground.x, height, extra.ground.y);
			mesh.quaternion.setFromAxisAngle(_yawAxis, yaw);
		} else {
			const { print: middle, yaw: printYaw } = print.placement;
			mesh.position.set(
				MathUtils.lerp(extra.ground.x, middle.x, fall),
				height,
				MathUtils.lerp(extra.ground.y, middle.y, fall)
			);
			mesh.quaternion.setFromAxisAngle(_yawAxis, MathUtils.lerp(yaw, printYaw, fall));
		}
		mesh.quaternion.multiply(_tilt.setFromAxisAngle(_xAxis, -Math.PI / 2 + 0.01));
		if (over && fall > 0) this.fromBelow(mesh, fall, print.index * 2.9 + k * 1.3);
		mesh.updateMatrixWorld();
	}

	/**
	 * `mesh` as deep as if it lay `depth` lower, though exactly where it is on screen : pushed back along the eye's ray,
	 * grown as much (seen from the eye, the same)
	 */
	/**
	 * Lowered by `depth` along the eye's ray (drawn as large, only farther). Under a sheet held up to the eye, turned
	 * and tipped (the front print) : behind its plane too, by as much and by its own reach past its middle, never through
	 * it (a fixed depth was not enough on a phone : the note showed over the photo while it slid out)
	 */
	private sink(mesh: Mesh, depth: number, under?: Mesh) {
		mesh.scale.setScalar(1);
		if (depth > 0) {
			_fromEye.subVectors(mesh.position, this.eye);
			_lower
				.copy(mesh.position)
				.setY(mesh.position.y - depth)
				.sub(this.eye);
			let farther = _fromEye.dot(_lower) / _fromEye.lengthSq();
			if (under) {
				// (where the eye's ray through the note meets the sheet's plane, then past it : its depth, and how far the
				// sheets' turns apart bring its corners nearer)
				_facing.set(0, 0, 1).applyQuaternion(under.quaternion);
				const across = _facing.dot(_fromEye);
				if (Math.abs(across) > 1e-6) {
					const meets = _facing.dot(_toPrint.subVectors(under.position, this.eye)) / across;
					// (only just behind it : far behind, it was blurred and shaded as another thing, then not)
					const reach = (depth * 0.5 + 0.03 * Math.min(1, depth / 0.08)) / Math.sqrt(_fromEye.lengthSq());
					// (eased back over it as it rises, all the way : let go of the print's plane at once, it leapt from
					// behind it to the front in a frame, its shadow with it)
					if (meets > 0) farther = Math.max(farther, 1 + (meets + reach - 1) * Math.min(1, depth / 0.08));
				}
			}
			mesh.position.copy(this.eye).addScaledVector(_fromEye, farther);
			mesh.scale.setScalar(farther);
		}
		mesh.updateMatrixWorld();
	}

	private fromTop(mesh: Mesh, fall: number, seed: number, camera: PerspectiveCamera) {
		_upward.setFromMatrixColumn(camera.matrixWorld, 1);
		mesh.position.addScaledVector(_upward, fall * 3.6);
		mesh.position.x += Math.sin(fall * Math.PI) * (random(seed) - 0.5) * 0.3;
		mesh.rotateZ(fall * (random(seed + 1) > 0.5 ? 1 : -1) * 0.35);
	}

	/** From under the camera, out of sight however far up the screen it lies */
	private fromBelow(mesh: Mesh, fall: number, seed: number) {
		// (along the screen's up : a short way, crossing nothing)
		mesh.position.addScaledVector(this.up, -fall * 3.4);
		mesh.position.x += Math.sin(fall * Math.PI) * (random(seed) - 0.5) * 0.3;
		mesh.rotateZ(fall * (random(seed + 1) - 0.5) * 0.9);
		mesh.rotateX(-fall * 0.2);
	}

	/** `settled` : how much of its shadow is there ; its rectangle grows with it, or (`whole`) is all there at once */
	private setRect(
		slot: number,
		ground: Vector2,
		size: Vector2,
		yaw: number,
		lift: number,
		settled: number,
		whole = false
	) {
		const grown = whole ? (settled > 0 ? 1 : 0) : settled;
		(u.rects.array[slot] as Vector4).set(ground.x, ground.y, (size.x / 2) * grown, (size.y / 2) * grown);
		// (its x axis on the ground, turned by the yaw about y : cos, -sin)
		(u.rectsMore.array[slot] as Vector4).set(Math.cos(yaw), -Math.sin(yaw), MathUtils.clamp(lift, 0, 1), settled);
	}

	private project(
		mesh: Mesh,
		size: Vector2,
		index: number,
		kind: ScreenQuad['kind'],
		camera: PerspectiveCamera
	): ScreenQuad {
		// (the scene's canvas, not the window : it is as tall as the screen with Safari's bar at its smallest)
		const { width, height } = this.viewport;
		const points: [number, number][] = [];
		let depth = 0;
		// (a print's sheet is curled as `paperMaterial` bends it : its corners stand off its plane a little)
		const paper = kind === 'print' ? this.prints[index]?.printPaper.uniforms : undefined;
		const bent = (x: number, y: number) =>
			paper ? paper.curl.value * 0.045 * (4 * y * y - 0.33) + paper.bow.value * 0.03 * 4 * x * x : 0;
		const onScreen = (x: number, y: number): [number, number] => {
			_corner.set(x * size.x, y * size.y, bent(x, y)).applyMatrix4(mesh.matrixWorld);
			_corner.project(camera);
			return [(_corner.x * 0.5 + 0.5) * width, (-_corner.y * 0.5 + 0.5) * height];
		};
		for (const [x, y] of [
			[-0.5, 0.5],
			[0.5, 0.5],
			[0.5, -0.5],
			[-0.5, -0.5]
		]) {
			_corner.set(x * size.x, y * size.y, 0).applyMatrix4(mesh.matrixWorld);
			depth += _corner.distanceTo(camera.position) / 4;
			points.push(onScreen(x, y));
		}
		let photo: [number, number][] | undefined;
		if (paper) {
			// (its photo : the rectangle `photoRect` gives, in the sheet's uv, from its bottom left)
			const [u0, v0, u1, v1] = paper.photoRect.value.toArray();
			photo = [
				onScreen(u0 - 0.5, v1 - 0.5),
				onScreen(u1 - 0.5, v1 - 0.5),
				onScreen(u1 - 0.5, v0 - 0.5),
				onScreen(u0 - 0.5, v0 - 0.5)
			];
		}
		if (kind === 'print') {
			const [a, b, c, d] = points;
			const ndc = (x: number, y: number) => [(x / width) * 2 - 1, 1 - (y / height) * 2];
			const [minX, maxX] = [Math.min(a[0], b[0], c[0], d[0]), Math.max(a[0], b[0], c[0], d[0])];
			const [minY, maxY] = [Math.min(a[1], b[1], c[1], d[1]), Math.max(a[1], b[1], c[1], d[1])];
			const [left, top] = ndc(minX, minY);
			const [right, bottom] = ndc(maxX, maxY);
			this.prints[index]?.screen.set(
				(left + right) / 2,
				(top + bottom) / 2,
				Math.max((right - left) / 2, 1e-3),
				Math.max((top - bottom) / 2, 1e-3)
			);
		}
		return { index, kind, points, depth, photo };
	}
}
