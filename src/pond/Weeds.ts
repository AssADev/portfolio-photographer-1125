import {
	Fn,
	abs,
	attribute,
	cameraPosition,
	cos,
	exp,
	float,
	length,
	max,
	mix,
	normalize,
	positionWorld,
	sin,
	smoothstep,
	uniform,
	varying,
	vec2,
	vec3,
	vec4
} from 'three/tsl';
import {
	BufferAttribute,
	DoubleSide,
	DynamicDrawUsage,
	InstancedBufferAttribute,
	InstancedBufferGeometry,
	MathUtils,
	Mesh,
	NodeMaterial,
	Vector3
} from 'three/webgpu';

import type { Season } from '../garden/seasons';
import type { Float, Vec2, Vec3, Vec4 } from '../garden/shared';
import { depthAt } from './field';
import { veiled } from './life/light';
import { pu } from './looks';

/** Blades at once, at most (all those a wide screen shows : one short, tufts came and went as it scrolled) ; how many pieces each */
const MAX = 1600;
const PIECES = 10;
/** One tuft at most per square of this side (m) ; how far past the screen they still grow (m) */
const CELL = 0.3;
const MARGIN = 0.75;
/** A tuft : how many blades, how far round its middle (m) ; a blade's length, its half width (m) */
const TUFT = { blades: [6, 12], round: [0.02, 0.07], length: [0.28, 0.58], width: [0.0042, 0.0082] } as const;
/** Where they root : neither in the shallows nor where no light goes (m of water) */
const ROOTS = [0.3, 1.2] as const;
/** By season : how long they stand (a share), how rusty */
const STATES: Record<Season, [lush: number, rust: number]> = {
	spring: [0.8, 0],
	summer: [1, 0.08],
	autumn: [0.85, 0.6],
	winter: [0.5, 0.8]
};
/** How long they take to come up out of the dark, once there (s, two thirds of the way) */
const DAWNS = 2.4;
/** How far round the pointer they lean away (m) */
const STIR = 0.24;

const random = (x: number, z: number, salt: number) => {
	let h = Math.imul(x + 4096, 374761393) ^ Math.imul(z + 65536, 668265263) ^ Math.imul(salt + 11, 2147483629);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h = Math.imul(h ^ (h >>> 16), 2246822519);
	return ((h ^ (h >>> 13)) >>> 0) / 2 ** 32;
};
const among = ([least, most]: readonly [number, number], t: number) => least + (most - least) * t;

/**
 * The eelgrass rooted in the pond's bed, in tufts, here and there : long ribbons lying this way and that,
 * each tuft its own way, winding, veiled by the water, that give way a little to the pointer. Each tuft has its place in the pond (told by its square
 * alone) : those the page scrolls to are there already, none ever comes up before one's eyes.
 */
export class Weeds {
	public readonly mesh: Mesh;
	private readonly geometry = new InstancedBufferGeometry();
	private readonly roots = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
	private readonly forms = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
	private readonly lush = uniform(1);
	private readonly rust = uniform(0);
	/** Come up yet, from the dark of the water (0..1) : never all at once */
	private readonly there = uniform(0);
	/** Where the pointer stirs them (x, z), how much (0..1) */
	private readonly stir = uniform(new Vector3());
	/** The squares last sown */
	private sown = '';
	private settled = false;
	/** The feet of the tufts there */
	private readonly tufts: [x: number, z: number][] = [];

	constructor() {
		const along: number[] = [];
		const side: number[] = [];
		const index: number[] = [];
		for (let i = 0; i <= PIECES; i++) {
			along.push(i / PIECES, i / PIECES);
			side.push(-1, 1);
			const a = i * 2;
			if (i < PIECES) index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
		}
		this.geometry.setAttribute('position', new BufferAttribute(new Float32Array(along.length * 3), 3));
		this.geometry.setAttribute('along', new BufferAttribute(new Float32Array(along), 1));
		this.geometry.setAttribute('side', new BufferAttribute(new Float32Array(side), 1));
		this.geometry.setIndex(index);
		for (const buffer of [this.roots, this.forms]) buffer.setUsage(DynamicDrawUsage);
		this.geometry.setAttribute('weedRoot', this.roots);
		this.geometry.setAttribute('weedForm', this.forms);
		this.geometry.instanceCount = 0;
		this.mesh = new Mesh(this.geometry, this.material());
		this.mesh.frustumCulled = false;
		this.mesh.name = 'PondWeeds';
		// (over the shadows on the bed, under all that swims)
		this.mesh.renderOrder = 1.5;
	}

	/** The feet of the tufts in sight or near it */
	public get feet() {
		return this.tufts;
	}

