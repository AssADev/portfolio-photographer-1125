// Downloads one photo per project from the live site, normalises it for the GPU texture array
// (portrait 832x1248, landscapes are stored rotated by 90deg) and extracts a vivid "ink" from it.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { realpathSync } from 'node:fs';

const sharp = createRequire(realpathSync('node_modules/astro/package.json'))('sharp');
const here = new URL('.', import.meta.url);
const urls = readFileSync(process.argv[2], 'utf8').trim().split('\n');

// [index in urls, name, slug, category, month]
const list = [
	[41, 'Carpenter Brut', 'carpenter-brut-10-2026', 'events'],
	[10, 'Ghost Dance', 'ghost-dance-10-2026', 'events'],
	[1, 'Fredz', 'fredz-10-2026', 'events'],
	[2, 'Margot', 'margot-10-2026', 'events'],
	[37, 'Suzane', 'suzane-10-2026', 'events'],
	[8, 'Miki', 'miki-10-2026', 'events'],
	[3, 'Kalika', 'kalika-10-2026', 'events'],
	[36, 'Houdi', 'houdi-10-2026', 'events'],
	[22, 'Juste Shani', 'juste-shani-10-2026', 'events'],
	[35, 'La Rvfleuse', 'la-rvfleuse-10-2026', 'events'],
	[11, 'Tiphanie & Umex', 'tiphanie-and-umex-06-2026', 'pets'],
	[20, 'Chloé', 'chloe-04-2026', 'events'],
	[19, 'Graphy-T', 'graphy-t-04-2026', 'events'],
	[46, 'Arøne', 'arone-04-2026', 'events'],
	[28, 'François', 'francois-10-2024', 'events'],
	[7, 'Adèle & Baptiste', 'adele-and-baptiste-06-2025', 'events'],
	[30, 'Tabita', 'tabita-07-2024', 'individual'],
	[26, 'Colin & Justine', 'colin-and-justine-11-2024', 'couples'],
	[23, 'Amélie & Cloé', 'amelie-and-cloe-08-2024', 'individual'],
	[12, 'Audrey', 'audrey-09-2024', 'individual'],
	[15, 'Donovan, Émilie, Sandrine & Vanille', 'donovan-emilie-sandrine-and-vanille-10-2024', 'couples'],
	[21, 'Jana & Téo', 'jana-and-teo-10-2024', 'couples'],
	[25, 'Clélia, Guillaume & Mako', 'clelia-guillaume-and-mako-10-2024', 'pets'],
	[14, 'Nasco', 'nasco-12-2024', 'individual'],
	[39, 'Léa Kaczala', 'lea-kaczala-05-2025', 'individual'],
	[43, 'Maya', 'maya-10-2025', 'individual'],
	[40, 'Chloé & Nicolas', 'chloe-and-nicolas-11-2024', 'couples']
];

const vividInk = async (buf) => {
	const { data } = await sharp(buf).resize(96, 96, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
	const bins = Array.from({ length: 24 }, () => [0, 0, 0, 0]);
	let chroma = 0;
	for (let i = 0; i < data.length; i += 3) {
		const [r, g, b] = [data[i] / 255, data[i + 1] / 255, data[i + 2] / 255];
		const mx = Math.max(r, g, b), mn = Math.min(r, g, b), c = mx - mn;
		if (c < 0.08) continue;
		let h = mx === r ? ((g - b) / c + 6) % 6 : mx === g ? (b - r) / c + 2 : (r - g) / c + 4;
		// Skin tones are everywhere : keep them from winning over the stage lights.
		const skin = h > 0.15 && h < 1.0 && c / mx < 0.65 ? 0.25 : 1;
		const w = c * c * mx * skin;
		chroma += w;
		const bin = bins[Math.floor(h * 4) % 24];
		bin[0] += r * w; bin[1] += g * w; bin[2] += b * w; bin[3] += w;
	}
	if (chroma / 9216 < 0.004) return [0.1, 0.1, 0.12];
	const best = bins.reduce((a, b) => (b[3] > a[3] ? b : a));
	let rgb = best.slice(0, 3).map((v) => v / best[3]);
	const mx = Math.max(...rgb), mn = Math.min(...rgb);
	rgb = rgb.map((v) => 0.04 + (0.94 * (v - mn)) / (mx - mn || 1));
	return rgb.map((v) => +v.toFixed(3));
};

const out = [];
for (const [i, [n, name, slug, cat]] of list.entries()) {
	const url = urls[n - 1];
	const [, w, h] = url.match(/\/(\d+)x(\d+)\//).map(Number);
	const land = w > h;
	const res = await fetch(`${url}/m/${land ? 1400 : 1000}x0/filters:format(jpeg):quality(88)`);
	const src = Buffer.from(await res.arrayBuffer());
	const file = `${String(i + 1).padStart(2, '0')}.webp`;
	let img = sharp(await (land ? sharp(src).rotate(90).toBuffer() : src));
	await img.resize(832, 1248, { fit: 'cover' }).webp({ quality: 74 }).toFile(new URL(`photos/${file}`, here).pathname.replace(/^\/(\w:)/, '$1'));
	const [, month, year] = slug.match(/(\d\d)-(\d{4})$/);
	out.push({ name, slug, cat, date: `${month}.${year}`, land, ink: await vividInk(src) });
	console.log(file, name, land ? 'L' : 'P', out.at(-1).ink.join(' '));
}
writeFileSync(new URL('src/projects.json', here), JSON.stringify(out, null, '\t'));
