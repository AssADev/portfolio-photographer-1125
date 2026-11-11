import gsap from 'gsap';
import { HINGE, LID, PAGE, WALL, layout, paper } from './book.js';
import { BOXES, FLOATS, LEAF, LEAVES, SIZE, createEngine } from './engine.js';
import { T } from './i18n.js';
import { popins } from './popins.js';
import P from './projects.json';
import SleeveWorker from './sleeve.worker.js?worker';
import { fit, words } from './type.js';

const $ = (s, e = document) => e.querySelector(s);
const $$ = (s, e = document) => [...e.querySelectorAll(s)];
const covers = import.meta.glob('../assets/??.webp', { eager: true, query: '?url', import: 'default' });
const N = P.length;
const { W, H, D } = SIZE;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);
const mod = (a, n) => ((a % n) + n) % n;
const wrap = (d) => mod(d + N / 2, N) - N / 2;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const touch = matchMedia('(hover: none)').matches;
const small = Math.min(innerWidth, innerHeight) < 600;
const cdn = (path, size) => `/cdn/f/288551152630796/${path}/m/${size}/filters:format(webp):quality(84)`;

/** Something that scrolls by steps : where it is, where it goes, and the step it settles on. */
const axis = () => ({ pos: 0, to: 0, base: 0, snap: 0, vel: 0 });
const aim = (a, v) => { a.to = a.snap = a.base = v; };
const push = (a, d) => { a.snap = null; a.to += d; };

/** mode : shelf, wall (every project), book (a case is open) */
const S = { ...axis(), mode: 'load', from: 'shelf', lang: 'fr', filter: 'all', wallY: 0, wallTo: 0, wallMax: 0, busy: false, hover: -1 };
/** The open case : `lid` 0 closed, 1 open. `pos` is the opening that is seen. */
const B = { ...axis(), k: 0, lid: 0, max: 0, book: null, album: null, size: 1, marks: [], seen: [], hover: null, spin: 0 };
/** The enlarged photo : `p` from the page to the screen, `z` zoom, `mix` from a photo to the next. */
const Z = { on: false, p: 0, z: 1, x: 0, y: 0, mix: 0, a: 0, b: 0, sa: 0, sb: 0, asp: 1, turn: 0, token: 0 };
const view = { w: 1, h: 1, dpr: 1, V: 3.72, hw: 3, cy: 1.1, dist: 7.4, tall: false, rail: 72 };
const mouse = { x: innerWidth / 2, y: innerHeight / 2, nx: 0, ny: 0, sx: 0, sy: 0, on: false, moved: false };
const t = () => T[S.lang];
const TAN = Math.tan((14 * Math.PI) / 180);

// The cases : each one has a target, and a spring that brings it there ---------------------------------------------------
const tapes = P.map((p, k) => ({ k, hold: 0, intro: 0, goal: null, x: new Float64Array(7), v: new Float64Array(7), m: new Float32Array(16), light: 1, hov: 0, pal: null }));
tapes.forEach((o) => { o.x[6] = 1; });

const matrix = (m, [x, y, z, rx, ry, rz, s]) => {
	const a = Math.cos(rx), b = Math.sin(rx), c = Math.cos(ry), d = Math.sin(ry), e = Math.cos(rz), f = Math.sin(rz);
	// translate * rotateY * rotateX * rotateZ * scale :
	m[0] = (c * e + d * b * f) * s; m[1] = a * f * s; m[2] = (-d * e + c * b * f) * s; m[3] = 0;
	m[4] = (-c * f + d * b * e) * s; m[5] = a * e * s; m[6] = (d * f + c * b * e) * s; m[7] = 0;
	m[8] = d * a * s; m[9] = -b * s; m[10] = c * a * s; m[11] = 0;
	m[12] = x; m[13] = y; m[14] = z; m[15] = 1;
	return m;
};
const times = (a, b, out = new Float32Array(16)) => {
	for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
	return out;
};

const shown = () => tapes.filter((o) => S.filter === 'all' || P[o.k].cat === S.filter);
let wall = { cols: 9, s: 0.4, cw: 1, ch: 1, top: 2 };
const measureWall = () => {
	const n = shown().length, px = view.V / innerHeight;
	const top = view.cy + view.V / 2 - ($('#filters').getBoundingClientRect().bottom - 8) * px;
	const w = view.hw * 2 - (view.tall ? 24 : 56) * px;
	const free = top - (view.cy - view.V / 2) - (view.rail + 26) * px;
	let best = null;
	for (let cols = 1; cols <= n; cols++) {
		const s = Math.min(w / cols / (W * 1.12), free / Math.ceil(n / cols) / (H * 1.08));
		if (!best || s > best.s) best = { cols, s };
	}
	const min = view.tall ? w / 2 / (W * 1.08) : 0.5;
	if (best.s < min) best = { cols: Math.floor(w / (min * W * 1.08)), s: min };
	best.s = Math.min(best.s, view.tall ? 1 : 0.95);
	const cw = Math.min(w / best.cols, best.s * W * 1.22), ch = best.s * H * 1.08, rows = Math.ceil(n / best.cols);
	wall = { ...best, cw, ch, top: top - (best.s * H) / 2 - Math.max(0, free - rows * ch) / 2 };
	S.wallMax = Math.max(0, rows * ch - free);
	S.wallTo = clamp(S.wallTo, 0, S.wallMax);
};

/** Where a case should be, in the current mode. */
const goal = (o, g, time) => {
	const d = wrap(o.k - S.pos), ad = Math.abs(d), sd = Math.sign(d) || 1;
	const mx = mouse.sx, my = mouse.sy;
	if (S.mode === 'wall') {
		const list = shown(), i = list.indexOf(o);
		if (i < 0) { g[0] = sd * (view.hw + 1.5); g[1] = view.cy - 1 + (o.k % 5) * 0.5; g[2] = -0.2; g[3] = 0; g[4] = sd * 1.3; g[5] = 0.2 * sd; g[6] = wall.s; return; }
		const row = Math.floor(i / wall.cols), col = i % wall.cols, one = list.length <= wall.cols;
		g[0] = (col - ((one ? list.length : wall.cols) - 1) / 2) * wall.cw;
		g[1] = wall.top - row * wall.ch + S.wallY;
		g[2] = o.hov * 0.34;
		g[3] = o.hov * my * 0.2;
		g[4] = o.hov * mx * 0.22 + (1 - o.hov) * mx * 0.05;
		g[5] = 0;
		g[6] = wall.s * (1 + o.hov * 0.05);
		return;
	}
	const near = ease(clamp(ad)), a = 1 - near, far = Math.max(ad - 1, 0), hov = o.hov * (1 - a);
	g[0] = sd * (near * (view.tall ? 0.98 : 1.14) + far * (D + 0.01));
	g[1] = H / 2 + a * (0.035 + Math.sin(time * 0.9) * 0.01);
	g[2] = a * 1.1 - far * far * 0.01 + hov * 0.36;
	g[3] = a * my * 0.08;
	g[4] = sd * near * (Math.PI / 2) - near * sd * far * 0.03 + a * mx * 0.3;
	g[5] = -clamp(S.vel * 0.01, -0.13, 0.13) * (0.4 + near);
	g[6] = 1;
	if (S.mode === 'book') {
		if (o.k === B.k) {
			const [x, y, z] = view.desk;
			g[0] = x + (view.tall ? 0 : (B.lid * W) / 2); g[1] = y; g[2] = z; g[3] = -0.055 + my * 0.045; g[4] = mx * 0.07; g[5] = 0;
		} else { g[0] += sd * (view.hw + 1.4); g[5] = sd * 0.1; }
	}
};

