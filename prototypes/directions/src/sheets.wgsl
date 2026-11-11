struct Inst { rect: vec4f, a: vec4f, b: vec4f };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> inst: array<Inst>;
@group(0) @binding(2) var smp: sampler;
@group(0) @binding(3) var photos: texture_2d_array<f32>;

struct V { @builtin(position) pos: vec4f, @location(0) q: vec2f, @location(1) @interpolate(flat) i: u32, @location(2) px: vec2f };
const N = 22u;

@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V {
	let I = inst[ii];
	let cell = vi / 6u;
	let k = array<vec2u, 6>(vec2u(0, 0), vec2u(1, 0), vec2u(0, 1), vec2u(0, 1), vec2u(1, 0), vec2u(1, 1))[vi % 6u];
	let q0 = vec2f(vec2u(cell % N, cell / N) + k) / f32(N);
	// A margin around the photo so that the edges can be brushed irregularly.
	let pad = 14.0 * u.cam.w;
	var p = I.rect.xy - pad + q0 * (I.rect.zw + 2.0 * pad);
	let q = (p - I.rect.xy) / I.rect.zw;
	let c = q - 0.5;
	let v = clamp(u.scrollVel, -1.6, 1.6);

	// Scroll velocity : the sheet is heavy, its centre lags behind its sides, and it narrows as it stretches.
	p.y += (cos(c.x * PI) - 0.5) * v * I.rect.w * 0.085;
	p.y += c.y * abs(v) * I.rect.w * 0.07;
	p.x -= c.x * abs(v) * I.rect.z * 0.07 * cos(c.y * PI);

	let ctr = I.rect.xy + I.rect.zw * 0.5;
	let r = I.b.x; let d = (p - ctr) * I.b.w;
	p = ctr + vec2f(d.x * cos(r) - d.y * sin(r), d.x * sin(r) + d.y * cos(r));
	var o: V;
	o.pos = vec4f(p.x / u.res.x * 2.0 - 1.0, 1.0 - p.y / u.res.y * 2.0, 0, 1);
	o.q = q; o.i = ii; o.px = p;
	return o;
}

fn photo(q: vec2f, layer: f32, land: f32, par: f32) -> vec3f {
	var uv = (q - 0.5) * 0.93 + 0.5 + vec2f(0, par * 0.034);
	if (land > 0.5) { uv = vec2f(1.0 - uv.y, uv.x); }
	return textureSample(photos, smp, uv, u32(layer)).rgb;
}

@fragment fn fs(v: V) -> @location(0) vec4f {
	let I = inst[v.i];
	let dpr = u.cam.w;
	let col = photo(v.q, I.a.x, I.a.y, I.b.y);
	let e2 = min(v.q, 1.0 - v.q) * I.rect.zw / dpr;
	let edge = min(e2.x, e2.y);
	let loc = v.q * I.rect.zw / dpr;

	if (u.mode < 1.5) {
		// Liquid emulsion, hand brushed : bristly edges.
		// The brush goes sideways : long bristle marks left and right, an almost straight stroke above and below.
		let side = floor(v.q.x * 2.0) * 37.0 + I.b.z * 91.0;
		let bristle = pow(noise(vec2f(loc.y * 0.42, side)), 2.0) * 15.0 + noise(vec2f(loc.y * 0.06, side + 9.0)) * 20.0 - 14.0;
		let stroke = (noise(vec2f(loc.x * 0.011, floor(v.q.y * 2.0) * 23.0 + I.b.z * 50.0)) - 0.4) * 9.0 + (noise(loc * 0.5) - 0.5) * 1.6;
		let a = smoothstep(-0.7, 0.7, min(e2.x - bristle, e2.y - stroke));
		// Development : shadows come up first, then mid-tones, then colour.
		let dens = -log(max(col, vec3f(0.012)));
		let l = dot(dens, vec3f(0.3, 0.5, 0.2));
		let n = fbm(loc * 0.006 + I.b.z * 21.0);
		let t = I.a.z * 2.5 - n * 0.9 - v.q.y * 0.35;
		let k = smoothstep(0.0, 1.0, t * (0.35 + l * 0.45));
		let chroma = smoothstep(0.55, 1.25, t);
		let dd = mix(vec3f(l) * vec3f(0.95, 1.0, 1.08), dens, chroma) * k;
		let done = smoothstep(0.96, 1.0, I.a.z);
		let outc = mix(vec3f(0.962, 0.965, 0.957) * exp(-dd), col, done);
		let aa = a * smoothstep(0.0, 0.10, t);
		return vec4f(outc * aa, aa);
	}

	// Riso halftone that resolves into the real photo around the pointer.
	let a = smoothstep(-0.6, 0.6, edge);
	let m = length(v.px - u.mouse) / dpr;
	let rev = I.a.w * 900.0;
	let wob = (fbm(v.px / dpr * 0.011 + u.time * 0.25) - 0.5) * 120.0 * step(0.001, I.a.w);
	let full = max(smoothstep(0.0, 26.0, rev - m + wob * min(I.a.w * 3.0, 1.0)), I.b.z * 0.0);
	let ang = mat2x2f(0.7071, 0.7071, -0.7071, 0.7071);
	let cellPx = 4.6;
	let gp = ang * (v.px / dpr - I.rect.xy / dpr) / cellPx;
	let cc = (floor(gp) + 0.5) * cellPx;
	let cq = (transpose(ang) * cc) * dpr / I.rect.zw;
	let uvc = clamp(cq, vec2f(0), vec2f(1));
	var s = (uvc - 0.5) * 0.93 + 0.5 + vec2f(0, I.b.y * 0.034);
	if (I.a.y > 0.5) { s = vec2f(1.0 - s.y, s.x); }
	let tone = textureSampleLevel(photos, smp, s, u32(I.a.x), 2.0).rgb;
	let lum = pow(clamp(dot(tone, vec3f(0.36, 0.5, 0.14)) * 1.25, 0.0, 1.0), 0.72);
	let rr = sqrt(1.0 - lum) * 0.74;
	let dotd = length(fract(gp) - 0.5);
	let aaw = 0.16 / dpr + 0.06;
	let ink = smoothstep(rr + aaw, rr - aaw, dotd);
	let ht = mix(vec3f(1.0), vec3f(0.07, 0.065, 0.10), ink);
	let outc = mix(ht, col, full);
	let aa = a * I.a.z;
	return vec4f(outc * aa, aa);
}
