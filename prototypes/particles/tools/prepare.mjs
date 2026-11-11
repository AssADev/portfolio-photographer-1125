// Turns photo + depth map + subject mask into what the particle engine needs :
// assets/NN.webp   the photo
// assets/NN-d.webp three grey panels side by side : depth | subject | particle density
// assets/NN-t.webp a thumbnail, and NN-2, NN-3... for the other photos of a project
// src/projects.json titles, infos, framing of the subject and colours
import { createRequire } from 'node:module';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';

const sharp = createRequire(realpathSync('node_modules/astro/package.json'))('sharp');
const dir = process.argv[2];
const out = 'prototypes/particles';
const data = JSON.parse(readFileSync(`${dir}/data.json`, 'utf8'));
const picks = [41, 10, 1, 2, 37, 8, 3, 24, 22, 29, 11, 20, 19, 27, 28, 7, 30, 26, 23, 12, 15, 21, 25, 14, 18, 6, 40];
const S = 320;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const grey = (f) => sharp(f).resize(S, S, { fit: 'fill' }).removeAlpha().greyscale().raw().toBuffer();

// Value noise, to break the outline of the background into clumps :
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
const noise = (x, y) => { const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g); return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v; };

/** Writes the files of one photo, and returns its framing and colours. */
const photo = async (n, id, k) => {
	const src = `${dir}/src/${n}.jpg`;
	const { width, height } = await sharp(src).metadata();
	const asp = width / height;
	await sharp(src).resize(width > height ? 1400 : 960).webp({ quality: 80 }).toFile(`${out}/assets/${id}.webp`);
	await sharp(src).resize(420, 532, { fit: 'cover', position: 'attention' }).webp({ quality: 78 }).toFile(`${out}/assets/${id}-t.webp`);
	const rgb = await sharp(src).resize(S, S, { fit: 'fill' }).removeAlpha().raw().toBuffer();
	const depth = await grey(`${dir}/out/${n}-d.png`);
	const mask = await grey(`${dir}/out/${n}-m.png`);

	const lum = new Float32Array(S * S), chr = new Float32Array(S * S);
	let bgL = 0, bgN = 0, area = 0;
	for (let i = 0; i < S * S; i++) {
		const [r, g, b] = [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]].map((v) => v / 255);
		lum[i] = 0.3 * r + 0.59 * g + 0.11 * b;
		chr[i] = Math.max(r, g, b) - Math.min(r, g, b);
		const m = mask[i] / 255;
		area += m; bgL += lum[i] * (1 - m); bgN += 1 - m;
	}
	area /= S * S; bgL /= bgN;
	const scene = area < 0.06;
	const dark = bgL < 0.35;

	// Box and centre of the subject :
	let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
	for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (mask[y * S + x] > 140) { x0 = Math.min(x0, x / S); x1 = Math.max(x1, x / S); y0 = Math.min(y0, y / S); y1 = Math.max(y1, y / S); }
	if (scene) { const cx = (x0 + x1) / 2; [x0, x1, y0, y1] = [clamp(cx - 0.42), clamp(cx + 0.42), 0.02, 0.98]; }
	const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = Math.max((x1 - x0) / 2, 0.14), ry = Math.max((y1 - y0) / 2, 0.2);

	const sub = new Float32Array(S * S), bg = new Float32Array(S * S);
	let sSub = 0, sBg = 0;
	for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
		const i = y * S + x, u = (x + 0.5) / S, v = (y + 0.5) / S, m = mask[i] / 255;
		const gx = lum[i + (x < S - 1 ? 1 : 0)] - lum[i - (x ? 1 : 0)], gy = lum[Math.min(i + S, S * S - 1)] - lum[Math.max(i - S, 0)];
		const detail = clamp(Math.hypot(gx, gy) * 3.5);
		// Where the photo itself ends, particles run out in ragged clumps instead of drawing an edge :
		const e = Math.min(u * asp, (1 - u) * asp, v, 1 - v);
		const cl = noise(u * 7 * asp + k * 9, v * 7) * 0.6 + noise(u * 19 * asp, v * 19 + k * 5) * 0.4;
		const edge = smooth(0, 1, (e / 0.2 - cl * 0.85 + 0.1) * 1.35);
		sub[i] = Math.pow(m, 1.4) * (0.62 + 0.75 * detail + 0.25 * clamp(lum[i] * 2)) * Math.pow(edge, 1.2);
		const dx = (u - cx) / (rx * 1.5 + 0.10 / asp), dy = (v - cy) / (ry * 1.25 + 0.08);
		const fall = Math.exp(-Math.pow(dx * dx + dy * dy, 1.3) * 0.85);
		const keep = Math.pow(chr[i], 1.15) * 1.2 + (dark ? Math.pow(lum[i], 1.3) * 0.9 : 0.02) + (scene ? detail * 0.5 : 0);
		bg[i] = (1 - m) * keep * fall * Math.pow(edge, 1.5) * smooth(0.18, 0.72, cl + fall * 0.45 - 0.12);
		sSub += sub[i]; sBg += bg[i];
	}
	const want = scene ? 9 : 0.30;
	const kb = Math.min((sSub * want) / (sBg || 1), scene ? 1e9 : 1.1);
	const w = sub.map((v, i) => v + bg[i] * kb);
	const sorted = Float32Array.from(w).sort();
	const top = sorted[Math.floor(S * S * 0.995)] || 1;
	const atlas = Buffer.alloc(S * 3 * S);
	for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
		const i = y * S + x;
		atlas[y * S * 3 + x] = depth[i]; atlas[y * S * 3 + S + x] = mask[i]; atlas[y * S * 3 + 2 * S + x] = Math.round(clamp(w[i] / top) * 255);
	}
	await sharp(atlas, { raw: { width: S * 3, height: S, channels: 1 } }).webp({ quality: 88 }).toFile(`${out}/assets/${id}-d.webp`);

	// Two vivid colours, weighted by what is really shown :
	const bins = Array.from({ length: 18 }, () => [0, 0, 0, 0]);
	for (let i = 0; i < S * S; i++) {
		const c = chr[i]; if (c < 0.1) continue;
		const [r, g, b] = [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]].map((v) => v / 255);
		const mx = Math.max(r, g, b), h = mx === r ? ((g - b) / c + 6) % 6 : mx === g ? (b - r) / c + 2 : (r - g) / c + 4;
		const q = c * c * (0.05 + w[i] / top), B = bins[Math.floor(h * 3) % 18];
		B[0] += r * q; B[1] += g * q; B[2] += b * q; B[3] += q;
	}
	const total = bins.reduce((s, b) => s + b[3], 0);
	const vivid = (B) => { let c = B.slice(0, 3).map((v) => v / B[3]); const mx = Math.max(...c), mn = Math.min(...c); return c.map((v) => +(0.14 + (0.82 * (v - mn)) / (mx - mn)).toFixed(3)); };
	let pal = [[0.42, 0.45, 0.55], [0.72, 0.66, 0.62]];
	if (total > S * S * 0.0009) {
		const order = bins.map((b, i) => [b[3], i]).sort((a, b) => b[0] - a[0]);
		const a = order[0][1], second = order.find(([q, i]) => q > 0 && Math.min(Math.abs(i - a), 18 - Math.abs(i - a)) >= 3);
		pal = [vivid(bins[a]), second && second[0] > total * 0.03 ? vivid(bins[second[1]]) : vivid(bins[a]).map((v, i) => +(v * 0.5 + [0.5, 0.42, 0.3][i]).toFixed(3))];
	}
	console.log(id, scene ? 'SCENE' : '', area.toFixed(2), kb.toFixed(2));
	return { f: id, asp: +asp.toFixed(4), pal };
};

