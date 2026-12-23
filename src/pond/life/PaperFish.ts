import { Discard, Fn, If, abs, attribute, cos, float, floor, fract, fwidth, length, max, min, mix, mod, normalize, select, sin, smoothstep, step, texture, varying, vec2, vec3, vec4 } from 'three/tsl';
import { BufferAttribute, DoubleSide, InstancedBufferGeometry, NodeMaterial } from 'three/webgpu';

import type { Float, Vec2, Vec3, Vec4 } from '../../garden/shared';
import { hash2, type PondMaps } from '../water';

import { underWater, veiled } from './light';
import { SKIN } from './species';

/**
 * On the 1st of April, the pond's fish are « poissons d'avril » : each cut out of coloured paper, its scales and its smile
 * drawn on it with a pen, a strip of tape still on its back. They swim as the others do, given the same instances.
 */

/** The scissors' way round it, its back then its belly : how far along it (0 its nose, 1 where its tail starts), how far out */
const BACK = [
	[0, 0.012], [0.03, 0.062], [0.1, 0.132], [0.2, 0.186], [0.3, 0.208], [0.36, 0.296], [0.44, 0.318], [0.56, 0.262], [0.62, 0.19],
	[0.76, 0.122], [0.9, 0.062], [0.97, 0.056], [1.08, 0.145], [1.2, 0.245], [1.3, 0.285]
] as const;
const BELLY = [
	[0, 0.012], [0.04, 0.066], [0.12, 0.14], [0.24, 0.2], [0.36, 0.214], [0.46, 0.2], [0.5, 0.262], [0.6, 0.256], [0.65, 0.168],
	[0.78, 0.112], [0.9, 0.06], [0.97, 0.054], [1.08, 0.135], [1.2, 0.235], [1.3, 0.272]
] as const;
/** How deep its tail is notched */
const NOTCH = 0.13;
/** The room it takes, in rounds along it : how far along (as its cut), how wide */
const ROUNDS = [
	[0.1, 0.16], [0.42, 0.28], [0.78, 0.15], [1.17, 0.25]
] as const;
/** Between two of them (m) ; how fast they part (1/s), at most (m/s, rad/s) ; how many times over in a frame : in a crowd, one slid aside meets the next */
const APART = { gap: 0.016, eager: 12, slide: 0.8, swing: 1.4, times: 4 } as const;
/** Turned over like a page : how far to the other side it has to head (the sine of it), how long it takes (s) */
const PAGE = { from: 0.24, lasts: 0.85 } as const;

/** What a sheet needs to know of itself */
type Sheet = { x: number; z: number; heading: number; length: number; speed: number; way: 'out' | 'down' | null; page: number; faces: number };

/** Its back always up on the screen : heading the other way, it turns over, as a page does, and shows its other face */
export const turnPage = (fish: Sheet, dt: number) => {
	const across = Math.sin(fish.heading);
	if (Math.abs(across) > PAGE.from) fish.faces = across > 0 ? 0 : 1;
	fish.page += Math.max(-dt / PAGE.lasts, Math.min(dt / PAGE.lasts, fish.faces - fish.page));
};

/**
 * Flat and wide, all of them just under the face : they would run through one another. Each where it touches another is
 * slid aside, and swung round, the smaller the more ; what it swims into slows it down
 */
export const partSheets = (all: readonly Sheet[], delta: number) => {
	const dt = delta / APART.times;
	for (let i = 0; i < APART.times; i++) slideApart(all, dt);
};

