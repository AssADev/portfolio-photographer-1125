import { StandardNodeLibrary, Renderer as ThreeRenderer, WebGLBackend, WebGPUBackend } from 'three/webgpu';

type RendererOptions = {
	canvas: HTMLCanvasElement;
	/** The device of the preflight (`probeGPU`) ; none : WebGL */
	device: GPUDevice | null;
	/** See-through where it draws so (the pond, opening over the lawn) */
	alpha?: boolean;
};

/**
 * WebGPU, or WebGL 2 where the preflight found no device : there, no compute pass nor indirect drawing (`Grass`), all the
 * rest draws the same.
 */
export class Renderer extends ThreeRenderer {
	public readonly isWebGPURenderer = true;
	public onLost?: (message: string) => void;
	/** The GPU's own timings are read (not everywhere : a feature of the device) */
	public readonly timed: boolean;
	/** Drawn by WebGL */
	public readonly webgl: boolean;

	constructor({ canvas, device, alpha = false }: RendererOptions) {
		const parameters = {
			canvas,
			device: device ?? undefined,
			alpha,
			antialias: false,
			powerPreference: 'high-performance' as const,
			// (how long the GPU takes over a frame : the garden keeps its resolution within what it can draw)
			trackTimestamp: !!device?.features.has('timestamp-query')
		};
		super(device ? new WebGPUBackend(parameters) : new WebGLBackend(parameters), parameters);
		this.webgl = !device;
		this.library = new StandardNodeLibrary();
		this.timed = parameters.trackTimestamp;

		const handleDeviceLost = this.onDeviceLost;
		this.onDeviceLost = (info) => {
			handleDeviceLost.call(this, info);
			console.error('[Garden] Device lost', info.message);
			this.onLost?.(info.message);
		};
	}
}
