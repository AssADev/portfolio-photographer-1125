// Draws the sleeves : the spine, then the front, in one picture. The photo is never retouched, the text stands below it.
import romie from '../fonts/Romie-ItalicRegular.woff2?url';
import medium from '../fonts/Roobert-Medium.woff2?url';
import { CREAM, INK, TONES } from './sleeves.js';
import { fit, measure, words, write } from './type.js';

const assets = import.meta.glob('../assets/??.webp', { eager: true, query: '?url', import: 'default' });
const fonts = Promise.all([['Roobert', medium, {}], ['Romie', romie, { style: 'italic' }]].map(async ([n, u, o]) => self.fonts.add(await new FontFace(n, `url(${u})`, o).load())));
const light = (h) => [1, 3, 5].reduce((a, i, k) => a + parseInt(h.slice(i, i + 2), 16) * [0.3, 0.59, 0.11][k], 0) > 120;

onmessage = async ({ data: { k, p, lang, H, W, D } }) => {
	await fonts;
	const img = await createImageBitmap(await (await fetch(assets[`../assets/${p.id}.webp`])).blob());
	const cv = new OffscreenCanvas(D + W, H), g = cv.getContext('2d');
	const u = H / 100, m = u * 2.6, tone = TONES[k % TONES.length], text = light(tone) ? INK : CREAM;
	const [x0, y0, x1, y1] = p.box;
	const cover = (x, y, w, h, fx, fy, zoom = 1) => {
		const s = Math.max(w / img.width, h / img.height) * zoom, sw = w / s, sh = h / s;
		g.drawImage(img, Math.min(img.width - sw, Math.max(0, fx * img.width - sw / 2)), Math.min(img.height - sh, Math.max(0, fy * img.height - sh / 2)), sw, sh, x, y, w, h);
	};
	g.imageSmoothingQuality = 'high';
	g.fillStyle = tone; g.fillRect(0, 0, D + W, H);

	// Front :
	const band = u * 13.4;
	cover(D, 0, W, H - band, (x0 + x1) / 2, y0 + (y1 - y0) * 0.42);
	g.fillStyle = text;
	const f = fit(g, p.title, W - m * 2, u * 6, { max: u * 5.4, lines: 1 });
	write(g, f.lines[0], f.s, D + m - f.s * 0.04, H - u * 6.1);
	g.font = `400 ${u * 1.9}px Roobert`; g.letterSpacing = '0px'; g.globalAlpha = 0.72;
	g.fillText(`${p.place[lang]}, ${p.date[lang].toLowerCase()}`, D + m, H - u * 2.7);
	g.textAlign = 'right'; g.fillText(p.catName, D + W - m, H - u * 2.7); g.textAlign = 'left';
	g.globalAlpha = 1;

	// Spine, with the same photo at its top :
	const ph = u * 21;
	cover(0, 0, D, ph, (x0 + x1) / 2, y0 + (y1 - y0) * 0.3, 1.25);
	g.save();
	g.translate(D / 2, ph + u * 3.2);
	g.rotate(Math.PI / 2);
	const one = words(p.title), s = Math.min(D * 0.5, ((H - ph - u * 14) / measure(g, one)) * 100);
	g.fillStyle = text;
	write(g, one, s, 0, s * 0.3);
	g.restore();
	g.font = `400 ${u * 2}px Roobert`; g.letterSpacing = '0px'; g.textAlign = 'center'; g.globalAlpha = 0.72;
	g.fillText(p.date.fr.slice(-4), D / 2, H - u * 2.7);

	// The colours of the photo, for the light of the room :
	const c = new OffscreenCanvas(48, 32), q = c.getContext('2d', { willReadFrequently: true });
	q.drawImage(img, 0, 0, 48, 32);
	const px = q.getImageData(0, 0, 48, 32).data, pal = [];
	for (let j = 0; j < 2; j++) for (let i = 0; i < 3; i++) {
		const a = [0, 0, 0]; let n = 0;
		for (let y = j * 16; y < j * 16 + 16; y++) for (let x = i * 16; x < i * 16 + 16; x++) {
			const o = (y * 48 + x) * 4, w = 0.04 + (Math.max(px[o], px[o + 1], px[o + 2]) / 255) ** 2;
			n += w; for (let l = 0; l < 3; l++) a[l] += (px[o + l] / 255) * w;
		}
		pal.push(a.map((v) => v / n));
	}
	const bitmap = cv.transferToImageBitmap();
	postMessage({ k, bitmap, pal }, [bitmap]);
};
