// Decoding and sampling away from the page, so that nothing ever interrupts an animation.
import { AUX, sample } from './sample.js';

const cv = new OffscreenCanvas(AUX * 3, AUX);
const g = cv.getContext('2d', { willReadFrequently: true });
const image = async (url, o) => createImageBitmap(await (await fetch(url)).blob(), o);

onmessage = async ({ data: { id, photo, maps: url, count, size } }) => {
	const [bitmap, map] = await Promise.all([image(photo, { resizeWidth: size, resizeHeight: size, resizeQuality: 'high' }), image(url)]);
	g.drawImage(map, 0, 0);
	const d = g.getImageData(0, 0, AUX * 3, AUX).data;
	const maps = new Uint8Array(AUX * AUX * 4);
	const density = new Float32Array(AUX * AUX);
	const cols = new Float64Array(AUX);
	const rows = new Float64Array(AUX);
	let sum = 0;
	for (let y = 0; y < AUX; y++) {
		for (let x = 0; x < AUX; x++) {
			const i = y * AUX + x;
			const s = y * AUX * 3 + x;
			const v = d[(s + AUX * 2) * 4];
			maps.set([d[s * 4], d[(s + AUX) * 4], v, 255], i * 4);
			density[i] = v / 255;
			cols[x] += v;
			rows[y] += v;
			sum += v;
		}
	}
	const edge = (a, q) => {
		let acc = 0;
		return a.findIndex((c) => (acc += c) >= sum * q) / AUX;
	};
	const span = [edge(cols, 0.012), edge(cols, 0.988), edge(rows, 0.006), edge(rows, 0.99)];
	const { uv, mean } = sample(density, AUX, AUX, count);
	postMessage({ id, bitmap, maps, uv, mean, span }, [bitmap, maps.buffer, uv.buffer]);
};
