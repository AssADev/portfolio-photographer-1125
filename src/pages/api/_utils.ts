import { serializeError } from 'serialize-error';

import { createLogger } from '#lib/logger.ts';

function withCORS(responseInit?: ResponseInit): ResponseInit {
	return {
		...responseInit,
		headers: {
			...responseInit?.headers,
			'Access-Control-Allow-Origin': '*',
			'Access-Control-Allow-Methods': 'OPTIONS, POST, GET',
			'Access-Control-Allow-Headers': 'Content-Type, Authorization'
		}
	};
}

export function json(response: unknown, init?: ResponseInit): Response {
	return new Response(JSON.stringify(response, null, 2), {
		...init,
		headers: { ...init?.headers, 'Content-Type': 'application/json' }
	});
}

export function handleUnexpectedError(_request: Request, error: unknown) {
	try {
		throw error;
	} catch (e) {
		apiLogger.error(e);
	}

	// The details (stack trace...) are only exposed in development :
	return invalidRequestResponse(import.meta.env.DEV ? serializeError(error) : 'Internal Server Error', 500);
}

function invalidRequestResponse(error: unknown, status = 422) {
	return json(
		{
			success: false,
			error
		},
		withCORS({ status })
	);
}

const apiLogger = createLogger('api');
