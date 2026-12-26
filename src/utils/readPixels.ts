/** An image read on the CPU, tiled over, `side` texels across : its `channel` (0..1) at a point. Null if it can't be */
export const readPixels = (image: CanvasImageSource, side: number) => {
	const drawn = document.createElement('canvas');
	drawn.width = drawn.height = side;
	const context = drawn.getContext('2d');
	if (!context) return null;
	context.drawImage(image, 0, 0, side, side);
	const { data } = context.getImageData(0, 0, side, side);
	return (x: number, y: number, channel: number) => {
		const [column, row] = [x, y].map((v) => Math.floor((v - Math.floor(v)) * side) % side);
		return data[(row * side + column) * 4 + channel] / 255;
	};
};
