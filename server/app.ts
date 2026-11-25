import { createServer } from "node:http";
import { join } from "node:path";
import { NodeHttpServer } from "@effect/platform-node";
import { Client, Registry } from "@rivetkit/effect";
import { Config, Effect, Layer, Option } from "effect";
import { HttpRouter, HttpStaticServer } from "effect/http";
import { apiLayer } from "./api-handlers.ts";
import { browserRoutesLayer } from "./browser-routes.ts";
import { passesLayer } from "./passes.ts";
import { ownerActorLayer } from "./owner-actor.ts";
import { worldActorLayer } from "./world-actor.ts";

/** The built web app. `WEB_ROOT` serves another build, for example a second copy on other ports. */
const webAppLayer = Layer.unwrap(
	Config.String("WEB_ROOT").pipe(
		Config.withDefault(join(import.meta.dirname, "../web/dist")),
		Effect.map((root) => HttpStaticServer.layer({ root, spa: true })),
	),
);

const metricsRoutesLayer = HttpRouter.add(
	"GET",
	"/metrics",
	Registry.prometheusMetrics,
);

/**
 * The whole app on one node: the World actors, the HTTP API, the web app and
 * the metrics.
 *
 * On a cluster, the cluster sets `RIVET_ENDPOINT`, `RIVET_TOKEN`,
 * `RIVET_NAMESPACE` and `RIVET_POOL`, and this node only runs actors. Locally,
 * `RIVET_RUN_ENGINE=1` starts an engine on `RIVET_RUN_ENGINE_PORT`, which also
 * takes the next port for its peer API and the port ten above for metrics.
 */
export const appLayer = Layer.unwrap(
	Effect.gen(function* () {
		const clusterEndpoint = yield* Config.option(
			Config.String("RIVET_ENDPOINT"),
		);
		const enginePort = yield* Config.Port("RIVET_RUN_ENGINE_PORT").pipe(
			Config.withDefault(6432),
		);
		const appPort = yield* Config.Port("PORT").pipe(Config.withDefault(8132));
		const metricsPort = yield* Config.Port("RIVETKIT_METRICS_PORT").pipe(
			Config.withDefault(9432),
		);
		const localEndpoint = `http://127.0.0.1:${enginePort}`;

		// The HTTP handlers call the World actors through this client. On a
		// cluster it reads the endpoint and token the cluster set.
		const clientLayer = Option.isSome(clusterEndpoint)
			? Client.layer()
			: Client.layer({ endpoint: localEndpoint });

		const appServerLayer = HttpRouter.serve(
			Layer.mergeAll(
				apiLayer,
				browserRoutesLayer(localEndpoint),
				HttpRouter.add("GET", "/health", Registry.health),
				webAppLayer,
			),
		).pipe(
			Layer.provide(NodeHttpServer.layer(createServer, { port: appPort })),
		);

		const metricsServerLayer = HttpRouter.serve(metricsRoutesLayer, {
			disableLogger: true,
		}).pipe(
			Layer.provide(
				NodeHttpServer.layer(createServer, {
					host: "127.0.0.1",
					port: metricsPort,
				}),
			),
		);

		return Layer.mergeAll(
			Registry.serve(Layer.mergeAll(worldActorLayer, ownerActorLayer)),
			appServerLayer,
			metricsServerLayer,
		).pipe(
			// One `Passes` for the HTTP API and the actors, so both use one secret.
			Layer.provide([clientLayer, passesLayer]),
			// `startEngine` follows `RIVET_RUN_ENGINE`: on for local runs, off in the image.
			Layer.provide(
				Registry.layer({
					startServices: false,
					runtime: "native",
					noWelcome: true,
				}),
			),
		);
	}),
);
