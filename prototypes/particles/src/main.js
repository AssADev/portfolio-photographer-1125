import gsap from 'gsap';
import Lenis from 'lenis';

import { createCursor } from './cursor.js';
import { createEngine, TEX } from './engine.js';
import { T } from './i18n.js';
import data from './projects.json';
import { AUX, sample } from './sample.js';

const { projects, about } = data;
const urls = import.meta.glob('../assets/*.webp', { eager: true, query: '?url', import: 'default' });
const file = (f) => urls[`../assets/${f}.webp`];

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const mod = (v, n) => ((v % n) + n) % n;
const wait = (s) => new Promise((r) => setTimeout(r, s * 1000));
const store = (s, k, v) => {
	try {
		return v === undefined ? s.getItem(k) : s.setItem(k, v);
	} catch {
		return null;
	}
};

const body = document.body;
const root = document.documentElement;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const touch = matchMedia('(pointer:coarse)').matches;
const narrow = matchMedia('(max-width:800px),(max-aspect-ratio:11/10)');
const small = () => narrow.matches;
const light = touch || innerWidth < 800; // phones
const N = projects.length;
const [NAME, LINE, FREE] = [N, N + 1, N + 2];
const EXTRA = light ? 6 : 13;

let lang = 'fr';
const t = () => T[lang];
let engine = null;
let drawn = 0;

/** Everything that moves. `p` is the endless position in the gallery, `jump` takes over for direct changes. */
const S = { p: 0, v: 0, to: 0, jump: null, show: 0, focus: 0, menuT: 0, x: 0, y: 0, z: 1, view: 'gallery', opened: false, from: 'gallery', ready: false, menu: null };
const shock = { x: 0, y: 0, age: 9, power: 0 };
const mouse = { x: innerWidth * 0.5, y: innerHeight * 0.5, vx: 0, vy: 0, px: 0, py: 0, on: false, el: null, active: 0 };
const cursor = createCursor($('#swarm'), $('#label'));

/** The project on stage, whatever is moving. */
const current = () => S.jump?.proj ?? mod(Math.round(S.p), N);

/* ------------------------------------------------------------------ pictures and their layers */

const info = []; // per layer : { asp, span, pal, ext }
const shown = new Array(N).fill(0); // which photo of each project
const slots = new Map(); // photo -> layer, for everything that is not a cover
const used = new Map();
const pending = new Map();

const workers = Array.from({ length: light ? 1 : 3 }, () => new Worker(new URL('./layer.worker.js', import.meta.url), { type: 'module' }));
const calls = new Map();
let call = 0;
for (const w of workers) {
	w.onmessage = ({ data: d }) => {
		calls.get(d.id)(d);
		calls.delete(d.id);
	};
}
const prepare = (f) => new Promise((done) => {
	const id = call++;
	calls.set(id, done);
	const abs = (u) => new URL(u, location.href).href;
	workers[id % workers.length].postMessage({ id, photo: abs(file(f)), maps: abs(file(`${f}-d`)), count: engine.count, size: TEX });
});

const layerOf = (p) => (shown[p] ? slots.get(projects[p].imgs[shown[p]].f) ?? p : p);
const put = (l, img, d) => {
	engine.setLayer(l, d);
	d.bitmap.close();
	info[l] = { asp: img.asp, span: d.span, pal: img.pal };
	frameLayer(l);
};
const loadCover = async (p) => put(p, projects[p].imgs[0], await prepare(projects[p].imgs[0].f));
/** Brings a photo in memory and returns its layer. The least recently seen one makes room. */
const loadExtra = (img) => {
	used.set(img.f, performance.now());
	if (slots.has(img.f)) return Promise.resolve(slots.get(img.f));
	if (!pending.has(img.f)) {
		pending.set(img.f, prepare(img.f).then((d) => {
			const taken = new Set(slots.values());
			let l = Array.from({ length: EXTRA }, (_, i) => FREE + i).find((i) => !taken.has(i));
			if (l === undefined) {
				const busy = [S.jump?.a, S.jump?.b, layerOf(mod(Math.floor(S.p), N)), layerOf(mod(Math.ceil(S.p), N))];
				const [old] = [...slots].filter(([f, s]) => f !== about.f && !busy.includes(s)).sort((a, b) => used.get(a[0]) - used.get(b[0]))[0];
				l = slots.get(old);
				slots.delete(old);
			}
			slots.set(img.f, l);
			put(l, img, d);
			pending.delete(img.f);
			return l;
		}));
	}
	return pending.get(img.f);
};

/** Size and place of a picture on the page, baked in its layer : changing picture also changes frame, in one movement. */
const frameLayer = (l) => {
	const o = info[l];
	if (!o) return;
	const visW = (2.5 * innerWidth) / innerHeight;
	if (o.type) {
		engine.setFrame(l, { w: o.w, h: o.h, cx: 0.5, cy: 0.5, scale: 1, kind: 1 });
		return;
	}
	const [x0, x1, y0, y1] = o.span;
	const w = o.asp;
	const bleeds = y1 > 0.88; // cut by the bottom of the photo : let the page hide it
	let s, X, Y;
	if (small()) {
		s = Math.min(1.62 / (y1 - y0), (visW * 1.02) / ((x1 - x0) * w));
		X = visW * 0.06;
		Y = bleeds ? -0.36 + ((y1 - y0) * s) / 2 : 0.42;
	} else {
		s = Math.min((bleeds ? 2.66 : 2.34) / (y1 - y0), (visW * 0.62) / ((x1 - x0) * w), 4.4);
		const W1 = ((x1 - x0) * w * s) / visW;
		const H1 = (y1 - y0) * s;
		X = (clamp(0.45, 0.08 + W1 / 2, Math.max(0.08 + W1 / 2, 0.69 - W1 / 2)) - 0.5) * visW;
		Y = bleeds && H1 > 1.9 ? -1.34 + H1 / 2 : 0.04;
	}
	const half = ((x1 - x0) * w * s) / 2;
	o.ext = [X - half, X + half, Y, (y1 - y0) * s];
	engine.setFrame(l, { w, h: 1, cx: (x0 + x1) / 2 - X / (w * s), cy: (y0 + y1) / 2 + Y / s, scale: s });
};

