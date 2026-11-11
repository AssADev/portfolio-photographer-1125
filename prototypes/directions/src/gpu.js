// A tiny dedicated WebGPU engine : fluid solver (compute), photo sheets, 35mm ribbon, gels, one composite.
import common from './common.wgsl?raw';
import compositeSrc from './composite.wgsl?raw';
import filmSrc from './film.wgsl?raw';
import fluidSrc from './fluid.wgsl?raw';
import sheetsSrc from './sheets.wgsl?raw';
import utilSrc from './util.wgsl?raw';

export const LAYER_W = 832;
export const LAYER_H = 1248;
const MIPS = 8;
const MAX = { splats: 24, inst: 40, frames: 48, gels: 24 };

export async function createEngine(canvas, layers) {
	const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
	if (!adapter) return null;
	const device = await adapter.requestDevice();
	const ctx = canvas.getContext('webgpu');
	const format = navigator.gpu.getPreferredCanvasFormat();
	ctx.configure({ device, format, alphaMode: 'opaque' });
	device.addEventListener('uncapturederror', (e) => console.error('[webgpu]', e.error.message));

	const B = GPUBufferUsage, T = GPUTextureUsage;
	const buf = (size, usage) => device.createBuffer({ size, usage: usage | B.COPY_DST });
	const uBuf = buf(272, B.UNIFORM);
	const bufs = {
		splats: buf(MAX.splats * 48, B.STORAGE), inst: buf(MAX.inst * 48, B.STORAGE),
		frames: buf(MAX.frames * 32, B.STORAGE), gels: buf(MAX.gels * 48, B.STORAGE)
	};
	const smp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 8 });
	const lin = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });

	const mod = (code) => device.createShaderModule({ code });
	const m = { fluid: mod(common + fluidSrc), sheets: mod(common + sheetsSrc), film: mod(common + filmSrc), comp: mod(common + compositeSrc), util: mod(utilSrc) };
	const compute = (entryPoint) => device.createComputePipeline({ layout: 'auto', compute: { module: m.fluid, entryPoint } });
	const render = (module, vs, fs, target, extra = {}) =>
		device.createRenderPipeline({ layout: 'auto', vertex: { module, entryPoint: vs }, fragment: { module, entryPoint: fs, targets: [target] }, ...extra });

	const over = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } };
	const multiply = { color: { srcFactor: 'dst', dstFactor: 'zero' }, alpha: { srcFactor: 'one', dstFactor: 'zero' } };

	const FV = GPUShaderStage.VERTEX, FF = GPUShaderStage.FRAGMENT;
	const filmLayout = device.createBindGroupLayout({ entries: [
		{ binding: 0, visibility: FV | FF, buffer: { type: 'uniform' } },
		{ binding: 1, visibility: FV | FF, buffer: { type: 'read-only-storage' } },
		{ binding: 2, visibility: FF, sampler: {} },
		{ binding: 3, visibility: FF, texture: { viewDimension: '2d-array' } },
		{ binding: 4, visibility: FF, texture: {} }
	] });
	const filmPL = device.createPipelineLayout({ bindGroupLayouts: [filmLayout] });

	const P = {
		advectVel: compute('advectVel'), divergence: compute('divergence'), jacobi: compute('jacobi'), project: compute('project'), advectDye: compute('advectDye'),
		sheets: render(m.sheets, 'vs', 'fs', { format: 'rgba8unorm', blend: over }),
		film: render(m.film, 'vs', 'fs', { format: 'rgba8unorm' }, {
			layout: filmPL, multisample: { count: 4, alphaToCoverageEnabled: true },
			depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' }
		}),
		shadow: render(m.film, 'vsShadow', 'fsShadow', { format: 'rgba8unorm', blend: multiply }, { layout: filmPL }),
		blurX: render(m.util, 'vs', 'blurX', { format: 'rgba8unorm' }), blurY: render(m.util, 'vs', 'blurY', { format: 'rgba8unorm' }),
		copy: render(m.util, 'vs', 'copy', { format: 'rgba8unorm' }),
		comp: render(m.comp, 'vs', 'fs', { format })
	};
	const bg = (pipe, entries) => device.createBindGroup({
		layout: pipe.getBindGroupLayout(0),
		entries: Object.entries(entries).map(([b, r]) => ({ binding: +b, resource: r }))
	});
	const R = (b) => ({ buffer: b });

	// Photos :
	const photos = device.createTexture({ size: [LAYER_W, LAYER_H, layers], format: 'rgba8unorm', mipLevelCount: MIPS, usage: T.TEXTURE_BINDING | T.COPY_DST | T.RENDER_ATTACHMENT });
	const photosView = photos.createView({ dimension: '2d-array' });
	const setPhoto = (layer, source) => {
		device.queue.copyExternalImageToTexture({ source }, { texture: photos, origin: [0, 0, layer] }, [LAYER_W, LAYER_H]);
		const enc = device.createCommandEncoder();
		for (let i = 1; i < MIPS; i++) {
			const view = (l) => photos.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: l, mipLevelCount: 1 });
			draw(enc, P.copy, bg(P.copy, { 0: view(i - 1), 1: lin }), view(i), 3);
		}
		device.queue.submit([enc.finish()]);
	};
	const labels = device.createTexture({ size: [1024, 2304], format: 'rgba8unorm', usage: T.TEXTURE_BINDING | T.COPY_DST | T.RENDER_ATTACHMENT });
	const setLabels = (source) => device.queue.copyExternalImageToTexture({ source }, { texture: labels }, [1024, 2304]);

	function draw(enc, pipe, group, view, verts, n = 1, clear = [0, 0, 0, 0]) {
		const p = enc.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: clear }] });
		p.setPipeline(pipe); p.setBindGroup(0, group);
		if (n) p.draw(verts, n);
		p.end();
	}

	// Size dependent resources :
	let S = null;
	const tex = (w, h, f, usage, sampleCount = 1) => device.createTexture({ size: [w, h], format: f, usage, sampleCount });
	const resize = (w, h) => {
		canvas.width = w; canvas.height = h;
		if (S) Object.values(S).flat().forEach((t) => t?.destroy?.());
		const simH = 160, simW = Math.max(48, Math.round((simH * w) / h));
		const dyeView = Math.min(1000, h), dyeW = Math.round((dyeView * w) / h), dyeH = Math.round(dyeView * 1.6);
		const cs = T.TEXTURE_BINDING | T.STORAGE_BINDING;
		S = {
			vel: [0, 1].map(() => tex(simW, simH, 'rgba16float', cs)), prs: [0, 1].map(() => tex(simW, simH, 'rgba16float', cs)), div: tex(simW, simH, 'rgba16float', cs),
			dye: [0, 1].map(() => tex(dyeW, dyeH, 'rgba16float', cs)),
			sheet: tex(w, h, 'rgba8unorm', T.TEXTURE_BINDING | T.RENDER_ATTACHMENT),
			ms: tex(w, h, 'rgba8unorm', T.RENDER_ATTACHMENT, 4), depth: tex(w, h, 'depth24plus', T.RENDER_ATTACHMENT, 4),
			floor: [0, 1].map(() => tex(640, 640, 'rgba8unorm', T.TEXTURE_BINDING | T.RENDER_ATTACHMENT))
		};
		const v = (t) => t.createView();
		const [v0, v1] = S.vel.map(v), [p0, p1] = S.prs.map(v), [d0, d1] = S.dye.map(v), dv = v(S.div), sh = v(S.sheet), [f0, f1] = S.floor.map(v);
		const u = R(uBuf), sp = R(bufs.splats);
		Object.assign(G, {
			simW, simH, dyeW, dyeH, dyeView: dyeH / 1.6, sh, f0, f1, msv: v(S.ms), depthv: v(S.depth),
			// The whole solver always starts from vel[0] and dye[k] :
			advectVel: [d0, d1].map((d) => bg(P.advectVel, { 0: u, 1: sp, 2: lin, 3: v0, 4: d, 6: v1 })),
			divergence: bg(P.divergence, { 0: u, 1: sp, 3: v1, 6: dv }),
			jacobi: [[p0, p1], [p1, p0]].map(([a, b]) => bg(P.jacobi, { 3: a, 4: dv, 6: b })),
			project: bg(P.project, { 3: v1, 4: p0, 6: v0 }),
			advectDye: [[d0, d1], [d1, d0]].map(([a, b]) => bg(P.advectDye, { 0: u, 1: sp, 2: lin, 3: v0, 4: a, 5: sh, 6: b })),
			sheets: bg(P.sheets, { 0: u, 1: R(bufs.inst), 2: smp, 3: photosView }),
			film: device.createBindGroup({ layout: filmLayout, entries: [u, R(bufs.frames), smp, photosView, v(labels)].map((resource, binding) => ({ binding, resource })) }),
			blurX: bg(P.blurX, { 0: f0, 1: lin }), blurY: bg(P.blurY, { 0: f1, 1: lin }),
			comp: [d0, d1].map((d) => bg(P.comp, { 0: u, 1: R(bufs.gels), 2: lin, 3: sh, 4: d, 5: v0, 6: f0 }))
		});
	};
	const G = {};
	let cur = 0;

	const frame = (uniforms, data, count, mode) => {
		device.queue.writeBuffer(uBuf, 0, uniforms);
		for (const k in data) if (data[k]) device.queue.writeBuffer(bufs[k], 0, data[k]);
		const enc = device.createCommandEncoder();
		if (mode === 2) {
			draw(enc, P.shadow, G.film, G.f0, 24 * 6 * 6, count.frames, [1, 1, 1, 1]);
			for (let i = 0; i < 2; i++) { draw(enc, P.blurX, G.blurX, G.f1, 3); draw(enc, P.blurY, G.blurY, G.f0, 3); }
			const p = enc.beginRenderPass({
				colorAttachments: [{ view: G.msv, resolveTarget: G.sh, loadOp: 'clear', storeOp: 'discard', clearValue: [0, 0, 0, 0] }],
				depthStencilAttachment: { view: G.depthv, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard' }
			});
			p.setPipeline(P.film); p.setBindGroup(0, G.film); p.draw(24 * 6 * 6, count.frames); p.end();
		} else {
			draw(enc, P.sheets, G.sheets, G.sh, 22 * 22 * 6, count.inst);
		}
		if (mode === 1) {
			const c = enc.beginComputePass();
			const go = (pipe, group, w, h) => { c.setPipeline(pipe); c.setBindGroup(0, group); c.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8)); };
			go(P.advectVel, G.advectVel[cur], G.simW, G.simH);
			go(P.divergence, G.divergence, G.simW, G.simH);
			for (let i = 0; i < 24; i++) go(P.jacobi, G.jacobi[i & 1], G.simW, G.simH);
			go(P.project, G.project, G.simW, G.simH);
			go(P.advectDye, G.advectDye[cur], G.dyeW, G.dyeH);
			c.end();
			cur ^= 1;
		}
		draw(enc, P.comp, G.comp[cur], ctx.getCurrentTexture().createView(), 3);
		device.queue.submit([enc.finish()]);
	};
	return { device, resize, frame, setPhoto, setLabels, info: G };
}
