struct U {
	vp: mat4x4f,
	eye: vec4f,    // xyz, time
	fwd: vec4f,    // directions of the camera : the ray of a pixel is fwd + rgt * x + up * y (-1..1)
	rgt: vec4f,
	up: vec4f,
	res: vec4f,    // width, height, dpr, dt
	view: vec4f,   // half width, height at z = 0, centre, speed of the shelf
	light: vec4f,  // cursor (-1..1), shelf, wall
	book: vec4f,   // width and height of a page, how much the case is open, dust in front
	pal: array<vec4f, 6>,
	bm: mat4x4f,   // the open case
	leaf: vec4f,   // hinge x, z of the right pages, z of the left pages
	reel: vec4f,
	zc: vec4f,     // enlarged photo : centre, darkness behind it
	zx: vec4f,     // half width (vector), passage from one photo to the next
	zy: vec4f,     // half height (vector)
	za: vec4f,     // first photo : size in its layer, layer, sharp version ready
	zb: vec4f,
	zs: vec4f      // proportions of the first and of the second photo
};
struct Box { m: mat4x4f, h: vec4f, p: vec4f, e: vec4f }; // h : half size, radius  p : layer, kind, light, hover  e : shadow, yaw, spine
struct Plate { r: vec4f, uv: vec4f, i: vec4f }; // r : place on the page, uv : part of the photo, i : size in its layer, layer, opacity
struct Leaf { t: vec4f, s: array<Plate, 4> };   // t : turn, shadow on the front, shadow on the back
struct Mote { p: vec4f, v: vec4f };             // p.w : seed, v.w : light of the cursor
const BOXES = 34;

@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> boxes: array<Box>;
@group(0) @binding(2) var<storage, read> leaves: array<Leaf>;
@group(0) @binding(3) var smp: sampler;
@group(0) @binding(4) var art: texture_2d_array<f32>;
@group(0) @binding(5) var fluid: texture_2d<f32>;
@group(0) @binding(6) var pics: texture_2d_array<f32>;
@group(0) @binding(7) var<storage, read> motes: array<Mote>;
@group(1) @binding(0) var sharpA: texture_2d<f32>;
@group(1) @binding(1) var sharpB: texture_2d<f32>;

fn hash(p: vec2f) -> f32 { let q = fract(p * vec2f(0.1031, 0.1030)); let r = q + dot(q, q.yx + 33.33); return fract((r.x + r.y) * r.x * 7.13); }
fn vnoise(p: vec2f) -> f32 {
	let i = floor(p); let f = fract(p); let w = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash(i), hash(i + vec2f(1, 0)), w.x), mix(hash(i + vec2f(0, 1)), hash(i + vec2f(1, 1)), w.x), w.y);
}
fn enc(c: vec3f) -> vec3f { let x = max(c, vec3f(0.0)); return select(1.055 * pow(x, vec3f(1.0 / 2.4)) - 0.055, x * 12.92, x < vec3f(0.0031308)); }
fn lin(c: vec3f) -> vec3f { return pow(c, vec3f(2.2)); }
fn box(p: vec2f, b: vec2f, r: f32) -> f32 { let q = abs(p) - b + r; return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r; }

/** Light that the photo sends on the wall : six colours that drift, never a hard edge. */
fn glow(p: vec2f) -> vec3f {
	let t = u.eye.w * 0.11;
	var c = vec3f(0.0); var n = 0.0;
	for (var i = 0; i < 6; i++) {
		let k = f32(i);
		let o = vec2f((f32(i % 3) - 1.0) * 0.62 + 0.16 * sin(t * (1.0 + k * 0.17) + k * 2.1), (f32(i / 3) - 0.5) * 0.62 + 0.14 * cos(t * 1.3 + k * 1.7));
		let d = p - o;
		let w = exp(-dot(d, d) * 5.5) + 0.002;
		c += u.pal[i].rgb * w; n += w;
	}
	return c / n;
}

