import { quadTransform } from '../garden/quad';
import { ease } from './math';

/**
 * A picture flying from a page to the next : a print of the home that grows into the first picture of its project.
 * It lives on the body, outside the app the router swaps, so it survives the change of page. Its four corners follow
 * their target with a spring : from where the print lies (in perspective) to an upright place guessed ahead, then, once
 * the page is there, to the picture itself, wherever it turns out to be. Nothing jumps, nothing cuts.
 */
type Points = [number, number][];
/** A white frame around the picture : fractions of its size (left, top, right, bottom) */
type Frame = [number, number, number, number];
/**
 * How a print of the garden shows its photo, in linear light : each channel multiplied by `gain`, then `lift` added
 * (its gloss, the light of the lawn). The picture takes it on as it flies to a print, and leaves it flying from one :
 * where it gives way, the two look the same
 */
export type Look = { gain: [number, number, number]; lift: [number, number, number] };

type Flight = {
	element: HTMLDivElement;
	frame: HTMLDivElement;
	/** Its frame, and the one it turns into as it lands (the picture's it lands on) */
	border: Frame;
	borderGoal: Frame;
	points: number[];
	velocity: number[];
	target: () => Points | null;
	landing: {
		resolve: () => void;
		settled: number;
		since: number;
		ready: boolean;
		/** It gives way at once, once exactly over what it lands on (a print of the garden, which takes its place) */
		instant: boolean;
		/** Drawn onto it from then on (ms) : the last of the way, whatever the spring still has to go */
		snapping: number;
	} | null;
	/** Given way : the frames it still stays (what took its place may only show at the next one) */
	handing: number;
	/** Landed : it fades away over what it landed on (when it began, ms) */
	leaving: number;
	started: number;
	/** Its white frame stays (the picture it lands on wears it) */
	keepFrame: boolean;
	/** Its picture under the look it leaves (`from`) and the one it takes on (`to`) as it goes : none is the picture as it is */
	toned: { from: HTMLCanvasElement | null; to: HTMLCanvasElement | null };
	/**
	 * The shape of its picture (width / height) as it leaves and as it lands : its box has it, whatever the perspective
	 * of its corners (the picture fills its box as the print's photo fills its own, `cover`)
	 */
	aspect: { from: number; to: number };
	/** How far it has come (0..1, never back) : how much of its new look, and of its new shape, it has */
	come: number;
	/** How far it was from where it heads, when it began heading there (px) */
	span: number;
	last: number;
	raf: number;
};

/** The spring : how fast it follows (rad/s), critically damped ; how long the print's white frame takes to go (s) */
const OMEGA = 6.2;
const FRAME_FADE = 0.55;
/** Landed : how long it takes to give way to what it landed on (s) ; how long it may follow a target still moving (s) */
const FADE_OUT = 0.2;
const LANDING_MOST = 1.1;
/** Landing on a print : drawn onto it over the last of its way (s), from this near (px), or after this long (s) */
const SNAP = 0.32;
const SNAP_NEAR = 28;
const SNAP_AFTER = 0.45;
/** Given way : the frames it stays over what took its place (the garden draws it on its own frame) */
const HANDING = 2;
/** Given up if its page never comes (ms) */
const TIMEOUT = 9000;

let flight: Flight | null = null;

const flatten = (points: Points) => points.flatMap(([x, y]) => [x, y]);
export const rectPoints = (rect: { left: number; top: number; width: number; height: number }): Points => [
	[rect.left, rect.top],
	[rect.left + rect.width, rect.top],
	[rect.left + rect.width, rect.top + rect.height],
	[rect.left, rect.top + rect.height]
];

const setBorder = (element: HTMLElement, [left, top, right, bottom]: Frame) =>
	Object.assign(element.style, {
		left: `${-left * 100}%`,
		top: `${-top * 100}%`,
		right: `${-right * 100}%`,
		bottom: `${-bottom * 100}%`
	});

/** The longest side a picture wearing a look is drawn at (px) : a print's photo on screen, about */
const TONED_MOST = 720;
const toLinear = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const toSrgb = (value: number) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);
/**
 * `image` (there, and open to reading : `crossOrigin`) drawn once as it is under a look, into `canvas`. A filter over
 * the picture did it on the fly (SVG, the only one in linear light) : redone every frame as its box changed size, it
 * held an iPhone at 35 frames a second all the way
 */
