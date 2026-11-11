// WebGPU scene : the room (behind the title), then the cases, the pages, the dust and the enlarged photo (in front of it).
import fluidCode from './fluid.wgsl?raw';
import sceneCode from './scene.wgsl?raw';

export const SIZE = { W: 1.3, H: 1.86, D: 0.26 };
export const BOXES = 34, LEAVES = 26, LEAF = 52, FLOATS = 120;
const FORMAT = 'rgba8unorm-srgb', CELLS = 192;

/** A cube with rounded edges, that the shader sizes : for each vertex, its corner (-1, 0, 1) and its normal. */
function cube() {
	const line = [[-1, 1], [-1, 0.6], [-1, 0], [0, 0], [1, 0], [1, 0.6], [1, 1]];
	const v = [], idx = [];
	for (let a = 0; a < 3; a++) for (const s of [-1, 1]) {
		const b = (a + 1) % 3, c = (a + 2) % 3, base = v.length / 6, n = line.length;
		for (const [x, i] of line) for (const [y, j] of line) {
			const p = [], d = [];
			p[a] = s; p[b] = x; p[c] = y; d[a] = s; d[b] = x * i; d[c] = y * j;
			const l = Math.hypot(...d);
			v.push(...p, ...d.map((w) => w / l));
		}
		for (let i = 0; i < n - 1; i++) for (let j = 0; j < n - 1; j++) {
			const o = base + i * n + j, f = [o, o + n, o + 1, o + 1, o + n, o + n + 1];
			idx.push(...(s > 0 ? f : f.reverse()));
		}
	}
	return { v: new Float32Array(v), idx: new Uint16Array(idx) };
}