/** What the moving fluid does to a picture : where it is read (in pixels), the slope of its surface, the light in it. */
struct Wet { d: vec2f, g: vec2f, l: f32 };
fn wet(px: vec2f) -> Wet {
	let uv = px / u.res.xy;
	let f = textureSampleLevel(fluid, smp, uv, 0.0);
	let e = 2.5 / vec2f(textureDimensions(fluid));
	let g = vec2f(textureSampleLevel(fluid, smp, uv + vec2f(e.x, 0.0), 0.0).z - textureSampleLevel(fluid, smp, uv - vec2f(e.x, 0.0), 0.0).z,
		textureSampleLevel(fluid, smp, uv + vec2f(0.0, e.y), 0.0).z - textureSampleLevel(fluid, smp, uv - vec2f(0.0, e.y), 0.0).z);
	// Soft limit : a photo moves like water, it is never torn.
	let d = f.xy * 0.026 + g * 0.034;
	return Wet(d / (1.0 + length(d) * 34.0) * u.res.y, g, f.z);
}
fn shine(w: Wet) -> vec3f {
	let n = normalize(vec3f(-w.g * 2.6, 1.0));
	return vec3f(1.0, 0.96, 0.9) * pow(max(dot(n, normalize(vec3f(-0.42, -0.5, 0.78))), 0.0), 26.0) * smoothstep(0.02, 0.25, length(w.g)) * 0.3;
}
/** A photo seen through the fluid. Its colours part slightly where it moves, and are untouched elsewhere. */
fn photo(uv: vec2f, dx: vec2f, dy: vec2f, size: vec2f, layer: i32, w: Wet) -> vec3f {
	let d = dx * w.d.x + dy * w.d.y;
	let lo = vec2f(0.002); let hi = vec2f(0.998);
	let gx = dx * size; let gy = dy * size;
	return vec3f(
		textureSampleGrad(pics, smp, clamp(uv - d * 1.16, lo, hi) * size, layer, gx, gy).r,
		textureSampleGrad(pics, smp, clamp(uv - d, lo, hi) * size, layer, gx, gy).g,
		textureSampleGrad(pics, smp, clamp(uv - d * 0.84, lo, hi) * size, layer, gx, gy).b) + shine(w);
}

// Room ---------------------------------------------------------------------------------------------------------------
@vertex fn vsPage(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i32(i & 1u) * 4 - 1), f32(i32(i >> 1u) * 4 - 1), 1.0, 1.0); }

fn wall(q: vec2f, w: Wet) -> vec3f {
	let p = q - w.d / u.res.y * 5.0;
	let c = glow(p + vec2f(vnoise(p * 1.7 + u.eye.w * 0.05), vnoise(p * 1.7 + 9.0 - u.eye.w * 0.04)) * 0.16 - 0.08);
	let o = p * vec2f(0.8, 1.15) - vec2f(0.0, -0.06);
	let pool = exp(-dot(o, o) * 2.3);
	return vec3f(0.066, 0.061, 0.056) + c * (0.07 + 0.62 * pool) + (c * 0.5 + 0.12) * w.l * 0.5;
}
@fragment fn fsPage(@builtin(position) f: vec4f) -> @location(0) vec4f {
	let asp = u.res.x / u.res.y;
	let nd = vec2f(f.x / u.res.x, 1.0 - f.y / u.res.y) * 2.0 - 1.0;
	let q = vec2f(nd.x * asp, -nd.y) * 0.5;
	let w = wet(f.xy);
	var c = wall(q, w);
	// The shelf, satin, that reflects the wall :
	let r = u.fwd.xyz + u.rgt.xyz * nd.x + u.up.xyz * nd.y;
	if (r.y < -0.001 && u.light.z > 0.001) {
		let h = u.eye.xyz - r * (u.eye.y / r.y);
		let m = wall(vec2f(q.x, -q.y * 0.55 - 0.12), w);
		let grain = vnoise(h.xz * vec2f(2.2, 90.0)) * 0.6 + vnoise(h.xz * vec2f(7.0, 240.0)) * 0.4;
		let s = vec3f(0.03, 0.027, 0.024) + m * (0.3 + 0.08 * grain) * smoothstep(-2.4, 1.6, h.z);
		c = mix(c, s, smoothstep(-2.6, -0.9, h.z) * u.light.z);
	}
	c *= 1.0 - 0.32 * smoothstep(0.35, 1.15, length(q * vec2f(0.8, 1.1)));
	c += (hash(floor(f.xy / max(1.0, u.res.z * 0.8)) + fract(u.eye.w) * 71.0) - 0.5) * 0.026;
	return vec4f(c, 1.0);
}

