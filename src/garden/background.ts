import type { Renderer } from './Renderer';

type Pipelines = Record<string, (...args: unknown[]) => unknown>;

/**
 * Draws as `draw` does, its pipelines made off the GPU's own thread (`createRenderPipelineAsync`) : nothing is held up
 * while their shaders compile, and what has no pipeline yet is not drawn. Resolves once they are all there : drawn
 * again, it draws at once. (Three makes them so only for `compileAsync`, which builds its own render context : into a
 * render target, the pipelines it made did not fit the ones drawn later, and broke them.)
 */
export async function drawnInBackground(renderer: Renderer, draw: () => void) {
	const pipelines = (renderer as unknown as { _pipelines: Pipelines })._pipelines;
	const made: Promise<unknown>[] = [];
	const own = pipelines._getRenderPipeline;
	const ownProperty = Object.hasOwn(pipelines, '_getRenderPipeline');
	// (`_getRenderPipeline(renderObject, vertex, fragment, cacheKey, promises)` : given a list, it makes it asynchronously)
	pipelines._getRenderPipeline = function (this: unknown, ...args: unknown[]) {
		args[4] ??= made;
		return own.apply(this, args);
	};
	try {
		draw();
	} finally {
		if (ownProperty) pipelines._getRenderPipeline = own;
		else delete pipelines._getRenderPipeline;
	}
	await Promise.all(made);
}
