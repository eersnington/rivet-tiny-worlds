// What the browser needs to reach the engine itself: where it is, and on a
// cluster a short-lived token for it.

import {
	Clock,
	Config,
	Duration,
	Effect,
	Layer,
	Option,
	Redacted,
	Schema,
	SynchronizedRef,
} from "effect";
import {
	FetchHttpClient,
	HttpClient,
	HttpClientRequest,
	HttpClientResponse,
	HttpRouter,
	HttpServerRequest,
	HttpServerResponse,
} from "effect/http";

const TOKEN_DURATION = Duration.minutes(15);
const TOKEN_RENEW_BEFORE_EXPIRY = Duration.minutes(1);

const IssuedTokenBody = Schema.Struct({
	token: Schema.String,
	expires_ts: Schema.Number,
});

interface IssuedToken {
	readonly token: string;
	readonly expiresAt: number;
}

const noStoreJson = (body: unknown, status = 200) =>
	HttpServerResponse.jsonUnsafe(body, {
		status,
		headers: { "cache-control": "no-store" },
	});

/** The engine as the browser reaches it. It connects to worlds for live changes. */
const PublicRivet = (localEndpoint: string) =>
	Config.all({
		endpoint: Config.String("PUBLIC_RIVET_ENDPOINT").pipe(
			Config.withDefault(localEndpoint),
			Config.map((endpoint) => endpoint.replace(/\/$/, "")),
		),
		namespace: Config.String("PUBLIC_RIVET_NAMESPACE").pipe(
			Config.withDefault("default"),
		),
	});

const configRouteLayer = (localEndpoint: string) =>
	Layer.unwrap(
		Effect.map(PublicRivet(localEndpoint), (rivet) =>
			HttpRouter.add("GET", "/config.json", noStoreJson(rivet)),
		),
	);

/**
 * On a cluster, the browser needs a token to reach the engine. This issues a
 * short-lived one with the admin token, which never leaves the server. Page
 * loads share one token until it is near its expiry. Locally there is no
 * `RIVET_ADMIN_TOKEN`, and it answers `{"token": null}`.
 */
const tokenRouteLayer = (localEndpoint: string) =>
	Layer.unwrap(
		Effect.gen(function* () {
			const rivet = yield* PublicRivet(localEndpoint);
			const adminToken = yield* Config.option(
				Config.Redacted("RIVET_ADMIN_TOKEN"),
			);
			if (Option.isNone(adminToken)) {
				return HttpRouter.add("GET", "/token", noStoreJson({ token: null }));
			}

			const client = (yield* HttpClient.HttpClient).pipe(
				HttpClient.filterStatusOk,
			);
			const issue = Effect.gen(function* () {
				const response = yield* client.execute(
					HttpClientRequest.post(`${rivet.endpoint}/auth/tokens`).pipe(
						HttpClientRequest.bearerToken(Redacted.value(adminToken.value)),
						HttpClientRequest.bodyJsonUnsafe({
							namespace: rivet.namespace,
							duration: Duration.toSeconds(TOKEN_DURATION),
							// The browser only connects to worlds that exist. The server creates them.
							grants: [
								{
									resource: "actor",
									target: "any",
									operations: ["read", "list"],
								},
								{
									resource: "actor_gateway",
									target: "any",
									operations: ["create", "read", "update", "delete", "list"],
								},
							],
						}),
					),
				);
				// A decode error could echo the body, which holds the token.
				const body = yield* HttpClientResponse.schemaBodyJson(IssuedTokenBody)(
					response,
				).pipe(
					Effect.mapError(
						() => new Error("control plane answered without a token"),
					),
				);
				return { token: body.token, expiresAt: body.expires_ts };
			});

			const cache = yield* SynchronizedRef.make(Option.none<IssuedToken>());
			// The ref runs one update at a time, so concurrent page loads share one issue.
			const browserToken = SynchronizedRef.modifyEffect(cache, (cached) =>
				Effect.gen(function* () {
					const now = yield* Clock.currentTimeMillis;
					const isFresh =
						Option.isSome(cached) &&
						now <
							cached.value.expiresAt -
								Duration.toMillis(TOKEN_RENEW_BEFORE_EXPIRY);
					if (isFresh) return [cached.value, cached] as const;
					const issued = yield* issue;
					return [issued, Option.some(issued)] as const;
				}),
			);

			return HttpRouter.add(
				"GET",
				"/token",
				Effect.gen(function* () {
					yield* HttpServerRequest.HttpServerRequest;
					const { token, expiresAt } = yield* browserToken;
					return noStoreJson({ token, expiresAt });
				}).pipe(
					Effect.catch((error) =>
						Effect.logError("token issue failed", error.message).pipe(
							Effect.as(noStoreJson({ error: "token issue failed" }, 502)),
						),
					),
				),
			);
		}),
	).pipe(Layer.provide(FetchHttpClient.layer));

export const browserRoutesLayer = (localEndpoint: string) =>
	Layer.mergeAll(
		configRouteLayer(localEndpoint),
		tokenRouteLayer(localEndpoint),
	);
