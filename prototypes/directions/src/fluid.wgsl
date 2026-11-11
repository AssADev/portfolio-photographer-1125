@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> sp: array<Splat>;
@group(0) @binding(2) var smp: sampler;
@group(0) @binding(3) var tV: texture_2d<f32>;
@group(0) @binding(4) var tA: texture_2d<f32>;
@group(0) @binding(5) var tS: texture_2d<f32>;
@group(0) @binding(6) var outT: texture_storage_2d<rgba16float, write>;

fn aspect() -> vec2f { return vec2f(u.res.x / u.res.y, 1.0); }

// Velocity : semi-Lagrangian advection + pointer + drops + a little capillary drift where the paper is wet.
@compute @workgroup_size(8, 8)
fn advectVel(@builtin(global_invocation_id) id: vec3u) {
	let dim = vec2f(textureDimensions(outT));
	let uv = (vec2f(id.xy) + 0.5) / dim;
	let asp = aspect();
	let v0 = textureSampleLevel(tV, smp, uv, 0).xy;
	var v = textureSampleLevel(tV, smp, uv - u.dt * v0 / asp + vec2f(0, u.shiftY), 0).xy * exp(-u.dt * 1.7);
	let p = uv * asp;
	let m = u.mouse / u.res.y;
	let sm = length(u.mvel);
	let g = exp(-dot(p - m, p - m) / 0.0022);
	v = mix(v, u.mvel * 0.75, g * min(sm * 2.0, 1.0) * 0.5);
	for (var i = 0; i < i32(u.nSplat); i++) {
		let s = sp[i];
		v += s.v * exp(-dot(p - s.p, p - s.p) / (s.r * s.r));
	}
	let wet = textureSampleLevel(tA, smp, toDye(uv), 0).a;
	let e = 0.01; let q = p * 9.0 + vec2f(0, u.time * 0.12);
	let c = vec2f(noise(q + vec2f(0, e)) - noise(q - vec2f(0, e)), noise(q - vec2f(e, 0)) - noise(q + vec2f(e, 0))) / (2.0 * e);
	v += c * min(wet, 1.0) * u.dt * 0.07;
	textureStore(outT, id.xy, vec4f(v, 0, 1));
}

fn L(t: texture_2d<f32>, p: vec2i) -> vec4f {
	return textureLoad(t, clamp(p, vec2i(0), vec2i(textureDimensions(t)) - 1), 0);
}

@compute @workgroup_size(8, 8)
fn divergence(@builtin(global_invocation_id) id: vec3u) {
	let p = vec2i(id.xy);
	var d = 0.5 * (L(tV, p + vec2i(1, 0)).x - L(tV, p - vec2i(1, 0)).x + L(tV, p + vec2i(0, 1)).y - L(tV, p - vec2i(0, 1)).y);
	let uv = (vec2f(id.xy) + 0.5) / vec2f(textureDimensions(outT)) * aspect();
	for (var i = 0; i < i32(u.nSplat); i++) {
		let s = sp[i];
		d -= s.push * exp(-dot(uv - s.p, uv - s.p) / (s.r * s.r));
	}
	textureStore(outT, id.xy, vec4f(d, 0, 0, 1));
}

@compute @workgroup_size(8, 8)
fn jacobi(@builtin(global_invocation_id) id: vec3u) {
	let p = vec2i(id.xy);
	let s = L(tV, p + vec2i(1, 0)).x + L(tV, p - vec2i(1, 0)).x + L(tV, p + vec2i(0, 1)).x + L(tV, p - vec2i(0, 1)).x;
	textureStore(outT, id.xy, vec4f((s - L(tA, p).x) * 0.25, 0, 0, 1));
}

@compute @workgroup_size(8, 8)
fn project(@builtin(global_invocation_id) id: vec3u) {
	let p = vec2i(id.xy);
	let g = 0.5 * vec2f(L(tA, p + vec2i(1, 0)).x - L(tA, p - vec2i(1, 0)).x, L(tA, p + vec2i(0, 1)).x - L(tA, p - vec2i(0, 1)).x);
	textureStore(outT, id.xy, vec4f(L(tV, p).xy - g, 0, 1));
}

// Pigment is stored as optical density (Beer-Lambert), so two stains mix like inks do, not like light.
// Alpha is wetness : wet pigment travels, dry pigment stays pinned to the paper.
@compute @workgroup_size(8, 8)
fn advectDye(@builtin(global_invocation_id) id: vec3u) {
	let dim = vec2f(textureDimensions(outT));
	let duv = (vec2f(id.xy) + 0.5) / dim;
	let uv = vec2f(duv.x, duv.y * (1.0 + 2.0 * OVER) - OVER);
	let asp = aspect();
	let v = textureSampleLevel(tV, smp, uv, 0).xy * step(0.0, uv.y) * step(uv.y, 1.0);
	let shift = vec2f(0, u.shiftY);
	let wet0 = textureSampleLevel(tA, smp, toDye(uv + shift), 0).a;
	let mob = mix(0.04, 1.0, clamp(wet0 * 2.5, 0.0, 1.0));
	let back = toDye(uv - u.dt * v * mob / asp + shift);
	var d = textureSampleLevel(tA, smp, back, 0);
	if (any(back < vec2f(0)) || any(back > vec2f(1))) { d = vec4f(0); }
	d = vec4f(d.rgb * exp(-u.dt * 0.045), d.a * exp(-u.dt * 0.6));

	let p = uv * asp;
	let warp = vec2f(fbm(p * 7.0), fbm(p * 7.0 + 31.7)) - 0.5;
	for (var i = 0; i < i32(u.nSplat); i++) {
		let s = sp[i];
		if (s.amt <= 0.0) { continue; }
		let q = p - s.p;
		if (dot(q, q) > s.r * s.r * 6.0) { continue; }
		let ang = atan2(q.y, q.x);
		let dir = vec2f(cos(ang), sin(ang));
		let lobe = noise(dir * 2.1 + s.seed * 17.0) * 0.5 + noise(dir * 4.3 + s.seed * 5.0) * 0.20 + pow(noise(dir * 9.0 + s.seed * 3.0), 4.0) * 0.16;
		let r = s.r * (0.72 + lobe);
		let dist = length(q + warp * s.r * 0.35);
		let shape = smoothstep(r, r * 0.93, dist);
		d += vec4f(s.col * s.amt * shape, s.wet * shape);
	}

	// Pointer : re-wets the paper, and drags the pigments of the photo underneath out of their frame.
	let m = u.mouse / u.res.y;
	let sm = min(length(u.mvel), 1.6);
	let g = exp(-dot(p - m, p - m) / 0.0016);
	let ph = textureSampleLevel(tS, smp, uv, 0);
	let raw = -log(max(ph.rgb, vec3f(0.03)));
	let chroma = raw - 0.85 * min(raw.r, min(raw.g, raw.b));
	d += vec4f(chroma * ph.a * 2.6 * g * sm * u.dt, g * sm * u.dt * 5.0);
	textureStore(outT, id.xy, min(d, vec4f(3.5, 3.5, 3.5, 1.4)));
}
