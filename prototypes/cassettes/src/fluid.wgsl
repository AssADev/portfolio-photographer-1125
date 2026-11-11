// A small fluid, that the cursor stirs : the page, the dust and the photos follow it.
struct F { grid: vec4f, cur: vec4f, tool: vec4f }; // grid : columns, rows, dt, ratio  cur : x, y (0..1), speed (heights per second)  tool : strength, radius
@group(0) @binding(0) var<uniform> f: F;
@group(0) @binding(1) var<storage, read_write> a: array<vec4f>; // speed, light left by the cursor
@group(0) @binding(2) var<storage, read_write> b: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> p: array<f32>;
@group(0) @binding(4) var<storage, read_write> q: array<f32>;
@group(0) @binding(5) var out: texture_storage_2d<rgba16float, write>;

fn at(x: i32, y: i32) -> u32 { let g = vec2i(f.grid.xy); return u32(clamp(y, 0, g.y - 1) * g.x + clamp(x, 0, g.x - 1)); }
fn off(id: vec3u) -> bool { return f32(id.x) >= f.grid.x || f32(id.y) >= f.grid.y; }

@compute @workgroup_size(8, 8) fn advect(@builtin(global_invocation_id) id: vec3u) {
	if (off(id)) { return; }
	let c = vec2i(id.xy);
	let dt = f.grid.z;
	let back = clamp(vec2f(c) - a[at(c.x, c.y)].xy * dt * f.grid.y, vec2f(0.0), f.grid.xy - 1.0);
	let i = vec2i(back); let w = fract(back);
	var v = mix(mix(a[at(i.x, i.y)], a[at(i.x + 1, i.y)], w.x), mix(a[at(i.x, i.y + 1)], a[at(i.x + 1, i.y + 1)], w.x), w.y);
	v = vec4f(v.xy * exp(-dt * 1.5), v.z * exp(-dt * 1.25), 0.0);
	// Distance to the path of the cursor during this frame :
	let s = vec2f(f.grid.w, 1.0);
	let m = (vec2f(c) + 0.5) / f.grid.xy * s;
	let e = f.cur.xy * s; let d = -f.cur.zw * dt;
	let t = clamp(dot(m - e, d) / max(dot(d, d), 1e-7), 0.0, 1.0);
	let l = m - e - d * t;
	let k = exp(-dot(l, l) / (f.tool.y * f.tool.y)) * f.tool.x;
	let sp = min(length(f.cur.zw), 1.0);
	v = vec4f(mix(v.xy, f.cur.zw, k * 0.55), min(v.z + k * sp * dt * 7.0, 1.0), 0.0);
	b[at(c.x, c.y)] = v;
}
@compute @workgroup_size(8, 8) fn diverge(@builtin(global_invocation_id) id: vec3u) {
	if (off(id)) { return; }
	let c = vec2i(id.xy);
	b[at(c.x, c.y)].w = 0.5 * (b[at(c.x + 1, c.y)].x - b[at(c.x - 1, c.y)].x + b[at(c.x, c.y + 1)].y - b[at(c.x, c.y - 1)].y);
	p[at(c.x, c.y)] *= 0.8;
}
@compute @workgroup_size(8, 8) fn even(@builtin(global_invocation_id) id: vec3u) {
	if (off(id)) { return; }
	let c = vec2i(id.xy);
	q[at(c.x, c.y)] = 0.25 * (p[at(c.x + 1, c.y)] + p[at(c.x - 1, c.y)] + p[at(c.x, c.y + 1)] + p[at(c.x, c.y - 1)] - b[at(c.x, c.y)].w);
}
@compute @workgroup_size(8, 8) fn odd(@builtin(global_invocation_id) id: vec3u) {
	if (off(id)) { return; }
	let c = vec2i(id.xy);
	p[at(c.x, c.y)] = 0.25 * (q[at(c.x + 1, c.y)] + q[at(c.x - 1, c.y)] + q[at(c.x, c.y + 1)] + q[at(c.x, c.y - 1)] - b[at(c.x, c.y)].w);
}
@compute @workgroup_size(8, 8) fn project(@builtin(global_invocation_id) id: vec3u) {
	if (off(id)) { return; }
	let c = vec2i(id.xy);
	let g = 0.5 * vec2f(p[at(c.x + 1, c.y)] - p[at(c.x - 1, c.y)], p[at(c.x, c.y + 1)] - p[at(c.x, c.y - 1)]);
	let v = b[at(c.x, c.y)];
	let r = vec4f(v.xy - g, v.z, 1.0);
	a[at(c.x, c.y)] = r;
	textureStore(out, c, r);
}