const slideApart = (all: readonly Sheet[], dt: number) => {
	const eager = 1 - Math.exp(-dt * APART.eager * APART.times);
	for (let i = 0; i < all.length; i++)
		for (let j = i + 1; j < all.length; j++) {
			const [a, b] = [all[i], all[j]];
			if (a.way === 'down' || b.way === 'down' || Math.hypot(a.x - b.x, a.z - b.z) > (a.length + b.length) * 1.2) continue;
			const [ax, az, bx, bz] = [Math.sin(a.heading), Math.cos(a.heading), Math.sin(b.heading), Math.cos(b.heading)];
			// (where they are the most into each other)
			let into = 0;
			let [nx, nz, armA, armB] = [0, 0, 0, 0];
			for (const [u, wide] of ROUNDS)
				for (const [v, broad] of ROUNDS) {
					const [atA, atB] = [(0.3 - u) * a.length, (0.3 - v) * b.length];
					const dx = a.x + ax * atA - b.x - bx * atB;
					const dz = a.z + az * atA - b.z - bz * atB;
					const far = Math.hypot(dx, dz) || 1e-4;
					const over = wide * a.length + broad * b.length + APART.gap - far;
					if (over > into) [into, nx, nz, armA, armB] = [over, dx / far, dz / far, atA, atB];
				}
			if (!into) continue;
			const share = b.length ** 2 / (a.length ** 2 + b.length ** 2);
			for (const [fish, sign, part, arm, sx, sz] of [[a, 1, share, armA, ax, az], [b, -1, 1 - share, armB, bx, bz]] as const) {
				const gone = Math.min(into * part * eager, APART.slide * dt);
				fish.x += nx * sign * gone;
				fish.z += nz * sign * gone;
				const swing = ((nx * sz - nz * sx) * sign * gone * arm) / (fish.length ** 2 * 0.25);
				fish.heading += Math.max(-APART.swing * dt, Math.min(APART.swing * dt, swing));
				const against = -(nx * sx + nz * sz) * sign;
				if (against > 0) fish.speed *= Math.exp(-dt * 9 * against);
			}
		}
};

const outAt = (way: readonly (readonly [number, number])[], u: number) => {
	const k = Math.max(1, way.findIndex(([at]) => at >= u));
	const [[a, from], [b, to]] = [way[k - 1], way[k]];
	return from + ((to - from) * (u - a)) / (b - a);
};

export function paperGeometry() {
	/** Along it, across it (both as shares of its length), how far from the cut */
	const at: number[] = [];
	const part: number[] = [];
	const index: number[] = [];
	// (a row at each of the scissors' turns : its outline stays as cut)
	const rows = [...new Set<number>([...BACK, ...BELLY].map(([u]): number => u).concat(Array.from({ length: 27 }, (_, i) => i * 0.05)))].sort((a, b) => a - b);
	const across = 12;
	rows.forEach((u, i) => {
		for (let j = 0; j <= across; j++) {
			const a = (j / across) * 2 - 1;
			const out = outAt(a > 0 ? BACK : BELLY, u);
			const tail = Math.max(0, (u - 1) / 0.3);
			at.push(u - (1 - Math.abs(a)) * NOTCH * tail ** 2, a * out, (1 - Math.abs(a)) * out);
			part.push(0);
			if (i && j) {
				const k = i * (across + 1) + j;
				index.push(k - across - 2, k - across - 1, k - 1, k - 1, k - across - 1, k);
			}
		}
	});
	// (its strip of tape, across its back)
	const start = part.length;
	const [c, s] = [Math.cos(0.32), Math.sin(0.32)];
	for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
		const [long, wide] = [x * 0.13, y * 0.042];
		at.push(0.3 + long * s + wide * c, 0.175 + long * c - wide * s, y);
		part.push(1 + (x + 1) / 2);
	}
	index.push(start, start + 1, start + 2, start, start + 2, start + 3);
	const geometry = new InstancedBufferGeometry();
	geometry.setAttribute('position', new BufferAttribute(new Float32Array(at.length), 3));
	geometry.setAttribute('paperAt', new BufferAttribute(new Float32Array(at), 3));
	geometry.setAttribute('paperPart', new BufferAttribute(new Float32Array(part), 1));
	geometry.setIndex(index);
	return geometry;
}

const PAPERS = [
	[0.95, 0.17, 0.1],
	[1, 0.66, 0.05],
	[0.3, 0.68, 1],
	[1, 0.38, 0.52],
	[0.38, 0.76, 0.3],
	[0.96, 0.93, 0.84],
	[1, 0.36, 0.05]
] as const;

