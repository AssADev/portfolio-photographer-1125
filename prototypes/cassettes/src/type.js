// Titles mix two fonts : Roobert, and Romie for what is between <em> and </em>.
export const words = (title) => {
	const out = [];
	let em = false;
	for (const part of title.split(/(<\/?em>)/)) {
		if (part[0] === '<') em = part === '<em>';
		else for (const w of part.trim().split(/\s+/).filter(Boolean)) out.push({ w, em });
	}
	return out;
};
const GAP = 0.22;
const font = (g, em, s) => { g.font = em ? `italic 400 ${s * 1.04}px Romie` : `500 ${s}px Roobert`; g.letterSpacing = `${-s * (em ? 0.02 : 0.045)}px`; };
export const measure = (g, line, s = 100) => line.reduce((x, { w, em }, i) => { font(g, em, s); return x + g.measureText(w).width + (i ? s * GAP : 0); }, 0);
export const write = (g, line, s, x, y) => { for (const { w, em } of line) { font(g, em, s); g.fillText(w, x, y); x += g.measureText(w).width + s * GAP; } };
/** The biggest size at which the title fits in the box, and its lines. An "&" stays with the word that follows. */
export const fit = (g, title, w, h, { max = 1e9, lh = 0.88, lines: most = 9 } = {}) => {
	const list = words(title);
	let best = { s: 0, lines: [list] };
	for (let b = 0; b < 1 << (list.length - 1); b++) {
		const lines = [[list[0]]];
		for (let i = 1; i < list.length; i++) if ((b >> (i - 1)) & 1) lines.push([list[i]]); else lines.at(-1).push(list[i]);
		if (lines.length > most || (lines.length > 1 && lines.some((l) => l.at(-1).w === '&'))) continue;
		const s = Math.min(max, (w / Math.max(...lines.map((l) => measure(g, l)))) * 100, h / (lines.length * lh));
		if (s > best.s * 1.02) best = { s, lines, h: s * lines.length * lh, lh };
	}
	return best;
};