const ruler = new OffscreenCanvas(8, 8).getContext('2d');
/** Width of the longest line, for a font size of 1. */
const widest = (ls, spacing) => {
	ruler.font = '400 100px Romie';
	return Math.max(...ls.map((l) => ruler.measureText(l).width / 100 + l.length * spacing));
};

/** Type as a picture : same letters, same place, made of ink grains. `rows` : [text, baseline in px from the centre]. */
const setType = (l, rows, size, spacing) => {
	const pw = innerWidth;
	const ph = Math.ceil(Math.max(...rows.map((r) => Math.abs(r[1]))) * 2 + size * 1.6);
	const k = Math.min(2, 2600 / pw);
	const c = new OffscreenCanvas(Math.round(pw * k), Math.round(ph * k));
	const g = c.getContext('2d', { willReadFrequently: true });
	g.scale(k, k);
	g.font = `400 ${size}px Romie`;
	g.letterSpacing = `${spacing * size}px`;
	for (const [txt, y] of rows) g.fillText(txt, (pw - g.measureText(txt).width) / 2, ph / 2 + y);
	const px = g.getImageData(0, 0, c.width, c.height).data;
	const density = Float32Array.from({ length: c.width * c.height }, (_, i) => px[i * 4 + 3] / 255);
	const { uv, mean } = sample(density, c.width, c.height, engine.count, Math.min(c.width, 2000), Math.min(c.height, 900));
	const maps = new Uint8Array(AUX * AUX * 4).fill(255);
	for (let i = 0; i < maps.length; i += 4) maps[i] = 128;
	engine.setLayer(l, { maps, uv, mean });
	info[l] = { type: true, w: (pw * 2.5) / innerHeight, h: (ph * 2.5) / innerHeight, pal: projects[0].imgs[0].pal };
	frameLayer(l);
};

/* ------------------------------------------------------------------ changes of picture */

/** Flows to a layer, whatever is on stage. With `proj` the gallery ends on that project, else the picture is held. */
const flowTo = (layer, { proj = null, duration = 1.7, ease = 'sine.inOut' } = {}) => {
	const now = S.jump;
	const was = current();
	const stay = now ? (now.t > 0.5 ? now.b : now.a) : layerOf(mod(Math.round(S.p), N));
	if (now) gsap.killTweensOf(now);
	let j;
	if (now?.b === layer) j = { a: now.a, b: layer, t: now.t };
	else if (now?.a === layer && now.t < 1) j = { a: now.b, b: layer, t: 1 - now.t };
	else j = { a: stay, b: layer, t: stay === layer ? 1 : 0 };
	j.proj = proj ?? was;
	j.hold = proj === null;
	S.jump = j;
	return gsap.to(j, {
		t: 1, ease, duration: reduced ? 0.01 : Math.max(0.05, duration * (1 - j.t * 0.9)),
		onComplete: () => S.jump === j && !j.hold && land(j.proj)
	});
};
const land = (i) => {
	gsap.killTweensOf(S.jump);
	S.jump = null;
	S.p = S.to = i;
	S.v = 0;
};
const toProject = (i, duration) => {
	if (!S.jump && mod(Math.round(S.to), N) === i) return;
	flowTo(layerOf(i), { proj: i, duration });
};
const step = (d) => {
	if (S.opened || S.view !== 'gallery' || S.menu || !S.ready) return;
	if (S.jump) {
		if (S.jump.t < 0.45) return;
		land(S.jump.proj);
	}
	S.to = Math.round(S.to) + d;
	if (Math.abs(S.to - S.p) > 3) S.to = Math.round(S.p) + 3 * d;
};

/** Another photo of the same project. */
const toShot = async (n) => {
	const p = current();
	const { imgs } = projects[p];
	const k = mod(n, imgs.length);
	if (k === shown[p] || S.menu || (S.jump && S.jump.t < 0.35)) return;
	markShot(k);
	const l = k ? await loadExtra(imgs[k]) : p;
	if (current() !== p) return;
	if (!S.jump) {
		const from = layerOf(p);
		S.jump = { a: from, b: from, t: 1, proj: p };
	}
	shown[p] = k;
	flowTo(l, { proj: p, duration: 1.5 });
	if (S.opened) {
		gsap.to(photo, { opacity: 0, duration: 0.25, overwrite: true });
		gsap.to(rect, { ...openRect(), duration: 1.2, ease: 'power2.inOut' });
		showPhoto(1.4);
	}
};
const markShot = (k) => $$('#shots button').forEach((b, i) => b.toggleAttribute('aria-current', i === k));

/* ------------------------------------------------------------------ title and infos */

/** One or two lines, as even as possible. */
const lines = (text) => {
	const ws = text.split(' ');
	let best = [text];
	let min = Infinity;
	for (let i = 1; i < ws.length; i++) {
		const l = [ws.slice(0, i).join(' '), ws.slice(i).join(' ')];
		const m = Math.max(l[0].length, l[1].length);
		if (m < min) [min, best] = [m, l];
	}
	return best;
};

