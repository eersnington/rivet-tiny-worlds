import {
	type Bitmap,
	getPixel,
	makeBitmap,
	outline,
	type Run,
	setPixel,
	TRANSPARENT,
	toRuns,
} from "./bitmap.ts";
import {
	BLUE,
	BROWN,
	type Color,
	FOREST,
	GREEN,
	LAVENDER,
	NAVY,
	ORANGE,
	PEACH,
	PLUM,
	SILVER,
	SLATE,
	WHITE,
} from "./palette.ts";

/** Tiles on each side of a world's grid. */
export const GRID = 8;
const TILE_W = 16;
const TILE_H = 8;
/** Room above the back row for tall sprites. */
const HEADROOM = 22;
const MAX_DEPTH = 40;
/** The rock cone under the island hangs this far below its lowest edge. */
const CONE = 30;

/** The size of one island picture, in art pixels. */
export const ART_W = GRID * TILE_W + 8;
export const ART_H = HEADROOM + GRID * TILE_H + MAX_DEPTH + 4;

const ORIGIN_X = ART_W / 2 - TILE_W / 2;
const ORIGIN_Y = HEADROOM;

export type TileKind = "grass" | "sand" | "water";

export interface Tile {
	readonly c: number;
	readonly r: number;
	readonly kind: TileKind;
}

export interface Island {
	readonly tiles: ReadonlyArray<Tile>;
	readonly runs: ReadonlyArray<Run>;
	readonly biome: Biome;
}

interface Biome {
	readonly top: Color;
	readonly tuft: Color;
}

/** Four biomes, picked by the world's hue, all from the one palette. */
const BIOMES: ReadonlyArray<Biome> = [
	{ top: GREEN, tuft: FOREST },
	{ top: FOREST, tuft: GREEN },
	{ top: WHITE, tuft: SILVER },
	{ top: LAVENDER, tuft: PLUM },
];

/** A small seeded random generator, so a world always gets the same island. */
const randomFrom = (seed: string) => {
	let state = 2166136261;
	for (const char of seed)
		state = Math.imul(state ^ char.charCodeAt(0), 16777619);
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let value = Math.imul(state ^ (state >>> 15), 1 | state);
		value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
		return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
	};
};

/** The top-left corner of a tile's top face. */
export const tileOrigin = (tile: Pick<Tile, "c" | "r">) => ({
	x: ORIGIN_X + (tile.c - tile.r) * (TILE_W / 2),
	y: ORIGIN_Y + (tile.c + tile.r) * (TILE_H / 2),
});

/** Where a thing on a tile stands: the middle of the tile's top face. */
export const tileFoot = (tile: Pick<Tile, "c" | "r">) => {
	const { x, y } = tileOrigin(tile);
	return { x: x + TILE_W / 2, y: y + TILE_H / 2 + 1 };
};

/** Half the width of the top face at row `y`, from 2 to 8. */
const halfWidth = (y: number) => (y < 4 ? 2 + 2 * y : 2 + 2 * (7 - y));

/** The lowest row of the top face in column `x`. */
const bottomEdge = (x: number) => 4 + Math.floor((x < 8 ? x : 15 - x) / 2);

/** Calls `paint` for each pixel of a tile's top face. */
export const forEachTopPixel = (
	paint: (x: number, y: number, isEdge: boolean) => void,
) => {
	for (let y = 0; y < TILE_H; y++) {
		const half = halfWidth(y);
		for (let x = 8 - half; x < 8 + half; x++) {
			paint(
				x,
				y,
				x === 8 - half || x === 8 + half - 1 || y === 0 || y === TILE_H - 1,
			);
		}
	}
};

