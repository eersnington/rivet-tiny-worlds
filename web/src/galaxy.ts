import { MAX_WORLDS } from "../../shared/api.ts";
import { CRATER_KEEP_MS, GALAXY_SIZE } from "./constant.ts";
import type { Galaxy, KnownWorld } from "./model.ts";

/** Adds or refreshes a world in your galaxy: yours first, then newest first, within its size. */
export const remember = (galaxy: Galaxy, world: KnownWorld): Galaxy =>
	[world, ...galaxy.filter(({ id }) => id !== world.id)]
		.sort((a, b) => Number(b.isMine) - Number(a.isMine) || b.seenAt - a.seenAt)
		.slice(0, GALAXY_SIZE);

/**
 * The nearest world in your galaxy that `world` was copied from, so the
 * galaxy can draw the line between them.
 */
export const knownParentOf = (galaxy: Galaxy, world: KnownWorld) =>
	[...world.lineage]
		.reverse()
		.map((id) => galaxy.find((known) => known.id === id))
		.find((known) => known !== undefined);

/** The worlds you own that still exist. */
export const ownedWorlds = (galaxy: Galaxy) =>
	galaxy.filter((known) => known.isMine && known.collapsedAt === null);

/** Every slot is taken: no new world and no copy until you delete one. */
export const isGalaxyFull = (galaxy: Galaxy) =>
	ownedWorlds(galaxy).length >= MAX_WORLDS;

/** Craters older than `CRATER_KEEP_MS` fade from the galaxy. */
export const forgetOldCraters = (galaxy: Galaxy, now: number): Galaxy =>
	galaxy.filter(
		(known) =>
			known.collapsedAt === null || now - known.collapsedAt < CRATER_KEEP_MS,
	);

/** Marks a world as a crater in your galaxy. A crater keeps its first time. */
export const markCollapsed = (
	galaxy: Galaxy,
	worldId: string,
	at: number,
): Galaxy =>
	galaxy.map((known) =>
		known.id === worldId && known.collapsedAt === null
			? { ...known, collapsedAt: at }
			: known,
	);

/**
 * A browser from before the galaxy lived in localStorage knows its world but
 * has no galaxy yet. Its world joins, and its planet fills in from the world.
 */
export const withOwnWorld = (
	galaxy: Galaxy,
	worldId: string | null,
	at: number,
): Galaxy =>
	worldId === null || galaxy.some(({ id }) => id === worldId)
		? galaxy
		: [
				{
					id: worldId,
					name: "",
					hue: 0,
					isMine: true,
					collapsedAt: null,
					seenAt: at,
					lineage: [],
				},
				...galaxy,
			];