const setMode = (mode, stagger = 0.018) => {
	S.mode = mode;
	const now = performance.now();
	for (const o of tapes) o.hold = now + Math.abs(wrap(o.k - S.pos)) * stagger * 1000;
	document.body.dataset.mode = mode;
	$('#view').setAttribute('aria-checked', mode === 'wall');
	$('#strip').inert = mode !== 'book';
	S.hover = -1;
	texts();
};

// The open case ----------------------------------------------------------------------------------------------------------
const fill = (k) => {
	const p = P[k], small1 = (small ? 1024 : 1536), n = p.all.length, f = t();
	const book = layout(p.all.map((a) => a[1]), view.tall);
	const album = engine.openPhotos(n + 2, small1);
	Object.assign(B, { book, album, size: small1, max: book.leaves.length, marks: Array.from({ length: n + 2 }, () => ({ a: 0, w: 1, h: 1 })) });
	const set = (i, source, w, h, time = 0.6) => {
		if (B.album !== album) return;
		engine.setPhoto(album, i, source);
		Object.assign(B.marks[i], { w: w / small1, h: h / small1 });
		gsap.to(B.marks[i], { a: 1, duration: time });
	};
	const write = (i, draw) => { const c = paper(small1, draw); set(i, c, c.width, c.height, 0.01); };
	write(book.title, ({ small: s, title, u, m, W: w, H: h }) => {
		const y = title(p.title, m * 0.8);
		s(p.place[S.lang], m, y + u * 5); s(p.date[S.lang], m, y + u * 8);
		s(f.cats[p.cat], m, h - m); s(`${n} ${f.photos}`, w - m, h - m, true);
	});
	const after = P[mod(k + 1, N)];
	write(book.end, ({ small: s, title, u, m, H: h }) => { s(f.follow, m, m + u * 1.5); const y = title(after.title, m + u * 4); s(after.place[S.lang], m, y + u * 5); s(after.date[S.lang], m, y + u * 8); s('Téo Gravel', m, h - m); });

	// Photos arrive in the order of the pages :
	const order = p.all.map((a, i) => i).sort((a, b) => book.where[a] - book.where[b] || a - b);
	const first = order.filter((i) => book.where[i] === 1);
	const load = async (i) => {
		const [path, asp] = p.all[i], w = Math.round(small1 * Math.min(1, asp)), h = Math.round(small1 * Math.min(1, 1 / asp));
		try {
			const blob = await (await fetch(cdn(path, `${w}x${h}`))).blob();
			if (B.album !== album) return;
			set(i, await createImageBitmap(blob, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' }), w, h);
		} catch (e) { if (import.meta.env.DEV) console.error(path, e); }
	};
	const ready = Promise.all(first.map(load));
	const rest = order.filter((i) => !first.includes(i));
	ready.then(() => [0, 1, 2].forEach(async () => { while (rest.length && B.album === album) await load(rest.shift()); }));

	$('#thumbs').innerHTML = order.map((i) => `<li><button data-i="${i}" aria-label="${f.photo} ${order.indexOf(i) + 1}" style="aspect-ratio:${p.all[i][1]}"><img src="${cdn(p.all[i][0], '0x120')}" alt="" decoding="async"></button></li>`).join('');
	$$('#thumbs img').forEach((i) => { const on = () => i.classList.add('on'); if (i.complete) on(); else i.addEventListener('load', on); });
	$('#thumbs').scrollLeft = 0;
	B.mark = null;
	return Promise.race([ready, wait(1200)]);
};

let tl;
const open = async (k) => {
	if (S.mode === 'book' || S.busy) return;
	S.busy = true;
	S.from = S.mode;
	aim(S, Math.round(S.pos) + wrap(k - Math.round(S.pos)));
	if (S.mode === 'wall') { S.pos = S.to; setMode('shelf', 0.01); await wait(520); } else await wait(Math.min(500, Math.abs(S.to - S.pos) * 260));
	B.k = mod(k, N);
	B.pos = B.vel = 0;
	aim(B, 0);
	const ready = fill(B.k);
	setMode('book', 0.012);
	await Promise.all([ready, wait(520)]);
	tl?.kill();
	tl = gsap.timeline({ onComplete: () => { S.busy = false; } });
	tl.to(B, { lid: 1, duration: 1.25, ease: 'power3.inOut' }, 0).call(() => aim(B, 1), null, 0.62);
};
const close = (then) => {
	if (S.mode !== 'book' || S.busy) return;
	S.busy = true;
	aim(B, 0);
	tl?.kill();
	tl = gsap.timeline({ onComplete: () => { S.busy = false; B.book = null; engine.closePhotos(); if (then !== undefined) open(then); } });
	tl.to(B, { lid: 0, duration: 1.05, ease: 'power3.inOut' }, B.pos > 0.5 ? 0.4 : 0.05).call(() => setMode(then === undefined ? S.from : 'shelf', 0.02), null, '-=0.22').to({}, { duration: 0.35 });
};
const follow = () => close(mod(B.k + 1, N));
const turn = (d) => { if (S.busy) return; aim(B, clamp(Math.round(B.to) + d, 0, B.max)); };

const local = new Float32Array(16), bm = new Float32Array(16);
/** The case becomes six panels, a lid and a cassette. */
const panel = (i, at, half, r, kind, extra = [0, 0, 0, 0], angle = 0) => {
	if (angle) { const c = Math.cos(angle), s = Math.sin(angle); local.set([c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, ...at, 1]); } else local.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...at, 1]);
	data.set(times(bm, local), i * 28);
	data.set([...half, r, B.k, kind, 1, 0, ...extra], i * 28 + 16);
};
const pages = new Float32Array(LEAVES * LEAF);
const drawBook = (dt, time) => {
	const m = tapes[B.k].m, zf = D / 2 - LID, a = B.lid * Math.PI;
	bm.set(m);
	data.fill(0, B.k * 28, B.k * 28 + 16);
	data[B.k * 28 + 24] = 0;
	const hy = H / 2, hx = W / 2, deep = (D - LID - WALL) / 2, mid = -D / 2 + WALL + deep;
	// The lid turns around the spine :
	panel(N, [-hx + Math.cos(a) * hx, 0, D / 2 - LID / 2 + Math.sin(a) * hx], [hx, hy, LID / 2], 0.012, 1, [0, 0, 0, 0], a);
	panel(N + 1, [0, 0, -D / 2 + WALL / 2], [hx, hy, WALL / 2], 0.008, 2);
	panel(N + 2, [-hx + WALL / 2, 0, mid], [WALL / 2, hy, deep], 0.006, 2, [0, 0, 1, 0]);
	panel(N + 3, [hx - WALL / 2, 0, mid], [WALL / 2, hy, deep], 0.006, 2);
	panel(N + 4, [0, hy - WALL / 2, mid], [hx, WALL / 2, deep], 0.006, 2);
	panel(N + 5, [0, -hy + WALL / 2, mid], [hx, WALL / 2, deep], 0.006, 2);
	panel(N + 6, [0, 0, -D / 2 + WALL + 0.075], [0.47, 0.8416, 0.075], 0.012, 3);
	// The reels turn with the pages :
	const done = B.max ? clamp(B.pos / B.max) : 0, r2 = lerp(0.3, 0.145, done), r1 = Math.sqrt(0.3 ** 2 + 0.145 ** 2 - r2 ** 2), run = B.vel * 1.6 + 0.35;
	U[92] = r1; U[93] = r2; U[94] -= (run * dt) / r1; U[95] -= (run * dt) / r2;

	const turns = B.book.leaves.map((l, i) => clamp(B.pos - i));
	const under = (i) => (i >= 0 && i < turns.length ? Math.sin(turns[i] * Math.PI) : 0);
	B.book.leaves.forEach((l, i) => {
		const o = i * LEAF;
		pages.fill(0, o, o + LEAF);
		pages.set([turns[i], under(i - 1), under(i + 1), 0], o);
		[l.front, l.back].forEach((side, s) => side.forEach((q, j) => { const k = B.marks[q.i]; pages.set([...q.r, ...q.uv, k.w, k.h, q.i, k.a], o + 4 + (s * 2 + j) * 12); }));
	});
	U[44] = PAGE.w; U[45] = PAGE.h;
	U.set(bm, 72);
	U.set([HINGE, zf - 0.002, D / 2 + 0.002, 0], 88);
};

