import { PlaneGeometry } from 'three/webgpu';

const ACROSS = 8;
const ALONG = 8;

/** An insect's wing, from its root out to `reach`, one unit long : arched along its span, its rear edge drooping */
export const wingSheet = (reach: number) =>
	bent(0, reach, (x, y) => (0.16 * Math.sin(x * 2.5) - 0.07 * Math.max(0, 0.1 - y) ** 1.5 * x) * reach);

/** An insect's body, one unit across and long : round over the wings it bears, its sides down to them */
export const bodySheet = () => bent(-0.5, 0.5, (x) => 0.014 - 0.022 * Math.min(1, Math.abs(x) / 0.21) ** 2);

/** A sheet from `x0` to `x1` across, one unit long, raised by `height` (across 0..1 or as it lies, along -0.5..0.5) */
const bent = (x0: number, x1: number, height: (x: number, y: number) => number) => {
	const geometry = new PlaneGeometry(1, 1, ACROSS, ALONG);
	const at = geometry.getAttribute('position');
	for (let i = 0; i < at.count; i++) {
		const across = at.getX(i) + 0.5;
		const x = x0 + (x1 - x0) * across;
		at.setXYZ(i, x, at.getY(i), height(x0 < 0 ? x : across, at.getY(i)));
	}
	geometry.computeVertexNormals();
	return geometry;
};