const drawToned = (canvas: HTMLCanvasElement, image: HTMLImageElement, look: Look) => {
	const scale = Math.min(1, TONED_MOST / Math.max(image.naturalWidth, image.naturalHeight, 1));
	canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
	canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
	const context = canvas.getContext('2d');
	if (!context) return;
	context.drawImage(image, 0, 0, canvas.width, canvas.height);
	const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
	const { data } = pixels;
	const [red, green, blue] = look.gain.map((gain, i) =>
		Uint8ClampedArray.from({ length: 256 }, (_, value) =>
			toSrgb(Math.min(1, Math.max(0, toLinear(value / 255) * gain + look.lift[i]))) * 255
		)
	);
	for (let i = 0; i < data.length; i += 4) {
		data[i] = red[data[i]];
		data[i + 1] = green[data[i + 1]];
		data[i + 2] = blue[data[i + 2]];
	}
	context.putImageData(pixels, 0, 0);
};
/** The picture under the look it leaves fades off it, under the one it takes on fades in over it */
const setLook = (current: Flight) => {
	if (current.toned.from) current.toned.from.style.opacity = String(current.toned.to ? 1 : 1 - current.come);
	if (current.toned.to) current.toned.to.style.opacity = String(current.come);
};

const render = (current: Flight, p = current.points) => {
	const { from, to } = current.aspect;
	const aspect = Math.exp(Math.log(from) + (Math.log(to) - Math.log(from)) * current.come);
	const points: Points = [
		[p[0], p[1]],
		[p[2], p[3]],
		[p[4], p[5]],
		[p[6], p[7]]
	];
	const width = (Math.hypot(p[2] - p[0], p[3] - p[1]) + Math.hypot(p[4] - p[6], p[5] - p[7])) / 2;
	const height = width / aspect;
	const transform = quadTransform(width, height, points);
	if (!transform) return;
	current.element.style.width = `${width}px`;
	current.element.style.height = `${height}px`;
	current.element.style.transform = transform;
};

const end = () => {
	if (!flight) return;
	cancelAnimationFrame(flight.raf);
	flight.element.remove();
	if (!flight.leaving) flight.landing?.resolve();
	flight = null;
};

const tick = (now: number) => {
	const current = flight;
	if (!current) return;
	// Given way : it stays a frame or two over what took its place, then goes
	if (current.handing) {
		current.handing -= 1;
		if (!current.handing) return end();
		current.raf = requestAnimationFrame(tick);
		return;
	}
	const delta = Math.min((now - current.last) / 1000, 1 / 30);
	current.last = now;
	const target = current.target();
	let far = 0;
	let goal: number[] | null = null;
	if (target) {
		goal = flatten(target);
		for (let i = 0; i < 8; i++) {
			const accel = (goal[i] - current.points[i]) * OMEGA * OMEGA - current.velocity[i] * 2 * OMEGA;
			current.velocity[i] += accel * delta;
			current.points[i] += current.velocity[i] * delta;
			far = Math.max(far, Math.abs(goal[i] - current.points[i]));
		}
		if (!current.span) current.span = Math.max(far, 1);
	}
	if (!current.keepFrame)
		current.frame.style.opacity = String(Math.max(0, 1 - (now - current.started) / 1000 / FRAME_FADE));
	else if (current.border.some((value, i) => value !== current.borderGoal[i])) {
		const follow = 1 - Math.exp(-delta * OMEGA);
		current.border = current.border.map((value, i) => {
			const goal = current.borderGoal[i];
			return Math.abs(goal - value) < 1e-4 ? goal : value + (goal - value) * follow;
		}) as Frame;
		setBorder(current.frame, current.border);
	}

	// Landing on a print : once it is ready (near enough, or after a while), drawn onto it over the last of the way,
	// its frame and its look with it ; there, it gives way at once : no fade, the print is the same picture
	const landing = current.landing;
	let snap = 0;
	if (landing?.instant && landing.ready && goal) {
		if (!landing.snapping && (far < SNAP_NEAR || (now - landing.since) / 1000 > SNAP_AFTER)) landing.snapping = now;
		if (landing.snapping) {
			snap = ease((now - landing.snapping) / 1000 / SNAP);
		}
	}
	if (current.span) current.come = Math.max(current.come, 1 - far / current.span, snap);
	if (snap > 0 && goal) {
		const drawn = current.points.map((value, i) => value + (goal[i] - value) * snap);
		if (snap >= 1) {
			current.border = [...current.borderGoal] as Frame;
			setBorder(current.frame, current.border);
		}
		render(current, drawn);
	} else render(current);
	setLook(current);
	if (snap >= 1 && landing) {
		current.come = 1;
		setLook(current);
		current.landing = null;
		current.handing = HANDING;
		landing.resolve();
		current.raf = requestAnimationFrame(tick);
		return;
	}

	// Landed : on its picture (a few frames in a row : the page may still be settling under it), or near enough to one
	// that never stops moving ; what it landed on shows under it, and it fades away
	if (current.leaving) {
		const left = 1 - (now - current.leaving) / 1000 / FADE_OUT;
		if (left <= 0) return end();
		current.element.style.opacity = String(left);
	} else if (landing && !landing.instant) {
		landing.settled = target && far < 1 ? landing.settled + 1 : 0;
		// (not before what it lands on is ready to show : its photo there, lit, the moment it fades)
		if (!landing.ready) landing.settled = Math.min(landing.settled, 3);
		const long = (now - landing.since) / 1000 > LANDING_MOST;
		if (landing.ready && (landing.settled > 3 || (long && target && far < 10))) {
			current.leaving = now;
			current.come = 1;
			setLook(current);
			landing.resolve();
		}
	}
	if (now - current.started > TIMEOUT) return end();
	current.raf = requestAnimationFrame(tick);
};

