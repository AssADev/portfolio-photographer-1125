@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> gels: array<Gel>;
@group(0) @binding(2) var smp: sampler;
@group(0) @binding(3) var tSheet: texture_2d<f32>;
@group(0) @binding(4) var tDye: texture_2d<f32>;
@group(0) @binding(5) var tVel: texture_2d<f32>;
@group(0) @binding(6) var tFloor: texture_2d<f32>;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
	return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0, 1);
}
fn sheet(uv: vec2f) -> vec4f { return textureSampleLevel(tSheet, smp, uv, 0); }

fn revelateur(px: vec2f) -> vec3f {
	let uv = px / u.res;
	let asp = vec2f(u.res.y / u.res.x, 1.0);
	let v = textureSampleLevel(tVel, smp, uv, 0).xy;
	let t = 1.6 / vec2f(textureDimensions(tDye));
	let d0 = toDye(uv + vec2f(0, u.remY));
	var D = textureSampleLevel(tDye, smp, d0, 0);
	let l = textureSampleLevel(tDye, smp, d0 - vec2f(t.x, 0), 0); let r = textureSampleLevel(tDye, smp, d0 + vec2f(t.x, 0), 0);
	let tp = textureSampleLevel(tDye, smp, d0 - vec2f(0, t.y), 0); let b = textureSampleLevel(tDye, smp, d0 + vec2f(0, t.y), 0);
	let avg = (l + r + tp + b) * 0.25;

	// Pigment gathers on the rim while it dries, and settles in the tooth of the paper.
	let grain = hash(floor(px / max(u.cam.w, 1.0)));
	let tooth = fbm(px / u.cam.w * 0.22);
	let rim = clamp(max(D.rgb - avg.rgb, vec3f(0)) * 9.0, vec3f(0), vec3f(0.9));
	let dry = 1.0 - clamp(D.a, 0.0, 1.0);
	let dens = D.rgb * (1.0 + (tooth - 0.5) * 0.45 * dry) + rim * D.rgb * (0.5 + dry * 0.8);

	var paper = vec3f(0.962, 0.965, 0.957) + (grain - 0.5) * 0.012 + (tooth - 0.5) * 0.014;

	// The developer bath bends the photos while it moves, then they settle back untouched.
	let off = v * asp * 0.075;
	let s1 = sheet(uv - off * 0.82); let s2 = sheet(uv - off); let s3 = sheet(uv - off * 1.18);
	let S = vec4f(s1.r, s2.g, s3.b, s2.a);
	var col = paper * exp(-dens) * (1.0 - S.a) + S.rgb * exp(-dens * 0.16);

	// Wet surface : a soft window reflection.
	let h = vec2f(r.a - l.a, b.a - tp.a) * 5.0 + vec2f(r.g + r.r - l.g - l.r, b.g + b.r - tp.g - tp.r) * 0.35;
	let n = normalize(vec3f(-h - v * 0.55, 1.0));
	let H = normalize(vec3f(-0.42, -0.60, 1.05));
	let spec = pow(max(dot(n, H), 0.0), 46.0);
	let flat = pow(H.z, 46.0);
	col += max(spec - flat, 0.0) * 0.75 * smoothstep(0.02, 0.5, D.a + length(v) * 0.6);
	let shade = dot(v, vec2f(0.5, 0.8)) * 0.05;
	return col - clamp(shade, -0.03, 0.06) * (1.0 - S.a);
}

fn table(px0: vec2f) -> vec3f {
	let uv = px0 / u.res;
	let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
	var col = mix(vec3f(0.985, 0.988, 0.994), vec3f(0.93, 0.938, 0.956), smoothstep(0.35, 1.5, length(ndc * vec2f(0.8, 1.0))));
	let far = u.inv * vec4f(ndc, 1, 1);
	let ray = normalize(far.xyz / far.w - u.cam.xyz);
	if (ray.y < -0.001) {
		let t = (u.film.z - u.cam.y) / ray.y;
		let p = u.cam.xyz + ray * t;
		let fuv = vec2f(p.x / 14.0 + 0.5, 0.5 - (p.z - 0.5) / 14.0);
		let inb = step(0.0, fuv.x) * step(fuv.x, 1.0) * step(0.0, fuv.y) * step(fuv.y, 1.0);
		let c = textureSampleLevel(tFloor, smp, fuv, 0).rgb;
		col *= mix(vec3f(1), c, inb * smoothstep(13.0, 5.0, t));
	}
	let s = sheet(uv);
	return col * (1.0 - s.a) + s.rgb;
}