// Shadows on the shelf and on the wall -------------------------------------------------------------------------------------
struct S { @builtin(position) pos: vec4f, @location(0) w: vec3f, @location(1) @interpolate(flat) k: u32 };
@vertex fn vsShadow(@builtin(vertex_index) i: u32, @builtin(instance_index) k: u32) -> S {
	let c = vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0 - 1.0;
	var o: S;
	o.w = select(vec3f(c.x * 9.0, c.y * 9.0, -0.5), vec3f(c.x * 9.0, 0.0, c.y * 3.0 + 1.0), k == 0u);
	o.k = k;
	o.pos = u.vp * vec4f(o.w, 1.0);
	return o;
}
@fragment fn fsShadow(i: S) -> @location(0) vec4f {
	var keep = 1.0;
	for (var k = 0; k < BOXES; k++) {
		let t = boxes[k];
		if (t.e.x < 0.01) { continue; }
		let c = t.m[3].xyz;
		if (i.k == 0u) {
			let h = max(c.y - t.h.y, 0.0);
			let q = i.w.xz - c.xz;
			let cs = cos(t.e.y); let sn = sin(t.e.y);
			let d = box(vec2f(cs * q.x - sn * q.y, sn * q.x + cs * q.y), t.h.xz, 0.01);
			keep *= 1.0 - ((1.0 - smoothstep(-0.02, 0.05 + h * 0.5, d)) * 0.75 / (1.0 + h * 6.0) + (1.0 - smoothstep(-0.25, 0.6 + h * 0.6, d)) * 0.35 / (1.0 + h)) * t.e.x;
		} else {
			let z = max(c.z + 0.5, 0.0);
			let d = box(i.w.xy - c.xy - vec2f(0.0, -0.12) * (0.5 + z), t.h.xy * length(t.m[0].xyz), 0.02);
			keep *= 1.0 - (1.0 - smoothstep(-0.1, 0.12 + z * 0.35, d)) * 0.5 * t.e.x;
		}
	}
	return vec4f(0.0, 0.0, 0.0, (1.0 - keep) * select(u.light.w, u.light.z, i.k == 0u));
}

// Cases --------------------------------------------------------------------------------------------------------------
struct V {
	@builtin(position) pos: vec4f,
	@location(0) l: vec3f,
	@location(1) ln: vec3f,
	@location(2) w: vec3f,
	@location(3) n: vec3f,
	@location(4) @interpolate(flat) k: u32
};
fn place(p: vec3f, n: vec3f, k: u32, flip: f32) -> V {
	let t = boxes[k];
	var o: V;
	o.l = p * (t.h.xyz - t.h.w) + n * t.h.w; o.ln = n; o.k = k;
	o.w = (t.m * vec4f(o.l, 1.0)).xyz * vec3f(1.0, flip, 1.0);
	o.n = (t.m * vec4f(n, 0.0)).xyz * vec3f(1.0, flip, 1.0);
	o.pos = u.vp * vec4f(o.w, 1.0);
	return o;
}
@vertex fn vsBox(@location(0) p: vec3f, @location(1) n: vec3f, @builtin(instance_index) k: u32) -> V { return place(p, n, k, 1.0); }
@vertex fn vsMirror(@location(0) p: vec3f, @location(1) n: vec3f, @builtin(instance_index) k: u32) -> V { return place(p, n, k, -1.0); }

