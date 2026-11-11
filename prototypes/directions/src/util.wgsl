@group(0) @binding(0) var t: texture_2d<f32>;
@group(0) @binding(1) var s: sampler;
struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
	let c = vec2f(f32(i & 1u) * 2.0, f32(i >> 1u) * 2.0);
	return V(vec4f(c.x * 2.0 - 1.0, 1.0 - c.y * 2.0, 0, 1), c);
}
@fragment fn copy(v: V) -> @location(0) vec4f { return textureSampleLevel(t, s, v.uv, 0); }
fn blur(uv: vec2f, d: vec2f) -> vec4f {
	var c = vec4f(0); var w = 0.0;
	for (var i = -8; i <= 8; i++) { let x = f32(i) / 8.0; let k = exp(-x * x * 2.6); c += textureSampleLevel(t, s, uv + d * x, 0) * k; w += k; }
	return c / w;
}
@fragment fn blurX(v: V) -> @location(0) vec4f { return blur(v.uv, vec2f(0.014, 0)); }
@fragment fn blurY(v: V) -> @location(0) vec4f { return blur(v.uv, vec2f(0, 0.014)); }
