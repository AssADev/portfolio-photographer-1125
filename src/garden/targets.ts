import { HalfFloatType, LinearFilter, RenderTarget, RepeatWrapping } from 'three/webgpu';

/** A field kept from frame to frame (the wind's push, the tracks in the snow) : the frame before and this one, in turn */
export const trackTargets = (size: number): [RenderTarget, RenderTarget] => {
	const make = () =>
		new RenderTarget(size, size, {
			type: HalfFloatType,
			wrapS: RepeatWrapping,
			wrapT: RepeatWrapping,
			minFilter: LinearFilter,
			magFilter: LinearFilter,
			generateMipmaps: false,
			depthBuffer: false
		});
	return [make(), make()];
};
