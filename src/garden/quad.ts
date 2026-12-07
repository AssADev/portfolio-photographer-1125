/**
 * The CSS `matrix3d` that maps a `width` × `height` box (its top left at 0, 0) onto four points on screen (top left,
 * top right, bottom right, bottom left) : a projective transform, so a link lies exactly over a print in perspective.
 */
export function quadTransform(width: number, height: number, points: [number, number][]) {
	const m = projective(points);
	if (!m) return null;
	const { a, b, d, e, g, h, x0, y0 } = m;

	// Scaled from the box to the unit square, as a column-major 4 × 4
	const matrix = [a / width, d / width, 0, g / width, b / height, e / height, 0, h / height, 0, 0, 1, 0, x0, y0, 0, 1];
	return `matrix3d(${matrix.map((value) => +value.toFixed(8)).join(',')})`;
}

/** The coefficients of the projective map from the unit square onto four points (Heckbert) */
const projective = (points: [number, number][]) => {
	const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = points;
	const dx1 = x1 - x2;
	const dx2 = x3 - x2;
	const dy1 = y1 - y2;
	const dy2 = y3 - y2;
	const sx = x0 - x1 + x2 - x3;
	const sy = y0 - y1 + y2 - y3;
	const det = dx1 * dy2 - dx2 * dy1;
	if (Math.abs(det) < 1e-9) return null;
	const g = (sx * dy2 - dx2 * sy) / det;
	const h = (dx1 * sy - sx * dy1) / det;
	return { a: x1 - x0 + g * x1, b: x3 - x0 + h * x3, d: y1 - y0 + g * y1, e: y3 - y0 + h * y3, g, h, x0, y0 };
};

/** Where a point of a sheet (u across, v down, 0..1) is on screen, the sheet lying over `points` */
export function unitToQuad(points: [number, number][], u: number, v: number): [number, number] {
	const m = projective(points);
	if (!m) return [points[0][0], points[0][1]];
	const w = m.g * u + m.h * v + 1;
	return [(m.a * u + m.b * v + m.x0) / w, (m.d * u + m.e * v + m.y0) / w];
}

/** Whether a point of the screen lies inside a sheet (any polygon : its corners in order) */
export function insideQuad(points: readonly (readonly [number, number])[], x: number, y: number) {
	let result = false;
	for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
		const [xi, yi] = points[i];
		const [xj, yj] = points[j];
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) result = !result;
	}
	return result;
}