export const flying = () => !!flight;

/**
 * Takes off : `points` are the four corners of the picture on screen (top left, top right, bottom right, bottom
 * left), `frame` the white border of the print around it (fractions of the picture's size : left, top, right, bottom),
 * `toward` where it should head for meanwhile (an upright place, px, or four corners), `keepFrame` : its frame stays
 * (otherwise it fades away as it flies). Resolves once it shows (its picture there)
 */
export function startFlight(options: {
	src: string;
	/**
	 * The same picture, larger (the size it lands at) : it comes over the first once it is loaded. With its `srcset` and
	 * `sizes`, the file the page it lands on takes (`stageSources`)
	 */
	sharp?: string | { src: string; srcset?: string; sizes?: string };
	points: Points;
	frame?: Frame;
	toward: { left: number; top: number; width: number; height: number } | Points;
	/** The frame it turns into as it heads there */
	frameGoal?: Frame;
	keepFrame?: boolean;
	/** The look it leaves and the one it takes on as it flies (a print's : `printLook`) */
	look?: { from: Look | null; to: Look | null };
	/** The shape of its picture as it leaves (by default its corners'), and as it lands (by default the same) */
	aspect?: number;
	aspectGoal?: number;
}) {
	end();
	const element = document.createElement('div');
	const frame = document.createElement('div');
	const image = document.createElement('img');
	image.draggable = false;
	Object.assign(element.style, {
		position: 'fixed',
		left: '0',
		top: '0',
		zIndex: '25',
		transformOrigin: '0 0',
		pointerEvents: 'none',
		willChange: 'transform'
	});
	const border: Frame = options.frame ?? [0, 0, 0, 0];
	setBorder(frame, border);
	Object.assign(frame.style, {
		position: 'absolute',
		background: '#f6f3ec',
		borderRadius: '2px',
		boxShadow: '0 18px 40px -18px rgba(28, 27, 25, 0.5)'
	});
	Object.assign(image.style, {
		position: 'absolute',
		inset: '0',
		width: '100%',
		height: '100%',
		objectFit: 'cover',
		display: 'block'
	});
	image.src = options.src;
	image.alt = '';
	image.decoding = 'sync';
	// (unseen until its picture is there : never an empty frame for a moment)
	element.style.visibility = 'hidden';
	element.setAttribute('aria-hidden', 'true');
	element.append(frame, image);
	const sharpSource = typeof options.sharp === 'string' ? { src: options.sharp } : options.sharp;
	if (sharpSource && sharpSource.src !== options.src) {
		const sharp = image.cloneNode() as HTMLImageElement;
		sharp.style.opacity = '0';
		sharp.style.transition = 'opacity 0.3s linear';
		sharp.decoding = 'async';
		if (sharpSource.srcset) {
			sharp.sizes = sharpSource.sizes ?? '';
			sharp.srcset = sharpSource.srcset;
		}
		sharp.src = sharpSource.src;
		void sharp
			.decode()
			.then(() => (sharp.style.opacity = '1'))
			.catch(() => sharp.remove());
		element.append(sharp);
	}
	// (over its pictures ; until it is drawn, or should the file not let itself be read, the picture as it is)
	const tonedLayer = (look?: Look | null) => {
		if (!look) return null;
		const canvas = document.createElement('canvas');
		canvas.style.cssText = image.style.cssText;
		canvas.style.willChange = 'opacity';
		element.append(canvas);
		return canvas;
	};
	const toned = { from: tonedLayer(options.look?.from), to: tonedLayer(options.look?.to) };
	const tone = async () => {
		const { from, to } = options.look ?? {};
		if (!from && !to) return;
		const source = new Image();
		source.crossOrigin = 'anonymous';
		source.src = options.src;
		await source.decode();
		if (toned.from && from) drawToned(toned.from, source, from);
		if (toned.to && to) drawToned(toned.to, source, to);
	};
	// (leaving a print, it shows with its look from the first frame ; taking one on, it has the whole way)
	const toning = tone().catch(() => undefined);
	document.body.append(element);

	const now = performance.now();
	const toward = Array.isArray(options.toward) ? options.toward : rectPoints(options.toward);
	const [tl, tr, , bl] = options.points;
	const aspect = options.aspect ?? Math.hypot(tr[0] - tl[0], tr[1] - tl[1]) / Math.max(1, Math.hypot(bl[0] - tl[0], bl[1] - tl[1]));
	flight = {
		element,
		frame,
		border,
		borderGoal: options.frameGoal ?? border,
		points: flatten(options.points),
		velocity: Array.from({ length: 8 }, () => 0),
		target: () => toward,
		landing: null,
		leaving: 0,
		started: now,
		keepFrame: !!options.keepFrame,
		toned,
		aspect: { from: aspect, to: options.aspectGoal ?? aspect },
		come: 0,
		span: 0,
		handing: 0,
		last: now,
		raf: 0
	};
	render(flight);
	setLook(flight);
	flight.raf = requestAnimationFrame(tick);
	return image
		.decode()
		.catch(() => undefined)
		.then(() => (toned.from ? toning : undefined))
		.then(() => {
			element.style.visibility = '';
		});
}

