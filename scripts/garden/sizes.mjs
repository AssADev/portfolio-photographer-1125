/**
 * The painted sheets at the sizes the site sends (`src/assets/garden/*-1k.webp`), out of those the other scripts bake.
 * A sheet's cell is seen a hundred and seventy pixels wide at most on a dense screen, a hundred on the others : at 4K it
 * held eight hundred. (Run after any of them : `node scripts/garden/sizes.mjs`)
 */
import { OUT, sharp } from './lib.mjs';

const SHEETS = [
	// [from, its colours (else values)]
	['foliage', true],
	['litter', true],
	['meadow', true],
	['insects', true],
	['foliage-detail', false],
	['litter-detail', false],
	['meadow-relief', false]
];

/**
 * Halved again and again, each texel the plain average of four : `resize` weighs the colours by their alpha, and leaves
 * black where nothing is painted (a dark rim around each petal once filtered)
 */
const halve = ({ data, width, height, channels }) => {
	const out = Buffer.alloc((width / 2) * (height / 2) * channels);
	const row = width * channels;
	for (let y = 0; y < height / 2; y++)
		for (let x = 0; x < width / 2; x++)
			for (let c = 0; c < channels; c++) {
				const at = y * 2 * row + x * 2 * channels + c;
				out[(y * (width / 2) + x) * channels + c] = Math.round(
					(data[at] + data[at + channels] + data[at + row] + data[at + row + channels]) / 4
				);
			}
	return { data: out, width: width / 2, height: height / 2, channels };
};

for (const [name, colour] of SHEETS) {
	const { data, info } = await sharp(`${OUT}/${name}.webp`).raw().toBuffer({ resolveWithObject: true });
	let sheet = { data, width: info.width, height: info.height, channels: info.channels };
	while (sheet.width > 1100) sheet = halve(sheet);
	const { width, height, channels } = sheet;
	const file = await sharp(sheet.data, { raw: { width, height, channels } })
		.webp({ quality: colour ? 90 : 86, alphaQuality: 100, effort: 6, exact: true })
		.toFile(`${OUT}/${name}-1k.webp`);
	console.log(`[sizes] ${name}-1k ${width} × ${height}, ${(file.size / 1000).toFixed(0)} kB`);
}
