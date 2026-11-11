import Lenis from 'lenis';

import { createEngine, LAYER_H, LAYER_W } from './gpu.js';
import { T } from './i18n.js';
import { apply, clamp, damp, ease, invert, lerp, lookAt, mul, perspective } from './math.js';
import projects from './projects.json';

const photoUrls = Object.entries(import.meta.glob('../photos/*.webp', { eager: true, query: '?url', import: 'default' }))
	.sort(([a], [b]) => a.localeCompare(b))
	.map(([, u]) => u);

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const body = document.body;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const rnd = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
/** Beer-Lambert : an ink is the light it absorbs. */
const density = (rgb, floor = 0.035) => rgb.map((c) => -Math.log(Math.max(c, floor)));

let lang = 'fr';
let mode = { '#pellicule': 2, '#gelatines': 3 }[location.hash] ?? 1;
const t = () => T[lang];

/* ---------- Markup ---------- */
const scatterP = ['2 / span 4', '8 / span 4', '5 / span 4', '1 / span 3', '9 / span 3', '4 / span 4'];
const scatterL = ['3 / span 8', '1 / span 8', '5 / span 8'];
const mobile = ['1 / span 5', '2 / span 5', '1 / span 4', '3 / span 4'];
const wallP = ['1 / span 4', '5 / span 4', '9 / span 4'];
let cp = 0;
let cl = 0;

$('#scatter').innerHTML = projects
	.map((p, i) => {
		const col = p.land ? scatterL[cl++ % 3] : scatterP[cp++ % 6];
		const right = parseInt(col, 10) > 5;
		return `<article class="item${right ? ' r' : ''}" style="grid-column:${col};--m:${p.land ? '1 / span 6' : mobile[i % 4]}">
			<figure class="shot" data-i="${i}"></figure>
			<h3 class="neg${p.name.length > 14 ? ' long' : ''}">${p.name}</h3>
			<p><span data-cat="${p.cat}"></span><span>${p.date}</span></p></article>`;
	})
	.join('');

cp = cl = 0;
$('#wall').innerHTML = projects
	.map((p, i) => {
		const col = p.land ? ['1 / span 8', '5 / span 8'][cl++ % 2] : wallP[cp++ % 3];
		return `<article class="item" style="grid-column:${col};--m:${p.land ? '1 / span 6' : `${(i % 2) * 3 + 1} / span 3`}">
			<figure class="shot" data-i="${i}"></figure><h3>${p.name}</h3><p data-cat="${p.cat}"></p></article>`;
	})
	.join('');

$$('.shot').forEach((f) => (f.style.aspectRatio = projects[f.dataset.i].land ? '3/2' : '2/3'));

/* ---------- State ---------- */
const top = $('.top');
const canvas = $('#gpu');
let W = 0;
let H = 0;
let dpr = 1;
let scroll = scrollY;
let engine = null;
let paintYours = null;
let filmIdx = -1;
let intro = -1;
const mouse = {
	x: innerWidth * 0.6, y: innerHeight * 0.5, px: 0, py: 0, vx: 0, vy: 0, sx: 0, sy: 0,
	on: false, fine: matchMedia('(hover:hover) and (pointer:fine)').matches
};
const loaded = new Array(30).fill(false);
const lenis = new Lenis({ lerp: 0.09, smoothWheel: !reduced, autoRaf: false });

/* ---------- Photo sheets (worlds 1 and 3) ---------- */
let sheets = [];
const measure = () => {
	const old = new Map(sheets.map((s) => [s.el, s]));
	sheets = $$(`#m${mode} .shot`).map((el, k) => {
		const r = el.getBoundingClientRect();
		const o = old.get(el);
		return { el, i: +el.dataset.i, x: r.left, y: r.top + scrollY, w: r.width, h: r.height, dev: o?.dev ?? 0, hov: 0, seed: (k * 0.618) % 1 };
	});
};

/* ---------- World 1 : ink ---------- */
const drops = [];
const ink = (i) => density(projects[i].ink);
const drop = (x, y, col, size = 1) => {
	const add = (dx, dy, r, dur, delay = 0) =>
		drops.push({ x: x + dx, y: y + dy + scroll, r, col, t: -delay, dur, seed: rnd(10), k: rnd(0.85, 1.15) });
	const R = rnd(0.085, 0.125) * size;
	add(0, 0, R, 0.55);
	const dir = rnd(Math.PI * 2);
	for (let i = 0; i < 9; i++) {
		const a = dir + rnd(-1.3, 1.3) + (i % 3 === 0 ? Math.PI : 0);
		const d = R * innerHeight * rnd(1.15, 2.6);
		add(Math.cos(a) * d, Math.sin(a) * d, rnd(0.004, 0.02) * size, 0.12, rnd(0.02, 0.12));
	}
};
/** A click uses the ink of the closest photo. */
const inkAt = (x, y) => {
	let best = 0;
	let bd = Infinity;
	for (const s of sheets) {
		const dx = Math.max(s.x - x, 0, x - s.x - s.w);
		const dy = Math.max(s.y - scroll - y, 0, y - s.y + scroll - s.h);
		const d = Math.hypot(dx, dy);
		if (d < bd) [bd, best] = [d, s.i];
	}
	return ink(best);
};

