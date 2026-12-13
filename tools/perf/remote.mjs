/**
 * Drives a device that cannot be inspected from this computer (an iPhone, over the Wi-Fi), through the dev server : on
 * it, open the « Network » address the dev server prints, with `?remote` (https://192.168.….:4321/?remote, its certificate
 * accepted). The page then takes the orders given here, measures the frames drawn while each runs, and shows `?debug`'s
 * meter (what it measures goes to .perf/remote too : `node tools/perf/perf.mjs --remote`).
 *
 *   node tools/perf/remote.mjs                          The devices seen (and the one the orders go to : the last one)
 *   node tools/perf/remote.mjs tour [scenario.json]     Through the site (TOUR, or its own steps), measured step by step
 *   node tools/perf/remote.mjs info                     Its page, its screen, its browser
 *   node tools/perf/remote.mjs logs                     What its console said since the last time asked
 *   node tools/perf/remote.mjs eval "expression"        Run on it, awaited, its value sent back
 *   node tools/perf/remote.mjs navigate /biography      A page brought in by the router (or "a CSS selector" of a link)
 *   node tools/perf/remote.mjs load [/path]             A page loaded whole (as a first visit)
 *   node tools/perf/remote.mjs scroll bottom [ms]       Scrolled to top | bottom | 1200 | +800 | -800 | "a CSS selector"
 *   node tools/perf/remote.mjs click "selector"         An element clicked
 *   node tools/perf/remote.mjs tap 200 400              A finger's tap there (CSS px), on whatever is there (a print...)
 *   node tools/perf/remote.mjs key Escape               A key pressed
 *   node tools/perf/remote.mjs sample 10                Its frames over 10 seconds, left alone
 *   node tools/perf/remote.mjs shot [name]              A picture of its scenes at the screen's own pixels (.perf/shots)
 *   node tools/perf/remote.mjs record 6                 A film of its scenes over 6 seconds (.perf/shots)
 *   node tools/perf/remote.mjs record scroll bottom 5000   … over an order (scroll, navigate, click, sample, eval)
 *
 * Options : --url https://localhost:4321 (the dev server, from here) --device <id> --out .perf --scale 3 (shot, record)
 *
 * A step of a scenario : { "do": "navigate", "arg": "/biography", "duration": 3000, "label": "…" } ({ "steps": [...] })
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { join } from 'node:path';

import { TOKEN_FILE } from './remoteControl.mjs';

const VALUED = ['url', 'device', 'out', 'scale', 'label'];
const argv = process.argv.slice(2);
const options = {};
const words = [];
for (let index = 0; index < argv.length; index++) {
	const arg = argv[index];
	if (!arg.startsWith('--')) words.push(arg);
	else if (arg.includes('=')) options[arg.slice(2, arg.indexOf('='))] = arg.slice(arg.indexOf('=') + 1);
	else if (VALUED.includes(arg.slice(2))) options[arg.slice(2)] = argv[++index];
	else options[arg.slice(2)] = true;
}
const base = options.url ?? (process.env.DEV_HTTP ? 'http://localhost:4321' : 'https://localhost:4321');

/** Through the site as a visitor : the home as it loads, scrolled down and up, a project, the biography (the pond) */
const TOUR = [
	{ do: 'load', arg: '/', label: 'chargement' },
	{ do: 'sample', arg: 10, label: 'accueil (chargement)' },
	{ do: 'scroll', arg: 'bottom', duration: 6000, label: 'accueil ↓' },
	{ do: 'scroll', arg: 'top', duration: 3000, label: 'accueil ↑' },
	{ do: 'navigate', arg: 'a[href^="/projects/"]', label: '→ projet' },
	{ do: 'sample', arg: 5, label: 'projet' },
	{ do: 'scroll', arg: 'bottom', duration: 5000, label: 'projet ↓' },
	{ do: 'navigate', arg: '/biography', label: '→ biographie' },
	{ do: 'sample', arg: 6, label: 'biographie (étang)' },
	{ do: 'scroll', arg: 'bottom', duration: 5000, label: 'biographie ↓' },
	{ do: 'scroll', arg: 'top', duration: 2500, label: 'biographie ↑' },
	{ do: 'navigate', arg: '/', label: '→ accueil' },
	{ do: 'sample', arg: 6, label: 'retour accueil' }
];

const fail = (message) => {
	console.error(`\n✖ ${message}\n`);
	process.exit(1);
};

if (!existsSync(TOKEN_FILE))
	fail('Pas de clé : le serveur de dev ne tourne pas (ou tourne sans le pilotage à distance), relance-le.');
const token = readFileSync(TOKEN_FILE, 'utf8').trim();

/** A request to the dev server (its certificate, made for development, is not checked) */
const call = (method, path, body) =>
	new Promise((resolve, reject) => {
		const target = new URL(path, base);
		const request = (target.protocol === 'https:' ? https : http).request(
			target,
			{
				method,
				rejectUnauthorized: false,
				headers: { 'content-type': 'application/json', 'x-remote-token': token }
			},
			(response) => {
				let text = '';
				response.setEncoding('utf8');
				response.on('data', (chunk) => (text += chunk));
				response.on('end', () => {
					try {
						resolve({ status: response.statusCode, body: text ? JSON.parse(text) : null });
					} catch {
						resolve({ status: response.statusCode, body: text });
					}
				});
			}
		);
		request.on('error', (error) =>
			reject(new Error(`le serveur de dev ne répond pas à ${base} (${error.message})`))
		);
		request.end(body ? JSON.stringify(body) : undefined);
	});

