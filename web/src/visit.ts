// Pure helpers for the world on screen.

import { Option } from "effect";
import type { Thing, WorldInfo } from "../../shared/api.ts";
import { landOf, type Model, type Visit } from "./model.ts";
import { islandOf, tileAt } from "./pixel/island.ts";
import { tileOfThing } from "./pixel/scene.ts";

export const newVisit = (worldId: string): Visit => ({
	worldId,
	status: "loading",
	maybeInfo: Option.none(),
	isLive: false,
	maybeHover: Option.none(),
	drops: [],
	poofs: [],
	collapseAt: 0,
	isConfirmingDelete: false,
	copyStartedAt: null,
	stroke: null,
	press: null,
	presses: 0,
	history: [],
	future: [],
	pending: [],
});

/** The world on screen, if it is `worldId`. */
export const visitOf = (model: Model, worldId: string): Visit | null => {
	const visit = Option.getOrNull(model.maybeVisit);
	return visit !== null && visit.worldId === worldId ? visit : null;
};

/** Changes the world on screen, if it is `worldId`. */
export const withVisit = (
	model: Model,
	worldId: string,
	change: (visit: Visit) => Visit,
): Model => {
	const visit = visitOf(model, worldId);
	return visit === null
		? model
		: { ...model, maybeVisit: Option.some(change(visit)) };
};

export const visitedInfo = (model: Model): WorldInfo | null =>
	Option.getOrNull(
		Option.flatMap(model.maybeVisit, (visit) => visit.maybeInfo),
	);

/** The land of the world on screen: its own, or that of the first world in its line. */
export const visitLand = (model: Model, visit: Visit) => {
	const info = Option.getOrNull(visit.maybeInfo);
	const known = model.galaxy.find(({ id }) => id === visit.worldId);
	return landOf(visit.worldId, info?.lineage ?? known?.lineage ?? []);
};

/** The island tile under an art pixel of the world on screen. */
export const tileUnder = (model: Model, x: number, y: number) => {
	const visit = Option.getOrNull(model.maybeVisit);
	const info = visitedInfo(model);
	return visit === null || info === null
		? null
		: (tileAt(islandOf(visitLand(model, visit), info.hue), x, y) ?? null);
};

export const thingOnTile = (
	things: ReadonlyArray<Thing>,
	c: number,
	r: number,
) =>
	things.find((thing) => {
		const tile = tileOfThing(thing);
		return tile.c === c && tile.r === r;
	});