/** What is under the cursor, on the open pages. */
const pickPage = () => {
	if (!mouse.on || S.busy || S.mode !== 'book' || Z.on || !B.book) return null;
	const [o, d] = view.ray(mouse.nx, mouse.ny), m = tapes[B.k].m, r = [o[0] - m[12], o[1] - m[13], o[2] - m[14]];
	const dot = (v, i) => v[0] * m[i] + v[1] * m[i + 1] + v[2] * m[i + 2];
	const k = (D / 2 - dot(r, 8)) / dot(d, 8), x = dot(r, 0) + dot(d, 0) * k - HINGE, y = dot(r, 4) + dot(d, 4) * k;
	if (Math.abs(y) > H / 2 || x > PAGE.w + 0.05 || x < -PAGE.w - 0.05) return { type: 'out' };
	const s = Math.round(B.pos);
	const hit = B.book.spots[s]?.find((q) => Math.abs(x - q.x) < q.w / 2 && Math.abs(y - q.y) < q.h / 2);
	if (hit && B.marks[hit.i].a > 0.2) return { type: 'photo', i: hit.i };
	if (s === B.max && (x > 0 || !B.book.spots[s]?.length)) return { type: 'next' };
	return { type: x > 0 || view.tall ? 'right' : 'left' };
};

// Enlarged photo -----------------------------------------------------------------------------------------------------------
const sharpen = async (slot, i, token) => {
	const [path, asp] = P[B.k].all[i], long = small ? 1800 : 2600;
	const w = Math.round(long * Math.min(1, asp)), h = Math.round(long * Math.min(1, 1 / asp));
	const blob = await (await fetch(cdn(path, `${w}x${h}`))).blob();
	const bmp = await createImageBitmap(blob);
	if (token !== Z.token) return;
	engine.setSharp(slot, bmp);
	gsap.to(Z, { [slot ? 'sb' : 'sa']: 1, duration: 0.4 });
};
const turned = (asp) => (view.tall && asp > 1.1 ? 1 : 0);
const zoomIn = (i) => {
	if (Z.on || S.busy) return;
	const asp = P[B.k].all[i][1];
	Object.assign(Z, { on: true, a: i, b: i, sa: 0, sb: 0, mix: 0, z: 1, x: 0, y: 0, p: 0, asp, turn: turned(asp), token: Z.token + 1 });
	pop.close();
	document.body.classList.add('lens');
	$('#lens').inert = false;
	gsap.to(Z, { p: 1, duration: 0.95, ease: 'power3.inOut' });
	sharpen(0, i, Z.token);
};
const zoomOut = () => {
	if (!Z.on || Z.leaving) return;
	Z.leaving = true;
	document.body.classList.remove('lens');
	$('#lens').inert = true;
	gsap.killTweensOf(Z);
	if (Z.mix) { Z.a = Z.b; Z.mix = 0; Z.sa = Z.sb; engine.swapSharp(); Z.asp = P[B.k].all[Z.a][1]; Z.turn = turned(Z.asp); }
	gsap.to(Z, { p: 0, z: 1, x: 0, y: 0, duration: 0.8, ease: 'power3.inOut', onComplete: () => { Z.on = Z.leaving = false; Z.token++; engine.setSharp(0, null); } });
};
const zoomTo = (d) => {
	if (!Z.on || Z.leaving || Z.mix) return;
	const list = $$('#thumbs button').map((b) => +b.dataset.i), i = list[mod(list.indexOf(Z.a) + d, list.length)], asp = P[B.k].all[i][1];
	Object.assign(Z, { b: i, sb: 0, token: Z.token + 1 });
	sharpen(1, i, Z.token);
	// The pages follow, behind :
	B.pos = B.book.where[i]; aim(B, B.pos);
	gsap.to(Z, { asp, turn: turned(asp), z: 1, x: 0, y: 0, duration: 1, ease: 'power3.inOut' });
	gsap.to(Z, { mix: 1, duration: 1.1, ease: 'power2.inOut', onComplete: () => { const s = Z.sb; gsap.killTweensOf(Z, 'sb'); Object.assign(Z, { a: i, mix: 0, sa: s, sb: 0 }); engine.swapSharp(); if (s < 1) { if (s > 0) gsap.to(Z, { sa: 1, duration: 0.3 }); else { Z.token++; sharpen(0, i, Z.token); } } } });
};
const deeper = () => { const near = Z.z < 1.5; if (near) panTo(); gsap.to(Z, { z: near ? 2.3 : 1, duration: 0.9, ease: 'power3.inOut' }); };
const pan = { x: 0, y: 0 };
const panTo = () => { if (!touch) { pan.x = -mouse.nx; pan.y = mouse.ny; } };
const drawZoom = (f) => {
	if (!Z.on) { U[99] = 0; return; }
	// Where the photo lies on its page :
	const spot = B.book.spots[B.book.where[Z.a]].find((q) => q.i === Z.a), m = tapes[B.k].m;
	const at = [HINGE + spot.x, spot.y, D / 2 + 0.03], c0 = [0, 1, 2].map((j) => m[12 + j] + m[j] * at[0] + m[4 + j] * at[1] + m[8 + j] * at[2]);
	// And its place on the screen :
	const depth = view.dist * 0.5, unit = (2 * TAN * depth) / innerHeight, q = Z.turn;
	const size = (n) => { const w = n ? innerHeight : innerWidth, h = n ? innerWidth : innerHeight, l = Math.min(w, h * Z.asp); return [l, l / Z.asp]; };
	const s0 = size(0), s1 = size(1), pw = lerp(s0[0], s1[0], q) * Z.z, ph = lerp(s0[1], s1[1], q) * Z.z;
	const rw = lerp(pw, ph, q), rh = lerp(ph, pw, q);
	if (!touch) panTo();
	Z.x += (pan.x * Math.max(0, (rw - innerWidth) / 2) - Z.x) * f(6); Z.y += (pan.y * Math.max(0, (rh - innerHeight) / 2) - Z.y) * f(6);
	const o = [U[16], U[17], U[18]], F = [U[20], U[21], U[22]], k = 1 / (TAN * (view.w / view.h)), X = [U[24] * k, U[25] * k, U[26] * k], Y = [U[28] / TAN, U[29] / TAN, U[30] / TAN];
	const e = Z.p, arc = e * Math.PI * 0.5 * q, cs = Math.cos(arc), sn = Math.sin(arc);
	const w = lerp(spot.w / 2, (pw / 2) * unit, e), h = lerp(spot.h / 2, (ph / 2) * unit, e);
	const ax = [0, 1, 2].map((j) => lerp(m[j], X[j], e)), ay = [0, 1, 2].map((j) => lerp(m[4 + j], Y[j], e));
	const zx = ax.map((v, j) => (v * cs + ay[j] * sn) * w), zy = ay.map((v, j) => (v * cs - ax[j] * sn) * h);
	const c1 = o.map((v, j) => v + F[j] * depth + X[j] * Z.x * unit + Y[j] * Z.y * unit);
	U.set([...c0.map((v, j) => lerp(v, c1[j], e)), ease(clamp(e * 1.3)) * 0.97], 96);
	U.set([...zx, Z.mix, ...zy, 0], 100);
	const A = B.marks[Z.a], C = B.marks[Z.b], all = P[B.k].all;
	U.set([A.w, A.h, Z.a, Z.sa, C.w, C.h, Z.b, Z.sb, all[Z.a][1], all[Z.b][1], 0, 0], 108);
};

