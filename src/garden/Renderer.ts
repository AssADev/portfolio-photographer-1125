import { StandardNodeLibrary, Renderer as ThreeRenderer, WebGLBackend, WebGPUBackend } from 'three/webgpu';

import { type Flow, flowOf } from './flow';
import { hung } from './gpu';

type RendererOptions = {
	canvas: HTMLCanvasElement;
	/** The device of the preflight (`probeGPU`) ; none : WebGL */
	device: GPUDevice | null;
	/** See-through where it draws so (the pond, opening over the lawn) */
	alpha?: boolean;
};

/** WebGPU, or WebGL 2 where the preflight found no device : there it all draws the same */
export class Renderer extends ThreeRenderer {
	public readonly isWebGPURenderer = true;
	public onLost?: (message: string) => void;
	/** The GPU's own timings are read (not everywhere : a feature of the device) */
	public readonly timed: boolean;
	/** Drawn by WebGL */
	public readonly webgl: boolean;
	/** The frames it has given the GPU (none by WebGL : the browser holds them back itself) */
	private readonly flow: Flow | null;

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

		this.flow = device && flowOf(device);
		this.flow?.onStuck.add(this.onStuck);
	}

	/** The GPU has enough before it (a frame drawn now would only wait behind the others), or it is the other scene's turn */
	public get isSwamped() {
		return !!this.flow?.turnsAway(this);
	}

	/** Resolves once the GPU is done with all it was given */
	public async done() {
		const { device, gl } = this.backend as unknown as { device?: GPUDevice; gl?: WebGL2RenderingContext };
		if (!this.webgl) return void (await device?.queue.onSubmittedWorkDone());
		// (one pixel asked back : it can only be given once all is drawn)
		gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
	}

	/** Frames drawn one after the other, outside its loop : each one of its own to the passes, drawn again */
	public turn() {
		(this as unknown as { _nodes: { nodeFrame: { update(): void } } })._nodes.nodeFrame.update();
	}

	/** A frame is drawn, all of its passes */
	public drawn() {
		this.flow?.sent();
	}

	public override setAnimationLoop(callback: Parameters<ThreeRenderer['setAnimationLoop']>[0]) {
		if (!callback) this.flow?.leave(this);
		return super.setAnimationLoop(callback);
	}

	/** Left as it was, it went on hanging the GPU each time the system restarted it, until the system itself went down */
	private readonly onStuck = () => {
		hung();
		this.onLost?.('The GPU hangs');
		(this.backend as unknown as { device?: GPUDevice }).device?.destroy();
	};

	public override async dispose() {
		this.flow?.onStuck.delete(this.onStuck);
		await super.dispose();
	}
}
