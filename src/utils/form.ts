import { defineRule } from 'vee-validate';

import { fieldDate, parseFieldDate } from '#utils/formatDate.ts';
import { t } from '#utils/i18n.ts';

type ValidatorFn = Parameters<typeof defineRule>[1];

type FieldOptions = { error?: boolean; required?: boolean; min?: string; max?: string };

// Validators :
export const is =
	<T>(correct: T): ValidatorFn =>
	(val: unknown) =>
		val === correct;

export const required: ValidatorFn = (val: unknown) => (val != null && val !== '') || t('formRuleRequired');

export const email: ValidatorFn = (val: unknown, p, ctx) => {
	const r = required(val, p, ctx);
	if (r !== true) return r;
	return (
		(typeof val === 'string' &&
			/^(([^<>()[\]\\.,;:\s@"]+(\.[^<>()[\]\\.,;:\s@"]+)*)|(".+"))@((\[[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\])|(([a-zA-Z\-0-9]+\.)+[a-zA-Z]{2,}))$/.test(
				val.toLowerCase()
			)) ||
		t('formRuleEmail')
	);
};

/** A day kept free ahead : none is booked further (years) ; a mistyped year (« 34444 ») is past it too */
const YEARS_AHEAD = 3;
const lastDay = () => {
	const day = new Date();
	day.setFullYear(day.getFullYear() + YEARS_AHEAD);
	return day;
};

const sessionDate: ValidatorFn = (val: unknown) => {
	if (!val) return true;
	const date = parseFieldDate(val as string);
	const today = new Date();
	today.setHours(0, 0, 0, 0);

	if (date && date < today) return t('formRuleMinDate');
	if (!date || date > lastDay()) return t('formRuleMaxDate');
	return true;
};

export const url: ValidatorFn = (val: unknown) => {
	if (!val || val === '') return true;

	return (
		(typeof val === 'string' &&
			/^(https?:\/\/)?(www\.)?[-a-zA-Z0-9@:%._\+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b([-a-zA-Z0-9()@:%_\+.~#?&//=]*)$/.test(
				val.toLowerCase()
			)) ||
		t('formRuleUrl')
	);
};

// Rules :
defineRule('required', required);
defineRule('email', email);
defineRule('sessionDate', sessionDate);
defineRule('url', url);

// Map to props :
export const mapToProps = (
	label: string | undefined = undefined,
	{ error = true, required = false, min = undefined, max = undefined }: FieldOptions = {}
) => ({
	props: (state: { errors: string[] }) => {
		const o: Record<string, unknown> = { label };
		if (error) o.error = state.errors.join(', ');
		if (required) {
			o.ariaRequired = true;
			o.required = true;
		}
		if (min) o.min = min;
		// (a year of four digits, no more : the browser's own field stops there)
		if (max) o.max = max;
		return o;
	},
	label
});

// Fields Configuration :
const defaultFieldConfig: Record<string, { validation?: string; options?: FieldOptions; autocomplete?: string }> = {
	identity: { validation: 'required', options: { required: true }, autocomplete: 'name' },
	email: { validation: 'email', options: { required: true }, autocomplete: 'email' },
	location: { validation: 'required', options: { required: true }, autocomplete: 'home address-level2' },
	website: { validation: 'url', options: {}, autocomplete: 'off' },
	quote: { validation: 'required', options: { required: true }, autocomplete: 'off' },
	request: { validation: 'required', options: { required: true }, autocomplete: 'off' },
	message: { validation: 'required', options: { required: true }, autocomplete: 'off' },
	services: { validation: 'required', options: { required: true }, autocomplete: 'off' },
	date: {
		validation: 'required|sessionDate',
		options: {
			required: true,
			min: fieldDate(new Date()),
			max: fieldDate(lastDay())
		},
		autocomplete: 'off'
	},
	datetime: {
		validation: 'required|sessionDate',
		options: {
			required: true,
			min: fieldDate(new Date(), true),
			max: fieldDate(lastDay(), true)
		},
		autocomplete: 'off'
	}
};

export const getFieldConfig = (field: {
	name: string;
	validation?: string;
	options?: FieldOptions;
	autocomplete?: string;
}) => {
	const defaultConfig = defaultFieldConfig[field.name] || {};
	return {
		validation: field.validation || defaultConfig.validation,
		options: { ...defaultConfig.options, ...field.options },
		autocomplete: field.autocomplete || defaultConfig.autocomplete
	};
};