export async function createEngine(front, back, { layers, w: tw, h: th, dust }) {
	const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
	if (!adapter) return null;
	const device = await adapter.requestDevice();
	device.addEventListener('uncapturederror', (e) => console.error('[webgpu]', e.error.message));
	const format = navigator.gpu.getPreferredCanvasFormat();
	const ctx = front.getContext('webgpu'), ctxB = back.getContext('webgpu');
	ctx.configure({ device, format, alphaMode: 'premultiplied' });
	ctxB.configure({ device, format, alphaMode: 'opaque' });

	const B = GPUBufferUsage, T = GPUTextureUsage, { VERTEX: SV, FRAGMENT: SF, COMPUTE: SC } = GPUShaderStage, q = device.queue;
	const buf = (size, usage) => device.createBuffer({ size, usage: usage | B.COPY_DST });
	const uBuf = buf(FLOATS * 4, B.UNIFORM), fBuf = buf(48, B.UNIFORM), bBuf = buf(BOXES * 112, B.STORAGE), lBuf = buf(LEAVES * LEAF * 4, B.STORAGE), mBuf = buf(dust * 32, B.STORAGE);
	const cells = [16, 16, 4, 4].map((n) => buf(CELLS * CELLS * n, B.STORAGE));
	const mesh = cube();
	const vBuf = buf(mesh.v.byteLength, B.VERTEX), iBuf = buf(mesh.idx.byteLength + (mesh.idx.byteLength % 4), B.INDEX);
	q.writeBuffer(mBuf, 0, Float32Array.from({ length: dust * 8 }, (_, i) => [(Math.random() - 0.5) * 9, Math.random() * 4.6 - 1, Math.random() * 5.2 - 1.4, Math.random(), 0, 0, 0, 0][i % 8]));
	q.writeBuffer(vBuf, 0, mesh.v);
	q.writeBuffer(iBuf, 0, mesh.idx);

	const mips = (w, h) => Math.max(1, Math.floor(Math.log2(Math.max(w, h))) - 1);
	const texture = (w, h, n = 1) => device.createTexture({ size: [w, h, n], format: FORMAT, mipLevelCount: mips(w, h), usage: T.TEXTURE_BINDING | T.COPY_DST | T.RENDER_ATTACHMENT });
	const art = texture(tw, th, layers);
	const smp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 8 });
	const smpMip = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
	const none = texture(1, 1);

	const scene = device.createShaderModule({ code: sceneCode }), liquid = device.createShaderModule({ code: fluidCode });
	const L0 = device.createBindGroupLayout({ entries: [
		{ binding: 0, visibility: SV | SF, buffer: {} },
		{ binding: 1, visibility: SV | SF, buffer: { type: 'read-only-storage' } },
		{ binding: 2, visibility: SV | SF, buffer: { type: 'read-only-storage' } },
		{ binding: 3, visibility: SF, sampler: {} },
		{ binding: 4, visibility: SF, texture: { viewDimension: '2d-array' } },
		{ binding: 5, visibility: SF, texture: {} },
		{ binding: 6, visibility: SF, texture: { viewDimension: '2d-array' } },
		{ binding: 7, visibility: SV, buffer: { type: 'read-only-storage' } }
	] });
	const L1 = device.createBindGroupLayout({ entries: [0, 1].map((binding) => ({ binding, visibility: SF, texture: {} })) });
	const LF = device.createBindGroupLayout({ entries: [
		{ binding: 0, visibility: SC, buffer: {} },
		...[1, 2, 3, 4].map((binding) => ({ binding, visibility: SC, buffer: { type: 'storage' } })),
		{ binding: 5, visibility: SC, storageTexture: { access: 'write-only', format: 'rgba16float' } }
	] });
	const lay = (...l) => device.createPipelineLayout({ bindGroupLayouts: l });
	const one = lay(L0), flow = lay(LF);
	const blend = (dstFactor) => ({ color: { srcFactor: 'one', dstFactor }, alpha: { srcFactor: 'one', dstFactor } });
	const over = blend('one-minus-src-alpha');
	const vertex = [{ arrayStride: 24, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32x3' }] }];
	const pipe = (name, { layout = one, write = true, mix, buffers, topology = 'triangle-list', cullMode = 'none', test = 'less' } = {}) => device.createRenderPipelineAsync({
		layout,
		vertex: { module: scene, entryPoint: `vs${name}`, buffers },
		fragment: { module: scene, entryPoint: `fs${name}`, targets: [{ format, blend: mix }] },
		primitive: { topology, cullMode },
		depthStencil: { format: 'depth24plus', depthWriteEnabled: write, depthCompare: test },
		multisample: { count: 4 }
	});
	const [page, shadow, mirror, boxes, leaf, mote, dim, zoom, mip, blow, ...fluid] = await Promise.all([
		device.createRenderPipelineAsync({ layout: one, vertex: { module: scene, entryPoint: 'vsPage' }, fragment: { module: scene, entryPoint: 'fsPage', targets: [{ format }] } }),
		pipe('Shadow', { write: false, mix: over, topology: 'triangle-strip' }),
		pipe('Mirror', { cullMode: 'front', mix: over, buffers: vertex }),
		pipe('Box', { cullMode: 'back', buffers: vertex }),
		pipe('Leaf', { topology: 'triangle-strip' }),
		pipe('Mote', { write: false, mix: blend('one'), topology: 'triangle-strip' }),
		pipe('Dim', { write: false, mix: over, test: 'always' }),
		pipe('Zoom', { layout: lay(L0, L1), write: false, topology: 'triangle-strip', test: 'always' }),
		device.createRenderPipelineAsync({ layout: 'auto', vertex: { module: scene, entryPoint: 'vsMip' }, fragment: { module: scene, entryPoint: 'fsMip', targets: [{ format: FORMAT }] } }),
		device.createComputePipelineAsync({ layout: 'auto', compute: { module: scene, entryPoint: 'blow' } }),
		...['advect', 'diverge', 'even', 'odd', 'project'].map((entryPoint) => device.createComputePipelineAsync({ layout: flow, compute: { module: liquid, entryPoint } }))
	]);

	let color, depth, air, pics = null, G, GB, GF, G1, gw = 2, gh = 2;
	const sharp = [none, none];
	const many = (tex) => (tex ?? none).createView({ dimension: '2d-array' });
	const group = () => {
		if (!air) return;
		const buffers = (l) => l.map(([binding, buffer]) => ({ binding, resource: { buffer } }));
		const rest = [{ binding: 3, resource: smp }, { binding: 5, resource: air.createView() }];
		G = device.createBindGroup({ layout: L0, entries: [...buffers([[0, uBuf], [1, bBuf], [2, lBuf], [7, mBuf]]), ...rest, { binding: 4, resource: many(art) }, { binding: 6, resource: many(pics) }] });
		GB = device.createBindGroup({ layout: blow.getBindGroupLayout(0), entries: [...buffers([[0, uBuf], [8, mBuf]]), ...rest] });
		GF = device.createBindGroup({ layout: LF, entries: [...buffers([[0, fBuf], ...cells.map((c, i) => [i + 1, c])]), rest[1]] });
	};
	const group1 = () => { G1 = device.createBindGroup({ layout: L1, entries: sharp.map((t, binding) => ({ binding, resource: t.createView() })) }); };
	group1();

	const reduce = (tex, layer) => {
		const enc = device.createCommandEncoder();
		for (let l = 1; l < tex.mipLevelCount; l++) {
			const view = (baseMipLevel) => tex.createView({ dimension: '2d', baseMipLevel, mipLevelCount: 1, baseArrayLayer: layer, arrayLayerCount: 1 });
			const p = enc.beginRenderPass({ colorAttachments: [{ view: view(l), loadOp: 'clear', storeOp: 'store' }] });
			p.setPipeline(mip);
			p.setBindGroup(0, device.createBindGroup({ layout: mip.getBindGroupLayout(0), entries: [{ binding: 0, resource: smpMip }, { binding: 1, resource: view(l - 1) }] }));
			p.draw(3);
			p.end();
		}
		q.submit([enc.finish()]);
	};
	const put = (tex, source, layer = 0) => {
		q.copyExternalImageToTexture({ source }, { texture: tex, origin: [0, 0, layer] }, [source.width, source.height]);
		reduce(tex, layer);
		source.close?.();
	};

	return {
		resize(w, h) {
			front.width = back.width = w; front.height = back.height = h;
			color?.destroy(); depth?.destroy(); air?.destroy();
			color = device.createTexture({ size: [w, h], format, sampleCount: 4, usage: T.RENDER_ATTACHMENT });
			depth = device.createTexture({ size: [w, h], format: 'depth24plus', sampleCount: 4, usage: T.RENDER_ATTACHMENT });
			gw = w > h ? CELLS : Math.round((CELLS * w) / h); gh = w > h ? Math.round((CELLS * h) / w) : CELLS;
			air = device.createTexture({ size: [gw, gh], format: 'rgba16float', usage: T.TEXTURE_BINDING | T.STORAGE_BINDING });
			group();
		},
		setSleeve: (layer, bitmap) => put(art, bitmap, layer),
		/** Room for the photos of a project, `size` pixels for their longest side. */
		openPhotos(n, size) { pics?.destroy(); pics = texture(size, size, Math.max(2, n)); group(); return pics; },
		setPhoto(album, layer, source) { if (album === pics) put(pics, source, layer); },
		closePhotos() { pics?.destroy(); pics = null; group(); },
		setSharp(i, bitmap) {
			if (sharp[i] !== none) sharp[i].destroy();
			sharp[i] = bitmap ? texture(bitmap.width, bitmap.height) : none;
			if (bitmap) put(sharp[i], bitmap);
			group1();
		},
		/** The sharp version of the second photo becomes the first. */
		swapSharp() { if (sharp[0] !== none) sharp[0].destroy(); sharp[0] = sharp[1]; sharp[1] = none; group1(); },
		frame(U, F, data, pages, leaves, show) {
			F[0] = gw; F[1] = gh;
			q.writeBuffer(uBuf, 0, U); q.writeBuffer(fBuf, 0, F); q.writeBuffer(bBuf, 0, data);
			if (leaves) q.writeBuffer(lBuf, 0, pages, 0, leaves * LEAF);
			const enc = device.createCommandEncoder();
			const c = enc.beginComputePass(), gx = Math.ceil(gw / 8), gy = Math.ceil(gh / 8);
			c.setBindGroup(0, GF);
			for (const i of [0, 1, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 4]) { c.setPipeline(fluid[i]); c.dispatchWorkgroups(gx, gy); }
			c.setPipeline(blow); c.setBindGroup(0, GB); c.dispatchWorkgroups(Math.ceil(dust / 64)); c.end();
			const b = enc.beginRenderPass({ colorAttachments: [{ view: ctxB.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }] });
			b.setPipeline(page); b.setBindGroup(0, G); b.draw(3); b.end();
			const p = enc.beginRenderPass({
				colorAttachments: [{ view: color.createView(), resolveTarget: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'discard', clearValue: [0, 0, 0, 0] }],
				depthStencilAttachment: { view: depth.createView(), depthLoadOp: 'clear', depthStoreOp: 'discard', depthClearValue: 1 }
			});
			p.setBindGroup(0, G);
			p.setPipeline(shadow); p.draw(4, 2);
			p.setVertexBuffer(0, vBuf); p.setIndexBuffer(iBuf, 'uint16');
			if (show.mirror) { p.setPipeline(mirror); p.drawIndexed(mesh.idx.length, BOXES); }
			p.setPipeline(boxes); p.drawIndexed(mesh.idx.length, BOXES);
			if (leaves) { p.setPipeline(leaf); p.draw(54, leaves); }
			p.setPipeline(mote); p.draw(4, dust);
			if (show.zoom) { p.setPipeline(dim); p.draw(3); p.setPipeline(zoom); p.setBindGroup(1, G1); p.draw(4); }
			p.end();
			q.submit([enc.finish()]);
		}
	};
}