// Texts ----------------------------------------------------------------------------------------------------------------
const pen = document.createElement('canvas').getContext('2d');
const esc = (c) => (c === '&' ? '&amp;' : c);
const letters = (lines) => lines.map((l) => `<span class="line">${l.map(({ w, em }) => `<span class="word${em ? ' em' : ''}">${[...w].map((c) => `<span class="m"><i>${esc(c)}</i></span>`).join('')}</span>`).join(' ')}</span>`).join('');
const plain = (s) => s.replace(/<[^>]+>/g, '');

let shownTitle = '';
const setTitle = (html, big) => {
	const el = $('#title'), key = html + big + innerWidth + innerHeight;
	if (key === shownTitle) return;
	shownTitle = key;
	const old = $$('i', el);
	gsap.killTweensOf(old);
	const write = () => {
		if (!html) { el.innerHTML = ''; return; }
		const pad = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--gutter'));
		const f = big ? fit(pen, html, innerWidth - pad * 2, innerHeight * (view.tall ? 0.21 : 0.212))
			: view.tall ? fit(pen, html, innerWidth - pad * 2, 60, { max: 34, lines: 1 }) : fit(pen, html, Math.max(90, (innerWidth - view.deskW) / 2 - pad * 1.6), 260, { max: 46 });
		el.style.fontSize = `${f.s}px`;
		el.setAttribute('aria-label', plain(html));
		el.innerHTML = letters(f.lines);
		gsap.fromTo($$('i', el), { yPercent: 112, rotate: 6 }, { yPercent: 0, rotate: 0, duration: 0.85, ease: 'expo.out', stagger: { amount: 0.22 } });
	};
	if (old.length) gsap.to(old, { yPercent: -135, duration: 0.26, ease: 'power2.in', stagger: { amount: 0.08 }, onComplete: write });
	else write();
};

const pal = new Float32Array(24).fill(0.2);
let palTo = Array.from({ length: 6 }, () => [0.3, 0.27, 0.24]);
const texts = () => {
	if (S.mode === 'load') return;
	const k = S.mode === 'book' ? B.k : mod(Math.round(S.pos), N);
	setTitle(S.mode === 'wall' ? '' : P[k].title, S.mode !== 'book');
	light(k);
	const brand = S.mode === 'book' ? t().back : 'Téo <em>Gravel</em>', el = $('#brand');
	if (el.dataset.t !== brand) {
		el.dataset.t = brand;
		const put = () => { el.innerHTML = `<span class="m"><i>${brand}</i></span>`; gsap.from($('i', el), { yPercent: 115, duration: 0.6, ease: 'expo.out' }); };
		if ($('i', el)) gsap.to($('i', el), { yPercent: -125, duration: 0.25, ease: 'power2.in', onComplete: put }); else put();
	}
	$('#view').setAttribute('aria-label', t().toList);
};
/** The room takes the colours of the photo. Dark photos are lifted, so that there is always some light. */
const light = (k) => {
	const c = tapes[k].pal;
	if (!c) return;
	const top = Math.max(...c.map((v) => v[0] * 0.3 + v[1] * 0.59 + v[2] * 0.11)), g = clamp(0.5 / Math.max(top, 0.04), 0.8, 2.6);
	palTo = c.map((v) => v.map((x, i) => clamp(lerp(x * g, [0.5, 0.45, 0.39][i], S.mode === 'wall' ? 0.75 : 0.16), 0, 0.95)));
};

const buildTexts = () => {
	document.documentElement.lang = S.lang;
	const f = t();
	$('#filters').innerHTML = Object.keys(f.cats).map((c, i) => `<li style="--i:${i}"><button data-c="${c}" data-snap aria-pressed="${c === S.filter}">${esc(f.cats[c]).replace(' & ', ' &amp; ')}<sup>${c === 'all' ? N : P.filter((p) => p.cat === c).length}</sup></button></li>`).join('');
	$('#index').innerHTML = P.map((p, k) => `<button data-k="${k}">${plain(p.title)}, ${f.cats[p.cat]}, ${p.date[S.lang]}</button>`).join('');
	$$('.langs button').forEach((b) => b.toggleAttribute('aria-current', b.dataset.l === S.lang));
	for (const [id, l] of [['prev', f.prevPage], ['next', f.nextPage], ['before', f.prevPhoto], ['after', f.nextPhoto], ['shut', f.close]]) $(`#${id}`).setAttribute('aria-label', l);
	texts();
	measureWall();
};

