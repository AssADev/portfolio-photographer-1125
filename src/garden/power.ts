/** What is asked of the GPU to know it : so many texels, each worked at for so many turns */
const SIZE = 384;
const TURNS = [24, 240] as const;
/** What the longer takes over the shorter on an Apple M3 Pro (ms), the scenes set for it */
const REFERENCE = 1.4;
/** Kept for the visit */
const KEPT = 'gpu:power';

const SHADER = /* wgsl */ `
@vertex fn whole(@builtin(vertex_index) i : u32) -> @builtin(position) vec4f {
	return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
@group(0) @binding(0) var<uniform> turns : vec4u;
@fragment fn worked(@builtin(position) at : vec4f) -> @location(0) vec4f {
	var p = at.xy * 0.013;
	var sum = vec4f(0.0);
	for (var i = 0u; i < turns.x; i++) {
		p = vec2f(sin(p.y * 1.7 + sum.x), cos(p.x * 1.3 - sum.y)) + p * 0.71;
		sum += vec4f(fract(p * 3.1), sqrt(abs(p)));
	}
	return sum / f32(turns.x);
}`;

/** The time the GPU takes to draw it (ms), the longer less the shorter : what it takes to ask is in both */
async function timed(device: GPUDevice) {
	device.pushErrorScope('validation');
	const module = device.createShaderModule({ code: SHADER });
	const pipeline = await device.createRenderPipelineAsync({
		layout: 'auto',
		vertex: { module, entryPoint: 'whole' },
		fragment: { module, entryPoint: 'worked', targets: [{ format: 'rgba8unorm' }] }
	});
	const target = device.createTexture({
		size: [SIZE, SIZE],
		format: 'rgba8unorm',
		usage: GPUTextureUsage.RENDER_ATTACHMENT
	});
	const uniforms = TURNS.map((turns) => {
		const buffer = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
		device.queue.writeBuffer(buffer, 0, new Uint32Array([turns, 0, 0, 0]));
		return buffer;
	});
	const groups = uniforms.map((buffer) =>
		device.createBindGroup({
			layout: pipeline.getBindGroupLayout(0),
			entries: [{ binding: 0, resource: { buffer } }]
		})
	);
	const draw = async (group: GPUBindGroup) => {
		const encoder = device.createCommandEncoder();
		const pass = encoder.beginRenderPass({
			colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store' }]
		});
		pass.setPipeline(pipeline);
		pass.setBindGroup(0, group);
		pass.draw(3);
		pass.end();
		const from = performance.now();
		device.queue.submit([encoder.finish()]);
		await device.queue.onSubmittedWorkDone();
		return performance.now() - from;
	};
	const least = [Infinity, Infinity];
	const since = performance.now();
	// (the first ones wake it up : the quickest of each is kept. A slow one is known by its second)
	for (let i = 0; i < 6 && (i < 2 || performance.now() - since < 60); i++)
		for (const k of [0, 1]) least[k] = Math.min(least[k], await draw(groups[k]));
	target.destroy();
	uniforms.forEach((buffer) => buffer.destroy());
	if (await device.popErrorScope()) return null;
	return least[1] - least[0];
}

/**
 * How fast this GPU is : 1 an Apple M3 Pro, 0.1 ten times slower. Its maker tells little (the same name on a laptop's
 * chip and on a tower's card) : it is given something to draw, once, for a few hundredths of a second. None if it can't
 * be told
 */
export async function powerOf(device: GPUDevice): Promise<number | null> {
	try {
		const kept = Number(sessionStorage.getItem(KEPT));
		if (kept > 0) return kept;
	} catch {
		// (no storage : measured each time)
	}
	const time = await Promise.race([
		timed(device).catch(() => null),
		new Promise<null>((resolve) => setTimeout(resolve, 900, null))
	]);
	if (time === null) return null;
	const power = REFERENCE / Math.max(time, 0.02);
	try {
		sessionStorage.setItem(KEPT, power.toFixed(3));
	} catch {
		// (no storage)
	}
	return power;
}
