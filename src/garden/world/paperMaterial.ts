import {
	Discard,
	Fn,
	If,
	abs,
	cameraPosition,
	cos,
	dot,
	exp,
	float,
	floor,
	frontFacing,
	fwidth,
	length,
	luminance,
	max,
	min,
	mix,
	modelWorldMatrix,
	normalize,
	positionGeometry,
	positionWorld,
	pow,
	reflect,
	saturate,
	select,
	sign,
	sin,
	smoothstep,
	sqrt,
	step,
	texture,
	uniform,
	uv,
	varying,
	vec2,
	vec3,
	vec4
} from 'three/tsl';
import { DoubleSide, type Mesh, NodeMaterial, type Texture, Vector2, Vector3, Vector4 } from 'three/webgpu';

import { FIREFLY } from '../dusk';
import { drawnBySoftware } from '../gpu';
import {
	type Float,
	type Vec2,
	type Vec3,
	type Vec4,
	atCorners,
	cellRandom,
	dapple,
	fieldUV,
	foliageLight,
	glowsAt,
	grade,
	sampleNoise,
	seasonShare,
	seasonValue,
	snowAt,
	u,
	viewDistance
} from '../shared';

/**
 * The few blades that come over the white frame of a print lying in the grass : one place in how many (m apart), how
 * many of them are taken, how wide at their foot, and how far in they reach (shares of the frame there : never as far as
 * the photo)
 */
const TIPS = { apart: 0.047, share: 0.42, width: 0.0075, reach: [0.4, 0.92], most: 0.1 } as const;

/** What tells a sheet from another, drawn with the same material */
const createSheet = () => ({
	/** Size of the sheet (units) */
	size: { value: new Vector2(1, 1.5) },
	/** The photo on it, in the sheet's uv : x0, y0, x1, y1 ; its crop (scale, offset) */
	photoRect: { value: new Vector4(0, 0, 1, 1) },
	photoCrop: { value: new Vector4(1, 1, 0, 0) },
	/** How far the photo has come out of the chemistry (0..1) */
	develop: { value: 0 },
	/** Bend along its height and its width, the flutter of a lifted sheet */
	curl: { value: 0.4 },
	bow: { value: 0 },
	flex: { value: 0 },
	seed: { value: 0 },
	/** 1 lying in the grass (in the dappled light), 0 held up to the camera */
	lying: { value: 1 },
	/** How far the grass comes over its edges (0..1) : none once it is held up or slid aside, they slip off it */
	tucked: { value: 0 },
	/** A local brightness (the hovered print a little brighter) */
	lift: { value: 0 },
	/** Winter's rime on its edges (0..1 : how far in it has crept) : it thaws where the sheet is warmed */
	frost: { value: 0 },
	/** How much of the fireflies' light it takes (0..1) */
	glow: { value: 1 },
	/** A note's words left out (0..1) : the page draws them over it, sharp at any resolution of the scene */
	inkless: { value: 0 },
	/** A tag's dots (the site's buttons) : the left one's size, the right one's (0..1), how far its text has slid */
	dots: { value: new Vector3(1, 0, 0) }
});

type SheetValues = ReturnType<typeof createSheet>;
/** The sheets on the lawn : what each shows and how it lies, by its mesh */
const sheets = new WeakMap<object, { uniforms: SheetValues; map: { value: Texture } }>();

/** The uniforms of the material, each taking the value of the sheet being drawn ; its picture with them */
const createSheetUniforms = (map: Texture) => {
	const mapNode = texture(map);
	const own = createSheet();
	const names = Object.keys(own) as (keyof SheetValues)[];
	const nodes = names.map((name) => {
		const node = uniform(own[name].value as number);
		return node.onObjectUpdate(({ object }) => {
			const sheet = object && sheets.get(object);
			if (!sheet) return undefined;
			if (name === 'size') mapNode.value = sheet.map.value;
			return sheet.uniforms[name].value as number;
		});
	});
	type NodeOf<V> = V extends number ? Float : V extends Vector2 ? Vec2 : V extends Vector3 ? Vec3 : Vec4;
	type Nodes = { [K in keyof SheetValues]: NodeOf<SheetValues[K]['value']> };
	return { mapNode, p: Object.fromEntries(names.map((name, i) => [name, nodes[i]])) as unknown as Nodes };
};