/**
 * Lands on `element` (it follows it, should the page move under it), its frame turning into `frame` : resolves once
 * it lies exactly over it
 */
export function landFlight(element: HTMLElement, frame?: Frame) {
	if (flight && element.offsetWidth && element.offsetHeight) flight.aspect.to = element.offsetWidth / element.offsetHeight;
	return landFlightOn(() => (element.isConnected ? rectPoints(element.getBoundingClientRect()) : null), frame);
}

/**
 * Lands on the four corners `target` gives, every frame (a print of the home, in perspective, as the garden lays it
 * out : null while it is not there yet) : resolves once it lies exactly over them, and `ready` has come. `instant` :
 * drawn onto them over the last of its way, it gives way at once there (what it lands on takes its place)
 */
export function landFlightOn(target: () => Points | null, frame?: Frame, ready?: Promise<unknown>, instant = false) {
	return new Promise<void>((resolve) => {
		if (!flight) return resolve();
		flight.target = target;
		if (frame) flight.borderGoal = frame;
		const landing = { resolve, settled: 0, since: performance.now(), ready: !ready, instant, snapping: 0 };
		flight.landing = landing;
		void ready?.finally(() => (landing.ready = true));
	});
}

/**
 * Four corners (clockwise from top left) reshaped to `aspect` (width / height), about their middle, keeping their
 * area and their turn : null when they have it already
 */
export function reshape(points: Points, aspect: number): Points | null {
	const [tl, tr, br, bl] = points;
	const across = [(tr[0] - tl[0] + br[0] - bl[0]) / 2, (tr[1] - tl[1] + br[1] - bl[1]) / 2];
	const down = [(bl[0] - tl[0] + br[0] - tr[0]) / 2, (bl[1] - tl[1] + br[1] - tr[1]) / 2];
	const width = Math.hypot(across[0], across[1]);
	const height = Math.hypot(down[0], down[1]);
	if (!width || !height) return null;
	const ratio = aspect / (width / height);
	if (Math.abs(ratio - 1) < 0.02) return null;
	const middle = [(tl[0] + tr[0] + br[0] + bl[0]) / 4, (tl[1] + tr[1] + br[1] + bl[1]) / 4];
	const u = [across[0] / width, across[1] / width];
	const v = [down[0] / height, down[1] / height];
	const wider = Math.sqrt(ratio);
	return points.map(([x, y]) => {
		const dx = x - middle[0];
		const dy = y - middle[1];
		const along = (dx * u[0] + dy * u[1]) * wider;
		const deep = (dx * v[0] + dy * v[1]) / wider;
		return [middle[0] + along * u[0] + deep * v[0], middle[1] + along * u[1] + deep * v[1]];
	}) as Points;
}

/** Gives up (the page it was heading for never came) */
export const cancelFlight = end;
