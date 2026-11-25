import { pipe, Schema } from "effect";
import { Route } from "foldkit";
import { defineRouteUnion, literal, schemaSegment, slash } from "foldkit/route";

/** A world id, as the server makes it: `w-` and eight letters or digits. */
export const WorldId = Schema.String.check(Schema.isPattern(/^w-[a-z0-9]+$/));

/** The galaxy at `/`, or one world at `/w/<world id>`, the link a visitor shares. */
export const AppRoute = defineRouteUnion({
	Galaxy: {},
	World: { worldId: WorldId },
	NotFound: { path: Schema.String },
});
export type AppRoute = typeof AppRoute.Type;

export const galaxyRouter = pipe(Route.root, Route.mapTo(AppRoute.Galaxy));

export const worldRouter = pipe(
	literal("w"),
	slash(schemaSegment("worldId", WorldId)),
	Route.mapTo(AppRoute.World),
);

export const urlToAppRoute = Route.parseUrlWithFallback(
	Route.oneOf(worldRouter, galaxyRouter),
	AppRoute.NotFound,
);

/** The world a route shows, if any. An unknown path shows the galaxy. */
export const worldIdOfRoute = (route: AppRoute): string | null =>
	route._tag === "World" ? route.worldId : null;