	public update(
		delta: number,
		season: Season,
		view: { left: number; right: number; top: number; bottom: number },
		pointer: { x: number; z: number } | null
	) {
		const [lush, rust] = STATES[season];
		const ease = this.settled ? 1 - Math.exp(-delta * 0.7) : 1;
		this.settled = true;
		this.lush.value += (lush - this.lush.value) * ease;
		this.rust.value += (rust - this.rust.value) * ease;

		// (kept out of the frames until its shaders are made)
		const drawn = this.mesh.layers.mask !== 0;
		this.there.value = drawn ? this.there.value + (1 - this.there.value) * (1 - Math.exp(-delta / DAWNS)) : 0;

		const stir = this.stir.value;
		if (pointer) {
			// (come from elsewhere : it takes up where the pointer is, never sweeping all that lies between)
			if (stir.z < 0.02) [stir.x, stir.y] = [pointer.x, pointer.z];
			stir.x = MathUtils.damp(stir.x, pointer.x, 5, delta);
			stir.y = MathUtils.damp(stir.y, pointer.z, 5, delta);
		}
		stir.z = MathUtils.damp(stir.z, pointer ? 1 : 0, 2.2, delta);
		this.sow(view);
	}

	private sow({ left, right, top, bottom }: { left: number; right: number; top: number; bottom: number }) {
		const [x0, x1, z0, z1] = [left - MARGIN, right + MARGIN, top - MARGIN, bottom + MARGIN].map((v) =>
			Math.floor(v / CELL)
		);
		const squares = `${x0} ${x1} ${z0} ${z1}`;
		if (squares === this.sown) return;
		this.sown = squares;
		this.tufts.length = 0;
		let count = 0;
		for (let cz = z0; cz <= z1; cz++)
			for (let cx = x0; cx <= x1; cx++) {
				const own = (salt: number) => random(cx, cz, salt);
				const x = (cx + 0.15 + own(1) * 0.7) * CELL;
				const z = (cz + 0.15 + own(2) * 0.7) * CELL;
				// (a few here and there, by beds, open water all round them : more, they tangled over the whole pond)
				const bed =
					Math.sin(x * 1.7 + 0.8 + Math.sin(z * 0.9)) * Math.sin(z * 1.25 + 2.3 + Math.sin(x * 0.7) * 1.2);
				if (own(3) > MathUtils.smoothstep(bed, 0.12, 0.7) * 0.42) continue;
				const depth = depthAt(x, z);
				if (depth < ROOTS[0] || depth > ROOTS[1]) continue;
				this.tufts.push([x, z]);
				const blades = Math.round(among(TUFT.blades, own(4)));
				const round = among(TUFT.round, own(5));
				const tall = 0.65 + own(6) * 0.35;
				// (no current to speak of in a pond : each tuft falls its own way, its neighbours hardly the same, its blades
				// spreading from it ; one in three opens all round, like a star)
				const eddy = Math.sin(x * 0.83 + 1.1) * 2.1 + Math.cos(z * 1.07 - x * 0.31) * 2.3;
				const falls = eddy + (own(7) - 0.5) * 2.6;
				const spread = own(8) < 0.34 ? Math.PI * 1.7 : 1.1 + own(9) * 1.1;
				for (let i = 0; i < blades && count < MAX; i++) {
					const mine = (salt: number) => random(cx * 31 + i, cz * 17 - i, 20 + salt);
					const angle = mine(1) * Math.PI * 2;
					const off = Math.sqrt(mine(2)) * round;
					const lies = falls + (mine(4) - 0.5) * spread;
					this.roots.setXYZW(
						count,
						x + Math.sin(angle) * off,
						z + Math.cos(angle) * off,
						depth,
						among(TUFT.length, mine(3)) * tall
					);
					this.forms.setXYZW(count, lies, among(TUFT.width, mine(5)), mine(6), mine(7));
					count++;
				}
			}
		this.geometry.instanceCount = count;
		this.mesh.visible = count > 0;
		this.roots.needsUpdate = true;
		this.forms.needsUpdate = true;
	}