// Frame ----------------------------------------------------------------------------------------------------------------
let engine;
const U = new Float32Array(FLOATS), F = new Float32Array(12), data = new Float32Array(BOXES * 28), g = new Float64Array(7);
const brush = { x: 0.5, y: 0.5, on: 0 };
let last = 0, lastK = -1;

const basis = (ex, ey) => {
	const f = [-ex, view.cy - ey, -view.dist], l = Math.hypot(...f), [fx, fy, fz] = f.map((v) => v / l), sl = Math.hypot(fx, fz), sx = -fz / sl, sz = fx / sl;
	return { f: [fx, fy, fz], r: [sx, 0, sz], u: [-sz * fy, sz * fx - sx * fz, sx * fy] };
};
const setCamera = () => {
	const ex = mouse.sx * 0.12, ey = view.cy + 0.42 - mouse.sy * 0.07, ez = view.dist, { f, r, u } = basis(ex, ey);
	const p = 1 / TAN, n = 1, far = 30, a = far / (n - far), b = (n * far) / (n - far), asp = view.w / view.h, dot = (v) => -(v[0] * ex + v[1] * ey + v[2] * ez);
	const vw = [r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, dot(r), dot(u), -dot(f), 1];
	for (let c = 0; c < 4; c++) { U[c * 4] = (vw[c * 4] * p) / asp; U[c * 4 + 1] = vw[c * 4 + 1] * p; U[c * 4 + 2] = vw[c * 4 + 2] * a + (c === 3 ? b : 0); U[c * 4 + 3] = -vw[c * 4 + 2]; }
	U[16] = ex; U[17] = ey; U[18] = ez;
	U.set(f, 20); U.set(r.map((v) => v * asp * TAN), 24); U.set(u.map((v) => v * TAN), 28);
	view.ray = (nx, ny) => [[ex, ey, ez], f.map((v, i) => v + r[i] * nx * asp * TAN - u[i] * ny * TAN)];
};
const screenX = (x, y, z) => ((U[0] * x + U[4] * y + U[8] * z + U[12]) / (U[3] * x + U[7] * y + U[11] * z + U[15]) / 2 + 0.5) * innerWidth;

const pick = () => {
	if (!mouse.on || S.busy || (S.mode !== 'shelf' && S.mode !== 'wall')) return -1;
	const [o, d] = view.ray(mouse.nx, mouse.ny);
	let best = 1e9, k = -1;
	for (const q of tapes) {
		const m = q.m, s2 = q.x[6] * q.x[6], r = [o[0] - m[12], o[1] - m[13], o[2] - m[14]];
		let a = -1e9, b = 1e9;
		for (let i = 0; i < 3; i++) {
			const ax = [m[i * 4], m[i * 4 + 1], m[i * 4 + 2]], h = [W, H, D][i] / 2;
			const p0 = (r[0] * ax[0] + r[1] * ax[1] + r[2] * ax[2]) / s2, dd = (d[0] * ax[0] + d[1] * ax[1] + d[2] * ax[2]) / s2;
			const t1 = (-h - p0) / dd, t2 = (h - p0) / dd;
			a = Math.max(a, Math.min(t1, t2)); b = Math.min(b, Math.max(t1, t2));
		}
		if (a < b && a > 0 && a < best) { best = a; k = q.k; }
	}
	return k;
};

/** A small push is enough to reach the next step. */
const settle = (a, f, rate, dt, lo = -1e9, hi = 1e9) => {
	if (!drag.on && performance.now() - wheelAt > 110) {
		if (a.snap === null) { const d = a.to - a.base; a.snap = a.base = clamp(Math.abs(d) < 0.1 ? a.base : d > 0 ? Math.ceil(a.to - 0.1) : Math.floor(a.to + 0.1), lo, hi); }
		a.to += (a.snap - a.to) * f(9);
	}
	const was = a.pos;
	a.pos += (a.to - a.pos) * f(rate);
	a.vel += ((a.pos - was) / dt - a.vel) * f(10);
};

// The arrival : the cases cross the room from the right, one after the other, and turn their spine as they take their place
const FLY = 1750, STEP = 52;
const arrive = (o, now, time) => {
	const u = clamp((now - o.intro) / FLY), sd = Math.sign(wrap(o.k - S.pos)) || 1;
	goal(o, g, time);
	const e = 1 - (1 - u) ** 3.1, r = ease(clamp((u - 0.22) / 0.7)), l = 1 - u;
	o.x.set([lerp(view.hw + 1.6, g[0], e), g[1] + Math.sin(u * Math.PI) * 0.1, g[2] + (1 - e) * 0.9 + Math.sin(e * Math.PI) * 0.75, 0, lerp(-sd * 0.45, g[4], r), -0.16 * l * l * Math.min(1, u * 6) + g[5], 1]);
	o.v.fill(0);
	if (u >= 1) o.intro = 0;
};