/* ---------- World 2 : film ---------- */
const PERF = 0.135714;
const R0 = 2.7;
const RISE = 2.15;
const TILT = -0.07;
const FLOOR = -0.98;
const frames = [];
{
	let s = 0;
	const add = (perfs, fw, layer, land, idx) => {
		frames.push({ s, w: PERF * perfs, fw, layer, land, idx, mark: 0, want: 0 });
		s += PERF * perfs;
	};
	for (let i = 0; i < 3; i++) add(8, 0.0001, 0, 0, 0);
	projects.forEach((p, i) => add(p.land ? 8 : 4, p.land ? 1.029 : 0.457, i, +p.land, i + 1));
	add(8, 1.029, 28, 1, 28);
	for (let i = 29; i <= 36; i++) add(4, 0.457, 27, 0, i);
	for (let i = 0; i < 2; i++) add(8, 0.0001, 0, 0, 0);
}
const shown = frames.filter((f) => f.fw > 0.01);
const centers = shown.map((f) => f.s + f.w / 2);
let filmS = centers[0];
let VP = null;

/** Same curve as film.wgsl, without the flutter : used to know which frame is under the pointer. */
const filmPoint = (s, y) => {
	const th = (s - filmS) / Math.hypot(R0, RISE / (2 * Math.PI));
	const x = R0 * Math.sin(th);
	const h = (RISE * th) / (2 * Math.PI) + y;
	return [x * Math.cos(TILT) - h * Math.sin(TILT), x * Math.sin(TILT) + h * Math.cos(TILT), R0 * Math.cos(th)];
};
const hitFrame = (x, y) => {
	if (!VP) return null;
	return (
		shown.find((f) => {
			const c = f.s + f.w / 2;
			if (Math.abs(c - filmS) > 3) return false;
			const q = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([a, b]) => {
				const p = apply(VP, filmPoint(c + (a * f.w) / 2, b * 0.36));
				return [(p[0] * 0.5 + 0.5) * innerWidth, (0.5 - p[1] * 0.5) * innerHeight];
			});
			return q.every(([ax, ay], i) => {
				const [bx, by] = q[(i + 1) % 4];
				return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= 0;
			});
		}) ?? null
	);
};
const updateFav = () => {
	const n = frames.filter((f) => f.want).length;
	$('#favTxt').textContent = t().fav(n);
	$('#favBtn').classList.toggle('on', n > 0);
};

/* ---------- World 3 : gels ---------- */
const GELS = [[0.97, 0.1, 0.12], [0.2, 0.16, 0.95], [1, 0.72, 0.02], [0.02, 0.76, 0.93], [1, 0.3, 0.62], [0.1, 0.8, 0.42]].map((c) => density(c, 0.05));
let gels = [];
const makeGel = (x, y, hw, hh, round, rot, col) => ({
	hx: x, hy: y, x, y, vx: 0, vy: 0, hw, hh, round, rot, rot0: rot, vr: 0, col, s: 0, vs: 0, wob: 0, seed: rnd(6)
});
const seedGels = () => {
	const w = innerWidth;
	const h = innerHeight;
	const u = Math.max(w * 0.6, h) / 10;
	gels = [
		makeGel(w * 0.8, h * 0.28, u * 1.75, u * 1.75, 1, 0, GELS[0]),
		makeGel(w * 0.63, h * 0.47, u * 2.1, u * 1.15, 0.08, -0.35, GELS[2]),
		makeGel(w * 0.2, h * 0.72, u * 1.35, u * 1.9, 0.06, 0.28, GELS[3]),
		makeGel(w * 0.36, h * 0.84, u * 1.2, u * 1.2, 1, 0, GELS[4])
	];
	const end = $('#m3').offsetHeight - h * 0.3;
	for (let y = h * 1.35, k = 0; y < end; y += h * 0.62, k++) {
		gels.push(makeGel(w * [0.3, 0.74, 0.5, 0.12, 0.9][k % 5], y, u * [1.6, 1.3, 2][k % 3], u * [1.6, 2, 1.1][k % 3], k % 3 ? 0.07 : 1, [0, 0.3, -0.4][k % 3], GELS[(k * 5 + 1) % 6]));
	}
};
const cur3 = { x: 0, y: 0, w: 14, h: 14, round: 1, rot: 0, wob: 0 };
const poster = { i: -1, last: -1, s: 0, x: 0, y: 0, rot: 0, side: 1 };