fn loupe(px: vec2f) -> vec3f {
	let R = u.loupe.x;
	if (R < 2.0) { return table(px); }
	let d = px - u.mouse; let r = length(d);
	if (r > R * 1.35) { return table(px); }
	let sh = 1.0 - 0.28 * smoothstep(R * 1.32, R * 0.9, length(d - vec2f(0.05, 0.10) * R));
	if (r > R) { return table(px) * sh; }
	let k = r / R;
	let z = mix(1.0 / u.loupe.y, 0.98, pow(k, 5.0));
	let ca = pow(k, 4.0) * 0.035;
	let cr = table(u.mouse + d * (z - ca)).r; let cg = table(u.mouse + d * z).g; let cb = table(u.mouse + d * (z + ca)).b;
	var c = vec3f(cr, cg, cb);
	let ring = smoothstep(R - 1.5, R - 4.0 * u.cam.w, r);
	c = mix(vec3f(0.07, 0.07, 0.08), c, ring);
	let g = normalize(d + 0.001);
	c += pow(max(dot(g, normalize(vec2f(-0.6, -0.8))), 0.0), 10.0) * smoothstep(0.72, 0.93, k) * ring * 0.45;
	return c;
}

fn gelatines(px: vec2f) -> vec3f {
	var dens = vec3f(0); var refr = vec2f(0); var glint = 0.0; var shadow = vec3f(0);
	let dpr = u.cam.w;
	for (var i = 0; i < i32(u.loupe.w); i++) {
		let g = gels[i];
		let d0 = px - g.p;
		let R = max(g.hs.x, g.hs.y) * 1.5 + 80.0 * dpr;
		if (dot(d0, d0) > R * R || g.a < 0.01) { continue; }
		let c = cos(g.rot); let s = sin(g.rot);
		let q = vec2f(d0.x * c + d0.y * s, -d0.x * s + d0.y * c);
		let rd = g.round * min(g.hs.x, g.hs.y);
		let a = abs(q) - g.hs + rd;
		var d = length(max(a, vec2f(0))) + min(max(a.x, a.y), 0.0) - rd;
		let an = atan2(q.y, q.x);
		d += sin(an * 3.0 + u.time * 2.2 + g.seed) * g.wob + sin(an * 5.0 - u.time * 3.1 + g.seed) * g.wob * 0.5;
		let ins = smoothstep(0.8, -0.8, d);
		// Outward normal of the shape, back in screen space.
		var nq = select(vec2f(0), normalize(max(a, vec2f(0)) + 1e-4), max(a.x, a.y) > 0.0) * sign(q);
		if (max(a.x, a.y) <= 0.0) { nq = select(vec2f(0, sign(q.y)), vec2f(sign(q.x), 0), a.x > a.y); }
		let n = vec2f(nq.x * c - nq.y * s, nq.x * s + nq.y * c);
		let depth = -d / dpr;
		let bev = exp(-max(depth, 0.0) / 9.0) * ins;
		dens += g.col * g.a * ins * (1.0 + 0.22 * exp(-max(depth, 0.0) / 1.6));
		refr += n * bev * 22.0 * dpr;
		glint += bev * pow(max(dot(n, vec2f(-0.6, -0.8)), 0.0), 3.0) * 0.55 * smoothstep(0.5, 3.0, depth);
		// Light passing through the gel lands next to it, in colour.
		let sd = max(d - 10.0 * dpr, 0.0) / dpr;
		shadow += g.col * g.a * (1.0 - ins) * exp(-sd / 16.0) * 0.16 * smoothstep(-0.4, 0.9, dot(normalize(d0 + 0.01), vec2f(0.4, 0.9)));
	}
	let S = sheet((px - refr) / u.res);
	let col = vec3f(1.0) * (1.0 - S.a) + S.rgb;
	// On black ink a filter would vanish : the gel also glows a little, which prints the photo as a duotone.
	let tr = exp(-dens);
	let on = clamp(max(dens.r, max(dens.g, dens.b)), 0.0, 1.0);
	let lum = dot(col, vec3f(0.33));
	return col * tr * exp(-shadow) + tr * on * (1.0 - lum) * 0.42 + glint;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let px = pos.xy;
	var c: vec3f;
	if (u.mode < 1.5) { c = revelateur(px); } else if (u.mode < 2.5) { c = loupe(px); } else { c = gelatines(px); }
	// Change of world : a flood of ink.
	if (u.flood.w > 0.5) {
		let d = length(px - u.flood.xy) / u.res.y;
		let a = atan2(px.y - u.flood.y, px.x - u.flood.x);
		let n = fbm(vec2f(cos(a), sin(a)) * 3.0 + u.floodCol.w) * 0.42 + fbm(px / u.res.y * 8.0) * 0.07;
		let outer = smoothstep(0.004, -0.004, d - (u.flood.z * (0.8 + n)));
		let inner = smoothstep(0.004, -0.004, d - (u.floodCol.a * 0.0 + u.loupe.z * (0.8 + n)));
		c = mix(c, u.floodCol.rgb, outer * (1.0 - inner));
	}
	return vec4f(c, 1);
}
