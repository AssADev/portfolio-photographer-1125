export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
/** Frame-rate independent smoothing. */
export const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));
export const ease = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);

/* 4x4 matrices, column-major, WebGPU depth range (0 to 1) */
export const mul = (a, b) => {
	const o = new Float32Array(16);
	for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
	return o;
};
export const perspective = (fov, asp, n, f) => {
	const t = 1 / Math.tan(fov / 2);
	return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, f / (n - f), -1, 0, 0, (n * f) / (n - f), 0]);
};
export const lookAt = (e, c) => {
	const norm = (v) => {
		const l = Math.hypot(...v);
		return v.map((x) => x / l);
	};
	const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
	const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
	const z = norm([e[0] - c[0], e[1] - c[1], e[2] - c[2]]);
	const x = norm(cross([0, 1, 0], z));
	const y = cross(z, x);
	return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]);
};
/** Gauss-Jordan, only used once per frame. */
export const invert = (m) => {
	const a = Array.from({ length: 4 }, (_, r) => Array.from({ length: 8 }, (_, c) => (c < 4 ? m[c * 4 + r] : c - 4 === r ? 1 : 0)));
	for (let i = 0; i < 4; i++) {
		let p = i;
		for (let r = i + 1; r < 4; r++) if (Math.abs(a[r][i]) > Math.abs(a[p][i])) p = r;
		[a[i], a[p]] = [a[p], a[i]];
		const d = a[i][i];
		for (let c = 0; c < 8; c++) a[i][c] /= d;
		for (let r = 0; r < 4; r++) {
			if (r === i) continue;
			const f = a[r][i];
			for (let c = 0; c < 8; c++) a[r][c] -= f * a[i][c];
		}
	}
	const o = new Float32Array(16);
	for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) o[c * 4 + r] = a[r][c + 4];
	return o;
};
export const apply = (m, [x, y, z]) => {
	const o = [0, 1, 2, 3].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]);
	return [o[0] / o[3], o[1] / o[3], o[2] / o[3]];
};