/** Gig poster : each line of names is stretched to the full width with the variable width axis. */
const fitLineup = () => {
	if (mode !== 3) return;
	const narrow = matchMedia('(max-width:700px)').matches;
	$('#lineup').classList.remove('on');
	const rows = narrow
		? [[0], [1], [4, 2], [3, 5, 6], [7, 8], [9, 13], [12, 11, 14], [15, 16], [10], [17], [18, 19], [24, 25], [23, 21], [26], [20], [22]]
		: [[0], [1, 4, 2], [3, 5, 6, 7], [8, 9, 13, 12], [11, 14, 15, 16], [10, 17, 18, 19], [24, 25, 23, 21, 26], [20, 22]];
	const weight = narrow ? rows.map((_, i) => (i ? 1 : 1.5)) : [2.5, 1.55, 1.15, 0.95, 0.8, 0.66, 0.62, 0.55];
	const box = $('#lineup');
	box.innerHTML = rows.map((r) => `<div class="row">${r.map((i) => `<a href="#" data-p="${i}">${projects[i].name}</a>`).join('')}</div>`).join('');
	const avail = box.clientHeight - rows.length * 5;
	const sum = weight.reduce((a, b) => a + b);
	const width = box.clientWidth;

	$$('.row', box).forEach((row, k) => {
		const as = $$('a', row);
		const setW = (w) => as.forEach((a) => a.style.setProperty('--w', `${w}%`));
		as.forEach((a) => (a.style.transition = 'none'));
		let fs = (avail * weight[k]) / sum / 0.84;
		const widthAt = (w) => {
			row.style.fontSize = `${fs}px`;
			setW(w);
			return as.reduce((s, a) => s + a.getBoundingClientRect().width, 0) + (as.length - 1) * fs * 0.2;
		};
		let lo = 50;
		let hi = 150;
		for (let i = 0; i < 7; i++) {
			const m = (lo + hi) / 2;
			if (widthAt(m) > width) hi = m;
			else lo = m;
		}
		const full = widthAt(lo);
		if (full > width) {
			fs *= width / full;
			widthAt(lo);
		}
		requestAnimationFrame(() => as.forEach((a) => (a.style.transition = '')));

		// The hovered name takes its room from its neighbours :
		as.forEach((a) => {
			const on = () => {
				poster.i = +a.dataset.p;
				box.classList.add('on');
				a.classList.add('hot');
				const n = a.textContent.length;
				const rest = as.reduce((s, b) => s + (b === a ? 0 : b.textContent.length), 0);
				const up = rest ? Math.min(150 - lo, 45, ((lo - 50) * rest) / n) : 0;
				as.forEach((b) => b.style.setProperty('--w', `${b === a ? lo + up : lo - (up * n) / rest}%`));
			};
			const off = () => {
				poster.i = -1;
				box.classList.remove('on');
				a.classList.remove('hot');
				setW(lo);
			};
			a.addEventListener('pointerenter', on);
			a.addEventListener('pointerleave', off);
			a.addEventListener('focus', on);
			a.addEventListener('blur', off);
		});
	});
};

/* ---------- Magnetism ---------- */
let mags = [];
const collectMags = () => {
	mags = $$('[data-mag]').map((el) => ({ el, x: 0, y: 0, vx: 0, vy: 0 }));
};
const magnet = (dt) => {
	for (const m of mags) {
		const r = m.el.getBoundingClientRect();
		if (!r.width) continue;
		const dx = mouse.x - (r.left + r.width / 2 - m.x);
		const dy = mouse.y - (r.top + r.height / 2 - m.y);
		const near = mouse.on && mouse.fine && Math.abs(dx) < r.width / 2 + 34 && Math.abs(dy) < r.height / 2 + 30;
		m.vx += ((near ? dx * 0.42 : 0) - m.x) * 190 * dt;
		m.vy += ((near ? dy * 0.42 : 0) - m.y) * 190 * dt;
		const f = Math.exp(-13 * dt);
		m.vx *= f;
		m.vy *= f;
		m.x += m.vx * dt;
		m.y += m.vy * dt;
		if (near || Math.abs(m.x) + Math.abs(m.y) > 0.05) m.el.style.transform = `translate(${m.x.toFixed(2)}px,${m.y.toFixed(2)}px)`;
	}
};

