struct U {
	res: vec2f, time: f32, dt: f32,
	mouse: vec2f, mvel: vec2f,
	a: f32, b: f32, t: f32, focus: f32,
	energy: f32, scatter: f32, n: f32, calm: f32,
	place: vec4f,
	shock: vec4f,
	rect: vec4f,
	c1: vec4f,
	c2: vec4f,
	view: mat4x4f,
	cam: vec4f,
	hole: vec4f,
	menu: vec4f,
	m1: vec4f,
	m2: vec4f,
};
struct Layer { size: vec2f, ctr: vec2f, scale: f32, mean: f32, kind: f32, pad: f32 };
struct P { pos: vec3f, col: u32, vel: vec3f, size: f32 };

@group(0) @binding(0) var<uniform> u: U;

fn hash(n: f32) -> f32 { return fract(sin(n) * 43758.5453); }
fn hash2(p: vec2f) -> f32 {
	var q = fract(vec3f(p.xyx) * 0.1031);
	q += dot(q, q.yzx + 33.33);
	return fract((q.x + q.y) * q.z);
}

fn vnoise(p: vec2f) -> f32 {
	let i = floor(p); let f = fract(p); let w = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash2(i), hash2(i + vec2f(1, 0)), w.x), mix(hash2(i + vec2f(0, 1)), hash2(i + vec2f(1, 1)), w.x), w.y);
}

/* ------------------------------------------------------------------ simulation */

@group(0) @binding(1) var<storage, read> layers: array<Layer>;
@group(0) @binding(2) var<storage, read> uvs: array<u32>;
@group(0) @binding(3) var<storage, read_write> ps: array<P>;
@group(0) @binding(4) var photos: texture_2d_array<f32>;
@group(0) @binding(5) var aux: texture_2d_array<f32>;
@group(0) @binding(6) var smp: sampler;
override COUNT: u32 = 1;
override UNIFORM_LAYER: u32 = 28;

// Divergence-free flow : particles swirl without ever piling up.
fn flow(p: vec3f, t: f32) -> vec3f {
	let a = vec3f(sin(p.z * 1.7 + t) + cos(p.y * 1.3 - t * 0.7), sin(p.x * 1.6 + t * 0.9) + cos(p.z * 1.4 + t * 0.6), sin(p.y * 1.8 - t * 0.8) + cos(p.x * 1.2 + t));
	let q = p * 2.9 + a * 0.4;
	let b = vec3f(sin(q.z - t * 1.3) + cos(q.y + t), sin(q.x + t * 1.1) + cos(q.z - t), sin(q.y + t * 1.2) + cos(q.x - t * 0.9));
	return a * 0.5 + b * 0.28;
}

// Paper is light : highlights are held back a little and colours pushed, so that nothing dissolves into it.
fn tone(c: vec3f) -> vec3f {
	let l = dot(c, vec3f(0.3, 0.59, 0.11));
	let s = max(mix(vec3f(l), c, 1.16), vec3f(0.0));
	return mix(s, s * vec3f(0.90, 0.905, 0.925), smoothstep(0.55, 1.0, l));
}
fn vivid(c: vec3f) -> vec3f {
	let l = dot(c, vec3f(0.3, 0.59, 0.11));
	return clamp(mix(vec3f(l), c, 1.9) * 1.12 + (u.c1.rgb - 0.25) * 0.16, vec3f(0.0), vec3f(1.0));
}

struct T { pos: vec3f, col: vec3f, size: f32, loose: f32, uv: vec2f };
fn ease5(x: f32) -> f32 { let t = clamp(x, 0.0, 1.0); return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }

