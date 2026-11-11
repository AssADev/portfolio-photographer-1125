import { defineConfig } from 'vite';

// Produces one self-contained dist/index.html (photos, fonts, shaders and code inlined).
const single = {
	name: 'single-file',
	enforce: 'post',
	generateBundle(_, bundle) {
		const html = bundle['index.html'];
		for (const [k, f] of Object.entries(bundle)) {
			if (f.type === 'chunk') {
				const code = f.code.replaceAll('</script', '<\\/script');
				html.source = html.source.replace(/<script type="module"[^>]*><\/script>/, '').replace('</body>', () => `<script type="module">${code}</script>\n</body>`);
				delete bundle[k];
			} else if (k.endsWith('.css')) {
				html.source = html.source.replace(/<link rel="stylesheet"[^>]*>/, () => `<style>${f.source}</style>`);
				delete bundle[k];
			}
		}
	}
};

export default defineConfig({
	root: import.meta.dirname,
	base: './',
	plugins: [single],
	server: { port: 5199, strictPort: true },
	build: { assetsInlineLimit: 1e8, cssCodeSplit: false, modulePreload: false, target: 'esnext' }
});
