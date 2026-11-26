import { Route } from "@effect/ui";
import { Schema } from "effect";

/** A world id, as the server makes it: `w-` and eight letters or digits. */
export const WorldId = Schema.String.check(Schema.isPattern(/^w-[a-z0-9]+$/));

/** The galaxy at `/`, or one world at `/w/<world id>`, the link a visitor shares. */
export const AppRoute = Route.union({
	Galaxy: Route.make("/"),
	World: Route.make("/w/:worldId", { params: { worldId: WorldId } }),
	NotFound: Route.make("/*"),
});
export type AppRoute = typeof AppRoute.Type;

export const galaxyRoute = AppRoute.Galaxy();

export const worldRoute = (worldId: string) =>
	AppRoute.World({ params: { worldId } });

/** The path of a world, as a visitor shares it. */
export const worldPath = (worldId: string) =>
	AppRoute.print(worldRoute(worldId));

/** The world a route shows, if any. An unknown path shows the galaxy. */
export const worldIdOfRoute = (route: AppRoute): string | null =>
	route._tag === "World" ? route.params.worldId : null;
