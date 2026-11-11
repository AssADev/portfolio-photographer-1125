import { defineConfig } from 'vite';

export default defineConfig({
	root: import.meta.dirname,
	base: './',
	publicDir: false,
	// The photos come from the current site, in the size that the page asks for :
	server: { port: +process.env.PORT || 5200, strictPort: true, proxy: { '/cdn': { target: 'https://a.storyblok.com', changeOrigin: true, rewrite: (p) => p.slice(4) } } },
	worker: { format: 'es' },
	build: { target: 'esnext', chunkSizeWarningLimit: 900 }
});
