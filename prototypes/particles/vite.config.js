import { defineConfig } from 'vite';

export default defineConfig({
	root: import.meta.dirname,
	base: './',
	publicDir: false,
	server: { port: 5198, strictPort: true },
	build: { target: 'esnext', chunkSizeWarningLimit: 900 }
});