const islandShape = (worldId: string): ReadonlyArray<Tile> => {
	const random = randomFrom(worldId);
	const inside = new Set<string>();
	const center = (GRID - 1) / 2;
	for (let r = 0; r < GRID; r++) {
		for (let c = 0; c < GRID; c++) {
			const distance = Math.hypot(c - center, r - center);
			if (distance < 3.4 + (random() - 0.5) * 1.4) inside.add(`${c},${r}`);
		}
	}
	const has = (c: number, r: number) => inside.has(`${c},${r}`);
	const neighbours = (c: number, r: number) =>
		[has(c - 1, r), has(c + 1, r), has(c, r - 1), has(c, r + 1)].filter(Boolean)
			.length;

	// Drop lone tiles so the island reads as one piece of land.
	for (const key of [...inside]) {
		const [c = 0, r = 0] = key.split(",").map(Number);
		if (neighbours(c, r) < 2) inside.delete(key);
	}

	// A pond on larger islands.
	const hasPond = inside.size > 34;
	const pondC = 3 + Math.floor(random() * 2);
	const pondR = 3 + Math.floor(random() * 2);

	const tiles: Array<Tile> = [];
	for (let r = 0; r < GRID; r++) {
		for (let c = 0; c < GRID; c++) {
			if (!has(c, r)) continue;
			const isPond =
				hasPond && c === pondC && r === pondR && neighbours(c, r) === 4;
			const kind: TileKind = isPond
				? "water"
				: neighbours(c, r) <= 2
					? "sand"
					: "grass";
			tiles.push({ c, r, kind });
		}
	}
	return tiles;
};

/** A stable number for a tile, for its texture. */
const tileNoise = (c: number, r: number, salt: number) =>
	(((c * 73856093) ^ (r * 19349663) ^ (salt * 83492791)) >>> 0) % 997;

const drawTile = (bitmap: Bitmap, tile: Tile, biome: Biome, depth: number) => {
	const { x: x0, y: y0 } = tileOrigin(tile);
	const top =
		tile.kind === "grass" ? biome.top : tile.kind === "sand" ? PEACH : BLUE;
	const rim =
		tile.kind === "grass" ? biome.tuft : tile.kind === "sand" ? ORANGE : NAVY;

	// The sides: a rim with drips, then dirt, then rock. The right side is in shade.
	for (let x = 0; x < TILE_W; x++) {
		const isLeft = x < TILE_W / 2;
		const drip = tileNoise(tile.c * 16 + x, tile.r, 11) % 5 === 0 ? 2 : 1;
		for (let k = 1; k <= depth; k++) {
			const y = bottomEdge(x) + k;
			const speck = tileNoise(tile.c * 16 + x, tile.r * 64 + k, 7) % 9 === 0;
			const color =
				k <= drip
					? rim
					: k <= drip + 3
						? isLeft
							? BROWN
							: PLUM
						: isLeft
							? speck
								? NAVY
								: SLATE
							: speck
								? SLATE
								: NAVY;
			setPixel(bitmap, x0 + x, y0 + y, color);
		}
	}

	// The top face, with a little texture.
	forEachTopPixel((x, y) => {
		const noise = tileNoise(tile.c * 16 + x, tile.r * 8 + y, 3);
		const speck =
			tile.kind === "water"
				? noise % 23 === 0
					? WHITE
					: top
				: noise % 11 === 0
					? rim
					: top;
		setPixel(bitmap, x0 + x, y0 + y, speck);
	});
};

/**
 * Hangs a cone of rock under the island: deepest in the middle, with a
 * ragged tip and a few vines. It makes the island float.
 */
const hangCone = (bitmap: Bitmap, biome: Biome) => {
	const bottoms: Array<number> = [];
	for (let x = 0; x < bitmap.width; x++) {
		let bottom = -1;
		for (let y = 0; y < bitmap.height; y++) {
			if (getPixel(bitmap, x, y) !== TRANSPARENT) bottom = y;
		}
		bottoms.push(bottom);
	}
	const columns = bottoms.flatMap((bottom, x) => (bottom < 0 ? [] : [x]));
	const left = columns[0] ?? 0;
	const right = columns.at(-1) ?? 0;
	const middle = (left + right) / 2;
	const half = Math.max(1, (right - left) / 2);
	for (const x of columns) {
		const edge = bottoms[x] ?? 0;
		const reach = 1 - Math.abs(x - middle) / half;
		const ragged = tileNoise(x, 3, 5) % 3;
		const tip = edge + 1 + Math.round(CONE * reach ** 1.5) - ragged;
		const isLeft = x < middle;
		for (let y = edge + 1; y <= tip; y++) {
			const speck = tileNoise(x, y, 9) % 7 === 0;
			const deep = y > edge + CONE * 0.4;
			const color = isLeft
				? speck
					? BROWN
					: deep
						? NAVY
						: SLATE
				: speck
					? SLATE
					: NAVY;
			setPixel(bitmap, x, y, color);
		}
		// A vine hangs here and there from the rim.
		if (tileNoise(x, 1, 13) % 17 === 0 && reach > 0.2) {
			const length = 3 + (tileNoise(x, 2, 17) % 6);
			for (let k = 1; k <= length; k++)
				setPixel(bitmap, x, edge - 2 + k, k === length ? biome.top : FOREST);
		}
	}
};

