import { StandardNodeLibrary, Renderer as ThreeRenderer, WebGPUBackend } from 'three/webgpu';

type RendererOptions = {
	canvas: HTMLCanvasElement;
	/** The device of the preflight (`probeGPU`) */
	device: GPUDevice;
	/** See-through where it draws so (the pond, opening over the lawn) */
	alpha?: boolean;
};

/**
 * WebGPU only : `WebGPURenderer` without its WebGL 2 backend, so no silent fallback and no GLSL builder in the bundle.
 * Without WebGPU the pages show their plain fallback.
 */
export class Renderer extends ThreeRenderer {
	public readonly isWebGPURenderer = true;
	public onLost?: (message: string) => void;
	/** The GPU's own timings are read (not everywhere : a feature of the device) */
	public readonly timed: boolean;

	constructor({ canvas, device, alpha = false }: RendererOptions) {
		const parameters = {
			canvas,
			device,
			alpha,
			antialias: false,
			powerPreference: 'high-performance' as const,
			// (how long the GPU takes over a frame : the garden keeps its resolution within what it can draw)
			trackTimestamp: device.features.has('timestamp-query')
		};
		super(new WebGPUBackend(parameters), parameters);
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
