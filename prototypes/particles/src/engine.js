// Dedicated WebGPU particle engine : every picture is drawn by the same grains, see sample.js.
import shader from './particles.wgsl?raw';
import { AUX, sample } from './sample.js';

export const TEX = 768;
export async function createEngine(canvas, { layers: nLayers, count }) {
	const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
	if (!adapter) return null;
	const device = await adapter.requestDevice();
	device.addEventListener('uncapturederror', (e) => console.error('[webgpu]', e.error.message));
	const ctx = canvas.getContext('webgpu');
	const format = navigator.gpu.getPreferredCanvasFormat();
	ctx.configure({ device, format, alphaMode: 'opaque' });

	const B = GPUBufferUsage, T = GPUTextureUsage;
	const uBuf = device.createBuffer({ size: 288, usage: B.UNIFORM | B.COPY_DST });
	const layerBuf = device.createBuffer({ size: nLayers * 32, usage: B.STORAGE | B.COPY_DST });
	const uvBuf = device.createBuffer({ size: (nLayers + 1) * count * 4, usage: B.STORAGE | B.COPY_DST });
	const pBuf = device.createBuffer({ size: count * 32, usage: B.STORAGE, mappedAtCreation: true });
	{
		const f = new Float32Array(pBuf.getMappedRange());
		for (let i = 0; i < count; i++) {
			f[i * 8] = (Math.random() - 0.5) * 6;
			f[i * 8 + 1] = (Math.random() - 0.5) * 3.4;
			f[i * 8 + 2] = (Math.random() - 0.5) * 3;
		}
		pBuf.unmap();
	}
	const tex = (s, usage = 0) => device.createTexture({ size: [s, s, nLayers], format: 'rgba8unorm', usage: T.TEXTURE_BINDING | T.COPY_DST | usage });
	const photoTex = tex(TEX, T.RENDER_ATTACHMENT), auxTex = tex(AUX);
	const smp = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });

	const module = device.createShaderModule({ code: shader });
	const over = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } };
	const [sim, draw, bg] = await Promise.all([
		device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'simulate', constants: { COUNT: count, UNIFORM_LAYER: nLayers } } }),
		device.createRenderPipelineAsync({ layout: 'auto', vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [{ format, blend: over }] } }),
		device.createRenderPipelineAsync({ layout: 'auto', vertex: { module, entryPoint: 'vsBg' }, fragment: { module, entryPoint: 'fsBg', targets: [{ format }] } })
	]);
	const group = (pipe, e) => device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: Object.entries(e).map(([binding, resource]) => ({ binding: +binding, resource })) });
	const arr = (t) => t.createView({ dimension: '2d-array' });
	const G = {
		sim: group(sim, { 0: { buffer: uBuf }, 1: { buffer: layerBuf }, 2: { buffer: uvBuf }, 3: { buffer: pBuf }, 4: arr(photoTex), 5: arr(auxTex), 6: smp }),
		draw: group(draw, { 0: { buffer: uBuf }, 7: { buffer: pBuf } }),
		bg: group(bg, { 0: { buffer: uBuf } })
	};

	device.queue.writeBuffer(uvBuf, nLayers * count * 4, sample(null, 1, 1, count).uv);
	const means = new Float32Array(nLayers).fill(0.1);

	return {
		count,
		resize(w, h) { canvas.width = w; canvas.height = h; },
		/** `maps` is RGBA : depth, subject, density. */
		setLayer(l, { bitmap, maps, uv, mean }) {
			means[l] = mean;
			device.queue.writeBuffer(uvBuf, l * count * 4, uv);
			device.queue.writeTexture({ texture: auxTex, origin: [0, 0, l] }, maps, { bytesPerRow: AUX * 4 }, [AUX, AUX]);
			if (bitmap) device.queue.copyExternalImageToTexture({ source: bitmap }, { texture: photoTex, origin: [0, 0, l] }, [TEX, TEX]);
		},
		setFrame(l, { w, h, cx, cy, scale, kind = 0 }) {
			device.queue.writeBuffer(layerBuf, l * 32, new Float32Array([w, h, cx, cy, scale, means[l], kind, 0]));
		},
		frame(U, n) {
			device.queue.writeBuffer(uBuf, 0, U);
			const enc = device.createCommandEncoder();
			const c = enc.beginComputePass();
			c.setPipeline(sim); c.setBindGroup(0, G.sim); c.dispatchWorkgroups(Math.ceil(n / 256)); c.end();
			const p = enc.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0.95, 0.945, 0.93, 1] }] });
			p.setPipeline(bg); p.setBindGroup(0, G.bg); p.draw(3);
			p.setPipeline(draw); p.setBindGroup(0, G.draw); p.draw(3, n);
			p.end();
			device.queue.submit([enc.finish()]);
		}
	};
}