const islands = new Map<string, Island>();

/**
 * The island of a world, drawn once and kept. While it crumbles, the first
 * `crumbled` tiles of `crumbleOrder` are gone, and the rock under them too.
 */
export const islandOf = (
	worldId: string,
	hue: number,
	crumbled = 0,
): Island => {
	const key = `${worldId}:${hue}:${crumbled}`;
	const known = islands.get(key);
	if (known !== undefined) return known;

	const biome =
		BIOMES[Math.floor(((hue % 360) / 360) * BIOMES.length)] ?? BIOMES[0];
	const allTiles = islandShape(worldId);
	const gone = new Set(
		crumbleOrder(allTiles)
			.slice(0, crumbled)
			.map(({ c, r }) => `${c},${r}`),
	);
	const tiles = allTiles.filter(({ c, r }) => !gone.has(`${c},${r}`));
	const bitmap = makeBitmap(ART_W, ART_H);
	// Back to front, so nearer tiles cover farther ones.
	for (const tile of byDepth(tiles)) drawTile(bitmap, tile, biome, 6);
	hangCone(bitmap, biome);

	const island = { tiles, runs: toRuns(outline(bitmap)), biome };
	// Crumbling frames are drawn once each; only the whole island is worth keeping.
	if (crumbled === 0) islands.set(key, island);
	return island;
};

/** The order a collapsing island loses its tiles: the rim first, the middle last. */
export const crumbleOrder = <T extends Pick<Tile, "c" | "r">>(
	tiles: ReadonlyArray<T>,
) => {
	const center = (GRID - 1) / 2;
	return [...tiles].sort(
		(a, b) =>
			Math.hypot(b.c - center, b.r - center) +
			(tileNoise(b.c, b.r, 21) % 10) / 12 -
			(Math.hypot(a.c - center, a.r - center) +
				(tileNoise(a.c, a.r, 21) % 10) / 12),
	);
};

/** The whole island's tiles, crumbled or not. */
export const tilesOf = (worldId: string) => islandShape(worldId);

const chunks = new Map<string, ReadonlyArray<Run>>();

/** One loose tile and a bit of its dirt, for the pieces that fall away. */
export const tileChunk = (worldId: string, hue: number, tile: Tile) => {
	const key = `${worldId}:${hue}:${tile.c},${tile.r}`;
	const known = chunks.get(key);
	if (known !== undefined) return known;
	const biome =
		BIOMES[Math.floor(((hue % 360) / 360) * BIOMES.length)] ?? BIOMES[0];
	const bitmap = makeBitmap(ART_W, ART_H);
	drawTile(bitmap, tile, biome, 4);
	const runs = toRuns(outline(bitmap));
	chunks.set(key, runs);
	return runs;
};

/** Back to front: the order to paint tiles and the things on them. */
export const byDepth = <T extends Pick<Tile, "c" | "r">>(
	tiles: ReadonlyArray<T>,
) => [...tiles].sort((a, b) => a.c + a.r - (b.c + b.r) || a.c - b.c);

/** The tile whose top face is under an art pixel. Nearer tiles win. */
export const tileAt = (
	island: Island,
	x: number,
	y: number,
): Tile | undefined =>
	byDepth(island.tiles)
		.reverse()
		.find((tile) => {
			const origin = tileOrigin(tile);
			const u = Math.abs(x - origin.x - TILE_W / 2 + 0.5) / (TILE_W / 2);
			const v = Math.abs(y - origin.y - TILE_H / 2 + 0.5) / (TILE_H / 2);
			return u + v <= 1;
		});

/** Water pixels that glint, by time. */
export const glints = (island: Island, now: number) =>
	island.tiles
		.filter((tile) => tile.kind === "water")
		.flatMap((tile) => {
			const { x, y } = tileOrigin(tile);
			const phase = Math.floor(now / 420) % 4;
			const spots = [
				{ x: x + 5, y: y + 3 },
				{ x: x + 10, y: y + 4 },
				{ x: x + 7, y: y + 5 },
				{ x: x + 9, y: y + 2 },
			];
			return spots.filter((_, index) => index === phase);
		});
