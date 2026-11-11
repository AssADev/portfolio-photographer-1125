// x: start on the strip, y: pitch, z: frame width, w: layer   |   a: landscape, mark, hover, index
struct F { s: vec4f, a: vec4f };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> fr: array<F>;
@group(0) @binding(2) var smp: sampler;
@group(0) @binding(3) var photos: texture_2d_array<f32>;
@group(0) @binding(4) var labels: texture_2d<f32>;

struct V {
	@builtin(position) pos: vec4f, @location(0) q: vec2f, @location(1) @interpolate(flat) i: u32,
	@location(2) w: vec3f, @location(3) n: vec3f, @location(4) s: f32
};
const NX = 24u; const NY = 6u;
const R = 2.7; const RISE = 2.15;

fn strip(s: f32, y: f32) -> vec3f {
	let ell = sqrt(R * R + (RISE / (2.0 * PI)) * (RISE / (2.0 * PI)));
	let th = s / ell;
	let vel = u.scrollVel;
	// Away from the viewer the ribbon is free to flutter ; in front it is held flat by the gate.
	let free = smoothstep(0.25, 1.4, abs(th));
	let flut = sin(s * 2.1 - u.time * 1.3) * (0.05 + 0.22 * min(abs(vel), 1.5)) * free + sin(s * 5.0 + u.time * 7.0) * 0.03 * min(abs(vel), 1.5);
	let rad = R + flut + y * sin(s * 0.9 + u.time * 0.4) * 0.35 * free;
	let h = RISE * th / (2.0 * PI) + sin(th * 1.5 + u.time * 0.35) * 0.10 * free;
	return vec3f(rad * sin(th), h + y, rad * cos(th));
}
fn tilt(p: vec3f) -> vec3f {
	let a = u.film.x; let q = p - vec3f(0, 0, R);
	return vec3f(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a), p.z);
}

