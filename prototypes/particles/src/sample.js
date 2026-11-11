// Where to put the grains of a picture. Every grain owns a fixed address (s, t) in a unit square, and the density of
// each picture only stretches that square : neighbours stay neighbours from one picture to the next, so a change of
// picture is one continuous flow, never a swap of tiles. Any prefix of the grains is also a fair sample of the whole.
export const AUX = 320;

export const sample = (density, sw, sh, count, gw = 640, gh = 640) => {
	const cum = new Float32Array((gh + 1) * gw); // one cumulative column after the other
	const marg = new Float64Array(gw + 1);
	let sum = 0;
	for (let x = 0; x < gw; x++) {
		const fx = Math.min(sw - 1.001, Math.max(0, ((x + 0.5) * sw) / gw - 0.5));
		const x0 = Math.floor(fx);
		const ax = fx - x0;
		let acc = 0;
		for (let y = 0; y < gh; y++) {
			const fy = Math.min(sh - 1.001, Math.max(0, ((y + 0.5) * sh) / gh - 0.5));
			const y0 = Math.floor(fy);
			const ay = fy - y0;
			const i = y0 * sw + x0;
			acc += density ? (density[i] * (1 - ax) + density[i + 1] * ax) * (1 - ay) + (density[i + sw] * (1 - ax) + density[i + sw + 1] * ax) * ay : 1;
			cum[x * (gh + 1) + y + 1] = acc;
		}
		sum += acc;
		marg[x + 1] = sum;
	}
	const find = (arr, from, n, v) => {
		let lo = 0;
		let hi = n;
		while (hi - lo > 1) {
			const m = (lo + hi) >> 1;
			if (arr[from + m] <= v) lo = m;
			else hi = m;
		}
		return lo;
	};
	const uv = new Uint32Array(count);
	let seed = 7;
	const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5;
	const j = 0.85 / Math.sqrt(count);
	const wrap = (v) => v - Math.floor(v);
	for (let i = 0; i < count; i++) {
		const s = wrap(0.5 + i * 0.7548776662466927 + rnd() * j) * sum;
		const t = wrap(0.5 + i * 0.5698402909980532 + rnd() * j);
		const x = find(marg, 0, gw, s);
		const u = (x + (s - marg[x]) / (marg[x + 1] - marg[x] || 1)) / gw;
		const o = x * (gh + 1);
		const h = t * cum[o + gh];
		const y = find(cum, o, gh, h);
		const v = (y + (h - cum[o + y]) / (cum[o + y + 1] - cum[o + y] || 1)) / gh;
		uv[i] = ((Math.min(65535, Math.max(0, v * 65535)) << 16) | Math.min(65535, Math.max(0, u * 65535))) >>> 0;
	}
	return { uv, mean: sum / (gw * gh) };
};
