import { INKS, PRINT } from './otterPrint';

/** One character (pixels) : the console never sets its own lines closer than 14, hence a drawing of them */
const WIDE = 3.3;
const HIGH = 6;

/** The dark table the print lies on, around it */
const AIR = 14;

const escaped = (characters: string) => characters.replaceAll('&', '&amp;');

/** The instant print, its frame as its picture in characters : one line of text a row, one span an ink */
const print = () => {
	const rows = PRINT.trim().split('\n');
	const width = rows[0].replace(/[A-Z]/g, '').length * WIDE + AIR * 2;
	const height = rows.length * HIGH + AIR * 2;

	const lines = rows.map((row, index) => {
		let column = 0;
		const spans = [...row.matchAll(/([A-Z])([^A-Z]*)/g)].flatMap(([, letter, characters]) => {
			const start = column;
			column += characters.length;
			// (each run set at its own place, whatever the font, the empty ones between them left out)
			return [...characters.matchAll(/[^ ]+/g)].map(({ 0: drawn, index: gap }) => {
				const x = ((start + gap) * WIDE).toFixed(1);
				const length = (drawn.length * WIDE).toFixed(1);
				return `<tspan x="${x}" textLength="${length}" fill="${INKS[letter.charCodeAt(0) - 65]}">${escaped(drawn)}</tspan>`;
			});
		});
		return `<text y="${((index + 0.8) * HIGH).toFixed(1)}">${spans.join('')}</text>`;
	});

	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" rx="4" fill="#1c1b19"/><g transform="translate(${AIR} ${AIR})" font-family="Consolas,Menlo,monospace" font-size="${HIGH}">${lines.join('')}</g></svg>`;

	return { svg, width, height };
};

/** For those who open the console : the otter on an instant print, all in characters, and not a word */
export const greetTheCurious = () => {
	const { svg, width, height } = print();

	// (in base64 : Chrome's console drops the address otherwise)
	console.info(
		'%c ',
		`display:inline-block;font-size:1px;line-height:1px;padding:${height / 2}px ${width / 2}px;background:url("data:image/svg+xml;base64,${btoa(svg)}") center/${width}px ${height}px no-repeat`
	);
};
