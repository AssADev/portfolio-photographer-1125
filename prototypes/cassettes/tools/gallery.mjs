// Adds to src/projects.json every photo of each project, with its size, as they are in the gallery of the current site.
// node tools/gallery.mjs <folder of the crawl>
import { readFileSync, writeFileSync } from 'node:fs';

const dir = process.argv[2], file = new URL('../src/projects.json', import.meta.url);
const P = JSON.parse(readFileSync(file, 'utf8'));
const gal = JSON.parse(readFileSync(`${dir}/gal.json`, 'utf8'));
const urls = readFileSync(`${dir}/urls.txt`, 'utf8').trim().split('\n');
const picks = [41, 10, 1, 2, 37, 8, 3, 24, 22, 29, 11, 20, 19, 27, 28, 7, 30, 26, 23, 12, 15, 21, 25, 14, 18, 6, 40];
const id = (u) => u.split('/')[6];
// A photo that is in several galleries comes from the "other projects" part of the page :
const seen = {};
for (const p of P) for (const i of new Set(gal[p.slug].map(id))) seen[i] = (seen[i] ?? 0) + 1;
P.forEach((p, k) => {
	const cover = id(urls[picks[k] - 1]);
	const own = gal[p.slug].filter((u, i, l) => (seen[id(u)] === 1 || id(u) === cover) && l.findIndex((v) => id(v) === id(u)) === i);
	own.sort((a, b) => (id(b) === cover) - (id(a) === cover));
	p.all = own.map((u) => { const [, w, h] = u.match(/\/(\d+)x(\d+)\//).map(Number); return [u.split('/').slice(5).join('/'), +(w / h).toFixed(4)]; });
	delete p.imgs;
});
writeFileSync(file, JSON.stringify(P, null, '\t'));
console.log(P.reduce((n, p) => n + p.all.length, 0), 'photos');