	private material() {
		const material = veiled(new NodeMaterial());
		// (told by the depth it writes, what swims cuts the page's title : the weeds never do)
		material.depthWrite = false;
		material.side = DoubleSide;
		const root = attribute('weedRoot', 'vec4') as Vec4;
		const form = attribute('weedForm', 'vec4') as Vec4;
		const t = attribute('along', 'float') as Float;
		const side = attribute('side', 'float') as Float;
		const own = form.z.mul(6.283);
		const tall = root.w.mul(this.lush);
		// (the bottom looks nearer than it is, as the stems' : a quarter higher)
		const floor = root.z.mul(0.75);
		// (it stands up from its root, then lies over in the current, its tip never out of the water)
		const rise = tall.mul(0.62).min(floor.sub(0.045)).max(0.02);
		// (what stirs the water turns them a little, slowly, from one place to the next)
		const current = sin(pu.time.mul(0.11).add(root.x.mul(0.9)))
			.mul(0.2)
			.add(sin(pu.time.mul(0.07).add(root.y.mul(0.8))).mul(0.17));
		// (bent on its way, more or less, by one side or the other)
		const way = form.x.add(current).add(form.w.sub(0.5).mul(1.5).mul(t));
		const ahead = vec3(sin(way), 0, cos(way)) as Vec3;
		const aside = vec3(cos(way), 0, sin(way).negate()) as Vec3;
		const reach = tall.mul(t.pow(1.5)).mul(0.78);
		// (a slow wave runs down it, wider and wider toward its tip)
		const wave = sin(t.mul(5.2).sub(pu.time.mul(0.85)).add(own).add(root.x.mul(3)))
			.mul(0.72)
			.add(sin(t.mul(2.6).sub(pu.time.mul(0.47)).add(own.mul(1.7))).mul(0.6));
		const line = vec3(root.x, floor.negate().add(rise.mul(float(1).sub(float(1).sub(t).pow(1.7)))), root.y)
			.add(ahead.mul(reach))
			.add(aside.mul(wave.mul(t).mul(tall).mul(0.075))) as Vec3;
		const from = line.xz.sub(this.stir.xy) as Vec2;
		const far = length(from);
		const pushed = smoothstep(STIR, 0, far).mul(this.stir.z).mul(t).mul(0.055);
		const moved = from.div(max(far, 0.02)).mul(pushed) as Vec2;
		// (turning a little on itself as it goes)
		const twist = sin(t.mul(3.1).add(own).add(pu.time.mul(0.3))).mul(0.55);
		const flat = aside.mul(cos(twist)).add(vec3(0, sin(twist), 0)) as Vec3;
		const width = form.y.mul(t.mul(9).min(1).mul(0.45).add(0.55)).mul(float(1).sub(t.pow(5).mul(0.92)));
		const at = line.add(vec3(moved.x, 0, moved.y)).add(flat.mul(side.mul(width))) as Vec3;
		material.positionNode = at;

		const vAlong = varying(t);
		const vSide = varying(side);
		const vDeep = varying(at.y.negate().max(0.005));
		const vOwn = varying(vec2(form.z, form.w));
		// (how much of the sky and of the sun its face takes, as it turns)
		const vFace = varying(cos(twist).mul(0.35).add(0.65).add(wave.mul(0.12)));
		material.fragmentNode = Fn(() => {
			const toEye = normalize(cameraPosition.sub(positionWorld));
			const down = max(toEye.y, 0.2);
			const sunY = max(pu.sunDirection.y, 0.2);
			const green = mix(vec3(0.06, 0.15, 0.035), vec3(0.3, 0.42, 0.08), vOwn.x);
			const rusty = mix(vec3(0.24, 0.13, 0.04), vec3(0.46, 0.31, 0.1), vOwn.x);
			// (gone rusty from its tip)
			const turned = this.rust.mul(smoothstep(-0.2, 0.9, vAlong.add(vOwn.y.sub(0.5)))) as Float;
			const across = abs(vSide);
			const rib = smoothstep(0.3, 0, across).mul(0.22).add(across.mul(-0.16)).add(1);
			const albedo = mix(green, rusty, turned).mul(rib);
			// (the light the ripples gather runs along them)
			const play = sin(positionWorld.x.mul(31).add(pu.time.mul(0.9)))
				.mul(sin(positionWorld.z.mul(27).sub(pu.time.mul(0.7))))
				.mul(0.5)
				.add(0.5)
				.pow(3)
				.mul(0.5);
			const light = pu.sunColor
				.mul(sunY.mul(0.42).mul(vFace).mul(play.add(0.75)))
				.add(pu.skyZenith.mul(0.36).add(pu.skyHorizon.mul(0.18)))
				.add(vec3(0.05, 0.07, 0.12).mul(pu.night));
			const path = vDeep.div(down).add(vDeep.div(sunY));
			const through = exp(pu.absorb.mul(path).negate());
			const veil = float(1).sub(exp(vDeep.div(down).mul(-2)));
			// (its foot lost in the silt, its tip thin ; the deeper, the paler)
			const seen = exp(vDeep.mul(-1.15))
				.mul(0.78)
				.mul(smoothstep(0, 0.4, vAlong as unknown as Float))
				.mul(float(1).sub(smoothstep(0.88, 1, vAlong as unknown as Float).mul(0.6)))
				.mul(smoothstep(1, 0.62, across).mul(0.45).add(0.55));
			return vec4(albedo.mul(light).mul(through).add(pu.scatter.mul(veil).mul(1.1)), seen.mul(this.there));
		})();
		return material;
	}

	public dispose() {
		this.geometry.dispose();
		(this.mesh.material as NodeMaterial).dispose();
	}
}