fn vert(vi: u32, ii: u32) -> V {
	let f = fr[ii];
	let cell = vi / 6u;
	let k = array<vec2u, 6>(vec2u(0, 0), vec2u(1, 0), vec2u(0, 1), vec2u(0, 1), vec2u(1, 0), vec2u(1, 1))[vi % 6u];
	let q = vec2f(f32(cell % NX + k.x) / f32(NX), f32(cell / NX + k.y) / f32(NY));
	let s = f.s.x + q.x * f.s.y;
	let y = 0.5 - q.y;
	let p = tilt(strip(s - u.film.y, y));
	let px = tilt(strip(s - u.film.y + 0.01, y)); let py = tilt(strip(s - u.film.y, y + 0.01));
	var o: V;
	o.w = p; o.n = normalize(cross(px - p, py - p)); o.q = q; o.i = ii; o.s = s;
	return o;
}
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V {
	var o = vert(vi, ii);
	o.pos = u.view * vec4f(o.w, 1);
	return o;
}
// The same ribbon, flattened on the light table along the light direction : photos cast their own colours.
@vertex fn vsShadow(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V {
	var o = vert(vi, ii);
	let l = vec3f(0.28, -1.0, 0.62);
	let p = o.w + l * ((u.film.z - o.w.y) / l.y);
	o.pos = vec4f(p.x / 7.0, (p.z - 0.5) / 7.0, 0.5, 1);
	return o;
}

struct M { col: vec3f, hole: f32, img: f32, uv: vec2f };
fn material(v: V) -> M {
	let f = fr[v.i];
	var m: M;
	let x = v.q.x * f.s.y; let y = v.q.y;
	let yy = min(y, 1.0 - y);
	// Perforations follow the real 35mm proportions (KS, 4.75mm pitch on a 35mm strip).
	let hx = (fract(v.s / 0.1357) - 0.5) * 0.1357;
	let hd = abs(vec2f(hx, yy - 0.098)) - vec2f(0.028, 0.040) + 0.012;
	m.hole = length(max(hd, vec2f(0))) + min(max(hd.x, hd.y), 0.0) - 0.012;
	let fw = f.s.z; let x0 = (f.s.y - fw) * 0.5;
	m.uv = vec2f((x - x0) / fw, (y - 0.157) / 0.686);
	let ed = min(min(m.uv.x, 1.0 - m.uv.x) * fw, min(m.uv.y, 1.0 - m.uv.y) * 0.686);
	m.img = smoothstep(0.0, max(fwidth(ed), 0.0015) * 1.5, ed);
	return m;
}
fn frame(uv: vec2f, f: F) -> vec3f {
	var t = clamp(uv, vec2f(0), vec2f(1));
	if (f.a.x > 0.5) { t = vec2f(1.0 - t.y, t.x); }
	return textureSample(photos, smp, t, u32(f.s.w)).rgb;
}

@fragment fn fs(v: V, @builtin(front_facing) ff: bool) -> @location(0) vec4f {
	let f = fr[v.i];
	let m = material(v);
	let img = frame(m.uv, f);
	// Edge print.
	let x = v.q.x * f.s.y; let idx = f.a.w;
	let ly = select((v.q.y - 0.952) / 0.044, (v.q.y - 0.006) / 0.044, v.q.y < 0.5);
	let row = idx * 2.0 + select(1.0, 0.0, v.q.y < 0.5);
	let lu = vec2f(x / 1.1, (row + clamp(ly, 0.03, 0.97)) / 72.0);
	let lab = textureSampleLevel(labels, smp, lu, 0.0).r * step(0.0, ly) * step(ly, 1.0);
	let aa = max(fwidth(m.hole), 0.0008);
	let a = smoothstep(-aa, aa, m.hole);

	var base = vec3f(0.055, 0.045, 0.05);
	base = mix(base, vec3f(1.0, 0.66, 0.16), lab);
	var col = mix(base, img, m.img);

	// Sheen on the acetate.
	let V0 = normalize(u.cam.xyz - v.w);
	var n = normalize(v.n); if (dot(n, V0) < 0.0) { n = -n; }
	let r = reflect(-V0, n);
	let band = smoothstep(0.10, 0.0, abs(r.y - 0.42 + r.x * 0.25)) * 0.5 + smoothstep(0.5, 1.0, r.y) * 0.4;
	let fres = pow(1.0 - clamp(dot(n, V0), 0.0, 1.0), 3.0);
	col = col + (band * 0.10 + fres * 0.55) * vec3f(0.95, 0.98, 1.0);

	// Grease pencil.
	if (f.a.y > 0.001) {
		let c = (m.uv - 0.5) * vec2f(f.s.z, 0.686);
		let rad = vec2f(f.s.z * 0.5 + 0.015, 0.36);
		let cr = cos(0.05); let sr = sin(0.05);
		let e = vec2f(c.x * cr - c.y * sr, c.x * sr + c.y * cr) / rad;
		let an = atan2(e.y, e.x); let turn = fract(an / (2.0 * PI) + 0.30);
		let wob = (noise(vec2f(turn * 7.0, idx)) - 0.5) * 0.07;
		var ink = 0.0;
		for (var k = 0; k < 2; k++) {
			let tt = turn + f32(k);
			let rr = 0.94 + wob + tt * 0.07;
			let sd = abs(length(e) - rr) * min(rad.x, rad.y);
			let w = 0.0105 * (0.75 + 0.5 * noise(vec2f(tt * 14.0, 3.0)));
			let on = smoothstep(0.0, 0.015, f.a.y * 1.16 - tt);
			ink = max(ink, smoothstep(w, w - 0.004, sd) * on);
		}
		let wax = 0.72 + 0.4 * noise(v.q * vec2f(f.s.y, 1.0) * 210.0);
		col = mix(col, vec3f(0.96, 0.13, 0.07), clamp(ink * wax * 1.2, 0.0, 1.0));
	}
	col = mix(col, vec3f(1.0), f.a.z * 0.0);
	let fog = smoothstep(R * 0.35, -R * 1.25, v.w.z) * 0.80;
	col = mix(col, vec3f(0.972, 0.976, 0.984), fog);
	if (a < 0.02) { discard; }
	return vec4f(col, a);
}

@fragment fn fsShadow(v: V) -> @location(0) vec4f {
	let f = fr[v.i];
	let m = material(v);
	let img = frame(m.uv, f);
	let lit = pow(max(img, vec3f(0.0)), vec3f(0.6));
	let l = dot(lit, vec3f(0.33));
	let glass = clamp(vec3f(0.60) + (lit - l) * 1.5 + l * 0.30, vec3f(0.18), vec3f(1.0));
	let col = mix(vec3f(0.50, 0.49, 0.53), glass, m.img);
	return vec4f(mix(col, vec3f(1), step(m.hole, 0.0)), 1);
}