export function paperMaterial(maps: PondMaps) {
	const material = veiled(new NodeMaterial());
	material.side = DoubleSide;
	// (one sheet over another, whole, never one through the other)
	material.depthWrite = false;
	const at = attribute('paperAt', 'vec3') as Vec3;
	const part = attribute('paperPart', 'float') as Float;
	const body = attribute('fishBody', 'vec4') as Vec4;
	const motion = attribute('fishMotion', 'vec4') as Vec4;
	const pose = attribute('fishPose', 'vec4') as Vec4;
	const L = motion.z;
	const [phase, heading, pitch] = [motion.x, body.w, pose.x];
	const u = at.x as Float;
	const level = vec3(sin(heading), 0, cos(heading));
	const ahead = level.mul(cos(pitch)).sub(vec3(0, sin(pitch), 0));
	const right = vec3(cos(heading), 0, sin(heading).negate());
	const up = level.mul(sin(pitch)).add(vec3(0, cos(pitch), 0));
	const taped = step(0.5, part);
	// (turning over, it stands on its edge for a moment, less than it would : never out of the water)
	const page = pose.w.mul(Math.PI);
	const abreast = right.mul(cos(page)).sub(up.mul(sin(page).mul(0.4)));
	// (a sheet : it hardly bends in its own plane, it ripples up and down as the water runs along it)
	const bent = (along: Float) => {
		const behind = max(along.sub(0.3), 0);
		return behind.mul(behind).mul(sin(phase.sub(along.mul(3.4))).mul(0.12).add(pose.z.mul(0.2))) as Float;
	};
	const waved = (along: Float) => sin(phase.mul(0.8).sub(along.mul(5.5))).mul(along.mul(0.022).add(0.008)) as Float;
	const slope = waved(u.add(0.02) as Float).sub(waved(u.sub(0.02) as Float)).div(0.04);
	// (nearer the face than the living : paper floats)
	const depth = min(body.y, body.y.mul(0.12).add(0.01));
	const sunk = mix(depth, body.y, smoothstep(0.02, 0.3, pitch)) as Float;
	const rise = waved(u).add(taped.mul(0.006)).mul(L);
	// (creased along its middle, once folded in two)
	const crease = abs(at.y).mul(-0.1).mul(L);
	material.positionNode = vec3(body.x, sunk.mul(-0.75), body.z)
		.add(right.mul(bent(u).mul(L)))
		.add(abreast.mul(at.y.mul(L)))
		.add(up.mul(rise.add(crease)))
		.add(ahead.mul(float(0.3).sub(u).mul(L)));
	const vAt = varying(at) as Vec3;
	const vPart = varying(part) as Float;
	const vNormal = varying(up.add(ahead.mul(slope)).add(right.mul(at.y.sign().mul(cos(page)).mul(0.14).add(sin(page).mul(0.5))))) as Vec3;
	const vDepth = varying(sunk.sub(rise)) as Float;
	const vKind = varying(motion.w) as Float;

	material.fragmentNode = Fn(() => {
		const [along, across, cut] = [vAt.x, vAt.y, vAt.z];
		const kind = floor(vKind.add(0.001));
		const seed = fract(vKind);
		const isTape = step(0.5, vPart);
		const p = vec2(along, across) as Vec2;
		const colour = vec3(...PAPERS[0]).toVar();
		const pick = floor(fract(seed.mul(17.3).add(kind.mul(0.37))).mul(PAPERS.length));
		PAPERS.forEach((paper, i) => {
			if (i) colour.assign(select(abs(pick.sub(i)).lessThan(0.5), vec3(...paper), colour));
		});
		colour.assign(select(abs(kind.sub(SKIN.golden)).lessThan(0.5), vec3(1.25, 0.86, 0.2), colour));
		const fibre = texture(maps.noise, p.mul(3).add(seed.mul(9)) as Vec2).r.sub(0.5);
		const speck = texture(maps.noise, p.mul(9).add(seed.mul(5)) as Vec2).g.sub(0.5);
		colour.mulAssign(fibre.mul(0.12).add(speck.mul(0.1)).add(1));

		// The pen : its lines as thick wherever they run, a little shaky, thinner than a pixel never
		const shake = speck.mul(0.007);
		const thin = fwidth(along).max(fwidth(across)).max(1e-4);
		const pen = (d: Float, wide = 0.0065) => smoothstep(thin.add(wide), max(float(wide).sub(thin), 0), abs(d.add(shake))).mul(min(float(wide).mul(2.2).div(thin), 1)) as Float;
		const ink = float(0).toVar();
		const draw = (much: Float) => ink.assign(max(ink, much));
		// (its scales, row after row)
		const long = along.sub(0.34).div(0.082);
		const column = floor(long);
		const girth = across.div(0.088).add(mod(column, 2).mul(0.5));
		const over = length(vec2(fract(long), fract(girth).sub(0.5).mul(1.9)));
		const field = smoothstep(0.33, 0.35, along).mul(smoothstep(0.86, 0.84, along)).mul(smoothstep(0.03, 0.045, cut)).mul(smoothstep(0.19, 0.175, abs(across)));
		draw(pen(over.sub(0.9).mul(0.082) as Float, 0.0045).mul(step(over, 1.02)).mul(field));
		// (its gill, its smile, the strokes of its tail and its fins)
		const gill = length(p.sub(vec2(0.12, 0))).sub(0.17);
		draw(pen(gill as Float).mul(step(0.2, along)).mul(step(abs(across), 0.13)));
		const smile = length(p.sub(vec2(0.105, 0.012))).sub(0.066);
		draw(pen(smile as Float, 0.0055).mul(step(across, -0.022)).mul(step(along, 0.125)));
		const rays = fract(across.div(along.sub(0.86).max(0.02)).mul(5.2)).sub(0.5).mul(along.sub(0.86)).div(5.2);
		draw(pen(rays as Float, 0.004).mul(smoothstep(1.03, 1.05, along)).mul(smoothstep(0.02, 0.035, cut)).mul(0.8));
		const fins = fract(along.add(abs(across).mul(-0.35)).div(0.04)).sub(0.5).mul(0.04);
		draw(pen(fins as Float, 0.004).mul(smoothstep(0.212, 0.222, abs(across))).mul(step(along, 0.7)).mul(smoothstep(0.012, 0.022, cut)).mul(0.8));
		// (all round it, just inside the cut)
		draw(pen(cut.sub(0.017) as Float, 0.005));
		colour.assign(mix(colour, vec3(0.05, 0.055, 0.09), ink.mul(0.88)));
		// (its eye : round, white, looking at you)
		const eyeOff = length(p.sub(vec2(0.128, 0.052)));
		const sharp = (r: number) => smoothstep(float(r).add(thin), float(r).sub(thin), eyeOff);
		colour.assign(mix(colour, vec3(0.05, 0.055, 0.09), sharp(0.042)));
		colour.assign(mix(colour, vec3(0.96), sharp(0.033)));
		colour.assign(mix(colour, vec3(0.03, 0.03, 0.05), sharp(0.018)));
		// (the paper's own white where it was cut)
		colour.assign(mix(colour, vec3(0.95, 0.94, 0.9), smoothstep(0.0055, 0.002, cut).mul(0.7)));
		// (its tape : clear, a little milky, its ends torn)
		const end = vPart.sub(1.5).abs().mul(2);
		const torn = hash2(vec2(floor(vAt.z.mul(5)), seed.mul(40)) as Vec2, 5).mul(0.09);
		colour.assign(mix(colour, vec3(0.93, 0.92, 0.84), isTape));

		colour.mulAssign(1.3);
		const n = normalize(vNormal.add(vec3(fibre, 0, speck).mul(0.16))) as Vec3;
		const lit = underWater(maps, colour as unknown as Vec3, n, vDepth, mix(float(0.12), float(1.3), isTape) as Float);
		const seen = lit.seen.mul(mix(float(1), step(end, float(0.97).sub(torn)).mul(0.5), isTape));
		If(seen.lessThan(0.01), () => {
			Discard();
		});
		return vec4(lit.color, seen);
	})();
	return material;
}