const titleEl = $('#title');
let titleIdx = -1;
let warm = 0;
const setTitle = (i, dir = 1, quick = false) => {
	if (i === titleIdx) return;
	titleIdx = i;
	const p = projects[i];
	const ls = lines(p.title);
	const avail = small() ? innerWidth - 36 : innerWidth * 0.345;
	const el = document.createElement('span');
	el.className = 't';
	el.style.fontSize = `${Math.min(innerWidth * (small() ? 0.2 : 0.098), innerHeight * (small() ? 0.1 : 0.2), avail / widest(ls, -0.035))}px`;
	el.innerHTML = ls.map((l) => `<span class="ln">${[...l].map((c) => `<b>${c}</b>`).join('')}</span>`).join('');
	el.setAttribute('aria-label', p.title);

	for (const old of $$('.t', titleEl)) {
		if (old.dataset.out) {
			old.remove();
			continue;
		}
		old.dataset.out = 1;
		old.setAttribute('aria-hidden', 'true');
		$$('b', old).forEach((b, k) => b.animate({ translate: `0 ${-125 * dir}%` }, { duration: quick ? 260 : 560, delay: quick ? 0 : k * 9, easing: 'cubic-bezier(.6,0,.75,.3)', fill: 'both' }));
		setTimeout(() => old.remove(), quick ? 270 : 800);
	}
	titleEl.prepend(el);
	$$('b', el).forEach((b, k) => b.animate([{ translate: `0 ${125 * dir}%` }, { translate: '0 0' }], { duration: reduced ? 1 : 1150, delay: reduced ? 0 : (quick ? 80 : 330) + k * 17, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'both' }));

	[p.date[lang], p.place[lang], t().cats[p.cat]].forEach((txt, k) => {
		const dd = $$('#meta dd')[k];
		const last = dd.lastElementChild;
		if (last?.textContent === txt) return;
		$$('span', dd).forEach((s) => s !== last && s.remove());
		const s = document.createElement('span');
		s.textContent = txt;
		if (last) {
			last.style.cssText = 'position:absolute;left:0;top:0;white-space:nowrap';
			last.animate([{ translate: '0 0' }, { translate: `0 ${-110 * dir}%` }], { duration: 520, delay: k * 60, easing: 'cubic-bezier(.65,0,.2,1)', fill: 'both' }).onfinish = () => last.remove();
		}
		dd.append(s);
		s.animate([{ translate: `0 ${110 * dir}%` }, { translate: '0 0' }], { duration: 900, delay: 260 + k * 60, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'both' });
	});

	const shots = $('#shots');
	shots.innerHTML = p.imgs.map((m, k) => `<li><button type="button" data-n="${k}" aria-label="${t().shot} ${k + 1}"><img src="${file(`${m.f}-t`)}" alt="" draggable="false"></button></li>`).join('');
	if (!quick) $$('li', shots).forEach((li, k) => li.animate([{ opacity: 0, translate: '0 18px' }, { opacity: 1, translate: '0 0' }], { duration: 900, delay: 420 + k * 55, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'backwards' }));
	markShot(shown[i]);
	$('#stage').setAttribute('aria-label', `${t().see} : ${p.title}`);
	$('#live').href = `https://www.teogravel.com/${lang === 'en' ? 'en/' : ''}projects/${p.slug}`;
	$$('#rail button').forEach((b, k) => b.toggleAttribute('aria-current', k === i));
	requestAnimationFrame(measureHole);

	// The other photos get ready once the visitor stays :
	clearTimeout(warm);
	warm = setTimeout(() => engine && S.view === 'gallery' && p.imgs.slice(1).forEach(loadExtra), 900);
};

/** Room kept free around the words, in world units. */
const hole = { x: 1, y: 0, w: 0.5, h: 0.3, on: 0 };
const holeTo = { x: 1, y: 0, w: 0.5, h: 0.3 };
const measureHole = () => {
	const r = $('#now').getBoundingClientRect();
	const w = Math.max(...$$('#title .t:first-child .ln').map((l) => [...l.children].reduce((s, b) => s + b.offsetWidth, 0)), small() ? innerWidth * 0.6 : 260);
	const px = 2.5 / innerHeight;
	Object.assign(holeTo, { x: (r.left + w / 2 - innerWidth / 2) * px, y: (innerHeight / 2 - r.top - r.height / 2) * px, w: (w / 2) * px, h: (r.height / 2) * px });
};

/* ------------------------------------------------------------------ rail */

const TW = 210;
const TH = 266;
$('#rail ol').innerHTML = projects.map((p, i) => `<li><button type="button" data-i="${i}" aria-label="${p.title}"><img src="${file(`${p.id}-t`)}" alt="" draggable="false" decoding="async"></button></li>`).join('');
const thumbs = $$('#rail li').map((el, i) => ({ el, i, y: 0, s: 0, o: 0 }));
const tip = Object.assign(document.createElement('span'), { id: 'tip' });
$('#gallery').append(tip);
const dock = { h: 0, v: 0, my: 0, hit: null, gut: 20 };
let railAt = null;

const tickRail = (dt) => {
	dock.gut = clamp(innerWidth * 0.019, 16, 32);
	if (S.view !== 'gallery' || S.menu) return;
	const over = mouse.on && !touch && S.ready && !S.opened && mouse.el?.closest?.('#rail');
	dock.v += ((over ? 1 : 0) - dock.h) * 240 * dt;
	dock.v *= Math.exp(-29 * dt);
	dock.h += dock.v * dt;
	dock.my = over ? (dock.h < 0.05 ? mouse.y : damp(dock.my, mouse.y, 22, dt)) : dock.my;

	let center = S.p;
	if (S.jump) {
		// During a direct change the rail takes the shortest way round :
		railAt ??= S.p;
		const d = mod(S.jump.proj - railAt + N / 2, N) - N / 2;
		center = railAt = damp(railAt, railAt + d, 5, dt);
	} else railAt = null;

	const base = small() ? 0.18 : 0.215;
	const pitch = TH * base + 9;
	const cy = innerHeight * (small() ? 0.3 : 0.47);
	const sg = 70;
	const mag = 3.5;
	dock.hit = null;
	let best = Infinity;
	for (const k of thumbs) {
		k.o = mod(k.i - center + N / 2, N) - N / 2;
		const act = Math.exp(-k.o * k.o * 1.7);
		k.y0 = cy + k.o * pitch + pitch * 0.46 * Math.tanh(k.o * 1.5);
		k.near = 1 / Math.cosh((k.y0 - dock.my) / sg) ** 2;
		if (over && Math.abs(k.y0 - dock.my) < best) [best, dock.hit] = [Math.abs(k.y0 - dock.my), k];
		k.s = base * (1 + 0.8 * act * (1 - dock.h * 0.75) + dock.h * mag * k.near);
	}
	// Thumbnails are stacked with an even gap, around the one under the pointer :
	const order = [...thumbs].sort((m, n) => m.o - n.o);
	let acc = 0;
	for (const k of order) {
		k.c = acc + (TH * k.s) / 2;
		acc += TH * k.s + 9;
	}
	const q = clamp(order.findIndex((k) => k.y0 > dock.my) - 1, 0, N - 2);
	const [u, v] = [order[q], order[q + 1]];
	const shift = dock.my - (u.c + clamp((dock.my - u.y0) / (v.y0 - u.y0)) * (v.c - u.c));
	for (const k of thumbs) {
		k.y = k.y0 + (k.c + shift - k.y0) * clamp(dock.h);
		const vis = k.y > -TH && k.y < innerHeight + TH;
		k.el.style.visibility = vis ? '' : 'hidden';
		if (!vis) continue;
		k.el.style.transform = `translate3d(0,${(k.y - TH / 2).toFixed(2)}px,0) scale(${k.s.toFixed(4)})`;
		k.el.style.opacity = clamp(0.55 + Math.exp(-k.o * k.o * 1.7) + dock.h * k.near).toFixed(3);
		k.el.style.zIndex = Math.round(k.s * 100);
	}
	const hit = dock.hit;
	if (hit && best < pitch) {
		if (tip.textContent !== projects[hit.i].title) tip.textContent = projects[hit.i].title;
		tip.style.transform = `translate(${dock.gut + TW * hit.s}px,${hit.y + (TH * hit.s) / 2}px) translateY(-100%)`;
		tip.style.opacity = clamp(dock.h * 1.6 - 0.5);
	} else {
		dock.hit = null;
		tip.style.opacity = 0;
	}
};