/** What shines on the plastic : two long soft lights that follow the cursor, and the colours of the wall. */
fn studio(r: vec3f) -> vec3f {
	let p = r.xy / max(r.z, 0.08) - vec2f(u.light.x * 0.5, u.light.y * 0.2);
	let a = 1.0 - smoothstep(-0.12, 0.16, box(p - vec2f(-0.75, 0.3), vec2f(0.16, 1.1), 0.1));
	let b = 1.0 - smoothstep(-0.1, 0.2, box(p - vec2f(0.95, 0.2), vec2f(0.07, 1.2), 0.07));
	return vec3f(1.0, 0.95, 0.87) * (a * 1.5 + b * 0.8) * step(0.0, r.z) + (u.pal[1].rgb + u.pal[4].rgb) * 0.12;
}
fn lit(n: vec3f) -> f32 { return 0.16 + 0.84 * smoothstep(-0.15, 0.97, dot(n, normalize(vec3f(-0.14, 0.2, 1.0)))); }
fn gloss(w: vec3f, n: vec3f, k: f32) -> vec3f {
	let v = normalize(u.eye.xyz - w);
	return studio(reflect(-v, n)) * (0.04 + 0.96 * pow(1.0 - max(dot(n, v), 0.0), 5.0)) * k;
}

/** Face of the cassette, p.x along its length. */
fn relief(p: vec2f) -> f32 {
	var h = 0.0;
	h -= (1.0 - smoothstep(-0.006, 0.006, box(vec2f(abs(p.x) - 0.43, p.y + 0.12), vec2f(0.33, 0.235), 0.03))) * 0.012;
	h -= (1.0 - smoothstep(-0.004, 0.004, box(p - vec2f(0.0, 0.325), vec2f(0.75, 0.118), 0.012))) * 0.006;
	h += (1.0 - smoothstep(-0.004, 0.004, box(p - vec2f(0.0, -0.43), vec2f(0.8, 0.032), 0.0))) * 0.008 * smoothstep(-0.2, 0.2, cos(p.x * 210.0));
	return h;
}
fn cassette(i: V, lab: vec3f) -> vec3f {
	let t = boxes[i.k];
	let cp = vec2f(i.l.y, -i.l.x) * 0.525 / t.h.x;
	let plastic = vec3f(0.02, 0.019, 0.018);
	var n = normalize(i.n);
	if (i.ln.z < 0.7) { return plastic * lit(n) + gloss(i.w, n, 0.5); }
	let x = 0.0016;
	let g = vec2f(relief(cp + vec2f(x, 0.0)) - relief(cp - vec2f(x, 0.0)), relief(cp + vec2f(0.0, x)) - relief(cp - vec2f(0.0, x))) / (2.0 * x);
	n = normalize(n - normalize(t.m[1].xyz) * g.x * 0.55 + normalize(t.m[0].xyz) * g.y * 0.55);
	var c = plastic * lit(n) + gloss(i.w, n, 0.6);
	let wi = box(vec2f(abs(cp.x) - 0.43, cp.y + 0.12), vec2f(0.318, 0.223), 0.024);
	if (wi < 0.0) {
		let left = cp.x < 0.0;
		let o = cp - vec2f(select(0.43, -0.43, left), -0.12);
		let r = length(o);
		let ang = atan2(o.y, o.x) + select(u.reel.w, u.reel.z, left);
		var al = vec3f(0.05, 0.047, 0.043);
		let hi = pow(abs(cos(atan2(o.y, o.x) + 0.7 - u.light.x * 0.5)), 18.0);
		let tape = vec3f(0.05, 0.03, 0.022) * (0.8 + 0.4 * vnoise(vec2f(r * 260.0, 1.0))) + vec3f(0.3, 0.24, 0.19) * hi * 0.45;
		al = mix(al, tape, 1.0 - smoothstep(-0.002, 0.002, r - select(u.reel.y, u.reel.x, left)));
		al = mix(al, vec3f(0.74, 0.71, 0.64) * (0.7 + 0.3 * smoothstep(0.05, 0.1, r)), 1.0 - smoothstep(-0.002, 0.002, r - 0.105));
		al = mix(al, vec3f(0.02), 1.0 - smoothstep(-0.002, 0.002, r - 0.076 + 0.014 * smoothstep(0.1, 0.4, cos(ang * 6.0))));
		c = al * mix(0.35, 1.0, smoothstep(0.0, -0.035, wi)) + gloss(i.w, normalize(i.n), 0.6);
	}
	if (box(cp - vec2f(0.0, 0.325), vec2f(0.742, 0.11), 0.01) < 0.0) { c = lab; }
	return c;
}