/** How long an order may take before it is given up : its own duration, and the time to come and go */
const timeoutOf = (command) => {
	if (command.do === 'sample') return Number(command.arg ?? 5) * 1000 + 20000;
	if (command.do === 'wait') return Number(command.arg ?? 1000) + 20000;
	if (command.do === 'scroll') return (command.duration ?? 2000) + 20000;
	if (command.do === 'load') return 20000;
	// (its steps, then the film sent over the Wi-Fi)
	if (command.do === 'record')
		return (
			Number(command.arg ?? 0) * 1000 +
			(command.steps ?? []).reduce((sum, step) => sum + timeoutOf(step), 0) +
			60000
		);
	// (a page loaded whole first : its loader, its islands, over the Wi-Fi in development)
	return 45000;
};

const send = async (command) => {
	const { status, body } = await call('POST', '/__remote/send', {
		device: options.device,
		command,
		timeout: timeoutOf(command)
	});
	if (status === 403) fail('Clé refusée : le serveur de dev a redémarré entre-temps ? relance la commande.');
	if (status === 404 && body?.error) fail(body.error);
	if (status !== 200) fail(`Le serveur de dev a répondu ${status} : ${JSON.stringify(body)}`);
	return body;
};

const summary = (frames) =>
	frames
		? `${frames.fps ?? '—'} img/s · p95 ${frames.p95 ?? '—'} ms · pire ${frames.worst ?? '—'} ms · ${frames.missed ?? '—'} ratée(s) · ${frames.long} > 50 ms` +
			(frames.gpu !== null ? ` · GPU ${frames.gpu} ms` : '') +
			(frames.scenes?.length ? ` · ${frames.scenes.join(', ')}` : '')
		: '';

const [action, ...rest] = words;

try {
	// The devices seen
	if (!action || action === 'devices') {
		const { body: devices } = await call('GET', '/__remote/devices');
		if (!devices.length)
			fail(
				'Aucun appareil : ouvre le site avec ?remote sur le téléphone, par l’adresse « Network » du serveur de dev.'
			);
		devices.forEach((device, index) =>
			console.log(
				`${index ? '  ' : '→ '}${device.id}  ${device.name}  ${device.page}  ` +
					(device.listening ? 'à l’écoute' : `vu il y a ${device.seconds} s`) +
					(device.queued ? ` · ${device.queued} ordre(s) en attente` : '')
			)
		);
		process.exit(0);
	}

	// Through the site, step by step
	if (action === 'tour') {
		const steps = rest[0] ? JSON.parse(readFileSync(rest[0], 'utf8')).steps : TOUR;
		const { value: device } = await send({ do: 'info' });
		console.log(`${device.agent}\nÉcran ${device.screen} · ${device.cores ?? '?'} cœurs\n`);
		await send({ do: 'logs' });
		const rows = [];
		for (const step of steps) {
			const { label, ...command } = step;
			const answer = await send(command);
			console.log(
				`${answer.ok ? '✓' : '✖'} ${label ?? command.do}  ${answer.ok ? summary(answer.frames) : answer.error}`
			);
			rows.push({
				label: label ?? command.do,
				...command,
				ok: answer.ok,
				error: answer.error,
				page: answer.page,
				frames: answer.frames
			});
		}
		const logs = (await send({ do: 'logs' })).value ?? [];
		console.log();
		console.table(
			rows
				.filter((row) => row.do !== 'load')
				.map(({ label, frames }) => ({
					étape: label,
					secondes: frames?.seconds,
					'img/s': frames?.fps,
					'p95 (ms)': frames?.p95,
					'pire (ms)': frames?.worst,
					'ratées (> 25 ms)': frames?.missed,
					'> 50 ms': frames?.long,
					'GPU (ms)': frames?.gpu ?? '—'
				}))
		);
		const errors = logs.filter((line) => /^\[(error|exception|rejet)/.test(line));
		console.log(
			errors.length
				? `Erreurs (${errors.length}) :\n  ${errors.slice(0, 15).join('\n  ')}`
				: 'Aucune erreur dans la console.'
		);
		const folder = join(
			options.out ?? '.perf',
			`${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-remote`
		);
		mkdirSync(folder, { recursive: true });
		writeFileSync(join(folder, 'report.json'), JSON.stringify({ device, steps: rows, logs }, null, '\t'));
		console.log(`\nRapport : ${join(folder, 'report.json')}`);
		process.exit(0);
	}

	// One order
	const parse = ([name, ...words]) => {
		const command = { do: name };
		if (name === 'scroll') {
			command.arg =
				/^-?\d+$/.test(words[0] ?? '') && !/^[+-]/.test(words[0]) ? Number(words[0]) : (words[0] ?? 'bottom');
			if (words[1]) command.duration = Number(words[1]);
		} else if (name === 'sample' || name === 'wait')
			command.arg = Number(words[0] ?? (name === 'sample' ? 5 : 1000));
		else if (name === 'record') {
			// (a film over seconds, or over an order)
			if (/^\d+(\.\d+)?$/.test(words[0] ?? '')) command.arg = Number(words[0]);
			else if (words.length) command.steps = [parse(words)];
			else command.arg = 5;
			if (options.label) command.label = options.label;
		} else if (words.length) command.arg = words.join(' ');
		if ((name === 'shot' || name === 'record') && options.scale) command.scale = Number(options.scale);
		return command;
	};
	const answer = await send(parse([action, ...rest]));
	if (!answer.ok) fail(answer.error);
	if (action === 'logs') console.log(answer.value.length ? answer.value.join('\n') : '(rien dans la console)');
	else if (answer.value !== null && answer.value !== undefined)
		console.log(typeof answer.value === 'string' ? answer.value : JSON.stringify(answer.value, null, 2));
	if (!['info', 'logs', 'shot'].includes(action)) console.log(`\n${answer.page} · ${summary(answer.frames)}`);
} catch (error) {
	fail(error.message);
}