/* ------------------------------------------------------------------ opening a project */

const photo = $('#photo');
const rect = { x: 0, y: 0, w: 100, h: 100 };
const openRect = () => {
	const { asp } = projects[current()].imgs[shown[current()]];
	const maxW = small() ? innerWidth - 32 : innerWidth * 0.55;
	const maxH = innerHeight * (small() ? 0.5 : 0.88);
	const w = Math.min(maxW, maxH * asp);
	const h = w / asp;
	return { w, h, x: innerWidth * (small() ? 0.5 : 0.315), y: small() ? Math.max(16 + h / 2, innerHeight * 0.28) : innerHeight * 0.5 - (maxH - h) * 0.02 };
};
const placePhoto = (r) => Object.assign(photo.style, { width: `${r.w}px`, height: `${r.h}px`, left: `${r.x - r.w / 2}px`, top: `${r.y - r.h / 2}px` });
const showPhoto = async (delay) => {
	const key = projects[current()].imgs[shown[current()]].f;
	photo.dataset.f = key;
	const img = new Image();
	img.src = file(key);
	await Promise.all([wait(reduced ? 0 : delay), img.decode().catch(() => 0)]);
	if (!S.opened || photo.dataset.f !== key) return;
	photo.src = file(key);
	photo.alt = projects[current()].title;
	photo.hidden = false;
	placePhoto(openRect());
	gsap.to(photo, { opacity: 1, duration: 0.8, ease: 'power1.inOut', overwrite: true });
};
const openProject = (i) => {
	if (S.opened || !S.ready) return;
	S.from = S.view;
	if (S.view === 'list') setView('gallery', i);
	else if (i !== current()) toProject(i);
	S.opened = true;
	setTitle(i);
	body.classList.add('opened');
	if (!S.jump || S.jump.proj === i) Object.assign(rect, openRect());
	gsap.fromTo('#openBar', { opacity: 0 }, { opacity: 1, duration: 0.9, delay: 0.6 });
	gsap.to(S, { focus: 1, duration: reduced ? 0.01 : 1.5, ease: 'sine.inOut', overwrite: 'auto' });
	showPhoto(1.55);
	$('#back').focus({ preventScroll: true });
	requestAnimationFrame(measureHole);
};
const closeProject = () => {
	if (!S.opened) return;
	S.opened = false;
	photo.dataset.f = '';
	gsap.to(photo, { opacity: 0, duration: 0.35, overwrite: true, onComplete: () => (photo.hidden = true) });
	gsap.to(S, { focus: 0, duration: reduced ? 0.01 : 1.5, delay: 0.12, ease: 'sine.inOut', overwrite: 'auto' });
	body.classList.remove('opened');
	if (S.from === 'list') setView('list');
	requestAnimationFrame(measureHole);
};

/* ------------------------------------------------------------------ list */

const list = $('#list');
let filter = 'all';
let lenis = null;
$('#rows').innerHTML = projects.map((p, i) => `<li data-i="${i}"><div><button type="button"><img src="${file(`${p.id}-t`)}" alt="" loading="lazy"><span class="n">${p.title}</span><span class="p"></span><span class="d"></span></button></div></li>`).join('');

