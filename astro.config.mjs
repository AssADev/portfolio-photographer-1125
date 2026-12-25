import vue from '@astrojs/vue';
import { storyblok } from '@storyblok/astro';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { defineConfig, envField } from 'astro/config';
import autoprefixer from 'autoprefixer';
import { appendFileSync, mkdirSync } from 'node:fs';
import { argv, cwd, env } from 'node:process';
import { loadEnv } from 'vite';
import svgLoader from 'vite-svg-loader';

import localizedNotFound from './integrations/localizedNotFound';
import storyblokLocales from './integrations/storyblokLocales';
import { remoteControl } from './tools/perf/remoteControl.mjs';
import { freshen, keepStoryblok } from './tools/storyblokLocalCache.mjs';

// Automatically map Storyblok components to their corresponding Astro components
// This creates an object where keys are component names and values are their file paths
const storyblokComponents = Object.fromEntries(
	Object.keys(
		import.meta.glob('./src/storyblok/**/*.astro', {
			query: 'url',
			eager: true,
			import: 'default'
		})
	).map((path) => {
		const match = path.match(/\/src\/storyblok\/(.+?)\.astro$/);
		return match ? [match[1].split('/').pop(), `storyblok/${match[1]}`] : [];
	})
);

// Whether the site is being built, rather than developed :
const building = argv.slice(2).includes('build');

// Load environment variables based on current NODE_ENV :
const { SITE_URL, STORYBLOK_TOKEN } = loadEnv(env.NODE_ENV, cwd(), '');

export default defineConfig({
	// Set the site URL from environment variables :
	site: SITE_URL,

	// Configure integrations :
	integrations: [
		storyblok({
			accessToken: STORYBLOK_TOKEN,
			apiOptions: { cache: { clear: 'auto', type: 'memory' } },

			// Map Storyblok components to Astro components :
			components: storyblokComponents,
			enableFallbackComponent: true,
			customFallbackComponent: 'storyblok/Fallback',

			// Disabled to toggle at runtime on specific header :
			livePreview: false,

			// Disabled to toggle at runtime on specific header :
			bridge: false
		}),
		// Custom integration to handle Storyblok locales :
		storyblokLocales({
			accessToken: STORYBLOK_TOKEN,
			filepath: './src/utils/locales.json',
			translationsFolder: './src/assets/locales/'
		}),
		vue({ appEntrypoint: '/src/scripts/_vueApp.ts', devtools: false }),
		localizedNotFound()
	],

	// Pages are fetched ahead of a click (the `ClientRouter` already does it on hover, written here so the home can ask
	// for the print in the middle too : `astro:prefetch`) :
	prefetch: { prefetchAll: true, defaultStrategy: 'hover' },

	// Built as plain files, every page written once and for all : what changes in Storyblok goes online with the next
	// build. In development, each page is rendered as it is asked for, so a draft shows at once :
	output: building ? 'static' : 'server',
	trailingSlash: building ? 'never' : 'ignore',

	// Keep the HTML-aware whitespace handling (Astro 7 defaults to 'jsx', which strips spaces between elements) :
	compressHTML: true,

	// Define environment variable schema :
	env: {
		schema: {
			// Clients :
			PUBLIC_WEB3FORMS_ACCESS_KEY: envField.string({ context: 'client', access: 'public' }),

			SITE_URL: envField.string({ context: 'client', access: 'public' }),

			// Servers :
			PREVIEW_HOSTS: envField.string({
				context: 'server',
				access: 'public',
				optional: true
			}),

			STORYBLOK_TOKEN: envField.string({ context: 'server', access: 'secret' }),
			STORYBLOK_OAUTH_TOKEN: envField.string({ context: 'server', access: 'secret' }),
			STORYBLOK_SPACE_ID: envField.number({
				context: 'server',
				access: 'secret'
			}),
			STORYBLOK_ASSETS_DOMAIN: envField.string({
				context: 'server',
				access: 'public',
				default: 'a2.storyblok.com',
				optional: true
			})
		}
	},

	// Vite configuration :
	vite: {
		// `astro build` and `astro check`, a Vite cache of their own : run beside the dev server, they rewrote its
		// optimised dependencies under it, and its islands no longer hydrated
		cacheDir: argv.slice(2).some((arg) => arg === 'build' || arg === 'check')
			? 'node_modules/.vite-build'
			: undefined,
		ssr: {
			noExternal: ['gsap']
		},
		plugins: [
			{
				name: 'v-animate-ssr-support',
				transform(code, id) {
					if (!id.endsWith('.vue')) return;

					// Find 'v-animate="..."' and add 'data-v-animate="..."' BEFORE it :
					// This ensures the attribute is exported in SSR for initial CSS styling
					return code.replace(/(v-animate(\.[\w]+)*\s*=\s*['"]([^'"]*)['"])/g, 'data-v-animate="$3" $1');
				}
			},
			// TEMPORARY, to take out for the final release : Storyblok's answers kept ten minutes, in development only
			{
				name: 'storyblok-local-cache',
				apply: 'serve',
				configureServer(server) {
					keepStoryblok();
					server.middlewares.use((req, _res, next) => {
						freshen(req);
						next();
					});
				}
			},
			// In development : what `?debug` measures on a device that cannot be inspected from here (an iPhone), kept in
			// .perf/remote/<visit>.jsonl (`node tools/perf/perf.mjs --remote` reads the last one) :
			{
				name: 'perf-reports',
				apply: 'serve',
				configureServer(server) {
					server.middlewares.use('/__perf', (req, res) => {
						if (req.method !== 'POST') {
							res.statusCode = 405;
							res.end();
							return;
						}
						let body = '';
						req.on('data', (chunk) => {
							body += chunk;
							if (body.length > 100000) req.destroy();
						});
						req.on('end', () => {
							try {
								const line = JSON.parse(body);
								const visit =
									String(line.session)
										.replace(/[^a-z0-9]/gi, '')
										.slice(0, 12) || 'unknown';
								mkdirSync('.perf/remote', { recursive: true });
								appendFileSync(`.perf/remote/${visit}.jsonl`, `${JSON.stringify(line)}\n`);
								if (line.device)
									server.config.logger.info(
										`[perf] mesures reçues (${visit}) : ${line.device.agent}`
									);
							} catch {
								// (not a measure)
							}
							res.statusCode = 204;
							res.end();
						});
					});
				}
			},
			// In development : a device opened with `?remote` driven from this computer (`node tools/perf/remote.mjs`) :
			remoteControl(),
			// HTTPS in development (the camera, the clipboard...), but for the automated previews (DEV_HTTP=1) :
			...(env.DEV_HTTP ? [] : [basicSsl()]),
			svgLoader({
				svgoConfig: {
					plugins: [
						{
							name: 'preset-default',
							params: { overrides: { removeViewBox: false, cleanupIds: false } }
						},
						{
							name: 'addAttributesToSVGElement',
							params: {
								attributes: [{ focusable: 'false', 'aria-hidden': 'true' }]
							}
						}
					]
				}
			})
		],
		css: {
			postcss: {
				plugins: [autoprefixer({})]
			},
			preprocessorOptions: {
				scss: {
					additionalData: (source, id) => {
						let prepend = '';

						// Avoid circule module loop :
						if (!id.endsWith('.module.scss') && !id.endsWith('app.scss')) {
							prepend += `@use "#styles/tools" as *;`;
						}

						return prepend + source;
					}
				}
			}
		},
		build: {
			cssCodeSplit: true
		}
	}
});