/* ---------- Cursor ---------- */
const curEl = $('#cursor');
const curDot = $('i', curEl);
const curLab = $('span', curEl);
let curS = 0.12;
let curTarget = null;
let hovShot = null;
let hovFrame = null;
let loupeR = 0;
const label = (s) => {
	curEl.classList.toggle('lab', !!s);
	if (s && curLab.textContent !== s) curLab.textContent = s;
};

/* ---------- Language ---------- */
const setLang = (l) => {
	lang = l;
	document.documentElement.lang = l;
	$('#lang').textContent = l === 'fr' ? 'EN' : 'FR';
	$('#nav').innerHTML = t().nav.map((n) => `<a href="#" data-mag>${n}</a>`).join('');
	$$('[data-t]').forEach((e) => (e.textContent = t()[e.dataset.t]));
	$$('[data-cat]').forEach((e) => (e.textContent = t().cats[e.dataset.cat]));
	$('#bill').innerHTML = t().poster.map((s) => `<span>${s}</span>`).join('');
	$('#modes').innerHTML = t().modes.map((m, i) => `<button type="button" data-go="${i + 1}" aria-pressed="${mode === i + 1}">${m}</button>`).join('');
	$('#hint').textContent = t().hints[mode - 1];
	filmIdx = -1;
	updateFav();
	collectMags();
	paintYours?.();
};

/* ---------- Worlds ---------- */
const flood = { on: false, x: 0, y: 0, a: 0, b: 0, col: [0, 0, 0], seed: 0, t: 0, to: 0 };
const relayout = () => {
	fitLineup();
	measure();
};
const showMode = (m) => {
	mode = m;
	body.dataset.mode = m;
	$$('.world').forEach((w) => (w.hidden = w.id !== `m${m}`));
	if (m === 2) $('#m2').style.height = `${100 + shown.length * 34}svh`;
	lenis.resize();
	lenis.scrollTo(0, { immediate: true, force: true });
	scrollTo(0, 0);
	scroll = 0;
	$$('[data-go]').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.go === m));
	$('#hint').textContent = t().hints[m - 1];
	filmIdx = poster.i = -1;
	top.classList.remove('away');
	hovShot = hovFrame = null;
	relayout();
	if (m === 3) seedGels();
	if (m === 1 && !reduced) intro = 0;
};
const go = (m, x, y) => {
	if (m === mode || flood.on) return;
	history.replaceState(null, '', ['#revelateur', '#pellicule', '#gelatines'][m - 1]);
	if (!engine || reduced) return showMode(m);
	const i = [0, 24, 12, 3, 10][Math.floor(rnd(5))];
	Object.assign(flood, { on: true, x: x * dpr, y: y * dpr, a: 0, b: 0, t: 0, to: m, seed: rnd(50), col: projects[i].ink });
};

/* ---------- Pointer ---------- */
const place = (e) => {
	mouse.x = mouse.px = mouse.sx = e.clientX;
	mouse.y = mouse.py = mouse.sy = e.clientY;
	mouse.on = true;
};
addEventListener('pointermove', (e) => {
	if (!mouse.on) place(e);
	mouse.x = e.clientX;
	mouse.y = e.clientY;
	curTarget = e.target;
}, { passive: true });
addEventListener('pointerdown', (e) => e.pointerType !== 'mouse' && place(e));
document.documentElement.addEventListener('pointerleave', () => (mouse.on = false));
addEventListener('keydown', (e) => ['1', '2', '3'].includes(e.key) && !e.metaKey && !e.ctrlKey && go(+e.key, innerWidth / 2, innerHeight));

document.addEventListener('click', (e) => {
	const x = e.clientX;
	const y = e.clientY;
	const goBtn = e.target.closest('[data-go]');
	if (goBtn) return go(+goBtn.dataset.go, x || innerWidth / 2, y || innerHeight - 40);
	if (e.target.closest('#lang')) return setLang(lang === 'fr' ? 'en' : 'fr');
	if (e.target.closest('a')) e.preventDefault();
	if (e.target.closest('.switch')) return;

	if (mode === 1) drop(x, y, inkAt(x, y));
	if (mode === 2) {
		const f = hitFrame(x, y);
		if (f && f.layer < 28) {
			f.want = f.want ? 0 : 1;
			updateFav();
		}
	}
	if (mode === 3) {
		const u = Math.max(innerWidth * 0.6, innerHeight) / 10;
		const round = Math.random() < 0.45;
		const g = makeGel(x, y + scroll, u * rnd(0.8, 1.7), u * rnd(0.8, 1.5), round ? 1 : 0.07, rnd(-0.6, 0.6), GELS[Math.floor(rnd(6))]);
		if (round) g.hh = g.hw;
		Object.assign(g, { vs: 9, wob: 12, user: true });
		for (const o of gels) {
			const dx = o.x - g.x;
			const dy = o.y - g.y;
			const d = Math.hypot(dx, dy) + 1;
			const k = 900 * Math.exp(-d / 260);
			o.vx += (dx / d) * k;
			o.vy += (dy / d) * k;
			o.vr += rnd(-1, 1) * k * 0.004;
			o.wob = Math.max(o.wob, k * 0.012);
		}
		gels.push(g);
		if (gels.length > 60) gels.splice(gels.findIndex((q) => q.user), 1);
	}
});

