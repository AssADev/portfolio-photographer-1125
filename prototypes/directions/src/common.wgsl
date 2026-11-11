struct U {
	res: vec2f, time: f32, dt: f32,
	mouse: vec2f, mvel: vec2f,
	mode: f32, scrollVel: f32, shiftY: f32, remY: f32,
	ink: vec3f, nSplat: f32,
	flood: vec4f,
	floodCol: vec4f,
	loupe: vec4f,
	view: mat4x4f,
	inv: mat4x4f,
	cam: vec4f,
	film: vec4f,
};
struct Splat { p: vec2f, r: f32, amt: f32, col: vec3f, push: f32, v: vec2f, seed: f32, wet: f32 };
struct Gel { p: vec2f, hs: vec2f, col: vec3f, round: f32, rot: f32, wob: f32, a: f32, seed: f32 };
const PI = 3.14159265;
// The dye texture is taller than the screen, so that stains survive short scrolls.
const OVER = 0.3;
fn toDye(uv: vec2f) -> vec2f { return vec2f(uv.x, (uv.y + OVER) / (1.0 + 2.0 * OVER)); }

fn hash(p: vec2f) -> f32 {
	var q = fract(vec3f(p.xyx) * 0.1031);
	q += dot(q, q.yzx + 33.33);
	return fract((q.x + q.y) * q.z);
}
fn noise(p: vec2f) -> f32 {
	let i = floor(p); let f = fract(p); let w = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash(i), hash(i + vec2f(1, 0)), w.x), mix(hash(i + vec2f(0, 1)), hash(i + vec2f(1, 1)), w.x), w.y);
}
fn fbm(p0: vec2f) -> f32 {
	var p = p0; var a = 0.5; var s = 0.0;
	for (var i = 0; i < 4; i++) { s += a * noise(p); p = mat2x2f(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; }
	return s / 0.9375;
}