type Kind = 'print' | 'note' | 'tag';
/** One material for all the sheets of a kind */
const materials = new Map<Kind, { material: NodeMaterial; press?: Texture }>();

/**
 * A sheet's own values, and the material it shares with those of its kind. (A material each, its shader was written
 * again for every sheet as it came on screen, five or six a project : ten milliseconds each, forty on a slow machine,
 * the scroll stuttering all along)
 */
export function createPaper(map: Texture, kind: Kind, press?: Texture) {
	let shared = materials.get(kind);
	// (the garden made again : its lawn is another)
	if (!shared || shared.press !== press) {
		shared?.material.dispose();
		materials.set(kind, (shared = { material: createPaperMaterial(map, kind, press), press }));
	}
	return { material: shared.material, uniforms: createSheet(), map: { value: map } };
}
export type Paper = ReturnType<typeof createPaper>;

/** `mesh` is that sheet from now on */
export const wear = (mesh: Mesh, paper: Paper) => {
	mesh.material = paper.material;
	sheets.set(mesh, paper);
};

/** Its sheet never to be drawn again : what the renderer keeps for it, freed (its material lives on in the others) */
export const discard = (mesh: Mesh) =>
	(mesh as unknown as { dispatchEvent(event: { type: 'dispose' }): void }).dispatchEvent({ type: 'dispose' });

/** Once the garden is gone */
export const disposePapers = () => {
	materials.forEach(({ material }) => material.dispose());
	materials.clear();
};

/**
 * A sheet of photo paper : a print (the photo inside its white frame, which comes out of the chemistry when it is
 * first seen) or a note (its canvas over the whole sheet). Slightly curled, glossy where the photo is ; its colours
 * are never graded, only lit.
 */