const tick = (time) => {
	const now = performance.now(), dt = Math.min((now - last) / 1000, 1 / 24) || 0.016;
	last = now;
	const f = (r) => 1 - Math.exp(-dt * r);
	mouse.sx += (mouse.nx - mouse.sx) * f(5); mouse.sy += (mouse.ny - mouse.sy) * f(5);

	if (S.mode === 'shelf') settle(S, f, 8, dt); else { S.pos += (S.to - S.pos) * f(8); S.vel += (0 - S.vel) * f(6); }
	if (S.mode === 'book') settle(B, f, 5.2, dt, 0, B.max);
	S.wallY += (S.wallTo - S.wallY) * f(9);
	const k = mod(Math.round(S.pos), N);
	if (k !== lastK && S.mode === 'shelf' && !S.intro) { lastK = k; texts(); }

	if (view.iw !== innerWidth || view.ih !== innerHeight) resize();
	setCamera();
	S.hover = pick();
	B.hover = pickPage();

	for (const o of tapes) {
		o.hov += ((o.k === S.hover ? 1 : 0) - o.hov) * f(11);
		o.light += ((S.mode === 'wall' && S.hover >= 0 && S.hover !== o.k ? 0.5 : 1) - o.light) * f(7);
		if (S.mode === 'load') o.x[0] = 99;
		else if (o.intro) arrive(o, now, time);
		else {
			if (now >= o.hold) { goal(o, g, time); o.goal = [...g]; }
			const to = o.goal;
			if (!to) continue;
			const scrolling = S.mode === 'shelf' && now > o.hold + 900, K = scrolling ? 420 : 95, C = scrolling ? 38 : 17.5;
			for (let i = 0; i < 2; i++) for (let j = 0; j < 7; j++) { o.v[j] += ((to[j] - o.x[j]) * K - o.v[j] * C) * (dt / 2); o.x[j] += o.v[j] * (dt / 2); }
			// They land on the shelf, they do not go through it :
			if (S.mode === 'shelf' && o.x[1] < H / 2 && to[1] >= H / 2 && o.v[1] < 0) { o.x[1] = H / 2; o.v[1] *= -0.2; }
		}
		matrix(o.m, o.x);
		const i = o.k * 28;
		data.set(o.m, i);
		data.set([W / 2, H / 2, D / 2, 0.016, o.k, 0, o.light, o.hov, o.x[1] > 0.2 || S.mode === 'wall' ? 1 : 0, o.x[4], 0, 0], i + 16);
	}
	if (S.intro) {
		// The first case takes the name away :
		const x = screenX(tapes[S.intro.first].x[0], H / 2, 1.2);
		$('#loader').style.clipPath = `inset(0 ${clamp(innerWidth - x, 0, innerWidth)}px 0 0)`;
	}

	U[19] = time;
	U.set([view.w, view.h, view.dpr, dt, view.hw, view.V, view.cy, S.vel * 0.55, mouse.sx, -mouse.sy], 32);
	U[42] += ((S.mode === 'wall' ? 0 : S.mode === 'book' ? 0.5 : 1) - U[42]) * f(4);
	U[43] += ((S.mode === 'wall' ? 1 : 0) - U[43]) * f(4);
	U[46] = B.lid;
	U[47] += ((S.mode === 'book' ? 0 : 1) - U[47]) * f(5);
	for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) pal[i * 4 + j] += (palTo[i][j] - pal[i * 4 + j]) * f(2.6);
	U.set(pal, 48);

	for (let i = N; i < BOXES; i++) data.fill(0, i * 28, i * 28 + 16);
	const opened = S.mode === 'book' && B.book && B.album;
	if (opened) drawBook(dt, time);
	if (opened) marks();
	drawZoom(f);

	// The cursor stirs the fluid :
	const ux = mouse.x / innerWidth, uy = mouse.y / innerHeight, asp = innerWidth / innerHeight;
	if (!mouse.seen) { brush.x = ux; brush.y = uy; mouse.seen = mouse.moved; }
	let vx = ((ux - brush.x) * asp) / dt, vy = (uy - brush.y) / dt;
	const sp = Math.hypot(vx, vy), m = Math.min(1, 3 / Math.max(sp, 0.001));
	F.set([0, 0, dt, asp, ux, uy, vx * m, vy * m, sp > 0.01 ? 1 : 0, 0.075]);
	brush.x = ux; brush.y = uy;
	engine.frame(U, F, data, pages, opened ? Math.min(LEAVES, B.max) : 0, { mirror: U[42] > 0.02, zoom: Z.on });
	cursor(dt);
};

/** The photos that are seen, in the strip. */
const marks = () => {
	const s = Math.round(B.pos);
	if (s === B.mark) return;
	B.mark = s;
	const on = (B.book.spots[s] ?? []).map((q) => q.i);
	let first;
	$$('#thumbs button').forEach((b) => { const c = on.includes(+b.dataset.i); if (c) first ??= b; b.toggleAttribute('aria-current', c); });
	if (first) $('#thumbs').scrollTo({ left: first.offsetLeft - $('#thumbs').offsetLeft - $('#thumbs').clientWidth / 2 + first.offsetWidth, behavior: 'smooth' });
	$('#prev').disabled = s <= 0; $('#next').disabled = s >= B.max;
};

// Cursor : a dot, that becomes the outline of what it can press -------------------------------------------------------------
const cur = { x: mouse.x, y: mouse.y, w: 10, h: 10, r: 5, snap: null, label: '' };
const cursor = (dt) => {
	if (touch) return;
	const el = $('#cursor'), f = (r) => 1 - Math.exp(-dt * r), b = B.hover;
	let label = '';
	if (!cur.snap && mouse.on) {
		if (Z.on) label = Z.leaving ? '' : Z.z > 1.5 ? t().less : t().closer;
		else if (S.hover >= 0 && (S.mode === 'wall' || S.hover === mod(Math.round(S.pos), N))) label = t().open;
		else if (b) label = { photo: t().zoom, next: t().next, out: t().back }[b.type] ?? '';
	}
	if (label !== cur.label) { cur.label = label; el.classList.toggle('label', !!label); if (label) $('span', el).textContent = label; }
	if (cur.snap && !cur.snap.isConnected) cur.snap = null;
	const r = cur.snap?.getBoundingClientRect();
	const to = r ? { x: r.x + r.width / 2 + (mouse.x - r.x - r.width / 2) * 0.08, y: r.y + r.height / 2 + (mouse.y - r.y - r.height / 2) * 0.12, w: r.width + 10, h: r.height + 4, r: 3 } : label ? { x: mouse.x, y: mouse.y, w: $('span', el).offsetWidth + 24, h: 34, r: 2 } : { x: mouse.x, y: mouse.y, w: 10, h: 10, r: 5 };
	cur.x += (to.x - cur.x) * f(r ? 18 : 32); cur.y += (to.y - cur.y) * f(r ? 18 : 32);
	for (const k of ['w', 'h', 'r']) cur[k] += (to[k] - cur[k]) * f(16);
	el.style.transform = `translate3d(${cur.x}px,${cur.y}px,0)`;
	const s = $('b', el).style;
	s.width = `${cur.w}px`; s.height = `${cur.h}px`; s.borderRadius = `${cur.r}px`;
	el.classList.toggle('snap', !!r);
};
/** Buttons are slightly attracted by the cursor. */
const magnet = (el) => {
	if (touch) return;
	const x = gsap.quickTo(el, 'x', { duration: 0.5, ease: 'power3' }), y = gsap.quickTo(el, 'y', { duration: 0.5, ease: 'power3' });
	el.addEventListener('pointermove', (e) => { const r = el.getBoundingClientRect(); x((e.clientX - r.x - r.width / 2) * 0.16); y((e.clientY - r.y - r.height / 2) * 0.2); });
	el.addEventListener('pointerleave', () => { x(0); y(0); });
};

// Input ----------------------------------------------------------------------------------------------------------------
const drag = { on: false, moved: 0, x: 0, y: 0, v: 0, sum: 0 };
let wheelAt = 0, zoomAt = 0;
const scrollBy = (px) => {
	if (Z.on) { if (Math.abs(px) > 12 && performance.now() - zoomAt > 700) { zoomAt = performance.now(); zoomTo(Math.sign(px)); } return; }
	if (S.busy) return;
	if (S.mode === 'shelf') push(S, clamp(px, -160, 160) * 0.0042);
	else if (S.mode === 'wall') S.wallTo = clamp(S.wallTo + (px * view.V) / innerHeight, 0, S.wallMax);
	else if (S.mode === 'book') { push(B, clamp(px, -160, 160) * 0.0036); B.to = clamp(B.to, 0, B.max); }
};
const go = (k) => { const r = Math.round(S.to); aim(S, r + wrap(k - r)); };
const point = (e) => { mouse.x = e.clientX; mouse.y = e.clientY; mouse.nx = (e.clientX / innerWidth) * 2 - 1; mouse.ny = (e.clientY / innerHeight) * 2 - 1; };

