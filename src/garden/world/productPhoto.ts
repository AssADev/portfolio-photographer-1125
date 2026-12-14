/** The widest it is drawn at (px) */
const WIDEST = 900;
/** The room kept round the product, a share of the photo's shorter side */
const ROOM = 0.1;

/**
 * A product's picture, cut out, photographed for its print (`aspect` : its width over its height) : stood before a warm
 * studio paper, lit from above, its soft shadow behind it. Drawn once, upside down, as the garden's pictures come
 * (`photoTexture`)
 */
export const drawProduct = (picture: ImageBitmap, aspect: number) => {
	const canvas = document.createElement('canvas');
	const width = Math.min(WIDEST, Math.max(picture.width, picture.height * aspect));
	canvas.width = Math.round(width);
	canvas.height = Math.round(width / aspect);
	const context = canvas.getContext('2d')!;
	const short = Math.min(canvas.width, canvas.height);

	const paper = context.createRadialGradient(
		canvas.width * 0.5,
		canvas.height * 0.6,
		short * 0.1,
		canvas.width * 0.5,
		canvas.height * 0.5,
		Math.hypot(canvas.width, canvas.height) * 0.56
	);
	paper.addColorStop(0, '#e9e1d3');
	paper.addColorStop(0.55, '#d9cebd');
	paper.addColorStop(1, '#b9ab98');
	context.fillStyle = paper;
	context.fillRect(0, 0, canvas.width, canvas.height);

	const room = short * ROOM;
	const scale = Math.min((canvas.width - room * 2) / picture.width, (canvas.height - room * 2) / picture.height);
	const [w, h] = [picture.width * scale, picture.height * scale];
	context.shadowColor = 'rgba(52, 38, 22, 0.5)';
	context.shadowBlur = short * 0.06;
	context.shadowOffsetY = -short * 0.03;
	context.imageSmoothingQuality = 'high';
	context.drawImage(picture, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
	picture.close();
	return canvas;
};
