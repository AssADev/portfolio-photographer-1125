// The two popins of the current site : the menu, and the contact forms.
import gsap from 'gsap';
import F from './forms.json';

const $ = (s, e = document) => e.querySelector(s);
const $$ = (s, e = document) => [...e.querySelectorAll(s)];
const two = (n) => String(n).padStart(2, '0');
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const MAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const SOCIALS = [['TikTok', 'https://www.tiktok.com/@teo.gravel'], ['Instagram', 'https://www.instagram.com/teo.gravel/'], ['hello@teogravel.com', 'mailto:hello@teogravel.com']];

export function popins({ t, lang, home }) {
	const inter = $('#inter'), menu = $('#menu'), forms = $('#forms'), talk = $('#talk'), plus = $('#plus');
	let state = null, form = null, tl, rest = 0;

	const reveal = (els, delay = 0) => gsap.fromTo(els, { yPercent: 110 }, { yPercent: 0, duration: 0.75, ease: 'power4.out', stagger: 0.045, delay });
	const masked = (s, c = '') => `<span class="m ${c}"><i>${s}</i></span>`;

	const labels = () => {
		$('.contact', inter).textContent = t().contact;
		$('.action', inter).textContent = form ? t().choices : t().close;
		talk.setAttribute('aria-label', state === 'forms' ? (form ? t().choices : t().close) : t().contact);
		plus.setAttribute('aria-label', state ? t().closeMenu : t().openMenu);
	};

	/** The body follows the height of what it holds. */
	const swap = (html, ready) => {
		const body = $('.body', forms), inn = $('.in', forms);
		const from = body.offsetHeight;
		const put = () => {
			$('.head', forms).innerHTML = html.head;
			$('.content', forms).innerHTML = html.body;
			$('.content', forms).scrollTop = 0;
			ready?.();
			if (!state) { gsap.killTweensOf([body, inn]); gsap.set(body, { clearProps: 'height' }); gsap.set(inn, { opacity: 1 }); return; }
			gsap.fromTo(body, { height: from }, { height: inn.offsetHeight, duration: 0.55, ease: 'power3.inOut', clearProps: 'height' });
			gsap.to(inn, { opacity: 1, duration: 0.35, delay: 0.1 });
		};
		if (state === 'forms') gsap.to(inn, { opacity: 0, duration: 0.2, onComplete: put });
		else put();
	};

	const choices = () => {
		form = null;
		labels();
		const d = F[lang()];
		swap({
			head: `<p class="t20">${masked(d.title)}</p><p class="t14">${d.text}</p>`,
			body: `<ul class="rows picks">${d.forms.map((f, i) => `<li><button data-i="${i}"><span class="top"><b>${f.title}</b><em>/${two(i + 1)}</em></span><span class="t14">${f.text}</span></button></li>`).join('')}</ul>`
		});
	};

	const field = (f, i) => {
		const id = `f-${f.name}`, req = f.name !== 'website';
		const a = `id="${id}" name="${f.name}" ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''} aria-describedby="${id}-e" ${req ? 'aria-required="true"' : ''}`;
		const auto = { identity: 'name', email: 'email' }[f.name] ?? 'off';
		const input = f.type === 'textarea' ? `<textarea ${a}></textarea>`
			: f.type === 'radios' ? `<span class="radios" role="radiogroup" aria-label="${esc(f.label)}">${f.items.map((r, j) => `<span><input type="radio" id="${id}-${j}" name="${f.name}" value="${esc(r)}"><label for="${id}-${j}">${r}</label></span>`).join('')}</span>`
			: f.type === 'date' || f.type === 'datetime' ? `<span class="date"><input type="${f.type === 'date' ? 'date' : 'datetime-local'}" ${a}><span class="ph">${f.placeholder}</span></span>`
			: `<input type="${f.type === 'email' ? 'email' : 'text'}" autocomplete="${auto}" ${a}>`;
		return `<div class="field" data-f="${f.name}"><span class="nb">/${two(i + 1)}</span>${f.type === 'radios' ? `<p class="label">${f.label}</p>` : `<label class="label" for="${id}">${f.label}</label>`}${input}<p class="err" id="${id}-e"></p></div>`;
	};

	const openForm = (i) => {
		form = F[lang()].forms[i];
		labels();
		swap({
			head: `<p class="t20">${masked(form.title)}</p><p class="t14">${form.text}</p>`,
			body: `<form novalidate><div class="fields">${form.inputs.map(field).join('')}</div><button class="submit" type="submit"><span>${form.submit}</span><em></em></button></form>`
		}, () => {
			const el = $('form', forms);
			const value = (n) => new FormData(el).get(n)?.toString().trim() ?? '';
			const error = (f) => {
				const v = value(f.name);
				if (!v) return f.name === 'website' ? '' : t().required;
				if (f.type === 'email' && !MAIL.test(v)) return t().email;
				if (f.name === 'datetime' && new Date(v) < new Date().setHours(0, 0, 0, 0)) return t().date;
				return '';
			};
			const show = (f) => { const e = error(f), b = $(`[data-f="${f.name}"]`, el); b.classList.toggle('bad', !!e); $('.err', b).textContent = e; return !e; };
			const count = () => { $('.submit em', el).textContent = `${two(form.inputs.filter((f) => value(f.name) && !error(f)).length)} /${two(form.inputs.length)}`; };
			count();
			el.addEventListener('input', (e) => {
				e.target.closest('.date')?.classList.toggle('has', !!e.target.value);
				const f = form.inputs.find((x) => x.name === e.target.name);
				if (e.target.closest('.bad')) show(f);
				count();
			});
			el.addEventListener('focusout', (e) => { const f = form?.inputs.find((x) => x.name === e.target.name); if (f && value(f.name)) show(f); });
			el.addEventListener('submit', (e) => {
				e.preventDefault();
				const ok = form.inputs.map(show);
				if (ok.includes(false)) { $(`[name="${form.inputs[ok.indexOf(false)].name}"]`, el).focus(); return; }
				// Nothing leaves this prototype, the real form posts to Web3Forms :
				$('.submit span', el).textContent = t().sending;
				$('.submit', el).disabled = true;
				const who = esc(value('identity')), d = form.done;
				setTimeout(() => swap({ head: `<p class="t20">${masked(d.title)}</p>`, body: `<div class="sent"><p class="t20n">${d.sub.replace('{%i}', `<em>${who}</em>`)}</p><p class="t14">${d.text}</p><p class="t14 note">${t().proto}</p></div>` }), 1600);
			});
		});
	};

	const set = (next) => {
		if (next === state) return;
		const was = state;
		if (!state) rest = inter.offsetWidth;
		if (next && was) { set(null); gsap.delayedCall(0.45, () => set(next)); return; }
		if (next === 'forms') choices();
		state = next;
		labels();
		tl?.kill();
		tl = gsap.timeline();
		inter.classList.toggle('menu', state === 'menu');
		inter.classList.toggle('forms', state === 'forms');
		document.body.classList.toggle('pop', !!state);
		const max = Math.min(365, innerWidth - 2 * parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--gutter')));
		tl.to(inter, { width: state ? max : rest, duration: 0.6, ease: 'power2.inOut', onComplete: () => { if (!state) inter.style.width = ''; } }, 0);
		for (const [d, k] of [[menu, 'menu'], [forms, 'forms']]) {
			d.inert = state !== k;
			if (state === k) {
				tl.set(d, { visibility: 'visible' }, 0).to(d, { clipPath: 'inset(0% 0% 0% 0% round 4px)', duration: 0.75, ease: 'power3.inOut' }, 0.22);
				tl.add(reveal($$('.m > i', d).reverse(), 0), 0.5);
			} else tl.to(d, { clipPath: 'inset(100% 0% 0% 0% round 4px)', duration: 0.5, ease: 'power3.inOut' }, 0).set(d, { visibility: 'hidden' }, 0.5);
		}
	};

	talk.addEventListener('click', () => { if (state === 'menu') return; if (state === 'forms') form ? choices() : set(null); else set('forms'); });
	plus.addEventListener('click', () => set(state ? null : 'menu'));
	forms.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) openForm(+b.dataset.i); });
	menu.addEventListener('click', (e) => { const a = e.target.closest('a[data-home]'); if (a) { e.preventDefault(); set(null); home(); } });

	return {
		state: () => state,
		close: () => set(null),
		build() {
			$('.head .t14', menu).innerHTML = t().desc;
			$('.rows', menu).innerHTML = t().nav.map(([l, h], i) => `<li class="${i ? '' : 'on'}"><a ${h ? `href="${h}" target="_blank" rel="noopener"` : 'href="./" data-home aria-current="page"'}>${masked(l)}</a></li>`).join('');
			$$('.socials').forEach((u) => { u.innerHTML = `<li class="sq"><i></i></li>${SOCIALS.map(([l, h]) => `<li><a href="${h}" target="_blank" rel="noopener">${masked(l)}</a></li>`).join('')}`; });
			$$('.socials').forEach((u) => {
				const sq = $('.sq', u);
				$$('a', u).forEach((a) => a.addEventListener('pointerenter', () => { gsap.to(sq, { y: a.offsetTop + a.offsetHeight / 2 - 2, duration: u.classList.contains('hov') ? 0.35 : 0, ease: 'power2.out', overwrite: true }); u.classList.add('hov'); }));
				u.addEventListener('pointerleave', () => u.classList.remove('hov'));
			});
			labels();
			if (state === 'forms') choices();
		}
	};
}