/* ---------- Frame ---------- */
const U = new Float32Array(68);
const D = {
	splats: new Float32Array(24 * 12), inst: new Float32Array(40 * 12),
	frames: new Float32Array(48 * 8), gels: new Float32Array(24 * 12)
};
let last = performance.now();
let vel = 0;
let shiftAcc = 0;
let fpsN = 0;
let fpsT = last;

const tickSheets = (dt, tgt, count) => {
	for (const s of sheets) {
		const y = s.y - scroll;
		const over = mouse.on && !tgt && mouse.x > s.x && mouse.x < s.x + s.w && mouse.y > y && mouse.y < y + s.h;
		if (over) hovShot = s;
		s.hov = damp(s.hov, over ? 1 : 0, over ? 2.6 : 5, dt);
		if (s.hov < 0.002) s.hov = 0;
		const seen = y < innerHeight * 0.94 && y + s.h > 0;
		if (seen && loaded[s.i]) s.dev = mode === 1 ? Math.min(1, s.dev + dt / 2.6) : damp(s.dev, 1, 5, dt);
		if (y > innerHeight * 1.15 || y + s.h < -innerHeight * 0.15 || !loaded[s.i] || count.inst >= 39) continue;
		const par = clamp((y + s.h / 2) / innerHeight - 0.5, -1, 1);
		D.inst.set([s.x * dpr, y * dpr, s.w * dpr, s.h * dpr, s.i, +projects[s.i].land, s.dev, s.hov, 0, par, s.seed, 1], count.inst++ * 12);
	}
};

const tickInk = (dt, ds, asp) => {
	if (intro >= 0) {
		const before = intro;
		intro += dt;
		const plan = [[0.9, 0.3, 0.33, 0, 1.25], [1.35, 0.8, 0.62, 24, 1.45], [1.9, 0.095, 0.5, 12, 0.95], [2.3, 0.62, 0.9, 3, 0.8]];
		for (const [at, x, y, i, k] of plan) {
			if (intro > at && before <= at && scroll < innerHeight * 0.4) drop(x * innerWidth, y * innerHeight, ink(i), k);
		}
		if (intro > 3) intro = -1;
	}
	// The dye follows the page by whole texels so that dry stains stay perfectly sharp :
	shiftAcc += (ds * dpr * engine.info.dyeView) / H;
	const whole = Math.trunc(shiftAcc);
	shiftAcc -= whole;
	U[10] = whole / engine.info.dyeView;
	U[11] = shiftAcc / engine.info.dyeView;

	let n = 0;
	for (let i = drops.length - 1; i >= 0; i--) {
		const d = drops[i];
		d.t += dt;
		if (d.t < 0) continue;
		if (d.t > d.dur) {
			drops.splice(i, 1);
			continue;
		}
		if (n >= 24) continue;
		const k = ease(d.t / d.dur);
		const q = dt / d.dur;
		D.splats.set([(d.x / innerWidth) * asp, (d.y - scroll) / innerHeight, d.r * (0.35 + 0.65 * k), q * 1.25 * d.k, ...d.col, d.r > 0.03 ? 0.01 * (1 - k) : 0, 0, 0, d.seed, q * 1.3], n++ * 12);
	}
	U[15] = n;
};