fn aim(l: u32, i: u32, r: vec4f) -> T {
	let L = layers[l];
	var uv = unpack2x16unorm(uvs[l * COUNT + i]);
	var o: T;
	let d = textureSampleLevel(aux, smp, uv, l, 0.0);
	let w = max(d.b, 0.03);
	let cell = L.size.x * L.size.y * L.mean / u.n;
	o.pos = vec3f((uv - L.ctr) * vec2f(1, -1) * L.size, (d.r - 0.5) * 0.80 - (1.0 - d.g) * 0.2) * vec3f(L.scale, L.scale, 1.0);
	o.size = 1.3 * L.scale * sqrt(cell / max(w, mix(0.62, 0.4, d.g))) * mix(0.62 + 0.38 * smoothstep(0.08, 0.6, d.b), 0.6 + 0.4 * smoothstep(0.06, 0.4, d.b), d.g) * (0.82 + 0.36 * r.y);
	o.loose = clamp((1.0 - d.g) * 0.8 + smoothstep(0.4, 0.04, d.b) * 0.7, 0.0, 1.2);
	o.uv = uv;
	if (L.kind > 0.5) {
		// Type is pure ink.
		o.col = vec3f(0.082, 0.075, 0.07);
		o.pos.z = (r.z - 0.5) * 0.03;
		o.loose = 0.12;
		return o;
	}
	// Opening a project : every particle finds its place in the whole photo.
	let f = smoothstep(r.x * 0.35, 0.65 + r.x * 0.35, u.focus);
	if (f > 0.0) {
		let full = unpack2x16unorm(uvs[UNIFORM_LAYER * COUNT + i]);
		uv = mix(uv, full, f);
		let at = vec3f(u.rect.xy + (uv - 0.5) * vec2f(1, -1) * u.rect.zw, 0.0);
		o.pos = mix(o.pos, (at - vec3f(u.place.xy, 0)) / u.place.z, f);
		o.size = mix(o.size, 0.95 * sqrt(u.rect.z * u.rect.w / u.n) / u.place.z, f);
		o.loose *= 1.0 - f;
	}
	let c = textureSampleLevel(photos, smp, uv, l, 0.0).rgb;
	o.col = mix(tone(c), c, f);
	return o;
}

