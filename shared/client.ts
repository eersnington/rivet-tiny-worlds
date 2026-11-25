import { Effect } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { Api } from "./api.ts";

/**
 * The typed client of the HTTP API. With a pass, every request carries it as
 * a bearer token, so one client acts as one user.
 */
export const makeApiClient = (options: {
	readonly baseUrl?: string;
	readonly pass?: string;
}) =>
	HttpApiClient.make(Api, {
		...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
		transformClient: (client) =>
			options.pass === undefined
				? client
				: HttpClient.mapRequest(
						client,
						HttpClientRequest.bearerToken(options.pass),
					),
	});

export type ApiClient = Effect.Success<ReturnType<typeof makeApiClient>>;