fn skin(i: V, px: vec2f) -> vec3f {
	let t = boxes[i.k];
	let a = abs(i.ln);
	let layer = i32(t.p.x);
	let kind = i32(t.p.y);
	let n = normalize(i.n);
	let dn = 0.26 / 1.56;
	let v01 = 0.5 - i.l.y / (t.h.y * 2.0);
	// The derivatives are taken here, where every pixel goes :
	let fu = vec2f(dn + clamp(i.l.x / (t.h.x * 2.0) + 0.5, 0.003, 0.997) * (1.0 - dn), v01);
	let su = vec2f(clamp(0.5 + i.l.z * sign(-i.ln.x) / max(t.h.z * 2.0, 0.2), 0.01, 0.99) * dn, v01);
	let cp = vec2f(i.l.y, -i.l.x) * 0.525 / t.h.x;
	let cl = vec2f(clamp(0.5 - (cp.y - 0.325) / 0.236, 0.01, 0.99) * dn, clamp(0.57 - cp.x * 0.593, 0.0, 0.998));
	let fx = dpdx(fu); let fy = dpdy(fu);
	let sx = dpdx(su); let sy = dpdy(su);
	let cx = dpdx(cl); let cy = dpdy(cl);
	if (kind == 3) { return cassette(i, textureSampleGrad(art, smp, cl, layer, cx, cy).rgb) * t.p.z; }
	let tone = textureSampleLevel(art, smp, vec2f(0.01, 0.995), layer, 0.0).rgb;
	var c = (tone * 0.8 + 0.004) * lit(n);
	var k = 1.0;
	if (kind < 2 && i.ln.z > 0.6) {
		let w = wet(px);
		let d = fx * w.d.x + fy * w.d.y;
		let lo = vec2f(dn + 0.002, 0.0); let hi = vec2f(0.998, 1.0);
		c = vec3f(
			textureSampleGrad(art, smp, clamp(fu - d * 1.16, lo, hi), layer, fx, fy).r,
			textureSampleGrad(art, smp, clamp(fu - d, lo, hi), layer, fx, fy).g,
			textureSampleGrad(art, smp, clamp(fu - d * 0.84, lo, hi), layer, fx, fy).b) * lit(n) + shine(w) * 0.7;
		k = 0.8;
	} else if (kind == 0 && a.x > a.z && a.x > a.y) {
		// Cases side by side hide the light from each other :
		c = textureSampleGrad(art, smp, su, layer, sx, sy).rgb * lit(n) * mix(0.4, 1.0, smoothstep(0.0, 0.03, t.h.z - abs(i.l.z)));
	} else if (kind == 2 && t.e.z > 0.5 && i.ln.x < -0.6) {
		c = textureSampleGrad(art, smp, su, layer, sx, sy).rgb * lit(n);
	}
	c += gloss(i.w, n, k);
	// The light falls at the centre of the shelf :
	if (kind == 0) { c *= mix(1.0, mix(0.3, 1.0, exp(-i.w.x * i.w.x * 0.07)) * mix(0.75, 1.0, smoothstep(0.0, 0.5, abs(i.w.y))), u.light.z); }
	return c * t.p.z;
}
@fragment fn fsBox(i: V) -> @location(0) vec4f { return vec4f(enc(skin(i, i.pos.xy)) + (hash(i.pos.xy) - 0.5) * 0.008, 1.0); }
@fragment fn fsMirror(i: V) -> @location(0) vec4f {
	let a = 0.34 * exp(i.w.y * 2.6) * u.light.z;
	return vec4f(enc(skin(i, vec2f(-9999.0))) * a, a);
}

