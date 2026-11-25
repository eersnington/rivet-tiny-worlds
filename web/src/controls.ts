// Pure helpers for building with the keyboard, the mouse and touch.

import { HISTORY_SIZE } from "./constant.ts";
import type { Shortcut } from "./message.ts";
import type { Edit, Tool } from "./model.ts";
import { GRID, type Island, type Tile } from "./pixel/island.ts";
import { KINDS } from "./pixel/sprites.ts";

/** The palette, in key order: 1 to 6 are things, 7 is the eraser. */
export const TOOLS: ReadonlyArray<Tool> = [...KINDS, "eraser"];

/** The tool `step` places along the palette from `tool`, wrapping around. */
export const toolAfter = (tool: Tool, step: number): Tool => {
	const index = TOOLS.indexOf(tool);
	return TOOLS[(index + step + TOOLS.length) % TOOLS.length] ?? tool;
};

export const tileKey = (tile: Pick<Tile, "c" | "r">) => `${tile.c},${tile.r}`;

/** The land tile nearest the middle: where the keyboard cursor starts. */
export const middleTile = (island: Island): Tile | undefined => {
	const center = (GRID - 1) / 2;
	return [...island.tiles].sort(
		(a, b) =>
			Math.hypot(a.c - center, a.r - center) -
			Math.hypot(b.c - center, b.r - center),
	)[0];
};

/**
 * Each arrow moves along one edge of the diamond, turning clockwise from
 * up: up goes up and right, right goes down and right.
 */
const DIRECTIONS: Partial<Record<Shortcut, { dc: number; dr: number }>> = {
	up: { dc: 0, dr: -1 },
	right: { dc: 1, dr: 0 },
	down: { dc: 0, dr: 1 },
	left: { dc: -1, dr: 0 },
};

/**
 * The tile the cursor moves to: the next land tile in the arrow's
 * direction. Gaps in the land are skipped. At the edge it stays.
 */
export const moveCursor = (
	island: Island,
	from: Pick<Tile, "c" | "r"> | null,
	shortcut: Shortcut,
): Tile | undefined => {
	const start = from ?? middleTile(island);
	const direction = DIRECTIONS[shortcut];
	if (start === undefined || direction === undefined) return undefined;
	if (from === null) return middleTile(island);
	for (let step = 1; step < GRID; step++) {
		const c = start.c + direction.dc * step;
		const r = start.r + direction.dr * step;
		const tile = island.tiles.find((each) => each.c === c && each.r === r);
		if (tile !== undefined) return tile;
	}
	return island.tiles.find((each) => each.c === start.c && each.r === start.r);
};

/** Adds an edit to a history, keeping the newest `HISTORY_SIZE`. */
export const pushEdit = (
	edits: ReadonlyArray<Edit>,
	edit: Edit,
): ReadonlyArray<Edit> => [...edits, edit].slice(-HISTORY_SIZE);