const tickFilm = (dt, tgt, asp, count) => {
	const p = clamp(scroll / Math.max(1, $('#m2').offsetHeight - innerHeight), 0, 1) * (centers.length - 1);
	const i0 = Math.floor(p);
	const f0 = p - i0;
	// Like a film advance lever : each frame holds for a moment in the gate.
	const hold = lerp(f0, f0 * f0 * (3 - 2 * f0), 0.75);
	filmS = lerp(centers[i0], centers[Math.min(i0 + 1, centers.length - 1)], hold);

	const idx = Math.round(p);
	if (idx !== filmIdx) {
		filmIdx = idx;
		const pr = projects[idx];
		$('#n').textContent = idx + 1;
		$('#filmName').textContent = pr ? pr.name : t().frees[0];
		$('#filmName').classList.toggle('long', (pr?.name.length ?? 0) > 16);
		$('#filmMeta').textContent = pr ? `${t().cats[pr.cat]}, ${pr.date}` : t().frees[1];
	}

	const fov = 0.66;
	const dist = Math.max(1.72, 1.16 / asp) / (2 * Math.tan(fov / 2));
	const mx = mouse.on ? mouse.sx / innerWidth - 0.5 : 0;
	const my = mouse.on ? mouse.sy / innerHeight - 0.5 : 0;
	const eye = [mx * 0.55, 0.36 - my * 0.35, R0 + dist + Math.abs(vel) * 0.5];
	VP = mul(perspective(fov, asp, 0.1, 40), lookAt(eye, [mx * 0.08, -0.13, R0]));
	U.set(VP, 28);
	U.set(invert(VP), 44);
	U.set([...eye, dpr, TILT, filmS, FLOOR, 0], 60);

	for (const f of frames) {
		f.mark = damp(f.mark, f.want, f.want ? 3.2 : 12, dt);
		if (f.mark < 0.003) f.mark = 0;
		D.frames.set([f.s, f.w, f.fw, f.layer, f.land, Math.min(1, f.mark * 1.04), 0, Math.max(0, f.idx - 1)], count.frames++ * 8);
	}
	if (mouse.on && !tgt) hovFrame = hitFrame(mouse.x, mouse.y);
	const R = !mouse.on || !mouse.fine ? 0 : tgt ? 13 : hovFrame ? Math.min(innerHeight * 0.15, 135) : 46;
	loupeR = damp(loupeR, R, 10, dt);
	U[24] = loupeR * dpr;
	U[25] = 1.9;
	curEl.style.setProperty('--lr', `${loupeR + 26}px`);
};

const tickGels = (dt, ds, tgt, count) => {
	const c = cur3;
	const sp = Math.hypot(mouse.vx, mouse.vy);
	const st = Math.min(sp * 0.28, 0.9);
	const put = (g) => D.gels.set(g, count.gels++ * 12);

	for (const g of gels) {
		const dx = g.x - mouse.x;
		const dy = g.y - scroll - mouse.y;
		const rad = Math.max(g.hw, g.hh) * 0.95;
		const d = Math.hypot(dx, dy);
		if (mouse.on && d < rad && sp > 0.1) {
			const k = (1 - d / rad) * 60 * dt;
			g.vx += mouse.vx * innerHeight * 0.1 * k;
			g.vy += mouse.vy * innerHeight * 0.1 * k;
			g.vr += ((dx * mouse.vy - dy * mouse.vx) / rad) * -0.5 * k;
			g.wob = Math.min(g.wob + sp * k * 0.5, 14);
		}
		if (!reduced) g.vy += ds * (2.2 + (g.seed % 1) * 4);
		g.vx += (g.hx - g.x) * 13 * dt;
		g.vy += (g.hy - g.y) * 13 * dt;
		g.vr += (g.rot0 - g.rot) * 11 * dt;
		const f = Math.exp(-2.4 * dt);
		g.vx *= f;
		g.vy *= f;
		g.vr *= f;
		g.x += g.vx * dt;
		g.y += g.vy * dt;
		g.rot += g.vr * dt;
		g.vs = (g.vs + (1 - g.s) * 130 * dt) * Math.exp(-9 * dt);
		g.s += g.vs * dt;
		g.wob *= Math.exp(-1.7 * dt);
		const y = g.y - scroll;
		const m = Math.max(g.hw, g.hh) * 1.5;
		if (y < -m || y > innerHeight + m || count.gels > 22) continue;
		const sc = Math.max(g.s, 0.01);
		put([g.x * dpr, y * dpr, g.hw * sc * dpr, g.hh * sc * dpr, ...g.col, g.round, g.rot, g.wob * dpr, 1, g.seed]);
	}

	// The cursor is a drop of acetate that swallows whatever it points at :
	const r = tgt && !tgt.closest('#lineup') ? tgt.getBoundingClientRect() : null;
	const to = r
		? [r.left + r.width / 2, r.top + r.height / 2, r.width / 2 + 12, r.height / 2 + 5, 0.9]
		: hovShot
			? [mouse.x, mouse.y, 46, 46, 1]
			: [mouse.x, mouse.y, 15 * (1 + st), 15 * (1 - st * 0.4), 1];
	c.x = damp(c.x, to[0], 22, dt);
	c.y = damp(c.y, to[1], 22, dt);
	c.w = damp(c.w, to[2], 13, dt);
	c.h = damp(c.h, to[3], 13, dt);
	c.round = damp(c.round, to[4], 12, dt);
	c.rot = r || hovShot ? damp(c.rot, 0, 14, dt) : sp > 0.05 ? Math.atan2(mouse.vy, mouse.vx) : c.rot;
	c.wob = damp(c.wob, Math.min(sp * 2, 4), 8, dt);
	if (mouse.on && mouse.fine) put([c.x * dpr, c.y * dpr, c.w * dpr, c.h * dpr, ...GELS[0], c.round, c.rot, c.wob * dpr, 1, 0]);
	U[27] = count.gels;

	// Photo carried by the cursor over the line-up :
	const on = poster.i >= 0 && loaded[poster.i];
	if (on) poster.last = poster.i;
	poster.s = damp(poster.s, on ? 1 : 0, on ? 9 : 14, dt);
	poster.x = damp(poster.x, mouse.x, 8, dt);
	poster.y = damp(poster.y, mouse.y, 8, dt);
	poster.rot = damp(poster.rot, clamp((mouse.x - poster.x) * 0.0028, -0.5, 0.5), 8, dt);
	if (poster.s < 0.01 || poster.last < 0) return;
	const { land } = projects[poster.last];
	const h = Math.min(innerHeight * (land ? 0.46 : 0.64), innerWidth * 0.6);
	const w = land ? h * 1.5 : h / 1.5;
	poster.side = damp(poster.side, poster.x > innerWidth / 2 ? -1 : 1, 7, dt);
	const cx = poster.x + poster.side * (w / 2 + 50);
	const cy = clamp(poster.y, h * 0.55, innerHeight - h * 0.55);
	D.inst.set([(cx - w / 2) * dpr, (cy - h / 2) * dpr, w * dpr, h * dpr, poster.last, +land, 1, 8, poster.rot, 0, 0, poster.s], count.inst++ * 12);
};