function createPaperMaterial(map: Texture, kind: Kind, press?: Texture) {
	const { p, mapNode } = createSheetUniforms(map);
	const material = new NodeMaterial();
	material.side = DoubleSide;

	// The curled sheet : height along its local z, and its slopes for the normal
	const local = positionGeometry.xy.mul(p.size);
	const nx = local.x.div(p.size.x.mul(0.5));
	const ny = local.y.div(p.size.y.mul(0.5));
	const wave = ny.mul(2.4).add(u.time.mul(2.6)).add(p.seed);
	const z = p.curl
		.mul(0.045)
		.mul(ny.mul(ny).sub(0.33))
		.add(p.bow.mul(0.03).mul(nx.mul(nx)))
		.add(p.flex.mul(0.035).mul(sin(wave)).mul(ny.add(1).mul(0.5)));
	const dzdx = p.bow.mul(0.06).mul(nx).div(p.size.x.mul(0.5));
	const dzdy = p.curl
		.mul(0.09)
		.mul(ny)
		.div(p.size.y.mul(0.5))
		.add(
			p.flex
				.mul(0.035)
				.mul(cos(wave).mul(2.4).mul(ny.add(1).mul(0.5)).add(sin(wave).mul(0.5)))
				.div(p.size.y.mul(0.5))
		);
	material.positionNode = vec3(local, z);
	const normalLocal = normalize(vec3(dzdx.negate(), dzdy.negate(), 1));
	const vNormal = varying(normalize(modelWorldMatrix.mul(vec4(normalLocal, 0)).xyz));

	material.fragmentNode = Fn(() => {
		const coord = uv();
		const world = positionWorld;

		// Its corners, barely rounded (0.8 mm) :
		const fromCenter = abs(coord.sub(0.5)).mul(p.size);
		const corner = max(fromCenter.sub(p.size.mul(0.5).sub(0.008)), vec2(0));
		If(length(corner).greaterThan(0.008), () => {
			Discard();
		});
		// (which face is seen is not known at its corners)
		const toEye = normalize(cameraPosition.sub(world));
		const seen = drawnBySoftware() ? dot(vNormal, toEye).greaterThan(0) : frontFacing;
		const facing = select(seen, vNormal, vNormal.negate()) as Vec3;

		// Fibres of the paper, very faint :
		const fibre = atCorners(sampleNoise(coord.mul(p.size).mul(1.7).add(p.seed)).b);
		const tooth = atCorners(sampleNoise(coord.mul(p.size).mul(9).add(p.seed.mul(0.21))).r);
		const paper = vec3(0.962, 0.95, 0.918)
			.mul(mix(float(0.982), float(1.012), fibre))
			.mul(mix(float(0.99), float(1.008), tooth));

		let color: Vec3;
		let gloss: Float;
		/** What a firefly's light meets : the paper's white, or the photo's colours */
		let onPhoto: Float = float(0);

		if (kind === 'print') {
			const rect = p.photoRect;
			const inPhoto = coord.sub(rect.xy).div(rect.zw.sub(rect.xy));
			const aa = fwidth(coord.x).mul(0.75);
			const maskX = smoothstep(rect.x.sub(aa), rect.x.add(aa), coord.x).mul(
				smoothstep(rect.z.add(aa), rect.z.sub(aa), coord.x)
			);
			const maskY = smoothstep(rect.y.sub(aa), rect.y.add(aa), coord.y).mul(
				smoothstep(rect.w.add(aa), rect.w.sub(aa), coord.y)
			);
			const mask = maskX.mul(maskY);
			onPhoto = mask as Float;
			// (half a mip finer than its size asks for : drawn at fewer pixels than the screen's own, it stays crisp)
			const photo = mapNode.sample(inPhoto.mul(p.photoCrop.xy).add(p.photoCrop.zw)).bias(float(-0.5)).rgb;

			// Not there yet : the paper's own pale grey, barely darker than its frame. It develops as an instant film
			// does : the whole picture comes up at once, faint and without colour at first, then its densities and its
			// colours build, its middle a moment before its edges
			const fine = atCorners(sampleNoise(inPhoto.mul(vec2(7.1, 8.3)).add(p.seed.mul(0.61))).g);
			// (each point a little later the farther from the middle, and by a wide soft cloud : never a flat fade,
			// never an edge either ; the baked noise is read coarse, its wide shapes are soft)
			const cloud = atCorners(sampleNoise(inPhoto.mul(vec2(0.42, 0.56)).add(p.seed.mul(0.37))).r);
			const wait = cloud.mul(0.07).add(length(inPhoto.sub(0.5)).mul(0.28));
			const coming = saturate(p.develop.sub(wait).div(0.7));
			const shown = smoothstep(0, 0.75, coming);
			const rich = smoothstep(0.2, 1, coming);
			const blank = vec3(0.86, 0.852, 0.832).mul(fine.mul(0.03).add(0.985));
			// Instant film : a hint of lifted blacks (linear : 0.004 is already ~5/255), a warm cast, its corners a little
			// darker ; the photo stays readable, its blacks deep
			const toned = mix(vec3(luminance(photo)).mul(vec3(1.03, 1, 0.94)), photo, rich);
			const instant = toned.mul(vec3(1.0, 0.985, 0.95)).add(vec3(0.004, 0.0035, 0.004));
			const vignette = float(1).sub(smoothstep(0.5, 0.95, length(inPhoto.sub(0.5).mul(1.35))).mul(0.12));
			const developed = mix(blank, instant.mul(vignette), shown);

			// Set a little into the frame : its shadow along the top and the left, a lit lip under it
			const photoSize = rect.zw.sub(rect.xy).mul(p.size);
			const fromTop = float(1).sub(inPhoto.y).mul(photoSize.y);
			const fromLeft = inPhoto.x.mul(photoSize.x);
			const inner = min(min(inPhoto.x, float(1).sub(inPhoto.x)), min(inPhoto.y, float(1).sub(inPhoto.y)));
			const recess = smoothstep(0, 0.022, fromTop)
				.mul(0.22)
				.add(0.78)
				.mul(smoothstep(0, 0.012, fromLeft).mul(0.1).add(0.9));
			const edge = smoothstep(0, 0.008, inner).mul(0.1).add(0.9);
			const below = rect.y.sub(coord.y).mul(p.size.y);
			const lip = smoothstep(0.008, 0, below).mul(step(0, below)).mul(0.035);
			color = mix(paper.mul(lip.add(1)), developed.mul(edge).mul(recess), mask);
			// (a thin gloss : a veil over the photo would hide it, the more so held up to the camera)
			gloss = mix(float(0.02), float(0.07).sub(float(1).sub(p.lying).mul(0.04)), mask);
		} else if (kind === 'tag') {
			// A button of the site, laid in the grass : its text (sliding left when hovered), a square dot before it that
			// goes, turning, as another comes after it. In units of its height
			const height = p.size.y;
			const at = coord.mul(p.size).div(height);
			const wide = p.size.x.div(height);
			// (its words left out where the page lays its own, sharp : its dark there, as before them)
			const text = mix(
				mapNode.sample(coord.add(vec2(p.dots.z.mul(0.34).mul(height).div(p.size.x), 0))).rgb,
				mapNode.sample(vec2(0.012, 0.5)).rgb,
				p.inkless
			);
			const dot = (center: Vec2, size: Float) => {
				const turn = float(1)
					.sub(size)
					.mul(Math.PI / 2);
				const offset = at.sub(center);
				const local = vec2(
					offset.x.mul(cos(turn)).sub(offset.y.mul(sin(turn))),
					offset.x.mul(sin(turn)).add(offset.y.mul(cos(turn)))
				);
				const half = size.mul(0.068);
				const soft = fwidth(at.x).mul(1.2);
				return smoothstep(soft, soft.negate(), max(abs(local.x), abs(local.y)).sub(half)).mul(step(0.02, size));
			};
			// (as the site's : 4px squares, 10px from its ends, white as its text)
			const dots = max(
				dot(vec2(0.34, 0.497) as Vec2, p.dots.x),
				dot(vec2(wide.sub(0.34), 0.497) as Vec2, p.dots.y)
			);
			color = mix(text, vec3(1), dots);
			gloss = float(0.05);
		} else {
			// (its words left out inside its hairline frame, where the page lays its own : the card's white there, as at
			// its very edge)
			const blank = mapNode.sample(vec2(0.5, 0.012)).rgb;
			const inside = fromCenter.sub(p.size.mul(0.5).sub(0.02));
			const words = smoothstep(0.002, -0.002, max(inside.x, inside.y)).mul(p.inkless);
			color = mix(mapNode.sample(coord).rgb, blank, words).mul(mix(float(0.99), float(1.01), fibre));
			gloss = float(0.03);
		}

		// The sheet's edge, a little darker ; its back, plain paper
		const border = min(
			min(coord.x, float(1).sub(coord.x)).mul(p.size.x),
			min(coord.y, float(1).sub(coord.y)).mul(p.size.y)
		);
		color = color.mul(smoothstep(0, 0.012, border).mul(0.08).add(0.92));
		// Winter : rime along its edges, creeping in over the frame and the rim of the photo, ragged (deeper here,
		// barely there), a fine crystalline white, matt ; it draws back to the edges as it thaws
		if (kind !== 'tag') {
			// (a narrow, even veil hugging the edge — by the sheet's own size, a small print is not buried under it —
			// thinning out inward with no edge to it, barely uneven ; its grain a fine dusting, no patches)
			const uneven = atCorners(sampleNoise(coord.mul(p.size).mul(1.9).add(p.seed.mul(1.3))).g);
			const dusting = sampleNoise(coord.mul(p.size).mul(38).add(p.seed.mul(0.7))).r;
			const reach = p.frost
				.mul(min(p.size.x, p.size.y))
				.mul(mix(float(0.085), float(0.14), uneven))
				.max(1e-4);
			const rime = pow(saturate(float(1).sub(border.div(reach))), 1.8).mul(step(1e-3, p.frost));
			const iced = rime.mul(mix(float(0.78), float(1), dusting));
			color = mix(color, vec3(0.88, 0.92, 0.965), iced.mul(0.62)) as Vec3;
			gloss = gloss.mul(float(1).sub(rime.mul(0.8))) as Float;
		}
		color = select(frontFacing, color, vec3(0.86, 0.85, 0.82)) as Vec3;

		// Light : soft, mostly from the sky ; the sun's dappled patches while it lies in the grass
		const L = u.sunDirection;
		const ndl = saturate(dot(facing, L).mul(0.5).add(0.5));
		const dappled = mix(float(1), atCorners(dapple(world)).mul(0.35).add(0.65), p.lying);
		// (by night, the moon's cool light, and the lamp's warm pool over the print in front)
		// (the lamp shows the photos as by day, whatever way they face : a pool around the print in front, the moon
		// beyond it)
		const fromLamp = world.xz.sub(u.lamp.xz);
		const pool = atCorners(exp(dot(fromLamp, fromLamp).div(-5.5)));
		const night = mix(vec3(0.5, 0.56, 0.72), vec3(1.03, 0.96, 0.86), pool);
		const daylight = mix(vec3(1.02, 1.0, 0.97), night, u.dusk);
		const brightness = mix(float(0.86), float(1.03), ndl)
			.mul(mix(dappled, float(1), u.dusk.mul(pool)))
			.add(p.lift.mul(0.03));
		const warmed = mix(vec3(FIREFLY.onSheet), color.mul(FIREFLY.onPhoto), onPhoto);
		const lit = color.mul(daylight.mul(brightness)).add(atCorners(glowsAt(world)).mul(p.glow).mul(warmed));

		// A soft window reflected in the gloss, and the sheen of the paper :
		const reflected = reflect(toEye.negate(), facing);
		const softbox = atCorners(smoothstep(0.86, 0.98, dot(reflected, normalize(vec3(-0.45, 0.75, 0.45)))));
		const streak = atCorners(smoothstep(0.9, 0.995, dot(reflected, normalize(vec3(0.5, 0.62, 0.6)))).mul(0.6));
		const fresnel = atCorners(pow(float(1).sub(saturate(dot(facing, toEye))), 4).mul(0.25));
		// The gloss of the print : a thin film, its colours shifting as the sheet turns
		const film = vec3(0.5).add(
			vec3(0.5).mul(
				cos(
					dot(reflected, vec3(3.1, 2.3, 1.7))
						.mul(5)
						.add(vec3(0, 2.1, 4.2))
				)
			)
		);
		let shown = lit as Vec3;
		if (kind === 'print' && press) {
			// (the edge nearest : how far from it, how far along it, how wide the frame is there)
			const half = p.size.mul(0.5);
			const at = coord.sub(0.5).mul(p.size) as Vec2;
			const inX = half.x.sub(abs(at.x));
			const inY = half.y.sub(abs(at.y));
			const upright = step(inX, inY);
			const deep = min(inX, inY);
			const along = mix(at.x, at.y, upright);
			const span = mix(half.x, half.y, upright);
			const side = mix(sign(at.y), sign(at.x), upright);
			const frame = mix(
				select(at.y.greaterThan(0), float(1).sub(p.photoRect.w), p.photoRect.y).mul(p.size.y),
				p.photoRect.x.mul(p.size.x),
				upright
			);
			const cover = float(0).toVar();
			const shade = float(0).toVar();
			const tipward = float(0).toVar();
			const tone = float(0).toVar();
			If(p.tucked.greaterThan(0.01).and(deep.lessThan(TIPS.most)), () => {
				const cell = floor(along.div(TIPS.apart).sub(0.5));
				// (over a narrow frame they lie along it, and fewer : upright, so short, they read as nicks in the paper)
				const narrow = smoothstep(0.07, 0.045, frame);
				for (let k = -1; k <= 2; k++) {
					const id = vec2(cell.add(k), side.add(upright.mul(4)).add(floor(p.seed.mul(97)).mul(8)));
					const random = (salt: number) => cellRandom(id as Vec2, salt);
					const foot = id.x.add(random(31)).mul(TIPS.apart);
					// (out in the grass only : none grows out of another print lying under this edge, nor by a corner)
					const out = mix(
						vec2(foot, half.y.add(0.05).mul(side)),
						vec2(half.x.add(0.05).mul(side), foot),
						upright
					);
					const outside = world.add(modelWorldMatrix.mul(vec4(out.sub(at), 0, 0)).xyz);
					const lawn = texture(press, fieldUV(outside.xz as Vec2)).level(float(0)).r;
					const there = step(random(32), narrow.oneMinus().mul(0.55).add(0.45).mul(TIPS.share))
						.mul(step(lawn, 1.001))
						.mul(step(abs(foot), span.sub(0.07)));
					// (going down into the snow with the grass they are of)
					const above = smoothstep(0.4, 0.1, snowAt(outside.xz as Vec2, seasonShare(outside.xz as Vec2)));
					const reach = min(frame.mul(mix(float(TIPS.reach[0]), float(TIPS.reach[1]), random(33))), TIPS.most)
						.mul(p.tucked)
						.mul(above);
					const up = saturate(deep.div(reach.max(1e-4)));
					const tilt = random(34).sub(0.5);
					const lean = mix(tilt.mul(1.5), tilt.mul(2).add(sign(tilt).mul(1.3)), narrow);
					const nod = sin(u.time.mul(mix(float(1.1), float(1.9), random(35))).add(random(36).mul(6.283)))
						.mul(0.0022)
						.mul(u.windStrength.add(0.3));
					const spine = foot.add(deep.mul(lean)).add(up.mul(up).mul(random(37).sub(0.5).mul(0.016).add(nod)));
					const wide = float(TIPS.width)
						.mul(random(38).mul(0.5).add(0.6))
						.mul(sqrt(float(1).sub(up)));
					const off = abs(along.sub(spine));
					const soft = fwidth(along).max(1e-5);
					const inside = step(deep, reach).mul(there);
					const blade = saturate(wide.sub(off).div(soft).add(0.5)).mul(inside);
					cover.assign(max(cover, blade));
					tipward.assign(mix(tipward, up, blade));
					tone.assign(mix(tone, random(39), blade));
					// (its shade on the paper, close by it)
					const cast = abs(along.sub(spine).sub(0.005));
					shade.assign(max(shade, smoothstep(wide.add(0.008), wide.mul(0.4), cast).mul(inside)));
				}
			});
			const share = seasonShare(world.xz as Vec2);
			const green = mix(
				seasonValue('mid', share) as Vec3,
				seasonValue('tip', share) as Vec3,
				tipward.mul(0.7).add(0.15)
			)
				.mul(mix(vec3(0.8, 0.95, 1.05), vec3(1.15, 1.05, 0.75), tone))
				.toVar();
			green.assign(
				mix(green, vec3(0.8, 0.9, 1.02), (seasonValue('frost', share) as Float).mul(tipward).mul(0.6))
			);
			const grass = grade(
				foliageLight(
					green as unknown as Vec3,
					vec3(0, 1, 0) as Vec3,
					toEye as Vec3,
					world as Vec3,
					mix(float(0.8), float(1), tipward) as Float,
					dapple(world) as Float,
					float(0.35) as Float
				) as Vec3
			);
			shown = mix(shown.mul(float(1).sub(shade.mul(0.3))), grass, cover) as Vec3;
		}
		const tint = mix(daylight, film, gloss.mul(0.9).min(0.14));
		const shine = softbox
			.add(streak)
			.mul(gloss)
			.add(fresnel.mul(gloss.mul(2)));
		return vec4(shown.add(tint.mul(shine)), viewDistance());
	})();

	return material;
}

/** `rise` : which part shows of a picture too tall for it (0 its foot, 1 its top) */
export const photoCrop = (photo: Vector2, imageAspect: number, rise = 0.5) => {
	const rectAspect = photo.x / photo.y;
	if (imageAspect > rectAspect) {
		const scale = rectAspect / imageAspect;
		return new Vector4(scale, 1, (1 - scale) / 2, 0);
	}
	const scale = imageAspect / rectAspect;
	return new Vector4(1, scale, 0, (1 - scale) * rise);
};

export type { Vec2 };