const applyFilter = (f) => {
	filter = f;
	$$('#filters button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.f === f));
	$$('#rows li').forEach((li) => {
		const off = f !== 'all' && projects[li.dataset.i].cat !== f;
		li.classList.toggle('off', off);
		li.inert = off;
	});
	if (engine && f !== 'all' && projects[current()].cat !== f && !small()) toProject(projects.findIndex((p) => p.cat === f));
	setTimeout(() => lenis?.resize(), 720);
};
let rowTimer = 0;
$('#rows').addEventListener('pointerover', (e) => {
	const li = e.target.closest('li');
	if (!li || touch || S.view !== 'list') return;
	clearTimeout(rowTimer);
	rowTimer = setTimeout(() => S.view === 'list' && engine && toProject(+li.dataset.i, 1.35), 80);
});

const viewLine = () => {
	const b = $(`#view [data-v=${S.view}]`);
	const pl = parseFloat(getComputedStyle(b).paddingLeft);
	$('#view i').style.transform = `translateX(${b.offsetLeft + pl}px) scaleX(${b.offsetWidth - pl * 2})`;
};
const setView = (v, i = null) => {
	if (S.view === v || !S.ready) return;
	S.view = v;
	$$('#view button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === v));
	viewLine();
	body.classList.toggle('list', v === 'list');
	clearTimeout(rowTimer);
	if (v === 'list') {
		S.to = Math.round(S.to);
		list.hidden = false;
		list.scrollTop = 0;
		lenis = new Lenis({ wrapper: list, content: $('.in', list), lerp: 0.1, smoothWheel: !reduced });
		gsap.killTweensOf(list);
		gsap.set(list, { opacity: 1 });
		gsap.fromTo([$('#listTitle'), $('#filters')], { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: 1.2, stagger: 0.08, delay: 0.12, ease: 'expo.out', clearProps: 'transform' });
		gsap.fromTo($$('#rows li:not(.off)').slice(0, 14), { opacity: 0, y: 46 }, { opacity: 1, y: 0, duration: 1.2, stagger: 0.04, delay: 0.24, ease: 'expo.out', clearProps: 'all' });
	} else {
		if (i !== null && i !== current()) toProject(i, 1.4);
		lenis?.destroy();
		lenis = null;
		gsap.to(list, { opacity: 0, duration: 0.4, onComplete: () => S.view === 'gallery' && (list.hidden = true) });
		requestAnimationFrame(measureHole);
	}
};

/* ------------------------------------------------------------------ menu */

const menu = $('#menu');
const cover = (cat) => projects.findIndex((p) => p.cat === cat);
const faces = { events: 3, individual: cover('individual'), couples: cover('couples'), pets: cover('pets') };
/** What the grains draw for an entry of the menu. */
const face = async (k) => {
	if (!engine || small()) return;
	const l = k === 'about' ? await loadExtra(about) : k in faces ? faces[k] : layerOf(current());
	if (S.menu && menu.dataset.k === k && S.jump?.b !== l) flowTo(l, { duration: 1.5 });
};
let faceTimer = 0;
menu.addEventListener('pointerover', (e) => {
	const k = e.target.closest('[data-k]')?.dataset.k;
	if (!k || touch || k === menu.dataset.k || e.target.closest('[data-k]') === menu) return;
	menu.dataset.k = k;
	clearTimeout(faceTimer);
	faceTimer = setTimeout(() => face(k), 70);
});
const setMenu = (m) => {
	if (m === S.menu) return;
	const was = S.menu;
	S.menu = m;
	if (m) menu.dataset.p = m;
	menu.dataset.k = m === 'talk' ? 'about' : 'gallery';
	menu.inert = !m;
	body.classList.toggle('menu', !!m);
	$('#plus').setAttribute('aria-expanded', !!m);
	$('#plus').setAttribute('aria-label', m ? t().close : t().menu);
	if (!m) {
		gsap.to(S, { menuT: 0, duration: reduced ? 0.01 : 1.15, ease: 'power2.inOut', overwrite: 'auto' });
		if (!list.hidden) gsap.to(list, { opacity: 1, duration: 0.6, delay: 0.4 });
		if (S.jump?.hold) flowTo(layerOf(S.jump.proj), { proj: S.jump.proj, duration: 1.3 });
		return;
	}
	if (!was) gsap.to(S, { menuT: 1, duration: reduced ? 0.01 : 1.3, ease: 'sine.inOut', overwrite: 'auto' });
	gsap.to(list, { opacity: 0, duration: 0.3 });
	if (m === 'talk') {
		face('about');
		gsap.fromTo('#pTalk > *', { opacity: 0, y: 50 }, { opacity: 1, y: 0, duration: 1.2, stagger: 0.08, delay: was ? 0.1 : 0.45, ease: 'expo.out', clearProps: 'transform' });
	} else {
		if (was) face('gallery');
		gsap.fromTo('#nav a', { yPercent: 108 }, { yPercent: 0, duration: 1.3, stagger: 0.09, delay: was ? 0.1 : 0.4, ease: 'expo.out', clearProps: 'transform' });
		gsap.fromTo('#sub li', { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 1, stagger: 0.04, delay: was ? 0.25 : 0.7, ease: 'expo.out', clearProps: 'transform,opacity' });
	}
};

/* ------------------------------------------------------------------ language */

const setLang = (l) => {
	lang = l;
	root.lang = l;
	store(localStorage, 'lang', l);
	const x = t();
	for (const k of ['contact', 'see', 'back', 'live', 'end', 'endBtn', 'talkText', 'copy']) $(`#${k}`).textContent = x[k];
	$('#listTitle').textContent = x.all;
	$('#talk').innerHTML = x.talk;
	$('#plus').setAttribute('aria-label', S.menu ? x.close : x.menu);
	$('#rail').setAttribute('aria-label', x.projects);
	$$('#view button').forEach((b) => {
		b.textContent = x[b.dataset.v];
		b.setAttribute('aria-pressed', b.dataset.v === S.view);
	});
	const split = (w) => [...w].map((c, i) => `<b style="--i:${i}">${c}</b>`).join('');
	$('#nav').innerHTML = x.nav.map((n, i) => `<li><a data-k="${['gallery', 'couples', 'about'][i]}" aria-label="${n.l}" ${n.h ? `href="${n.h}" target="_blank" rel="noopener"` : 'href="#" data-home'}><span aria-hidden="true">${split(n.l)}</span><em aria-hidden="true">${split(n.l)}</em></a></li>`).join('');
	$('#services').innerHTML = x.services.map((n, i) => `<li><a class="link" data-k="${['events', 'individual', 'couples', 'pets'][i]}" href="${n.h}" target="_blank" rel="noopener">${n.l}</a></li>`).join('');
	$$('#langs button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.l === l));
	$('#filters').innerHTML = Object.entries(x.cats).map(([k, v]) => `<button type="button" data-f="${k}">${v}<span>${k === 'all' ? N : projects.filter((p) => p.cat === k).length}</span></button>`).join('');
	$$('#rows li').forEach((li) => {
		const p = projects[li.dataset.i];
		$('.p', li).textContent = p.place[l];
		$('.d', li).textContent = p.date[l];
	});
	applyFilter(filter);
	requestAnimationFrame(viewLine);
	refreshTitle();
};
const refreshTitle = () => {
	if (!S.ready) return;
	const i = titleIdx;
	titleIdx = -1;
	setTitle(i, 1, true);
};

/* ------------------------------------------------------------------ input */

addEventListener('pointermove', (e) => {
	if (!mouse.on) [mouse.px, mouse.py] = [e.clientX, e.clientY];
	Object.assign(mouse, { x: e.clientX, y: e.clientY, on: true, el: e.target });
}, { passive: true });
root.addEventListener('pointerleave', () => (mouse.on = false));

/* One gesture, one project. The inertia of a trackpad is not a gesture. */
const wheel = { acc: 0, ema: 0, last: 0, lock: 0 };
addEventListener('wheel', (e) => {
	if (e.ctrlKey || S.menu || !S.ready || S.view !== 'gallery') return;
	const side = Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.2;
	const d = (side ? e.deltaX : e.deltaY) * (e.deltaMode === 1 ? 32 : 1);
	const now = performance.now();
	if (now - wheel.last > 120) Object.assign(wheel, { acc: 0, ema: 0 });
	const pushing = Math.abs(d) >= wheel.ema * 0.99;
	wheel.ema += (Math.abs(d) - wheel.ema) * 0.35;
	wheel.last = now;
	if (now < wheel.lock || !pushing) return;
	wheel.acc += d;
	if (Math.abs(wheel.acc) < 28) return;
	const dir = Math.sign(wheel.acc);
	wheel.acc = 0;
	wheel.lock = now + 340;
	if (side || S.opened) toShot(shown[current()] + dir);
	else step(dir);
}, { passive: true });

const drag = { on: false, x: 0, y: 0, moved: 0 };
addEventListener('pointerdown', (e) => {
	Object.assign(mouse, { x: e.clientX, y: e.clientY, el: e.target });
	if (e.pointerType !== 'mouse') Object.assign(mouse, { px: e.clientX, py: e.clientY, on: true });
	Object.assign(drag, { on: !!e.target.closest('#gallery,#gpu'), x: e.clientX, y: e.clientY, moved: 0 });
}, { capture: true, passive: true });
addEventListener('pointerup', (e) => {
	if (e.pointerType !== 'mouse') mouse.on = false;
	if (!drag.on) return;
	drag.on = false;
	const dx = drag.x - e.clientX;
	const dy = drag.y - e.clientY;
	drag.moved = Math.max(Math.abs(dx), Math.abs(dy));
	if (drag.moved < 34) return;
	if (Math.abs(dx) > Math.abs(dy)) toShot(shown[current()] + Math.sign(dx));
	else step(Math.sign(dy) * (Math.abs(dy) > innerHeight * 0.45 ? 2 : 1));
});

addEventListener('keydown', (e) => {
	if (e.key === 'Escape') {
		if (S.menu) {
			setMenu(null);
			$('#plus').focus();
		} else if (S.opened) closeProject();
		else setView('gallery');
	}
	if (S.menu || S.view !== 'gallery') return;
	if (e.key === 'ArrowDown') step(1);
	if (e.key === 'ArrowUp') step(-1);
	if (e.key === 'ArrowRight') toShot(shown[current()] + 1);
	if (e.key === 'ArrowLeft') toShot(shown[current()] - 1);
});

const wave = (x, y) => {
	const h = 2.5 / innerHeight;
	Object.assign(shock, { x: (x - innerWidth / 2) * h, y: (innerHeight / 2 - y) * h, age: 0, power: 0.8 });
	cursor.burst(x, y);
};

let skipIntro = null;
document.addEventListener('click', async (e) => {
	const q = (s) => e.target.closest(s);
	if (!S.ready) return skipIntro?.();
	if (drag.moved > 10) {
		drag.moved = 0;
		return;
	}
	let b;
	if (q('#rail')) {
		const i = dock.hit?.i ?? (b = q('button'))?.dataset.i;
		if (i === undefined) return;
		if (+i === current()) openProject(+i);
		else toProject(+i);
	} else if (q('#stage') || q('#see')) openProject(current());
	else if ((b = q('#shots button'))) toShot(+b.dataset.n);
	else if (q('#back')) closeProject();
	else if ((b = q('#view button'))) {
		if (S.opened) {
			S.from = 'gallery';
			closeProject();
		}
		setView(b.dataset.v);
	} else if (q('#endBtn')) setView('gallery');
	else if ((b = q('#filters button'))) applyFilter(b.dataset.f);
	else if ((b = q('#rows li'))) openProject(+b.dataset.i);
	else if (q('#plus')) setMenu(S.menu ? null : 'menu');
	else if (q('#contact')) setMenu(S.menu === 'talk' ? 'menu' : 'talk');
	else if ((b = q('#langs button'))) setLang(b.dataset.l);
	else if (q('#copy')) {
		try {
			await navigator.clipboard.writeText('hello@teogravel.com');
			$('#copy').textContent = t().copied;
			setTimeout(() => ($('#copy').textContent = t().copy), 1800);
		} catch {
			getSelection().selectAllChildren($('.mail'));
		}
	} else if (q('#brand') || q('[data-home]')) {
		e.preventDefault();
		setMenu(null);
		if (S.opened) {
			S.from = 'gallery';
			closeProject();
		}
		setView('gallery');
	} else if (q('#gallery')) wave(e.clientX, e.clientY);
});

const mags = $$('[data-mag]').map((el) => ({ el, x: 0, y: 0, vx: 0, vy: 0 }));
const tickMagnets = (dt) => {
	if (!cursor.fine || reduced) return;
	for (const m of mags) {
		const r = m.el.getBoundingClientRect();
		const dx = mouse.x - (r.left + r.width / 2 - m.x);
		const dy = mouse.y - (r.top + r.height / 2 - m.y);
		const near = mouse.on && Math.abs(dx) < r.width / 2 + 24 && Math.abs(dy) < r.height / 2 + 24;
		m.vx = (m.vx + ((near ? dx * 0.24 : 0) - m.x) * 150 * dt) * Math.exp(-19 * dt);
		m.vy = (m.vy + ((near ? dy * 0.24 : 0) - m.y) * 150 * dt) * Math.exp(-19 * dt);
		m.x += m.vx * dt;
		m.y += m.vy * dt;
		if (near || Math.abs(m.x) + Math.abs(m.y) > 0.04) m.el.style.transform = `translate3d(${m.x.toFixed(2)}px,${m.y.toFixed(2)}px,0)`;
	}
};

let still = 0;
let probe = 0;
const cursorTarget = (dt) => {
	still = Math.hypot(mouse.vx, mouse.vy) < 60 ? still + dt : 0;
	// The page may have changed under a pointer that does not move :
	if ((probe += dt) > 0.15 && mouse.on) {
		probe = 0;
		mouse.el = document.elementFromPoint(mouse.x, mouse.y);
	}
	if (!S.ready) return null;
	if (S.view === 'gallery' && !S.opened && !S.menu && mouse.el?.closest?.('#rail')) {
		const k = dock.hit;
		return k ? { box: { x: dock.gut - 6, y: k.y - (TH * k.s) / 2 - 6, w: TW * k.s + 12, h: TH * k.s + 12, r: 0 } } : null;
	}
	const el = mouse.el?.isConnected ? mouse.el.closest('a,button') : null;
	if (!el) return null;
	if (el.id === 'stage') return still < 0.5 || S.opened ? null : { ring: 40, label: t().open };
	if (el.closest('#nav,#rows') || el.classList.contains('mail')) return { ring: 22 };
	const r = el.getBoundingClientRect();
	return { box: { x: r.left - 6, y: r.top - 6, w: r.width + 12, h: r.height + 12, r: 0 } };
};

/* ------------------------------------------------------------------ frame */

const FOV = 0.56;
const DIST = 1.25 / Math.tan(FOV / 2);
const U = new Float32Array(72);
const pal = { a: [...projects[0].imgs[0].pal[0]], b: [...projects[0].imgs[0].pal[1]] };
let W = 0;
let H = 0;
let dpr = 1;
let last = 0;
let energy = 0;
const cam = { x: 0, y: 0 };
const perf = { n: 0, t: 0, calm: 0 };

/** A rich, flat colour on which ink stays readable. */
const pigment = (c) => {
	const l = 0.2126 * c[0] ** 2.2 + 0.7152 * c[1] ** 2.2 + 0.0722 * c[2] ** 2.2;
	const up = clamp((0.3 - l) * 1.5, 0, 0.6);
	const g = (c[0] + c[1] + c[2]) / 3;
	return c.map((v) => (v + (g - v) * 0.14) * (1 - up) + 0.96 * up);
};

const viewProj = (ex, ey, asp) => {
	// Camera on the z axis, gently orbiting, always looking at the centre :
	const l = Math.hypot(ex, ey, DIST);
	const z = [ex / l, ey / l, DIST / l];
	const xl = Math.hypot(z[2], z[0]);
	const x = [z[2] / xl, 0, -z[0] / xl];
	const y = [z[1] * x[2], z[2] * x[0] - z[0] * x[2], -z[1] * x[0]];
	const f = 1 / Math.tan(FOV / 2);
	const [n, fr] = [0.1, 30];
	const A = fr / (n - fr);
	const B = (n * fr) / (n - fr);
	const tx = -(x[0] * ex + x[2] * DIST);
	const ty = -(y[0] * ex + y[1] * ey + y[2] * DIST);
	const tz = -l;
	return [(x[0] * f) / asp, y[0] * f, z[0] * A, -z[0], 0, y[1] * f, z[1] * A, -z[1], (x[2] * f) / asp, y[2] * f, z[2] * A, -z[2], (tx * f) / asp, ty * f, tz * A + B, -tz];
};

const tick = (now) => {
	requestAnimationFrame(tick);
	const raw = (now - last) / 1000;
	last = now;
	const dt = clamp(raw, 0.001, 1 / 30);
	const time = (now / 1000) % 3600;

	/* Slow GPU : fewer grains, same figure. */
	if (S.ready && raw < 0.2 && document.visibilityState === 'visible') {
		perf.t += raw;
		if (++perf.n === 50) {
			if (perf.t / 50 > 0.0215 && drawn > 70000 && ++perf.calm > 1) [drawn, perf.calm] = [Math.round(drawn * 0.72), 0];
			else if (perf.t / 50 <= 0.0215) perf.calm = 0;
			perf.n = perf.t = 0;
		}
	}

	lenis?.raf(now);
	/* A critically damped spring : it leaves as softly as it lands. */
	S.v = (S.v + (S.to - S.p) * 21 * dt) * Math.exp(-9.1 * dt);
	S.p += S.v * dt;
	if (Math.abs(S.p - S.to) < 0.0008 && Math.abs(S.v) < 0.004) {
		S.p = S.to;
		S.v = 0;
	}
	energy = damp(energy, clamp(S.v, -5, 5), 8, dt);

	/* Which pictures, and how far between them */
	let a, b, m;
	if (S.jump) ({ a, b, t: m } = S.jump);
	else {
		const f = Math.floor(S.p);
		a = layerOf(mod(f, N));
		b = layerOf(mod(f + 1, N));
		m = clamp((S.p - f - 0.02) / 0.96);
	}
	const top = m > 0.5 ? b : a;
	if (S.ready && S.view === 'gallery' && !S.opened && !S.menu) {
		setTitle(current(), S.jump || S.v >= 0 ? 1 : -1, Math.abs(S.v) > 4.5);
		// Projects left behind find their cover again :
		for (let i = 0; i < N; i++) if (shown[i] && i !== current() && Math.abs(mod(i - S.p + N / 2, N) - N / 2) > 1) shown[i] = 0;
	}

	/* Place of the figure */
	const asp = innerWidth / innerHeight;
	const visW = 2.5 * asp;
	const px = 2.5 / innerHeight;
	const ext = info[top]?.ext ?? [-0.8, 0.8, 0, 2.3];
	const beside = S.view === 'list' || !!S.menu;
	let goal = [0, 0, 1];
	if (beside && !small()) {
		const [room, mid] = S.menu ? [0.42, 0.765] : [0.33, 0.815];
		const z = Math.min(S.menu ? 0.94 : 0.74, (room * visW) / (ext[1] - ext[0]));
		// In the menu it stands on the bottom of the page, in the list it floats in the middle :
		goal = [(mid - 0.5) * visW - ((ext[0] + ext[1]) / 2) * z, S.menu && ext[3] * z > 1.7 ? -1.3 - (ext[2] - ext[3] / 2) * z : -ext[2] * z, z];
	}
	S.x = damp(S.x, goal[0], 3.4, dt);
	S.y = damp(S.y, goal[1], 3.4, dt);
	S.z = damp(S.z, goal[2], 3.4, dt);
	if (S.ready) S.show = damp(S.show, beside && small() ? 0 : 1, 4, dt);

	/* Pointer */
	mouse.vx = damp(mouse.vx, clamp((mouse.x - mouse.px) / dt, -5000, 5000), 20, dt);
	mouse.vy = damp(mouse.vy, clamp((mouse.y - mouse.py) / dt, -5000, 5000), 20, dt);
	mouse.px = mouse.x;
	mouse.py = mouse.y;
	mouse.active = damp(mouse.active, mouse.on && !mouse.el?.closest?.('#rail,#bar,#nav,#sub') ? 1 : 0, 7, dt);
	const free = reduced ? 0 : 1 - S.focus;
	const flat = S.ready ? 1 : 0.35; // type stays almost still while it is being read
	cam.x = damp(cam.x, ((mouse.on ? mouse.x / innerWidth - 0.5 : 0) * 0.8 + Math.sin(time * 0.31) * 0.08) * free * flat, 2.8, dt);
	cam.y = damp(cam.y, ((mouse.on ? 0.5 - mouse.y / innerHeight : 0) * 0.45 + Math.cos(time * 0.24) * 0.04) * free * flat, 2.8, dt);
	if (S.focus > 0.999 || S.show < 0.01) cam.x = cam.y = 0;

	const pc = info[top]?.pal ?? projects[0].imgs[0].pal;
	for (let i = 0; i < 3; i++) {
		pal.a[i] = damp(pal.a[i], pc[0][i], 1.7, dt);
		pal.b[i] = damp(pal.b[i], pc[1][i], 1.7, dt);
	}
	shock.age += dt;
	for (const k of ['x', 'y', 'w', 'h']) hole[k] = damp(hole[k], holeTo[k], 5, dt);
	hole.on = damp(hole.on, S.ready && !beside && !S.opened ? 1 : 0, 3.5, dt);
	const m1 = pigment(pal.a);
	const m2 = pigment(pal.a.map((v, i) => v * 0.55 + pal.b[i] * 0.45));

	U.set([W, H, time, dt, (mouse.x - innerWidth / 2) * px, (innerHeight / 2 - mouse.y) * px, mouse.vx * px, -mouse.vy * px]);
	U.set([a, b, m, S.focus, reduced ? 0 : energy, 0, drawn, reduced ? 1 : 0, S.x, S.y, S.z, 0], 8);
	U.set([shock.x, shock.y, shock.age, shock.power * Math.exp(-shock.age * 2.6)], 20);
	U.set([(rect.x - innerWidth / 2) * px, (innerHeight / 2 - rect.y) * px, (rect.w - 4) * px, (rect.h - 4) * px], 24);
	U.set([...pal.a, mouse.active, ...pal.b, 0], 28);
	U.set(viewProj(cam.x, cam.y, asp), 36);
	U.set([DIST, 2.5, (H / 2) * (1 / Math.tan(FOV / 2)), dpr], 52);
	U.set([hole.x, hole.y, hole.w, hole.h], 56);
	U.set([S.menuT, (innerWidth - dock.gut - 25) * dpr, (innerHeight - dock.gut - 25) * dpr, hole.on], 60);
	U.set([...m1, S.show, ...m2, 0], 64);
	engine.frame(U, drawn);

	tickRail(dt);
	tickMagnets(dt);
	cursor.frame(mouse, cursorTarget(dt), dt, time);
};

const resize = () => {
	dpr = Math.min(devicePixelRatio || 1, 2, 2880 / innerWidth);
	W = Math.max(16, Math.round(innerWidth * dpr));
	H = Math.max(16, Math.round(innerHeight * dpr));
	engine.resize(W, H);
	info.forEach((_, l) => frameLayer(l));
	if (S.opened) {
		Object.assign(rect, openRect());
		placePhoto(rect);
	}
	viewLine();
	refreshTitle();
};

/* ------------------------------------------------------------------ opening of the site */

const pickHook = () => {
	const all = t().hooks;
	const before = +(store(localStorage, 'hook') ?? -1);
	let i = Math.floor(Math.random() * all.length);
	if (i === before) i = (i + 1) % all.length;
	store(localStorage, 'hook', i);
	return all[i];
};

const boot = async () => {
	setLang(store(localStorage, 'lang') === 'en' ? 'en' : 'fr');
	await Promise.all(['400 40px Romie', 'italic 400 40px Romie', '500 15px Instrument'].map((f) => document.fonts.load(f)));
	const skip = new Promise((r) => (skipIntro = r));
	const pause = (s) => Promise.race([wait(reduced ? 0.3 : s), skip]);

	/* 1. A sentence, in real type, for as long as it takes to read it. */
	const text = pickHook();
	const line = $('#line');
	const ls = text.length > (innerWidth < 800 ? 18 : 34) ? lines(text) : [text];
	line.innerHTML = ls.map((l, i) => `<span class="ln">${l.split(' ').map((w, k) => `<span class="w"><b style="transition-delay:${0.15 + i * 0.22 + k * 0.07}s">${w}</b></span>`).join(' ')}</span>`).join('');
	const fs = Math.min(parseFloat(getComputedStyle(line).fontSize), (innerWidth - 44) / widest(ls, -0.02));
	line.style.fontSize = `${fs}px`;
	requestAnimationFrame(() => requestAnimationFrame(() => line.classList.add('in')));
	const again = store(sessionStorage, 'seen');
	store(sessionStorage, 'seen', 1);
	const reading = pause((again ? 1.9 : 2.5) + text.length * 0.022);

	drawn = light ? 130000 : 420000;
	engine = await createEngine($('#gpu'), { layers: FREE + EXTRA, count: drawn }).catch((e) => console.error(e));
	if (!engine) {
		$('#nogpu').hidden = false;
		$('#nogpu').textContent = t().nogpu;
		$('#loader').hidden = true;
		body.classList.remove('loading');
		S.ready = true;
		setTitle(0);
		setView('list');
		return;
	}
	body.classList.add('gpu');
	// The entrance of the sentence is over before the first heavy work :
	await wait(1.5);
	const lh = fs * 1.14;
	ruler.font = `400 ${fs}px Romie`;
	const mt = ruler.measureText('x');
	const base = (lh - (mt.fontBoundingBoxAscent + mt.fontBoundingBoxDescent)) / 2 + mt.fontBoundingBoxAscent;
	setType(LINE, ls.map((l, i) => [l, (i - ls.length / 2) * lh + base]), fs, -0.02);
	const ns = Math.min(innerWidth * (small() ? 0.2 : 0.17), innerHeight * 0.42);
	setType(NAME, [['Téo Gravel', ns * 0.25]], ns, -0.035);
	S.jump = { a: LINE, b: LINE, t: 1, proj: 0, hold: true };
	resize();
	addEventListener('resize', resize);
	requestAnimationFrame((n) => {
		last = n;
		tick(n);
	});

	let done = 0;
	const covers = projects.map(async (_, i) => {
		await loadCover(i);
		$('#load').style.scale = `${++done / N} 1`;
	});
	await Promise.all([reading, ...covers]);
	$('#load').style.opacity = 0;

	/* 2. The same letters, now in ink grains, leave to write a name. */
	gsap.to(S, { show: 1, duration: 0.3, ease: 'none' });
	gsap.to(line, { opacity: 0, duration: 0.35, delay: 0.12, ease: 'none' });
	await wait(0.3);
	await Promise.race([flowTo(NAME, { duration: 2.1 }), skip]);
	await pause(0.55);

	/* 3. Which becomes the first picture. */
	flowTo(0, { proj: 0, duration: 2.3 });
	await wait(reduced ? 0 : 1.15);
	S.ready = true;
	body.classList.remove('loading');
	setTitle(0);
	$('#loader').hidden = true;
};
boot();