const bind = () => {
	addEventListener('wheel', (e) => {
		if (e.target.closest?.('.drawer, #thumbs')) return;
		e.preventDefault();
		wheelAt = performance.now();
		const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
		scrollBy(d * (e.deltaMode ? 32 : 1));
	}, { passive: false });
	addEventListener('pointermove', (e) => {
		point(e);
		mouse.moved = true;
		mouse.on = e.target.id === 'touch';
		document.body.classList.add('moved');
		cur.snap = e.target.closest?.('[data-snap]') ?? null;
		$('#cursor').classList.toggle('dark', !!e.target.closest?.('.drawer, .menu .cta, .forms .cta, .menu .plus, .forms .plus'));
		if (!drag.on) return;
		const dx = e.clientX - drag.x, dy = e.clientY - drag.y, d = S.mode === 'wall' ? -dy : -dx;
		drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.hypot(dx, dy); drag.sum += dx;
		drag.v = lerp(drag.v, d, 0.5);
		if (Z.on) { if (touch && Z.z > 1.5) { pan.x = clamp(pan.x + (dx / innerWidth) * 1.6, -1, 1); pan.y = clamp(pan.y - (dy / innerHeight) * 1.6, -1, 1); } return; }
		if (S.mode === 'shelf') push(S, (d / innerWidth) * (view.tall ? 2.4 : 4.8));
		else if (S.mode === 'book') { if (!S.busy) { push(B, d / (view.tall ? innerWidth * 0.75 : view.deskW * 0.6)); B.to = clamp(B.to, 0, B.max); } } else scrollBy(d);
	});
	document.addEventListener('pointerleave', () => { mouse.on = false; document.body.classList.remove('moved'); });
	const pad = $('#touch');
	pad.addEventListener('pointerdown', (e) => {
		if (pop.state()) { pop.close(); return; }
		if (e.button) return;
		Object.assign(drag, { on: true, moved: 0, sum: 0, x: e.clientX, y: e.clientY, v: 0 });
		point(e);
		if (e.pointerType !== 'mouse') { brush.x = e.clientX / innerWidth; brush.y = e.clientY / innerHeight; }
		mouse.on = true;
		pad.setPointerCapture(e.pointerId);
		document.body.classList.add('drag');
	});
	const up = (e) => {
		if (!drag.on) return;
		drag.on = false;
		document.body.classList.remove('drag');
		if (Z.on) {
			if (e.type !== 'pointerup') return;
			if (drag.moved < 8) { if (overPhoto()) deeper(); else zoomOut(); } else if (Z.z < 1.5 && Math.abs(drag.sum) > 50) zoomTo(-Math.sign(drag.sum));
		} else if (drag.moved > 6) {
			if (S.mode === 'shelf') push(S, ((drag.v * 9) / innerWidth) * (view.tall ? 1.6 : 3));
			else if (S.mode === 'wall') scrollBy(drag.v * 9);
		} else if (e.type === 'pointerup') {
			const k = pick(), b = pickPage();
			if (S.mode === 'shelf' && k >= 0) { if (k === mod(Math.round(S.to), N)) open(k); else go(k); } else if (S.mode === 'wall' && k >= 0) open(k);
			else if (b) ({ photo: () => zoomIn(b.i), next: follow, out: () => close(), left: () => turn(-1), right: () => turn(1) })[b.type]();
		}
		if (e.pointerType !== 'mouse') mouse.on = false;
	};
	addEventListener('pointerup', up);
	addEventListener('pointercancel', up);
	addEventListener('keydown', (e) => {
		if (e.target.matches('input,textarea')) { if (e.key === 'Escape') pop.close(); return; }
		const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
		if (d) {
			e.preventDefault();
			if (Z.on) zoomTo(d); else if (S.mode === 'book') turn(d); else if (S.mode === 'shelf') aim(S, Math.round(S.to) + d); else scrollBy(d * 160);
		} else if (e.key === 'Escape') { if (Z.on) zoomOut(); else if (pop.state()) pop.close(); else if (S.mode === 'book') close(); else if (S.mode === 'wall') setMode('shelf'); }
		else if (e.key === 'Enter' && e.target === document.body && S.mode === 'shelf') open(mod(Math.round(S.to), N));
	});
	$('#index').addEventListener('click', (e) => { const k = e.target.dataset.k; if (k && S.mode !== 'book') { go(+k); open(+k); } });
	$('#brand').addEventListener('click', () => { pop.close(); if (S.mode === 'book') close(); else if (S.mode === 'wall') setMode('shelf'); else go(0); });
	$('#view').addEventListener('click', () => { if (S.busy) return; pop.close(); S.wallTo = S.wallY = 0; setMode(S.mode === 'wall' ? 'shelf' : 'wall'); measureWall(); });
	$('#filters').addEventListener('click', (e) => {
		const c = e.target.closest('button')?.dataset.c;
		if (!c || c === S.filter) return;
		S.filter = c;
		$$('#filters button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.c === c));
		S.wallTo = 0;
		measureWall();
		const now = performance.now();
		shown().forEach((o, i) => { o.hold = now + 90 + i * 22; });
	});
	$('#prev').addEventListener('click', () => turn(-1));
	$('#next').addEventListener('click', () => turn(1));
	$('#thumbs').addEventListener('click', (e) => {
		const b = e.target.closest('button');
		if (!b || S.busy) return;
		const s = B.book.where[+b.dataset.i];
		if (s === Math.round(B.to)) zoomIn(+b.dataset.i); else aim(B, s);
	});
	$('#before').addEventListener('click', () => zoomTo(-1));
	$('#after').addEventListener('click', () => zoomTo(1));
	$('#shut').addEventListener('click', zoomOut);
	$$('#brand, #prev, #next, #plus, #lens button').forEach(magnet);
	$$('.langs button').forEach((b) => b.addEventListener('click', () => setLang(b.dataset.l)));
	new ResizeObserver(() => { if (view.iw !== innerWidth || view.ih !== innerHeight) resize(); }).observe(document.documentElement);
};
const overPhoto = () => {
	const q = Z.turn > 0.5, a = q ? 1 / Z.asp : Z.asp, w = Math.min(innerWidth, innerHeight * a) * Z.z, h = w / a;
	return Math.abs(mouse.x - innerWidth / 2 - Z.x) < w / 2 && Math.abs(mouse.y - innerHeight / 2 + Z.y) < h / 2;
};

const resize = () => {
	const iw = innerWidth, ih = innerHeight, asp = iw / ih;
	const was = view.tall;
	Object.assign(view, { iw, ih, tall: asp < 0.9, rail: iw <= 700 ? 64 : 72, dpr: Math.min(devicePixelRatio || 1, small ? 2 : 1.75) });
	view.w = Math.round(iw * view.dpr); view.h = Math.round(ih * view.dpr);
	view.V = Math.max(3.72, (view.tall ? 2.22 : 3.9) / asp);
	view.hw = (view.V / 2) * asp;
	view.dist = view.V / 2 / TAN;
	// The case in front stands just above the edge of the shelf :
	const foot = 1 - (2 * (ih - view.rail - (view.tall ? 74 : 34))) / ih;
	let lo = -2, hi = 4;
	for (let i = 0; i < 30; i++) {
		view.cy = (lo + hi) / 2;
		const { f, u } = basis(0, view.cy + 0.42), v = [0, -(view.cy + 0.42), 1.23 - view.dist], dot = (a) => a[0] * v[0] + a[1] * v[1] + a[2] * v[2];
		if (dot(u) / dot(f) / TAN > foot) lo = view.cy; else hi = view.cy;
	}
	// Where an open case is held :
	const top = view.tall ? 70 : 26, bottom = view.rail + (iw <= 1000 ? 70 : 22), freeH = ih - top - bottom, freeW = view.tall ? iw - 22 : iw * 0.86;
	const d = Math.max((H * ih) / (2 * TAN * freeH), ((view.tall ? W : W * 2) * ih) / (2 * TAN * freeW));
	const { f, u } = basis(0, view.cy + 0.42), ny = ((top + freeH / 2) / ih) * 2 - 1;
	view.desk = [0, view.cy + 0.42 + (f[1] - u[1] * ny * TAN) * d, view.dist + (f[2] - u[2] * ny * TAN) * d - D / 2];
	view.deskW = ((W * 2) / (2 * TAN * d)) * ih;
	engine?.resize(view.w, view.h);
	shownTitle = '';
	if (S.mode !== 'load') { texts(); measureWall(); }
	if (engine && S.mode === 'book' && was !== view.tall) { Z.on = false; document.body.classList.remove('lens'); fill(B.k); aim(B, 1); }
};

let workers = [];
const art = () => { const h = small ? 900 : 1240; return { h, w: Math.round((h * W) / H) + Math.round((h * D) / H) }; };
const drawSleeves = (onEach) => {
	const c = Math.round(S.to), { h } = art();
	P.map((p, i) => i).sort((a, b) => Math.abs(wrap(a - c)) - Math.abs(wrap(b - c))).forEach((i, j) => workers[j % workers.length].postMessage({ k: i, p: { ...P[i], catName: t().cats[P[i].cat] }, lang: S.lang, H: h, W: Math.round((h * W) / H), D: Math.round((h * D) / H) }));
	for (const w of workers) w.onmessage = ({ data: { k, bitmap, pal: c6 } }) => { engine.setSleeve(k, bitmap); tapes[k].pal = c6; if (S.mode !== 'load' && k === mod(Math.round(S.pos), N)) light(k); onEach?.(k); };
};
const setLang = (l) => { if (l === S.lang) return; S.lang = l; buildTexts(); pop.build(); drawSleeves(); if (S.mode === 'book') fill(B.k); };

const pop = popins({ t, lang: () => S.lang, home: () => { if (S.mode === 'book') close(); else if (S.mode === 'wall') setMode('shelf'); go(0); } });

// Loader ---------------------------------------------------------------------------------------------------------------
const boot = async () => {
	const t0 = performance.now();
	resize();
	const made = createEngine($('#front'), $('#back'), { layers: N, ...art(), dust: small ? 1800 : 4200 }).catch((e) => (console.error(e), null));
	workers = Array.from({ length: small ? 2 : 4 }, () => new SleeveWorker());
	await Promise.all(['500 20px Roobert', '400 20px Roobert', 'italic 400 20px Romie'].map((f) => document.fonts.load(f)));

	// The name and a sentence, while the first sleeves are drawn :
	const hook = $('#hook'), name = $('#name'), n = +(localStorage.getItem('hook') ?? -1) + 1;
	localStorage.setItem('hook', n);
	hook.innerHTML = words(t().hooks[n % t().hooks.length]).map(({ w, em }) => `<span class="word${em ? ' em' : ''}"><span class="m"><i>${esc(w)}</i></span></span>`).join(' ');
	const f = fit(pen, 'Téo <em>Gravel</em>', innerWidth * 0.8, innerHeight * 0.3);
	name.style.fontSize = `${f.s}px`;
	name.innerHTML = letters(view.tall ? f.lines : [f.lines.flat()]);
	document.body.classList.add('in');
	gsap.from($$('#name i'), { yPercent: 115, rotate: 7, duration: 0.85, ease: 'expo.out', stagger: 0.024 });
	gsap.from($$('#hook i'), { yPercent: 115, duration: 0.7, ease: 'expo.out', stagger: 0.02, delay: 0.14 });
	const read = performance.now();

	engine = await made;
	buildTexts();
	pop.build();
	bind();
	if (!engine) return fallback();
	engine.resize(view.w, view.h);
	S.busy = true;
	gsap.ticker.add(tick);
	gsap.to('#back', { opacity: 1, duration: 0.9 });
	let near = 0;
	await Promise.race([new Promise((ok) => drawSleeves((k) => { if (Math.abs(wrap(k)) <= 4 && ++near === 9) ok(); })), wait(3500)]);
	await wait(1350 - (performance.now() - read));

	// They come from the right, the one that goes the furthest leaves first :
	const now = performance.now(), line = [...tapes].sort((a, b) => wrap(a.k) - wrap(b.k));
	line.forEach((o, i) => { o.intro = now + i * STEP; });
	S.intro = { first: line[0].k };
	S.mode = 'shelf';
	light(0);
	if (import.meta.env.DEV) console.info('[loader]', Math.round(now - t0), 'ms');
	await wait(FLY * 0.62 + (N / 2) * STEP);
	S.intro = null;
	$('#loader').remove();
	document.body.classList.remove('loading');
	document.body.dataset.mode = 'shelf';
	texts();
	await wait(500);
	S.busy = false;
};

const fallback = () => {
	document.body.classList.remove('loading');
	document.body.classList.add('flat');
	$('#nogpu').hidden = false;
	$('#nogpu p').textContent = t().nogpu;
	$('#nogpu ul').innerHTML = P.map((p) => `<li><a href="${t().site}${p.slug}"><img src="${covers[`../assets/${p.id}.webp`]}" alt="" loading="lazy"><span>${p.title}</span></a></li>`).join('');
};
boot();
if (import.meta.env.DEV) window.__s = { S, B, Z, view, tapes, open, close, setMode, turn, zoomIn, zoomOut, zoomTo, U };
