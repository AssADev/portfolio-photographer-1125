import {
	DataTexture,
	Euler,
	Group,
	ImageBitmapLoader,
	LinearMipmapLinearFilter,
	MathUtils,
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

import { resized } from '#utils/storyblokImage.ts';

import { PATH, PRINT } from '../config';
import {
	type ExtraPlacement,
	type GardenItem,
	type GardenPicture,
	type Placement,
	placeExtras,
	placeItem,
	random
} from '../layout';
import { MAX_RECTS, u } from '../shared';
import { drawNote, drawTag, loadNoteFonts } from './noteTexture';
import { type PaperMaterial, createPaperMaterial, photoCrop } from './paperMaterial';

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
/** Where a note lies laid out, not slid nor leant : what its tag is pinned to */
const _noteAtRest = new Mesh();

/** A dark placeholder until the photo arrives */
const placeholder = new DataTexture(new Uint8Array([40, 34, 30, 255]), 1, 1);
placeholder.colorSpace = SRGBColorSpace;
placeholder.needsUpdate = true;

/** Photos load at the size shown, never larger (a whole-screen file would cost twenty times the memory), in steps so like screens share files */
const WIDTH_STEP = 160;
const WIDTH_MIN = 320;
const WIDTH_MAX = 1920;
/** A little more than what shows : the print grows when hovered, and turns */
const WIDTH_MARGIN = 1.5;
/** The pictures on the lawn are farther than the print held up : this share of its detail */
const EXTRA_DETAIL = 0.8;
/** Loaded for the prints this near along the path, let go of past `KEEP` */
const LOAD = 3.6;
const KEEP = 5.2;
const ANISOTROPY = 4;

/** A Storyblok image at the width shown : its service resizes it (…/m/WIDTHx0/…) */
const sized = (url: string, natural: Vector2, frame: Vector2, detail: number) => {
	// (it covers its frame : wider than it when its own shape is)
	const across = Math.max(frame.x, (frame.y * natural.x) / natural.y);
	const wanted = Math.ceil((across * detail * WIDTH_MARGIN) / WIDTH_STEP) * WIDTH_STEP;
	const width = Math.min(MathUtils.clamp(wanted, WIDTH_MIN, WIDTH_MAX), Math.max(natural.x, WIDTH_MIN));
	return resized(url, width);
};
const _natural = new Vector2();

const loader = new ImageBitmapLoader();
loader.setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none' });
loader.setCrossOrigin('anonymous');

/** The four corners of a sheet on screen (CSS px : clockwise from top left), for the links above it */
export type ScreenQuad = {
	index: number;
	kind: 'print' | 'note' | 'tag' | 'extra';
	points: [number, number][];
	depth: number;
	/** A print's photo, its four corners as the curled sheet holds them (where a picture flying to it lands) */
	photo?: [number, number][];
};

type Spring = { value: number; velocity: number };

const ARRIVAL = 4.2;
/** Back from a project : how much quicker its print's note and pictures come out, and the prints around come in */
const RETURN_PACE = { taken: 2, around: 1.35 };
/** Back from a project : where its print's arrival takes up (its note and its pictures still under it) */
const RETURN_FROM = 0.4;
const DEPARTURE = 1.15;
const DEVELOP = 2.2;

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

const sliding = (progress: number, from: number, to: number) => {
	const t = MathUtils.clamp((progress - from) / (to - from), 0, 1);
	return 1 - t * t * t * (t * (t * 6 - 15) + 10);
};

export const SURROUNDINGS_START = Math.min(STAGES.under[0], STAGES.note[0]) * ARRIVAL;

const spring = (state: Spring, target: number, delta: number, frequency: number, damping: number) => {
	const omega = Math.PI * 2 * frequency;
	const accel = (target - state.value) * omega * omega - state.velocity * 2 * damping * omega;
	state.velocity += accel * delta;
	state.value += state.velocity * delta;
};

/** In sRGB, with mips, already the right way up */
const photoTexture = (bitmap: ImageBitmap, anisotropy: number) => {
	const texture = new Texture(bitmap as unknown as HTMLImageElement);
	texture.colorSpace = SRGBColorSpace;
	texture.flipY = false;
	texture.generateMipmaps = true;
	texture.minFilter = LinearMipmapLinearFilter;
	texture.anisotropy = anisotropy;
	texture.needsUpdate = true;
	return texture;
};

const release = (texture: Texture | null) => {
	if (!texture) return;
	(texture.image as Partial<ImageBitmap> | null)?.close?.();
	texture.dispose();
};

class Extra {
	public readonly mesh: Mesh;
	public placement: ExtraPlacement | null = null;
	public loaded = false;
	/** It was in sight before its picture : it comes out of the paper, gently */
	public late = false;
	public develop = 0;
	public readonly aside: Spring = { value: 0, velocity: 0 };
	public fall = 0;
	public readonly ground = new Vector2();
	private photo: Texture | null = null;
	/** Its loads, counted : one that ends after its photo was let go of is dropped */
	private turn = 0;
	private asked = false;
	private readonly paper: PaperMaterial;

	constructor(
		public readonly picture: GardenPicture,
		seed: number
	) {
		this.paper = createPaperMaterial(placeholder, 'print');
		this.mesh = new Mesh(geometry, this.paper.material);
		this.mesh.visible = false;
		this.mesh.renderOrder = 2;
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
		p.photoRect.value.set(border.x / size.x, chin / size.y, 1 - border.x / size.x, 1 - border.y / size.y);
		p.photoCrop.value.copy(photoCrop(photo, this.picture.width / this.picture.height));
	}

	public async load(maxAnisotropy: number, detail: number) {
		if (!this.placement || this.asked) return;
		this.asked = true;
		const turn = ++this.turn;
		try {
			const natural = _natural.set(this.picture.width, this.picture.height);
			const bitmap = await loader.loadAsync(
				sized(this.picture.image, natural, this.placement.photo, detail * EXTRA_DETAIL)
			);
			// (let go of meanwhile : the path has moved on)
			if (turn !== this.turn) return (bitmap as ImageBitmap).close();
			const texture = photoTexture(bitmap as ImageBitmap, maxAnisotropy);
			this.photo = texture;
			this.paper.map.value = texture;
			this.loaded = true;
		} catch (error) {
			console.warn('[Garden] A picture could not be loaded', error);
		}
	}

	public get pixels() {
		const image = this.photo?.image as { width: number; height: number } | undefined;
		return image ? image.width * image.height : 0;
	}

	public unload() {
		this.turn++;
		this.asked = false;
		this.paper.map.value = placeholder;
		release(this.photo);
		this.photo = null;
		this.loaded = false;
		this.late = false;
		this.develop = 0;
	}

	public dispose() {
		this.turn++;
		release(this.photo);
		this.paper.material.dispose();
	}
}

class Print {
	public readonly print: Mesh;
	public readonly note: Mesh;
	public readonly tag: Mesh;
	public readonly extras: Extra[];
	public placement!: Placement;
	/** Placed again once its label's font is there */
	private placed: [number, number] = [0, 1];
	public readonly lift: Spring = { value: 0, velocity: 0 };
	public readonly tiltX: Spring = { value: 0, velocity: 0 };
	public readonly tiltY: Spring = { value: 0, velocity: 0 };
	/** Its note leaning toward the pointer over it (and its tag with it) */
	public readonly noteTiltX: Spring = { value: 0, velocity: 0 };
	public readonly noteTiltY: Spring = { value: 0, velocity: 0 };
	public hover = 0;
	/** Warmed by the pointer (0..1) : winter's rime thaws on it, slowly, and comes back slower still */
	public thaw = 0;
	public readonly screen = new Vector4(0, 0, 1, 1);
	public drop = 1;
	public from: 'top' | 'below' = 'below';
	public landedOnce = true;
	public dropDelay = 0;
	public develop = 0;
	public loaded = false;
	public late = false;
	/** `taken` : its own print is gone (it flies to its project page) */
	public leaving = false;
	public taken = false;
	/** Laid by `settle` : it lies in its place already, whatever its arrival says */
	public resting = false;
	/** How much faster than the first time it comes in (back from a project, the way is known) */
	public pace = 1;
	private photoReady: Promise<void> | null = null;
	private photo: Texture | null = null;
	public source: string | null = null;
	private turn = 0;
	private detail = 400;
	private noteMap: Texture | null = null;
	private tagMap: Texture | null = null;
	private tagPaper: PaperMaterial | null = null;
	public tagHover = 0;
	/** Springs, as the site's buttons */
	public readonly dotLeft: Spring = { value: 1, velocity: 0 };
	public readonly dotRight: Spring = { value: 0, velocity: 0 };
	public readonly printPaper: PaperMaterial;
	private notePaper: PaperMaterial | null = null;

	constructor(
		public readonly item: GardenItem,
		public readonly index: number,
		private readonly maxAnisotropy: number
	) {
		this.printPaper = createPaperMaterial(placeholder, 'print');
		this.print = new Mesh(geometry, this.printPaper.material);
		this.note = new Mesh(geometry, this.printPaper.material);
		this.tag = new Mesh(geometry, this.printPaper.material);
		this.tag.name = `Tag ${item.number}`;
		this.tag.visible = false;
		this.tag.renderOrder = 2;
		this.print.name = `Print ${item.number}`;
		this.note.name = `Note ${item.number}`;
		this.print.visible = this.note.visible = false;
		this.print.renderOrder = 2;
		this.note.renderOrder = 2;
		this.printPaper.uniforms.seed.value = random(index) * 10;
		this.extras = (item.extras ?? []).map((picture, k) => new Extra(picture, index * 13 + k * 5));
	}

	public place(portrait: number, tagScale = 1) {
		this.placed = [portrait, tagScale];
		this.placement = placeItem(this.item, this.index, portrait, tagScale);
		const { size, photo } = this.placement;
		const p = this.printPaper.uniforms;
		p.size.value.copy(size);
		p.photoRect.value.set(
			PRINT.border / size.x,
			PRINT.chin / size.y,
			1 - PRINT.border / size.x,
			1 - PRINT.border / size.y
		);
		p.photoCrop.value.copy(photoCrop(photo, this.item.width / this.item.height));
		p.curl.value = 0.15 + random(this.index + 11) * 0.25;
		p.bow.value = (random(this.index + 13) - 0.5) * 0.4;
		this.notePaper?.uniforms.size.value.copy(this.placement.noteSize);
		this.tagPaper?.uniforms.size.value.copy(this.placement.tagSize);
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
		const image = this.photo?.image as { width: number; height: number } | undefined;
		return [image ? image.width * image.height : 0, ...this.extras.map((extra) => extra.pixels)].filter(Boolean);
	}

	public unload() {
		if (!this.photoReady) return;
		this.turn++;
		this.photoReady = null;
		this.printPaper.map.value = placeholder;
		release(this.photo);
		this.photo = null;
		this.loaded = false;
		this.late = false;
		this.develop = 0;
		this.extras.forEach((extra) => extra.unload());
	}

	private async loadAll() {
		const turn = ++this.turn;
		await loadNoteFonts();
		if (turn !== this.turn) return;
		// (its label as wide as its name, measured now its font is there)
		if (!this.notePaper) this.place(...this.placed);
		const { noteSize, noteLines, tagSize, photo } = this.placement;
		const scale = MathUtils.clamp(this.detail * 1.5, 420, 1600);
		if (!this.notePaper) {
			this.noteMap = drawNote(this.item, noteLines, noteSize.x, noteSize.y, scale);
			this.notePaper = createPaperMaterial(this.noteMap, 'note');
			this.notePaper.uniforms.size.value.copy(noteSize);
			this.notePaper.uniforms.curl.value = 0.08;
			this.notePaper.uniforms.seed.value = random(this.index + 5) * 10;
			this.note.material = this.notePaper.material;
		}
		if (this.item.service && !this.tagPaper) {
			this.tagMap = drawTag(this.item, tagSize.x, tagSize.y, Math.max(scale, 900));
			this.tagPaper = createPaperMaterial(this.tagMap, 'tag');
			this.tagPaper.uniforms.size.value.copy(tagSize);
			this.tagPaper.uniforms.curl.value = 0.03;
			this.tagPaper.uniforms.seed.value = random(this.index + 6) * 10;
			this.tag.material = this.tagPaper.material;
		}

		try {
			const source = sized(this.item.image, _natural.set(this.item.width, this.item.height), photo, this.detail);
			const bitmap = await loader.loadAsync(source);
			if (turn !== this.turn) return (bitmap as ImageBitmap).close();
			this.source = source;
			const texture = photoTexture(bitmap as ImageBitmap, this.maxAnisotropy);
			this.photo = texture;
			this.printPaper.map.value = texture;
			this.loaded = true;
		} catch (error) {
			console.warn(`[Garden] The photo of ${this.item.title} could not be loaded`, error);
		}
		void Promise.all(this.extras.map((extra) => extra.load(this.maxAnisotropy, this.detail)));
	}

	public get paper() {
		return this.printPaper.uniforms;
	}

	public get tagPaperUniforms() {
		return this.tagPaper?.uniforms;
	}

	public get notePaperUniforms() {
		return this.notePaper?.uniforms;
	}

	public dispose() {
		this.turn++;
		release(this.photo);
		this.noteMap?.dispose();
		this.tagMap?.dispose();
		this.tagPaper?.material.dispose();
		this.printPaper.material.dispose();
		this.notePaper?.material.dispose();
		this.extras.forEach((extra) => extra.dispose());
	}
}

export type PrintsFrame = {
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

/** Every print of the path and its note : laid in the grass, the one in front lifted toward the camera on a spring, tilting toward the pointer when hovered. */
export class Prints {
	public readonly group = new Group();
	private prints: Print[] = [];
	private portrait = 0;
	private tagScale = 1;
	private readonly landed: ((x: number, z: number) => void)[] = [];
	/** The sheets coming from below start under the screen */
	private readonly eye = new Vector3();
	private readonly up = new Vector3(0, 1, 0);

	/** Device px per unit on the print held up in front : its photos' size */
	public detail = 400;
	private readonly maxAnisotropy: number;

	constructor(maxAnisotropy = ANISOTROPY) {
		this.maxAnisotropy = Math.min(maxAnisotropy, ANISOTROPY);
		this.group.name = 'Prints';
	}

	public sourceOf(index: number) {
		return this.prints[index]?.source ?? null;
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

	public setItems(items: GardenItem[]) {
		this.prints.forEach((print) => {
			this.group.remove(print.print, print.note, print.tag, ...print.extras.map((extra) => extra.mesh));
			print.dispose();
		});
		this.prints = items.map((item, index) => new Print(item, index, this.maxAnisotropy));
		this.prints.forEach((print) => {
			print.place(this.portrait, this.tagScale);
			this.group.add(print.print, print.note, print.tag, ...print.extras.map((extra) => extra.mesh));
		});
	}

	/** `portrait` : 1 on a portrait screen ; `pixels` : CSS px per unit (a small screen has larger tags) */
	public setScreen(portrait: number, pixels: number) {
		const tagScale = Math.round(MathUtils.clamp(PRINT.tagScreen / Math.max(pixels, 1), 1, PRINT.tagGrowth) * 20) / 20;
		if (portrait === this.portrait && tagScale === this.tagScale) return;
		this.portrait = portrait;
		this.tagScale = tagScale;
		this.prints.forEach((print) => print.place(portrait, tagScale));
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

	/** The sheets held up now (a print and its label) : centre (x, z) and half sizes on the ground, into `out` */
	public held(out: Vector4[]) {
		let slot = 0;
		const add = (mesh: Mesh, size: Vector2) => {
			if (slot >= out.length || !mesh.visible) return;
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
			add(print.print, print.placement.size);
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

	/** Every sheet goes the way it came. `taken` : that print's sheet is gone at once (its photo flies to its project page) */
	public dismiss(taken: number | null = null) {
		this.prints.forEach((print) => {
			// (sent off again while going : the one whose photo flew off stays gone)
			print.taken = print.index === taken || (taken === null && print.leaving && print.taken);
			print.leaving = true;
		});
	}

	/** The print `index` is gone at once (its photo flies to its project page) */
	public take(index: number) {
		const print = this.prints.find((candidate) => candidate.index === index);
		if (print) print.taken = true;
	}

	/** The prints around `position` are held above the screen, until `drop` lets them fall */
	public hold(position: number) {
		const front = Math.round(position);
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
		const front = Math.round(position);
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
		print.lift.value = MathUtils.smoothstep(1 - Math.abs(print.index - position) * 1.25, 0, 1);
		print.lift.velocity = 0;
		// (from where its note is about to show from under it : what is hidden under it is skipped)
		print.drop = RETURN_FROM;
		print.resting = true;
		print.landedOnce = true;
		print.dropDelay = 0;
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

		for (const print of this.prints) {
			const distance = print.index - position;
			const near = Math.abs(distance) < 3.2;
			const shown = near;
			print.note.visible = shown;
			print.print.visible = shown && !print.taken;
			print.tag.visible = shown && !!print.tagPaperUniforms;
			for (const extra of print.extras) extra.mesh.visible = shown && !!extra.placement;
			if (Math.abs(distance) < LOAD) void print.load(this.detail);
			else if (Math.abs(distance) > KEEP) print.unload();
			if (!near) continue;

			const focus = MathUtils.smoothstep(1 - Math.abs(distance) * 1.25, 0, 1);
			spring(print.lift, focus, delta, 1.25, 0.62);
			const lift = MathUtils.clamp(print.lift.value, -0.1, 1.15);
			const hovered = frame.hovered === print.index;
			print.hover = MathUtils.damp(print.hover, hovered ? 1 : 0, 6, delta);
			// (hovered from one of its other pictures, outside it : no turn)
			const relX = (frame.cursor.x - print.screen.x) / print.screen.z;
			const relY = (frame.cursor.y - print.screen.y) / print.screen.w;
			const over = hovered && Math.abs(relX) < 1.25 && Math.abs(relY) < 1.25;
			const across = over ? MathUtils.clamp(relX, -1.2, 1.2) : 0;
			const upward = over ? MathUtils.clamp(relY, -1.2, 1.2) : 0;
			spring(print.tiltX, -upward * 0.2, delta, 1.4, 0.9);
			spring(print.tiltY, across * 0.34, delta, 1.4, 0.9);

			if (print.leaving) print.drop = Math.max(0, print.drop - delta / DEPARTURE);
			else if (print.drop < 1) {
				print.dropDelay -= delta;
				if (print.dropDelay <= 0) print.drop = Math.min(1, print.drop + (delta * print.pace) / ARRIVAL);
			}
			if (print.resting && (print.leaving || print.drop >= STAGES.print[1])) print.resting = false;
			const fall = print.resting ? 0 : away(print.drop, ...STAGES.print);
			// Its photo flown off to its project, nothing is left to slide under : its note, its tag and its pictures go
			// off together instead, as the prints around do
			// (the print taken flies off at once : its note must be under it before the photo has moved away)
			const noteFall = print.taken && print.leaving ? sliding(print.drop, ...STAGES.noteTaken) : sliding(print.drop, ...STAGES.note);
			if (!print.landedOnce && fall < 0.02) {
				print.landedOnce = true;
				this.landed.forEach((callback) => callback(print.placement.print.x, print.placement.print.y));
			}

			if (!print.loaded && print.print.visible && print.drop > 0) print.late = true;
			print.develop = print.loaded ? (print.late ? Math.min(1, print.develop + frame.delta / DEVELOP) : 1) : 0;
			print.paper.develop.value = print.develop;
			print.paper.lying.value = 1 - MathUtils.clamp(lift, 0, 1);
			print.paper.lift.value = print.hover;
			// (still warm while its picture flies back onto it : it cools only once it shows)
			print.thaw = print.taken ? print.thaw : MathUtils.clamp(print.thaw + (hovered ? delta / 2.4 : -delta / 9), 0, 1);
			const rime = frame.winter * (1 - print.thaw * print.thaw * (3 - 2 * print.thaw));
			print.paper.frost.value = rime;
			print.paper.flex.value =
				MathUtils.clamp(Math.abs(frame.speed) * 0.5 + fall * 0.9, 0, 1.2) * (0.3 + lift);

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
			_slid.lerpVectors(placement.note, placement.print, slide);
			this.placeSheet(
				print.note,
				_slid,
				MathUtils.lerp(placement.noteYaw, placement.yaw, slide),
				PATH.rest + 0.07,
				lift * MathUtils.lerp(0.94, 1, slide),
				0,
				print,
				camera,
				0.4
			);
			// (wider than a portrait print, it shrinks as it slides under it, its tag with it : none of it ever shows past
			// the print's edges)
			const { size, noteSize, tagSize } = placement;
			const fits = Math.min(1, (size.x * 0.86) / noteSize.x, (size.y * 0.86) / (noteSize.y + tagSize.y * 2));
			// (under the print while it slides out, over it once out : it rises along the eye's ray, never up the screen)
			this.sink(print.note, 0.08 * MathUtils.smoothstep(noteFall, 0, 0.1));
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
			if (noteFall > 0.999) print.note.visible = print.tag.visible = false;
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
				// (pinned to its note : laid where it lies on it, then carried along as the note slides, turns and leans ;
				// down onto it as it goes under the print, under it as the note is)
				this.placeSheet(_noteAtRest, placement.note, placement.noteYaw, PATH.rest + 0.07, lift * 0.94, 0, print, camera, 0.4);
				// (laid at the note's own height : any height between them, once pinned, would slide it up the note)
				this.placeSheet(print.tag, placement.tag, placement.tagYaw, PATH.rest + 0.07, lift * 0.94, 0, print, camera, 0.4);
				camera.getWorldDirection(_toCamera).negate();
				_undo.copy(_noteAtRest.quaternion).invert();
				_pinned.subVectors(print.tag.position, _noteAtRest.position).applyQuaternion(_undo);
				// (flat on it, as on a project's page : as its leaning turns it, the tag stays on it, never hovering off it ;
				// above the note's curl at its lower edge, which would show through it)
				_pinned.z = 0.007;
				_pinnedTurn.copy(_undo).multiply(print.tag.quaternion);
				print.tag.position
					.copy(_pinned.applyQuaternion(print.note.quaternion).multiplyScalar(print.note.scale.x))
					.add(print.note.position);
				print.tag.scale.copy(print.note.scale);
				print.tag.quaternion.copy(print.note.quaternion).multiply(_pinnedTurn);
				print.tag.position.addScaledVector(_toCamera, print.tagHover * 0.006);
				print.tag.updateMatrixWorld();
				tagUniforms.lying.value = 1 - MathUtils.clamp(lift, 0, 1);
				tagUniforms.lift.value = 0;
			}
			print.print.scale.set(1, 1, 1);
			const noteUniforms = print.notePaperUniforms;
			if (noteUniforms) {
				noteUniforms.lying.value = 1 - MathUtils.clamp(lift, 0, 1);
				// (its ripple only once it is out from under the print : it would cross it, a white line through the photo)
				noteUniforms.flex.value = noteFall * 0.7 * (1 - MathUtils.smoothstep(noteFall, 0.35, 0.75));
				noteUniforms.frost.value = rime;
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
				if (!extra.loaded && extra.mesh.visible) extra.late = true;
				extra.develop = extra.loaded ? (extra.late ? Math.min(1, extra.develop + frame.delta / DEVELOP) : 1) : 0;
				uniforms.develop.value = extra.develop;
				uniforms.lying.value = 1;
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
				const coming = (still: number) => still * still * (3 - 2 * still);
				this.setRect(
					rect++,
					_slid,
					placement.noteSize,
					MathUtils.lerp(placement.noteYaw, placement.yaw, slide),
					Math.max(lift * 0.94, coming(noteFall)),
					(noteFall > 0.995 ? 0 : 1 - coming(noteFall)),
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
						coming(extra.fall),
						(extra.fall > 0.995 ? 0 : 1 - coming(extra.fall)),
						true
					);
				}
			}

			if (Math.abs(distance) < 2.2) {
				quads.push(this.project(print.print, placement.size, print.index, 'print', camera));
				quads.push(this.project(print.note, placement.noteSize, print.index, 'note', camera));
				// (a little larger than it, to be easy to point at : it is small)
				if (print.tag.visible)
					quads.push(this.project(print.tag, _tagReach.copy(placement.tagSize).multiplyScalar(1.3), print.index, 'tag', camera));
				for (const extra of print.extras) {
					if (extra.placement)
						quads.push(this.project(extra.mesh, extra.placement.size, print.index, 'extra', camera));
				}
			}
		}

		for (; rect < MAX_RECTS; rect++) {
			(u.rects.array[rect] as Vector4).set(0, 0, 0, 0);
		}
	}

	/** A point on a print's frame where something may land : its top border or chin (`along` -1..1), followed as it moves */
	public frameSpot(index: number, edge: 'top' | 'chin', along: number) {
		const print = this.prints[index];
		if (!print || !print.print.visible || print.drop < 1 || !print.loaded) return null;
		const { size } = print.placement;
		const y = edge === 'top' ? size.y / 2 - PRINT.border / 2 : -size.y / 2 + PRINT.chin * 0.45;
		const x = along * (size.x / 2 - 0.09);
		return { mesh: print.print, local: new Vector3(x, y, 0.004), size };
	}

	public landable(position: number) {
		return this.prints
			.filter((print) => print.print.visible && print.drop >= 1 && print.loaded && Math.abs(print.index - position) < 1.6)
			.map((print) => print.index);
	}

	public screenOf(index: number) {
		return this.prints[index]?.screen;
	}

	public dispose() {
		this.prints.forEach((print) => print.dispose());
		this.prints = [];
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
		mesh.quaternion.slerpQuaternions(lying, held, amount * amount * (3 - 2 * amount));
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
	private sink(mesh: Mesh, depth: number) {
		mesh.scale.setScalar(1);
		if (depth > 0) {
			_fromEye.subVectors(mesh.position, this.eye);
			_lower.copy(mesh.position).setY(mesh.position.y - depth).sub(this.eye);
			const farther = _fromEye.dot(_lower) / _fromEye.lengthSq();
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
		const width = window.innerWidth;
		const height = window.innerHeight;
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
			photo = [onScreen(u0 - 0.5, v1 - 0.5), onScreen(u1 - 0.5, v1 - 0.5), onScreen(u1 - 0.5, v0 - 0.5), onScreen(u0 - 0.5, v0 - 0.5)];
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
