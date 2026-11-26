// The browser calls the HTTP API for reads and writes, and connects to the
// World actors itself for live changes. The server says where the engine is,
// and on a cluster it issues the short-lived token for it.

import { BrowserKeyValueStore } from "@effect/platform-browser";
import { Client } from "@rivetkit/effect";
import { Context, Effect, Layer, Schema } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { World } from "../../shared/api.ts";
import { type ApiClient, makeApiClient } from "../../shared/client.ts";

const ClientConfig = Schema.Struct({
	endpoint: Schema.String,
	namespace: Schema.String,
});

/** The server builds `/config.json` from its environment at runtime. */
const fetchClientConfig = Effect.tryPromise(() =>
	fetch("/config.json").then((response) => response.json()),
).pipe(Effect.flatMap(Schema.decodeUnknownEffect(ClientConfig)));

/** A token for the engine, or `null` when it needs none, as on a local engine. */
const fetchToken = async (forceRefresh: boolean): Promise<string | null> => {
	const response = await fetch(forceRefresh ? "/token?refresh" : "/token");
	if (!response.ok) throw new Error(`/token answered ${response.status}`);
	const { token } = (await response.json()) as { token: string | null };
	return token;
};

/**
 * `getToken` must resolve to a nonempty string, so it cannot say "no token".
 * The first read of `/token` decides if the client gets a `getToken` at all.
 */
const getToken: NonNullable<Client.Options["getToken"]> = async ({
	forceRefresh,
}) => {
	const token = await fetchToken(forceRefresh);
	if (token === null) throw new Error("/token has no token");
	return token;
};

const rivetClientLayer = Layer.unwrap(
	Effect.gen(function* () {
		const config = yield* fetchClientConfig;
		const token = yield* Effect.tryPromise(() => fetchToken(false));
		return Client.layer(token === null ? config : { ...config, getToken });
	}).pipe(Effect.orDie),
);

/** The browser's platform: the engine client, HTTP and `localStorage`. A config that cannot load crashes the app. */
export const platformLayer = Layer.mergeAll(
	rivetClientLayer,
	FetchHttpClient.layer,
	BrowserKeyValueStore.layerLocalStorage,
);

/** The HTTP API as one user. Without a pass, only `signIn` works. */
export class Api extends Context.Service<
	Api,
	{ readonly as: (pass?: string) => Effect.Effect<ApiClient> }
>()("tiny-worlds/Api") {
	static readonly layer = Layer.effect(
		Api,
		Effect.gen(function* () {
			const http = yield* HttpClient.HttpClient;
			return Api.of({
				as: (pass) =>
					makeApiClient(pass === undefined ? {} : { pass }).pipe(
						Effect.provideService(HttpClient.HttpClient, http),
					),
			});
		}),
	);
}

/** A live connection to one world, as the holder of `pass`. */
export const connectWorld = (worldId: string, pass: string) =>
	World.client.pipe(
		Effect.flatMap(
			(worlds) => worlds.get(worldId, { params: { pass } }).connect,
		),
	);
