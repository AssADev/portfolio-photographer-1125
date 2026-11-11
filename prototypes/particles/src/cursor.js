// The cursor is a fine cloud of ink : it drifts at rest, stretches when it moves, sheds dust,
// and settles around the outline of whatever can be clicked.
const TAU = Math.PI * 2;
const COUNT = 84;

export function createCursor(canvas, labelEl) {
	const g = canvas.getContext('2d');
	const fine = matchMedia('(hover:hover) and (pointer:fine)').matches;
	const grains = Array.from({ length: COUNT }, (_, i) => ({
		x: 0, y: 0, vx: 0, vy: 0, s: (i + Math.random() * 0.6) / COUNT, r: 0.6 + Math.random() * 0.65,
		k: 90 + Math.random() * 330, size: 0.45 + Math.pow(Math.random(), 3) * 0.85, tint: 2, ph: Math.random() * TAU
	}));
	const dust = [];
	let W = 0, H = 0, dpr = 1, core = 0, ring = 15, shown = 0, bump = 0, idle = 0, dirty = null;
	let colors = ['#e33', '#f80', '#151417'];

	const resize = () => {
		dpr = Math.min(devicePixelRatio || 1, 2);
		W = canvas.width = innerWidth * dpr;
		H = canvas.height = innerHeight * dpr;
	};
	resize();
	addEventListener('resize', resize);

	/** Point at `s` (0 to 1) along a rounded rectangle. */
	const outline = (b, s) => {
		const r = Math.max(0.5, Math.min(b.r, b.w / 2, b.h / 2)), a = b.w - 2 * r, c = b.h - 2 * r, q = (Math.PI * r) / 2, per = 2 * (a + c) + 4 * q;
		let d = (((s % 1) + 1) % 1) * per;
		const arc = (cx, cy, from) => [cx + Math.cos(from + d / r) * r, cy + Math.sin(from + d / r) * r];
		if (d < a) return [b.x + r + d, b.y]; d -= a;
		if (d < q) return arc(b.x + b.w - r, b.y + r, -Math.PI / 2); d -= q;
		if (d < c) return [b.x + b.w, b.y + r + d]; d -= c;
		if (d < q) return arc(b.x + b.w - r, b.y + b.h - r, 0); d -= q;
		if (d < a) return [b.x + b.w - r - d, b.y + b.h]; d -= a;
		if (d < q) return arc(b.x + r, b.y + b.h - r, Math.PI / 2); d -= q;
		if (d < c) return [b.x, b.y + b.h - r - d]; d -= c;
		return arc(b.x + r, b.y + r, Math.PI);
	};

	const shed = (x, y, vx, vy, n, power = 1) => {
		for (let i = 0; i < n && dust.length < 420; i++) {
			const a = Math.random() * TAU, v = Math.random() * 34 * power;
			dust.push({ x: x + Math.cos(a) * 5, y: y + Math.sin(a) * 5, vx: vx * 0.12 + Math.cos(a) * v, vy: vy * 0.12 + Math.sin(a) * v - 6, t: 0, life: 0.6 + Math.random() * 1.1, size: 0.4 + Math.pow(Math.random(), 4) * 1.1, tint: 2, ph: Math.random() * TAU });
		}
	};

	return {
		fine,
		setColors(c) { colors = c; },
		burst(x, y) { bump = 1; if (fine) shed(x, y, 0, 0, 34, 4.5); },
		/** `target` : null, { box } for an outline, or { ring, label } for an open circle. */
		frame(m, target, dt, time) {
			if (!fine) return;
			if (dirty) g.clearRect(...dirty);
			shown += ((m.on ? 1 : 0) - shown) * (1 - Math.exp(-10 * dt));
			bump *= Math.exp(-6 * dt);
			const speed = Math.hypot(m.vx, m.vy);
			const box = target?.box, open = target?.ring;
			ring += ((open ?? 11 + Math.sin(time * 1.4) * 1.6) + bump * 22 - ring) * (1 - Math.exp(-11 * dt));
			core += ((box || target?.label ? 0 : 1) - core) * (1 - Math.exp(-14 * dt));

			idle += dt * (16 + Math.min(speed / 9, 150));
			while (idle > 1) { idle--; if (m.on && !box) shed(m.x, m.y, m.vx, m.vy, 1); }

			let x0 = m.x, x1 = m.x, y0 = m.y, y1 = m.y;
			const mark = (x, y) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
			const dot = (x, y, r, color, a) => { g.globalAlpha = a; g.fillStyle = color; g.beginPath(); g.arc(x * dpr, y * dpr, r * dpr, 0, TAU); g.fill(); mark(x, y); };

			for (let i = dust.length - 1; i >= 0; i--) {
				const d = dust[i];
				d.t += dt / d.life;
				if (d.t >= 1) { dust.splice(i, 1); continue; }
				d.vx += Math.sin(d.y * 0.03 + time * 1.7 + d.ph) * 46 * dt; d.vy += Math.cos(d.x * 0.03 - time * 1.4 + d.ph) * 46 * dt - 14 * dt;
				const f = Math.exp(-2.3 * dt);
				d.vx *= f; d.vy *= f; d.x += d.vx * dt; d.y += d.vy * dt;
				dot(d.x, d.y, d.size * (1 - d.t * 0.6), colors[d.tint], Math.sin(Math.PI * Math.min(1, d.t * 1.15 + 0.12)) * 0.85 * shown);
			}
			for (const p of grains) {
				let tx, ty, k = p.k;
				if (box) { [tx, ty] = outline(box, p.s + time * 0.055); k = 150 + p.k * 0.5; const n = Math.sin(time * 3 + p.ph) * 1.6; tx += n; ty += n; }
				else {
					const a = p.s * TAU + time * (open ? 0.5 : 0.9) * (p.tint === 2 ? 1 : 1.25), R = ring * (open ? 0.97 + p.r * 0.05 : p.r * 1.05);
					tx = m.x + Math.cos(a) * R; ty = m.y + Math.sin(a) * R;
				}
				p.vx += (tx - p.x) * k * dt; p.vy += (ty - p.y) * k * dt;
				const f = Math.exp(-1.7 * Math.sqrt(k) * dt);
				p.vx *= f; p.vy *= f; p.x += p.vx * dt; p.y += p.vy * dt;
				dot(p.x, p.y, p.size * (box || open ? 1.15 : 1), colors[p.tint], (box || open ? 0.95 : 0.8) * shown);
			}
			if (core > 0.01) dot(m.x, m.y, 3 * core * (1 + bump * 0.6), colors[2], shown);
			const pad = 12;
			dirty = [(x0 - pad) * dpr, (y0 - pad) * dpr, (x1 - x0 + pad * 2) * dpr, (y1 - y0 + pad * 2) * dpr];

			labelEl.style.transform = `translate(${m.x}px,${m.y}px) translate(-50%,-50%) scale(${target?.label ? 1 : 0.6})`;
			labelEl.style.opacity = target?.label ? shown : 0;
			if (target?.label && labelEl.textContent !== target.label) labelEl.textContent = target.label;
		}
	};
}