const projects = [];
for (const [k, n] of picks.entries()) {
	const id = String(k + 1).padStart(2, '0');
	const p = data[k];
	const imgs = [await photo(n, id, k)];
	for (let i = 2; i < 6; i++) if (existsSync(`${dir}/out/x${id}-${i}-m.png`)) imgs.push(await photo(`x${id}-${i}`, `${id}-${i}`, k + i * 3));
	projects.push({ id, slug: p.slug, title: p.title.replace(/<[^>]+>/g, ''), cat: p.cat, date: { fr: p.fr[0], en: p.en[0] }, place: { fr: p.fr[1], en: p.en[1].replace('Italie', 'Italy') }, imgs });
}
const about = await photo('bio1', 'about', 50);
writeFileSync(`${out}/src/projects.json`, JSON.stringify({ projects, about }, null, '\t'));

// Contact sheet of the densities, to check by eye :
const W = 150, c = [];
for (const [k, p] of projects.entries()) for (const [i, m] of p.imgs.entries()) {
	const w2 = Math.min(W, Math.round(W * m.asp)), hh = Math.round(w2 / m.asp);
	const den = await sharp(`${out}/assets/${m.f}-d.webp`).extract({ left: S * 2, top: 0, width: S, height: S }).resize(w2, hh, { fit: 'fill' }).greyscale().linear(1.8, 0).raw().toBuffer();
	c.push({ input: await sharp(`${out}/assets/${m.f}.webp`).resize(w2, hh, { fit: 'fill' }).joinChannel(den, { raw: { width: w2, height: hh, channels: 1 } }).png().toBuffer(), left: ((k % 3) * 5 + i) * W, top: Math.floor(k / 3) * 155 });
}
await sharp({ create: { width: W * 15, height: 155 * 9, channels: 3, background: '#edeae4' } }).composite(c).png().toFile(`${dir}/density.png`);