const tickCursor = (dt, tgt) => {
	curS = damp(curS, tgt ? 0.5 : hovShot && mode === 1 ? 0.86 : 0.13, 12, dt);
	curEl.style.opacity = mouse.on && mouse.fine ? 1 : 0;
	const [x, y] = mode === 3 ? [cur3.x, cur3.y] : mode === 2 ? [mouse.x, mouse.y] : [mouse.sx, mouse.sy];
	curEl.style.transform = `translate(${x}px,${y}px)`;
	const st = Math.min(Math.hypot(mouse.vx, mouse.vy) * 0.16, 0.5);
	curDot.style.transform = `rotate(${Math.atan2(mouse.vy, mouse.vx)}rad) scale(${curS * (1 + st)},${curS * (1 - st * 0.6)})`;
	if (mode === 2) label(hovFrame && hovFrame.layer < 28 ? (hovFrame.want ? t().unmark : t().mark) : '');
	else label(hovShot ? t().open : '');
};

const tick = (now) => {
	requestAnimationFrame(tick);
	const raw = (now - last) / 1000;
	last = now;
	const dt = clamp(raw, 0.001, 1 / 30);
	fpsN++;
	if (now - fpsT > 700) {
		$('#fps').textContent = `${Math.round((fpsN * 1000) / (now - fpsT))} fps`;
		fpsN = 0;
		fpsT = now;
	}

	lenis.raf(now);
	const ds = scrollY - scroll;
	scroll = scrollY;
	vel = reduced ? 0 : damp(vel, clamp((ds / innerHeight / Math.max(raw, 0.004)) * 0.42, -1.6, 1.6), 9, dt);
	if (Math.abs(vel) < 0.0005) vel = 0;
	if (Math.abs(ds) > 1) top.classList.toggle('away', ds > 0 && scroll > 80 && mode !== 2);

	mouse.vx = damp(mouse.vx, clamp((mouse.x - mouse.px) / innerHeight / dt, -4, 4), 22, dt);
	mouse.vy = damp(mouse.vy, clamp((mouse.y - mouse.py) / innerHeight / dt, -4, 4), 22, dt);
	mouse.px = mouse.x;
	mouse.py = mouse.y;
	mouse.sx = damp(mouse.sx, mouse.x, 16, dt);
	mouse.sy = damp(mouse.sy, mouse.y, 16, dt);
	magnet(dt);

	if (flood.on) {
		flood.t += dt;
		if (flood.to) {
			flood.a = 2.9 * Math.pow(flood.t / 0.75, 1.7);
			if (flood.t > 0.78) {
				showMode(flood.to);
				Object.assign(flood, { to: 0, t: 0, a: 9, x: W / 2, y: H * 0.45 });
			}
		} else {
			flood.b = 2.6 * Math.pow(clamp(flood.t, 0, 1), 1.8);
			if (flood.t > 1.05) flood.on = false;
		}
	}

	const asp = innerWidth / innerHeight;
	const tgt = curTarget?.isConnected ? curTarget.closest('a,button') : null;
	const count = { inst: 0, frames: 0, gels: 0 };
	hovShot = hovFrame = null;

	// Layout of U : see common.wgsl
	U.set([W, H, (now / 1000) % 1000, dt, mouse.x * dpr, mouse.y * dpr, mouse.on ? mouse.vx : 0, mouse.on ? mouse.vy : 0, mode, vel, 0, 0, 0, 0, 0, 0]);
	U.set([flood.x, flood.y, flood.a, +flood.on, ...flood.col, flood.seed, 0, 0, flood.b, 0], 16);
	U[63] = dpr;

	if (mode !== 2) tickSheets(dt, tgt, count);
	if (mode === 1) tickInk(dt, ds, asp);
	if (mode === 2) tickFilm(dt, tgt, asp, count);
	if (mode === 3) tickGels(dt, ds, tgt, count);
	tickCursor(dt, tgt);

	engine.frame(U, { splats: mode === 1 && D.splats, inst: mode !== 2 && D.inst, frames: mode === 2 && D.frames, gels: mode === 3 && D.gels }, count, mode);
};

