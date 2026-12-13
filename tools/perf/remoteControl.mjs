import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Where the dev server leaves the key `tools/perf/remote.mjs` sends its orders with (new at each start) */
export const TOKEN_FILE = '.perf/remote-token';

/** How long a device's request for its next order is held open, when there is none yet */
const HOLD = 25000;
/** A device still there : asking for orders, or seen this lately (running a long one) */
const ALIVE = 60000;
/** Where the pictures and films a device takes are kept */
const SHOTS = '.perf/shots';

/**
 * In development : a device opened with `?remote` (an iPhone, over the Wi-Fi) asks the dev server for orders, one after
 * the other, and sends back what each gave ; this computer hands them over with `node tools/perf/remote.mjs`.
 *
 *   GET  /__remote/next?device=…&page=…   the device : its next order (held open until there is one, else 204)
 *   POST /__remote/result                 the device : what an order gave
 *   POST /__remote/upload?name=…          the device : a picture or a film it took (kept in .perf/shots)
 *   GET  /__remote/devices                this computer : the devices seen
 *   POST /__remote/send                   this computer : an order to a device, answered with what it gave
 *
 * The last two need the key of `.perf/remote-token` (the dev server is open to the whole network : no one else on it
 * gives the phone orders)
 */
export function remoteControl() {
	return {
		name: 'remote-control',
		apply: 'serve',
		configureServer(server) {
			const token = randomBytes(16).toString('hex');
			mkdirSync('.perf', { recursive: true });
			writeFileSync(TOKEN_FILE, token);

			/** @type {Map<string, { id: string, agent: string, page: string, seen: number, queue: object[], waiting: import('node:http').ServerResponse | null, timer?: NodeJS.Timeout }>} */
			const devices = new Map();
			/** @type {Map<string, (result: object) => void>} */
			const pending = new Map();

			const json = (res, status, body) => {
				res.statusCode = status;
				res.setHeader('content-type', 'application/json');
				res.setHeader('cache-control', 'no-store');
				res.end(JSON.stringify(body));
			};
			const readBody = (req) =>
				new Promise((resolve) => {
					let body = '';
					req.on('data', (chunk) => {
						body += chunk;
						if (body.length > 2000000) req.destroy();
					});
					req.on('end', () => {
						try {
							resolve(JSON.parse(body));
						} catch {
							resolve(null);
						}
					});
				});
			const release = (device, status = 204, body = null) => {
				if (!device.waiting) return;
				clearTimeout(device.timer);
				const res = device.waiting;
				device.waiting = null;
				if (body) json(res, status, body);
				else {
					res.statusCode = status;
					res.end();
				}
			};
			const deliver = (device) => {
				if (!device.waiting || !device.queue.length) return;
				const order = device.queue.shift();
				order.delivered = Date.now();
				release(device, 200, order);
			};
			const alive = (device) => !!device.waiting || Date.now() - device.seen < ALIVE;
			/** The devices, the one the orders go to by default first : still there, then the last seen */
			const ranked = () =>
				[...devices.values()].sort((a, b) => Number(alive(b)) - Number(alive(a)) || b.seen - a.seen);
			const describe = (agent) => {
				const model = /iPhone|iPad|Android[^;)]*/.exec(agent)?.[0] ?? 'navigateur';
				const os = /OS (\d+[_\d]*)/.exec(agent)?.[1]?.replaceAll('_', '.');
				return os ? `${model} (iOS ${os})` : model;
			};

			server.middlewares.use('/__remote', async (req, res) => {
				const url = new URL(req.url ?? '/', 'http://localhost');
				const route = `${req.method} ${url.pathname}`;

				// The device's side
				if (route === 'GET /next') {
					const id = (url.searchParams.get('device') ?? '').replace(/[^a-z0-9]/gi, '').slice(0, 16);
					if (!id) return json(res, 400, { error: 'device' });
					let device = devices.get(id);
					if (!device) {
						device = { id, agent: '', page: '', seen: 0, queue: [], waiting: null };
						devices.set(id, device);
						server.config.logger.info(
							`[remote] appareil connecté (${id}) : ${describe(req.headers['user-agent'] ?? '')}`
						);
					}
					device.agent = req.headers['user-agent'] ?? '';
					device.page = url.searchParams.get('page') ?? '';
					device.seen = Date.now();
					// (a page that loaded again asks while the former one's request is still open)
					release(device);
					device.waiting = res;
					device.timer = setTimeout(() => release(device), HOLD);
					// (the device gone : its page closed, reloaded, or Safari put in the background)
					res.on('close', () => {
						if (device.waiting === res) {
							clearTimeout(device.timer);
							device.waiting = null;
						}
					});
					deliver(device);
					return;
				}
				if (route === 'POST /upload') {
					const name = (url.searchParams.get('name') ?? '')
						.replace(/[^\w.-]+/g, '-')
						.replace(/^\.+/, '')
						.slice(0, 80);
					if (!/\.(png|jpe?g|mp4|webm)$/.test(name)) return json(res, 400, { error: 'nom' });
					const chunks = [];
					let size = 0;
					req.on('data', (chunk) => {
						size += chunk.length;
						if (size > 80e6) req.destroy();
						else chunks.push(chunk);
					});
					req.on('end', () => {
						mkdirSync(SHOTS, { recursive: true });
						const path = join(SHOTS, name);
						writeFileSync(path, Buffer.concat(chunks));
						json(res, 200, { path });
					});
					return;
				}
				if (route === 'POST /result') {
					const result = await readBody(req);
					if (result?.id) pending.get(result.id)?.(result);
					res.statusCode = 204;
					res.end();
					return;
				}

				// This computer's side
				if (req.headers['x-remote-token'] !== token) return json(res, 403, { error: 'clé' });
				if (route === 'GET /devices') {
					return json(
						res,
						200,
						ranked()
							.filter((device) => Date.now() - device.seen < 15 * 60000)
							.map(({ id, agent, page, seen, queue, waiting }) => ({
								id,
								name: describe(agent),
								agent,
								page,
								seconds: Math.round((Date.now() - seen) / 1000),
								listening: !!waiting,
								queued: queue.length
							}))
					);
				}
				if (route === 'POST /send') {
					const { device: wanted, command, timeout = 30000 } = (await readBody(req)) ?? {};
					if (!command?.do) return json(res, 400, { ok: false, error: 'pas d’ordre' });
					const device = wanted ? devices.get(wanted) : ranked()[0];
					if (!device)
						return json(res, 404, {
							ok: false,
							error: 'aucun appareil : ouvre le site avec ?remote sur le téléphone (par l’adresse « Network » du serveur de dev)'
						});
					const order = { ...command, id: randomBytes(6).toString('hex') };
					const result = await new Promise((resolve) => {
						const timer = setTimeout(() => {
							pending.delete(order.id);
							device.queue = device.queue.filter((each) => each !== order);
							const seconds = Math.round(timeout / 1000);
							resolve({
								ok: false,
								error: order.delivered
									? `reçu par l’appareil il y a ${Math.round((Date.now() - order.delivered) / 1000)} s, pas de réponse depuis (encore en cours ? réponse perdue en route ?)`
									: `jamais reçu en ${seconds} s : l’appareil n’a pas demandé d’ordre depuis ${Math.round((Date.now() - device.seen) / 1000)} s (écran verrouillé ? Safari en arrière-plan ?)`
							});
						}, timeout);
						pending.set(order.id, (answer) => {
							clearTimeout(timer);
							pending.delete(order.id);
							resolve(answer);
						});
						device.queue.push(order);
						deliver(device);
					});
					return json(res, 200, { device: device.id, ...result });
				}
				json(res, 404, { error: route });
			});
		}
	};
}