// Pages --------------------------------------------------------------------------------------------------------------
struct L {
	@builtin(position) pos: vec4f,
	@location(0) p: vec2f,  // along the page from the hinge, and down (0..1)
	@location(1) n: vec3f,
	@location(2) w: vec3f,
	@location(3) @interpolate(flat) k: u32
};
fn ease(t: f32) -> f32 { let x = clamp(t, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }
/** Angle of the sheet at a distance from the hinge : its free edge leaves first, the rest follows. */
fn bend(s: f32, y: f32, t: f32) -> f32 { return 3.14159 * ease(t * 1.62 - 0.62 * (1.0 - s) - (y - 0.5) * 0.14 * sin(t * 3.14159)); }
@vertex fn vsLeaf(@builtin(vertex_index) i: u32, @builtin(instance_index) k: u32) -> L {
	let t = leaves[k].t.x;
	let s = f32(i >> 1u) / 26.0; let y = f32(i & 1u);
	var p = vec2f(0.0);
	for (var j = 0; j < 20; j++) { let a = bend((f32(j) + 0.5) * s / 20.0, y, t); p += vec2f(cos(a), sin(a)) * s / 20.0; }
	p *= u.book.x;
	let a = bend(s, y, t);
	let z = mix(u.leaf.y - 0.0016 * f32(k), u.leaf.z + 0.0016 * f32(k), ease(t));
	var o: L;
	o.p = vec2f(s, y); o.k = k;
	o.n = (u.bm * vec4f(-sin(a), 0.0, cos(a), 0.0)).xyz;
	o.w = (u.bm * vec4f(u.leaf.x + p.x, (0.5 - y) * u.book.y, z + p.y, 1.0)).xyz;
	o.pos = u.vp * vec4f(o.w, 1.0);
	return o;
}
@fragment fn fsLeaf(i: L) -> @location(0) vec4f {
	let v = normalize(u.eye.xyz - i.w);
	var n = normalize(i.n);
	let back = dot(n, v) < 0.0;
	if (back) { n = -n; }
	// The derivatives of the sheet, then those of the side that is seen :
	let gx = dpdx(i.p); let gy = dpdy(i.p);
	let sg = vec2f(select(1.0, -1.0, back), 1.0);
	let p = vec2f(select(i.p.x, 1.0 - i.p.x, back), i.p.y);
	let dx = gx * sg; let dy = gy * sg;
	let w = wet(i.pos.xy);
	var c = lin(vec3f(0.925, 0.902, 0.855)) * (0.985 + 0.03 * vnoise(p * vec2f(700.0, 950.0)));
	var pic = 0.0;
	for (var j = 0; j < 2; j++) {
		let q = leaves[i.k].s[select(j, j + 2, back)];
		if (q.i.w < 0.001) { continue; }
		let s = q.r.zw - q.r.xy;
		let l = (p - q.r.xy) / s;
		let aa = (abs(dx) + abs(dy)) / s;
		let e = smoothstep(vec2f(0.0), aa, l) * smoothstep(vec2f(0.0), aa, 1.0 - l);
		// No seam where a photo crosses the hinge :
		let open = (q.uv.z < 0.6 && l.x > 0.5) || (q.uv.x > 0.4 && l.x < 0.5);
		let m = select(e.x, 1.0, open) * e.y;
		if (m <= 0.0) { continue; }
		let f = q.uv.zw - q.uv.xy;
		c = mix(c, photo(q.uv.xy + l * f, dx / s * f, dy / s * f, q.i.xy, i32(q.i.z), w), m * q.i.w);
		pic = max(pic, m * q.i.w);
	}
	let t = leaves[i.k].t;
	let face = abs(dot(n, normalize(u.bm[2].xyz)));
	var l = mix(0.3, 1.0, smoothstep(0.0, 1.0, face));
	// The hinge, and the shadow of the sheet that turns above :
	l *= 1.0 - mix(0.42, 0.2, pic) * exp(-i.p.x * 26.0) - 0.1 * exp(-i.p.x * 6.0) * (1.0 - pic);
	l *= 1.0 - 0.5 * select(t.y, t.z, back) * (1.0 - 0.6 * i.p.x);
	c = c * l + gloss(i.w, n, 0.35) * (1.0 - face * 0.6);
	return vec4f(enc(c) + (hash(i.pos.xy) - 0.5) * 0.006, 1.0);
}

// Enlarged photo -------------------------------------------------------------------------------------------------------
struct Z { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vsDim(@builtin(vertex_index) i: u32) -> Z { let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); return Z(vec4f(p * 2.0 - 1.0, 0.5, 1.0), p); }
@fragment fn fsDim(i: Z) -> @location(0) vec4f { let a = u.zc.w; return vec4f(vec3f(0.05, 0.047, 0.043) * a, a); }
@vertex fn vsZoom(@builtin(vertex_index) i: u32) -> Z {
	let c = vec2f(f32(i & 1u), f32(i >> 1u));
	return Z(u.vp * vec4f(u.zc.xyz + u.zx.xyz * (c.x * 2.0 - 1.0) + u.zy.xyz * (1.0 - c.y * 2.0), 1.0), c);
}
fn fill(uv: vec2f, r: f32, asp: f32) -> vec2f { return (uv - 0.5) * vec2f(min(r / asp, 1.0), min(asp / r, 1.0)) + 0.5; }
fn big(tex: texture_2d<f32>, uv: vec2f, dx: vec2f, dy: vec2f, w: Wet) -> vec3f {
	let d = dx * w.d.x + dy * w.d.y;
	let lo = vec2f(0.001); let hi = vec2f(0.999);
	return vec3f(textureSampleGrad(tex, smp, clamp(uv - d * 1.16, lo, hi), dx, dy).r, textureSampleGrad(tex, smp, clamp(uv - d, lo, hi), dx, dy).g, textureSampleGrad(tex, smp, clamp(uv - d * 0.84, lo, hi), dx, dy).b) + shine(w);
}
@fragment fn fsZoom(i: Z) -> @location(0) vec4f {
	let r = length(u.zx.xyz) / length(u.zy.xyz);
	let w = wet(i.pos.xy);
	let k = u.zx.w;
	// One photo melts into the next, along a soft noise :
	let nz = vnoise(i.uv * vec2f(3.2 * r, 3.2)) * 0.65 + vnoise(i.uv * vec2f(8.0 * r, 8.0) + 4.0) * 0.35;
	let flow = (vec2f(nz, vnoise(i.uv * 4.0 + 12.0)) - 0.5) * 0.11;
	let a = fill(i.uv, r, u.zs.x) + flow * k; let b = fill(i.uv, r, u.zs.y) - flow * (1.0 - k);
	let ax = dpdx(a); let ay = dpdy(a); let bx = dpdx(b); let by = dpdy(b);
	let ca = mix(photo(a, ax, ay, u.za.xy, i32(u.za.z), w), big(sharpA, a, ax, ay, w), u.za.w);
	let cb = mix(photo(b, bx, by, u.zb.xy, i32(u.zb.z), w), big(sharpB, b, bx, by, w), u.zb.w);
	return vec4f(enc(mix(ca, cb, smoothstep(0.0, 1.0, clamp(k * 1.5 - nz * 0.5 * (1.0 - k), 0.0, 1.0)))), 1.0);
}

// Dust in the light -----------------------------------------------------------------------------------------------------
@group(0) @binding(8) var<storage, read_write> drift: array<Mote>;
@compute @workgroup_size(64) fn blow(@builtin(global_invocation_id) id: vec3u) {
	if (id.x >= arrayLength(&drift)) { return; }
	let g = drift[id.x];
	let t = u.eye.w; let dt = u.res.w; let s = g.p.w; let p = g.p.xyz;
	let calm = vec3f(
		sin(p.y * 1.3 + t * 0.21 + p.z) + 0.5 * sin(p.y * 2.9 - t * 0.27 + s * 6.0),
		cos(p.x * 1.1 - t * 0.17 + p.z * 1.3) + 0.5 * cos(p.x * 2.7 + t * 0.23 + s * 4.0) + 0.2,
		sin(p.x + p.y * 1.3 + t * 0.2)) * 0.045;
	let c = u.vp * vec4f(p, 1.0);
	let f = textureSampleLevel(fluid, smp, vec2f(c.x, -c.y) / max(c.w, 0.1) * 0.5 + 0.5, 0.0);
	// What the fluid does on the screen, at the depth of the mote :
	let wind = vec3f(vec2f(f.x, -f.y) * c.w * 0.55 - vec2f(u.view.w * (0.5 + 0.5 * fract(s * 7.0)), 0.0), 0.0);
	let v = g.v.xyz + (calm + wind - g.v.xyz) * (1.0 - exp(-dt * 2.2));
	var n = p + v * dt;
	let hw = u.view.x * 1.35; let hh = u.view.y * 0.62;
	n.x -= floor((n.x + hw) / (2.0 * hw)) * 2.0 * hw;
	n.y -= floor((n.y - u.view.z + hh) / (2.0 * hh)) * 2.0 * hh;
	n.z -= floor((n.z + 1.4) / 5.2) * 5.2;
	drift[id.x] = Mote(vec4f(n, s), vec4f(v, f.z));
}
struct Q { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) c: vec4f };
@vertex fn vsMote(@builtin(vertex_index) i: u32, @builtin(instance_index) k: u32) -> Q {
	let g = motes[k];
	let s = g.p.w; let a = fract(s * 17.31); let b = fract(s * 53.77);
	let c = vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0 - 1.0;
	var o: Q;
	o.pos = u.vp * vec4f(g.p.xyz, 1.0);
	let z = o.pos.w;
	// Out of focus when it is far from the case in front, as in a lens :
	let blur = pow(abs(g.p.z - 1.1) / 2.4, 1.6);
	let r = 0.0046 + 0.0075 * a * a * a + blur * (0.016 + 0.034 * b * b);
	let px = max(r * u.res.y / (0.4987 * z), 0.75 * u.res.z);
	let sharp = 0.0085 / r;
	let sc = o.pos.xy / z * vec2f(0.75, 0.9);
	let beam = 0.25 + 0.75 * exp(-dot(sc, sc));
	let pulse = 0.55 + 0.45 * sin(u.eye.w * (0.5 + a) + s * 60.0);
	let near = mix(1.0, 0.4 * u.book.w, smoothstep(0.5, 1.3, g.p.z));
	let edge = smoothstep(-1.4, -0.9, g.p.z) * smoothstep(3.8, 3.0, g.p.z);
	let e = min(sharp * sharp, 1.0) * (0.75 + 1.1 * b) + 0.022 * blur;
	let col = mix(vec3f(1.0, 0.88, 0.7), u.pal[i32(b * 5.99)].rgb * 1.5 + 0.15, 0.4);
	o.c = vec4f(col * e * beam * pulse * near * edge * mix(0.65, 1.0, u.book.w) * (1.0 + g.v.w * 3.0), min(blur, 1.0));
	o.pos += vec4f(c * px * 2.0 / u.res.xy * z, 0.0, 0.0);
	o.uv = c;
	return o;
}
@fragment fn fsMote(i: Q) -> @location(0) vec4f {
	let d = length(i.uv);
	// Sharp motes are a soft point, blurred ones a clear disc :
	let point = exp(-d * d * 16.0) * 1.1 + (exp(-d * d * 3.2) - 0.041) * 0.3;
	let disc = (1.0 - smoothstep(0.82, 1.0, d)) * (0.72 + 0.28 * smoothstep(0.4, 0.9, d));
	return vec4f(i.c.rgb * max(mix(point, disc, smoothstep(0.05, 0.3, i.c.a)), 0.0), 0.0);
}

// Mipmaps ------------------------------------------------------------------------------------------------------------
@group(0) @binding(0) var mipS: sampler;
@group(0) @binding(1) var mipT: texture_2d<f32>;
@vertex fn vsMip(@builtin(vertex_index) i: u32) -> Z { let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); return Z(vec4f(p * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0), p); }
@fragment fn fsMip(i: Z) -> @location(0) vec4f { return textureSample(mipT, mipS, i.uv); }