/* ---------- Boot ---------- */
const resize = () => {
	dpr = Math.min(devicePixelRatio || 1, 1.75, 2800 / innerWidth);
	W = Math.max(16, Math.round(innerWidth * dpr));
	H = Math.max(16, Math.round(innerHeight * dpr));
	engine.resize(W, H);
	relayout();
	if (mode === 3) seedGels();
};

const paintLabels = async () => {
	await document.fonts.load('800 30px Sofia');
	const c = new OffscreenCanvas(1024, 2304);
	const g = c.getContext('2d');
	g.fillStyle = '#000';
	g.fillRect(0, 0, 1024, 2304);
	g.fillStyle = '#fff';
	g.textBaseline = 'middle';
	g.font = '800 31px Sofia';
	for (let i = 0; i < 36; i++) {
		const y = i * 64;
		g.fillText('TÉO GRAVEL  400', 40, y + 17);
		g.fillText(`${i + 1}`, 64, y + 49);
		g.fillText(`${i + 1}A`, 400, y + 49);
		g.beginPath();
		g.moveTo(40, y + 40);
		g.lineTo(54, y + 48);
		g.lineTo(40, y + 56);
		g.fill();
	}
	engine.setLabels(c);
};

const paintBlanks = async () => {
	const c = new OffscreenCanvas(LAYER_W, LAYER_H);
	const g = c.getContext('2d');
	const clear = () => {
		g.setTransform(1, 0, 0, 1, 0, 0);
		g.fillStyle = '#f1f0ea';
		g.fillRect(0, 0, LAYER_W, LAYER_H);
	};
	clear();
	engine.setPhoto(27, c);
	await document.fonts.load('200px Grease');
	paintYours = () => {
		clear();
		g.translate(LAYER_W, 0);
		g.rotate(Math.PI / 2);
		g.translate(LAYER_H / 2, LAYER_W / 2);
		g.rotate(-0.07);
		g.fillStyle = '#e3200f';
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		g.font = '250px Grease';
		g.fillText(t().frees[1], 0, 0);
		engine.setPhoto(28, c);
	};
	paintYours();
};

const boot = async () => {
	setLang(lang);
	engine = await createEngine(canvas, 29).catch((e) => console.error(e));
	if (!engine) {
		$('#nogpu').hidden = false;
		$('#nogpu').textContent = t().nogpu;
		$$('.shot').forEach((f) => (f.style.background = `url(${photoUrls[f.dataset.i]}) center/cover`));
		return showMode(mode);
	}
	body.classList.add('gpu');
	await Promise.all(['400 40px SGX', '500 16px SG', '800 40px Sofia', '900 40px Anybody'].map((f) => document.fonts.load(f)));
	resize();
	showMode(mode);
	addEventListener('resize', resize);
	await paintLabels();
	await paintBlanks();
	requestAnimationFrame((n) => {
		last = n;
		tick(n);
	});
	for (const i of new Set([0, 24, 12, ...projects.keys()])) {
		const img = new Image();
		img.src = photoUrls[i];
		await img.decode();
		engine.setPhoto(i, await createImageBitmap(img, { resizeWidth: LAYER_W, resizeHeight: LAYER_H }));
		loaded[i] = true;
	}
};
boot();