@compute @workgroup_size(256)
fn simulate(@builtin(global_invocation_id) id: vec3u) {
	let i = id.x;
	if (f32(i) >= u.n) { return; }
	var p = ps[i];
	let k = f32(i);
	let r = vec4f(hash(k * 0.1237 + 1.7), hash(k * 0.2711 + 5.1), hash(k * 0.0913 + 9.3), hash(k * 0.3319 + 3.9));

	let A = aim(u32(u.a), i, r);
	var goal = A.pos; var col = A.col; var size = A.size; var loose = A.loose; var bell = 0.0;
	if (u.t > 0.0005) {
		let B = aim(u32(u.b), i, r);
		// The picture turns to fluid : long currents carry the grains away, then let them settle into the next one.
		let front = 0.5 + 0.25 * sin(A.pos.x * 1.9 + A.pos.y * 1.1 + u.a) + 0.25 * sin(A.pos.y * 2.3 - A.pos.x * 0.8 + u.b * 2.0);
		let delay = front * 0.24 + r.x * 0.16;
		let m = ease5((u.t - delay) / 0.60);
		bell = 4.0 * m * (1.0 - m);
		goal = mix(A.pos, B.pos, m);
		col = mix(A.col, B.col, ease5((u.t - delay * 0.7) / 0.74));
		size = mix(A.size, B.size, m) * (1.0 - 0.22 * bell);
		loose = mix(A.loose, B.loose, m);
		let w = flow(goal * 0.62 + vec3f(0.0, u.t * 1.1, u.a), u.time * 0.12 + u.t * 0.9);
		let w2 = flow(goal * 1.9 + w * 0.8, u.time * 0.2 - u.t * 1.4);
		goal += bell * (w * vec3f(0.36, 0.28, 0.42) + w2 * (0.05 + 0.13 * r.y) + (r.xyz - 0.5) * 0.14 * r.w);
		goal.z += bell * 0.25 * (r.z - 0.25);
	}

	// At rest the figure breathes, and a few grains keep leaving its edges.
	let live = 1.0 - u.calm;
	let wander = pow(r.y, 7.0) * loose;
	let life = fract(u.time * (0.035 + 0.05 * r.z) + r.w);
	let fl = flow(goal * 0.9 + r.xyz * 0.5, u.time * 0.22);
	goal += fl * (0.0035 + 0.012 * loose) * live;
	let away = fl * 0.30 + vec3f(goal.x * 0.28, 0.22 + goal.y * 0.12, 0.12);
	goal += away * wander * life * 1.7 * live;
	var alpha = 1.0;
	if (wander > 0.12) { alpha = smoothstep(0.0, 0.12, life) * smoothstep(1.0, 0.55, life); }
	goal = vec3f(goal.xy * u.place.z + u.place.xy, goal.z * u.place.z);
	size *= u.place.z;

	alpha *= u.m1.w;

	// The words keep their own room : grains thin out around them.
	let eye = (u.cam.x - p.pos.z) / u.cam.x;
	let hd = abs(p.pos.xy / eye - u.hole.xy) - u.hole.zw;
	let hs = length(max(hd, vec2f(0.0))) + min(max(hd.x, hd.y), 0.0);
	alpha *= 1.0 - u.menu.w * (0.985 - 0.06 * r.y) * (1.0 - smoothstep(-0.03, 0.05 + 0.40 * r.z, hs));

	// Pointer : a breath that opens the figure, lifts the grains towards the light and lets them settle.
	let mz = (u.cam.x - p.pos.z) / u.cam.x;
	let dm = p.pos.xy - u.mouse * mz;
	let d2 = dot(dm, dm);
	let near = exp(-d2 / 0.052) * u.c1.w * (1.0 - u.focus * 0.8);
	let n = dm / sqrt(d2 + 0.0004);
	let sp = min(length(u.mvel), 5.0);
	var acc = vec3f(n * near * (1.6 + sp * 5.0) + u.mvel * near * 5.2 * (0.4 + r.y) + vec2f(-n.y, n.x) * near * sp * 2.6 * (r.x - 0.3), near * (3.0 + sp * 5.0 * r.z));

	// Click : one soft wave.
	if (u.shock.w > 0.001) {
		let ds = p.pos.xy - u.shock.xy;
		let l = length(ds) + 0.001;
		let g = exp(-pow((l - u.shock.z * 2.1) / 0.17, 2.0)) * u.shock.w;
		acc += vec3f(ds / l * g * 26.0, g * 34.0 * (r.x - 0.2));
	}
	acc.y += u.energy * (r.x - 0.5) * 2.2 * (1.0 - u.focus);

	let stiff = mix(30.0, 84.0, r.z) * (1.0 + u.focus * 0.6);
	acc += (goal - p.pos) * stiff;
	p.vel = (p.vel + acc * u.dt) * exp(-2.0 * sqrt(stiff) * 0.80 * u.dt);
	p.pos += p.vel * u.dt;

	let lit = clamp(near * (0.75 + sp * 0.25) + length(p.vel) * 0.015 * (1.0 - u.focus), 0.0, 1.0);
	// Colours never jump, whatever happens to the target :
	p.col = pack4x8unorm(mix(unpack4x8unorm(p.col), vec4f(mix(col, vivid(col), lit * 0.85), alpha), 1.0 - exp(-14.0 * u.dt)));
	p.size = size * (1.0 + near * 0.75 + bell * 0.35 * r.y);
	ps[i] = p;
}

/* ------------------------------------------------------------------ drawing */

@group(0) @binding(7) var<storage, read> pv: array<P>;
struct V { @builtin(position) pos: vec4f, @location(0) q: vec2f, @location(1) @interpolate(flat) c: vec4f };

@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V {
	let p = pv[ii];
	let q = array<vec2f, 3>(vec2f(0.0, 2.0), vec2f(-1.7320508, -1.0), vec2f(1.7320508, -1.0))[vi];
	var c = unpack4x8unorm(p.col);
	// Far from the figure, grains go softly out of focus.
	let coc = max(abs(p.pos.z) - 0.62, 0.0);
	var s = p.size * (1.0 + coc * 1.5);
	c.a *= 1.0 / (1.0 + coc * 1.9);
	var o: V;
	o.pos = u.view * vec4f(p.pos, 1.0);
	let px = s * u.cam.z / o.pos.w;
	let lim = 0.62;
	if (px < lim) { c.a *= (px / lim) * (px / lim); s *= lim / max(px, 1e-4); }
	o.pos += vec4f(q * s * vec2f(u.view[0][0], u.view[1][1]), 0.0, 0.0);
	o.q = q; o.c = c;
	return o;
}
@fragment fn fs(v: V) -> @location(0) vec4f {
	let d = length(v.q);
	let a = smoothstep(1.0, 0.5, d) * v.c.a;
	return vec4f(v.c.rgb * a, a);
}

@vertex fn vsBg(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
	return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
@fragment fn fsBg(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let asp = u.res.x / u.res.y;
	var p = (pos.xy / u.res - 0.5) * vec2f(asp, 1.0);
	let t = u.time * 0.07;
	p += vec2f(sin(p.y * 2.6 + t * 1.7), cos(p.x * 2.2 - t * 1.3)) * 0.13 + vec2f(sin(p.y * 5.1 - t * 2.1), sin(p.x * 4.4 + t)) * 0.045;
	let m = u.mouse / u.cam.y * vec2f(1, -1) * 0.12;
	let w = asp * 0.5;
	let g1 = exp(-dot(p - vec2f(-w * 0.62 + sin(t) * 0.12, 0.40) - m, p - vec2f(-w * 0.62 + sin(t) * 0.12, 0.40) - m) / 0.20);
	let q2 = p - vec2f(w * 0.70, -0.34 + cos(t * 1.2) * 0.1) + m; let g2 = exp(-dot(q2, q2) / 0.24);
	let q3 = p - vec2f(w * 0.1 + cos(t * 0.8) * 0.2, 0.10); let g3 = exp(-dot(q3, q3) / 0.16);
	// A studio backdrop : paper, light falling off, and a breath of the colours of the photo.
	let g0 = dot(u.c1.rgb, vec3f(0.333)); let g4 = dot(u.c2.rgb, vec3f(0.333));
	var c = vec3f(0.930, 0.919, 0.897);
	c = mix(c, mix(vec3f(g0), u.c1.rgb, 0.62) * 0.55 + 0.40, g1 * 0.30);
	c = mix(c, mix(vec3f(g4), u.c2.rgb, 0.58) * 0.50 + 0.42, g2 * 0.34);
	c = mix(c, vec3f(0.962, 0.954, 0.936), g3 * 0.7);
	c *= 1.0 - 0.05 * smoothstep(0.1, 0.62, p.y + 0.1);
	// The menu : pigment that spreads grain by grain from its button.
	if (u.menu.x > 0.0) {
		let o = (pos.xy - u.menu.yz) / u.res.y / length(vec2f(asp, 1.0));
		let n = vnoise(pos.xy / u.res.y * 3.2 + u.time * 0.05) * 0.6 + vnoise(pos.xy / u.res.y * 9.0) * 0.4;
		let ins = step(length(o) + (n - 0.5) * 0.30 + hash2(floor(pos.xy / max(u.cam.w, 1.0)) + 7.0) * 0.20, u.menu.x * 1.62 - 0.16);
		let f = 0.5 + 0.5 * sin(p.x * 1.5 + sin(p.y * 2.1 + t * 2.0) * 0.8 + t * 1.5);
		let mc = mix(u.m1.rgb, u.m2.rgb, smoothstep(0.1, 1.0, f * 0.5 + (p.y + 0.5) * 0.5));
		c = mix(c, mc, ins);
	}
	let gr = hash2(pos.xy + fract(u.time) * 61.0 * (1.0 - u.calm)) - 0.5;
	let gs = hash2(floor(pos.xy / max(u.cam.w, 1.0))) - 0.5;
	return vec4f(c + gr * 0.018 + gs * 0.022, 1.0);
}
