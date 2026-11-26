import { Rect, type Shape } from "@effect/ui/html/Canvas";
import type { Thing, ThingKind } from "../../../shared/api.ts";
import { type Bitmap, type Run, toRuns } from "./bitmap.ts";
import {
	ART_W,
	crumbleOrder,
	forEachTopPixel,
	GRID,
	glints,
	type Island,
	islandOf,
	type Tile,
	tileChunk,
	tileFoot,
	tileOrigin,
	tilesOf,
} from "./island.ts";
import {
	BROWN,
	FOREST,
	GREEN,
	LAVENDER,
	NAVY,
	PALETTE,
	PEACH,
	RED,
	SILVER,
	WHITE,
	YELLOW,
} from "./palette.ts";
import {
	ERASER,
	ghostOf,
	HAND,
	previewOf,
	spriteOf,
	squashOf,
} from "./sprites.ts";

/** How long a placed thing takes to fall, squash and settle, in ms. */
export const DROP_MS = 560;
const FALL_MS = 300;
const FALL_HEIGHT = 40;
const DUST_MS = 360;

/** The tile a thing stands on. Things store the middle of their tile. */
export const tileOfThing = (thing: Pick<Thing, "x" | "y">) => ({
	c: Math.min(GRID - 1, Math.floor(thing.x * GRID)),
	r: Math.min(GRID - 1, Math.floor(thing.y * GRID)),
});

/** The stored position of a tile: the middle of it, from 0 to 1. */
export const thingSpot = (tile: Pick<Tile, "c" | "r">) => ({
	x: (tile.c + 0.5) / GRID,
	y: (tile.r + 0.5) / GRID,
});

const runsCache = new WeakMap<Bitmap, ReadonlyArray<Run>>();
const runsOf = (bitmap: Bitmap) => {
	const known = runsCache.get(bitmap);
	if (known !== undefined) return known;
	const runs = toRuns(bitmap);
	runsCache.set(bitmap, runs);
	return runs;
};

const paintRuns = (
	shapes: Array<Shape>,
	runs: ReadonlyArray<Run>,
	dx: number,
	dy: number,
) => {
	for (const run of runs) {
		shapes.push(
			Rect({
				x: run.x + dx,
				y: run.y + dy,
				width: run.width,
				height: 1,
				fill: run.fill,
			}),
		);
	}
};

const pixel = (
	shapes: Array<Shape>,
	x: number,
	y: number,
	color: number,
	size = 1,
) => {
	shapes.push(
		Rect({
			x,
			y,
			width: size,
			height: size,
			fill: PALETTE[color] ?? PALETTE[0],
		}),
	);
};

/**
 * Where a thing is in its drop: how far above its tile, and how squashed.
 * Squash and stretch change the sprite by whole pixels.
 */
const dropPose = (age: number) => {
	if (age < 0) return { lift: Number.POSITIVE_INFINITY, dx: 0, dy: 0 };
	if (age < FALL_MS) {
		const progress = age / FALL_MS;
		return {
			lift: Math.round(FALL_HEIGHT * (1 - progress * progress)),
			dx: -2,
			dy: 2,
		};
	}
	if (age < FALL_MS + 70) return { lift: 0, dx: 4, dy: -3 };
	if (age < FALL_MS + 150) return { lift: 1, dx: -2, dy: 2 };
	if (age < FALL_MS + 220) return { lift: 0, dx: 2, dy: -1 };
	return { lift: 0, dx: 0, dy: 0 };
};

/** A puff of dust that spreads along the ground when a thing lands. */
const paintDust = (
	shapes: Array<Shape>,
	footX: number,
	footY: number,
	age: number,
) => {
	const progress = (age - FALL_MS) / DUST_MS;
	if (progress < 0 || progress > 1) return;
	const spread = Math.round(3 + progress * 9);
	const rise = Math.round(progress * 4);
	const color = progress < 0.5 ? WHITE : SILVER;
	const size = progress < 0.4 ? 2 : 1;
	for (const side of [-1, 1]) {
		pixel(
			shapes,
			footX + side * spread - (side < 0 ? size : 0),
			footY - rise,
			color,
			size,
		);
		pixel(
			shapes,
			footX + side * Math.round(spread * 0.6),
			footY - rise - 2,
			color,
			1,
		);
		pixel(shapes, footX + side * Math.round(spread * 0.3), footY + 1, color, 1);
	}
};

/** A blinking creature, and a little hop now and then. */
const idlePose = (kind: ThingKind, id: number, now: number) => {
	if (kind !== "blob") return { isBlinking: false, hop: 0 };
	return {
		isBlinking: (now + id * 937) % 3400 < 150,
		hop: (now + id * 611) % 2600 < 180 ? 1 : 0,
	};
};

export interface SceneThing {
	readonly thing: Thing;
	/** When this tab saw the thing arrive, on the scene clock. */
	readonly droppedAt: number;
}

/** A hovered tile, outlined. Yellow if a thing can go there. */
const paintCursor = (
	shapes: Array<Shape>,
	tile: Tile,
	bob: number,
	color: number,
) => {
	const { x, y } = tileOrigin(tile);
	forEachTopPixel((px, py, isEdge) => {
		if (isEdge) pixel(shapes, x + px, y + py + bob, color);
	});
};

/** How long an erased thing takes to poof away, in ms. */
export const POOF_MS = 420;

/** An erased thing shrinks by whole pixels into a puff of dust and a sparkle. */
const paintPoof = (
	shapes: Array<Shape>,
	thing: Thing,
	age: number,
	bob: number,
) => {
	if (age < 0 || age > POOF_MS) return;
	const { c, r } = tileOfThing(thing);
	const foot = tileFoot({ c, r });
	const progress = age / POOF_MS;
	const base = spriteOf(thing.kind);
	const shrinkX = Math.round(progress * (base.width - 2));
	const shrinkY = Math.round(progress * (base.height - 2));
	if (progress < 0.75) {
		const sprite = squashOf(thing.kind, -shrinkX, -shrinkY);
		paintRuns(
			shapes,
			runsOf(sprite),
			foot.x - Math.floor(sprite.width / 2),
			foot.y - sprite.height + bob - Math.round(progress * 4),
		);
	}
	// The dust uses the landing puff, started at the moment of the poof.
	paintDust(shapes, foot.x, foot.y + bob, FALL_MS + age);
	const spark = Math.round(3 + progress * 6);
	for (const [dx, dy] of [
		[0, -spark - 6],
		[-spark, -6],
		[spark, -6],
	]) {
		pixel(
			shapes,
			foot.x + (dx ?? 0),
			foot.y + (dy ?? 0) + bob,
			progress < 0.5 ? YELLOW : WHITE,
		);
	}
};

/**
 * Everything on one island at time `now`: the island, then its things from
 * back to front, so nearer things cover farther ones. Fog, a crumble and the
 * first-visit cue draw on top when asked for.
 */
export const islandScene = (options: {
	readonly worldId: string;
	readonly hue: number;
	readonly things: ReadonlyArray<SceneThing>;
	readonly now: number;
	readonly isAnimated: boolean;
	readonly hover?: Tile | undefined;
	/**
	 * What the hovered tile would do: grow the `ghost` thing, erase the thing
	 * there, or nothing.
	 */
	readonly cursor?: "place" | "erase" | "blocked" | undefined;
	/** The thing a "place" cursor would grow, shown as a ghost on its tile. */
	readonly ghost?: ThingKind | undefined;
	readonly poofs?:
		| ReadonlyArray<{ readonly thing: Thing; readonly at: number }>
		| undefined;
	readonly fog?: "full" | "wisps" | undefined;
	readonly crumbleAge?: number | undefined;
	readonly cue?: Tile | undefined;
	/** How long ago a copy's seed took off, while the copy is made. */
	readonly seedAge?: number | undefined;
}): ReadonlyArray<Shape> => {
	const { worldId, hue, things, now, hover, isAnimated } = options;
	const shapes: Array<Shape> = [];
	// The island bobs by one pixel.
	const bob = isAnimated ? Math.round(Math.sin(now / 1100)) : 0;

	const crumble =
		options.crumbleAge === undefined
			? undefined
			: crumbleState(worldId, options.crumbleAge);
	const island = islandOf(worldId, hue, crumble?.crumbled ?? 0);
	paintRuns(shapes, island.runs, 0, bob);
	if (isAnimated && crumble === undefined) {
		for (const glint of glints(island, now))
			pixel(shapes, glint.x, glint.y + bob, WHITE);
	}

	// Broken tiles fall away under gravity, faster and faster.
	const fallOf = new Map<string, number>();
	if (crumble !== undefined && options.crumbleAge !== undefined) {
		for (const { tile, brokeAt } of crumble.falling) {
			const age = options.crumbleAge - brokeAt;
			if (age > CHUNK_FALL_MS) {
				fallOf.set(`${tile.c},${tile.r}`, Number.POSITIVE_INFINITY);
				continue;
			}
			const drop = Math.round((age * age) / 2200);
			fallOf.set(`${tile.c},${tile.r}`, drop);
			paintRuns(shapes, tileChunk(worldId, hue, tile), 0, drop + bob);
		}
	}

	if (hover !== undefined) {
		const color =
			options.cursor === "place"
				? YELLOW
				: options.cursor === "erase"
					? RED
					: options.cursor === "blocked"
						? RED
						: SILVER;
		paintCursor(shapes, hover, bob, color);
	}

	const ordered = [...things].sort((a, b) => {
		const ta = tileOfThing(a.thing);
		const tb = tileOfThing(b.thing);
		return (
			ta.c + ta.r - (tb.c + tb.r) || ta.c - tb.c || a.thing.id - b.thing.id
		);
	});
	for (const { thing, droppedAt } of ordered) {
		const { c, r } = tileOfThing(thing);
		const fall = fallOf.get(`${c},${r}`) ?? 0;
		if (!Number.isFinite(fall)) continue;
		const foot = tileFoot({ c, r });
		const age = isAnimated ? now - droppedAt : DROP_MS;
		const pose = dropPose(age);
		if (!Number.isFinite(pose.lift)) continue;
		const idle =
			isAnimated && crumble === undefined
				? idlePose(thing.kind, thing.id, now)
				: { isBlinking: false, hop: 0 };
		const sprite =
			pose.dx === 0 && pose.dy === 0
				? spriteOf(thing.kind, idle.isBlinking)
				: squashOf(thing.kind, pose.dx, pose.dy);
		const left = foot.x - Math.floor(sprite.width / 2);
		const top = foot.y - sprite.height - pose.lift - idle.hop + bob + fall;
		paintRuns(shapes, runsOf(sprite), left, top);
		if (isAnimated) paintDust(shapes, foot.x, foot.y + bob, age);
	}

	if (
		hover !== undefined &&
		options.cursor === "place" &&
		options.ghost !== undefined
	) {
		const ghost = previewOf(options.ghost);
		const foot = tileFoot(hover);
		paintRuns(
			shapes,
			runsOf(ghost),
			foot.x - Math.floor(ghost.width / 2),
			foot.y - ghost.height + bob,
		);
	}

	for (const poof of options.poofs ?? []) {
		paintPoof(shapes, poof.thing, now - poof.at, bob);
	}
	if (options.cue !== undefined && crumble === undefined)
		paintCue(shapes, options.cue, now, bob);
	if (options.seedAge !== undefined && crumble === undefined)
		paintSeed(shapes, options.seedAge, bob);
	if (options.fog !== undefined) paintFog(shapes, now, options.fog === "full");
	return shapes;
};

/** One sprite on its own, for the palette. */
export const spriteScene = (tool: ThingKind | "eraser") => {
	const sprite = tool === "eraser" ? ERASER : spriteOf(tool);
	const shapes: Array<Shape> = [];
	paintRuns(shapes, runsOf(sprite), 0, 0);
	return { shapes, width: sprite.width, height: sprite.height };
};

// MARK: Fog

/**
 * One cloud: three overlapping round lumps, flat at the bottom, white on top
 * and grey underneath.
 */
const paintPuff = (
	shapes: Array<Shape>,
	cx: number,
	cy: number,
	size: number,
) => {
	// A lavender rim first, one pixel larger, so clouds read even over snow.
	paintLumps(shapes, cx, cy, size, 1, () => LAVENDER);
	paintLumps(shapes, cx, cy, size, 0, (y, bottom) =>
		y >= bottom - 1 ? SILVER : WHITE,
	);
};

/** Three overlapping round lumps, flat at the bottom, grown by `grow` pixels. */
const paintLumps = (
	shapes: Array<Shape>,
	cx: number,
	cy: number,
	size: number,
	grow: number,
	colorOf: (y: number, bottom: number) => number,
) => {
	const lumps = [
		{ x: cx - size, y: cy + 1, r: size - 1 + grow },
		{ x: cx, y: cy - 1, r: size + 1 + grow },
		{ x: cx + size, y: cy + 1, r: size - 1 + grow },
	];
	const top = cy - size - 2 - grow;
	const bottom = cy + Math.floor(size / 2) + grow;
	for (let y = top; y <= bottom; y++) {
		let left = Number.POSITIVE_INFINITY;
		let right = Number.NEGATIVE_INFINITY;
		for (const lump of lumps) {
			const dy = y - lump.y;
			if (Math.abs(dy) > lump.r) continue;
			const half = Math.round(Math.sqrt(lump.r * lump.r - dy * dy));
			left = Math.min(left, lump.x - half);
			right = Math.max(right, lump.x + half);
		}
		if (!Number.isFinite(left)) continue;
		const color = colorOf(y, bottom);
		shapes.push(
			Rect({
				x: left,
				y,
				width: right - left + 1,
				height: 1,
				fill: PALETTE[color] ?? PALETTE[0],
			}),
		);
	}
};

const PUFFS = [
	{ x: 0, y: 36, size: 6, speed: 5 },
	{ x: 30, y: 30, size: 7, speed: 3 },
	{ x: 60, y: 44, size: 8, speed: 4 },
	{ x: 15, y: 54, size: 7, speed: 3 },
	{ x: 50, y: 62, size: 6, speed: 5 },
	{ x: 75, y: 50, size: 6, speed: 4 },
	{ x: 40, y: 22, size: 5, speed: 6 },
] as const;

/** The band the clouds drift across: the island's top, with room for their size. */
const FOG_LEFT = 24;
const FOG_SPAN = ART_W - 2 * FOG_LEFT;

/**
 * Fog over the island, drifting to the right and wrapping around. A private
 * world shows its visitors full fog. Its owner sees two wisps, as a reminder.
 */
export const paintFog = (
	shapes: Array<Shape>,
	now: number,
	isFull: boolean,
) => {
	const puffs = isFull ? PUFFS : [PUFFS[1], PUFFS[4]];
	for (const puff of puffs) {
		const drift = Math.floor((now / 1000) * puff.speed);
		const x =
			FOG_LEFT + ((((puff.x + drift) % FOG_SPAN) + FOG_SPAN) % FOG_SPAN);
		paintPuff(
			shapes,
			x,
			puff.y,
			isFull ? puff.size : Math.max(3, puff.size - 3),
		);
	}
};

// MARK: Crumble

/** How long a world takes to fall apart, in ms. */
export const CRUMBLE_MS = 1500;
const CHUNK_FALL_MS = 700;

/** The tiles a collapse has broken off by `age` ms, in order, with when each broke. */
export const crumbleState = (worldId: string, age: number) => {
	const order = crumbleOrder(tilesOf(worldId));
	const step = CRUMBLE_MS / Math.max(1, order.length);
	const crumbled = Math.max(0, Math.min(order.length, Math.floor(age / step)));
	return {
		crumbled,
		falling: order
			.slice(0, crumbled)
			.map((tile, index) => ({ tile, brokeAt: index * step })),
		step,
		count: order.length,
	};
};

// MARK: Cue

/** The first free grass tile nearest the middle: where the cue suggests a tree. */
export const cueTile = (
	island: Island,
	things: ReadonlyArray<Pick<Thing, "x" | "y">>,
) => {
	const taken = new Set(
		things.map((thing) => {
			const { c, r } = tileOfThing(thing);
			return `${c},${r}`;
		}),
	);
	const center = (GRID - 1) / 2;
	return [...island.tiles]
		.filter(
			(tile) => tile.kind === "grass" && !taken.has(`${tile.c},${tile.r}`),
		)
		.sort(
			(a, b) =>
				Math.hypot(a.c - center, a.r - center) -
				Math.hypot(b.c - center, b.r - center),
		)[0];
};

/** A ghost tree that pulses on a tile, and a hand that taps it. */
const paintCue = (
	shapes: Array<Shape>,
	tile: Tile,
	now: number,
	bob: number,
) => {
	const foot = tileFoot(tile);
	const isOn = now % 900 < 620;
	if (isOn) {
		const ghost = ghostOf("tree");
		paintRuns(
			shapes,
			runsOf(ghost),
			foot.x - Math.floor(ghost.width / 2),
			foot.y - ghost.height + bob,
		);
	}
	// The hand taps just above the ghost tree's top.
	const tap = now % 700 < 350 ? 0 : 2;
	const treeHeight = ghostOf("tree").height;
	paintRuns(
		shapes,
		runsOf(HAND),
		foot.x - 4,
		foot.y - treeHeight - HAND.height + 1 + tap + bob,
	);
};

// MARK: Seed

/** One flight of a copy's seed. A slow copy sends another. */
const SEED_CYCLE_MS = 1100;
const SPROUT_MS = 220;
/** The seed and its sprout are drawn in blocks of this many art pixels, so they read from afar. */
const SEED_BLOCK = 2;

/**
 * A sprout pushes out of the middle of the island and pops a seed, which
 * shoots up out of the picture with a trail of sparkles.
 */
const paintSeed = (shapes: Array<Shape>, seedAge: number, bob: number) => {
	const age = seedAge % SEED_CYCLE_MS;
	const foot = tileFoot({ c: (GRID - 1) / 2, r: (GRID - 1) / 2 });
	const block = (bx: number, by: number, color: number) =>
		pixel(shapes, bx, by, color, SEED_BLOCK);

	// The sprout grows a block at a time, then wilts back once the seed is gone.
	const stem =
		age < SPROUT_MS
			? Math.ceil((age / SPROUT_MS) * 4)
			: age < 640
				? 4
				: Math.max(0, 4 - Math.floor((age - 640) / 70));
	const stemX = foot.x - 1;
	const stemTop = foot.y + bob - SEED_BLOCK * 4;
	for (let k = 0; k < stem; k++) {
		const y = foot.y + bob - SEED_BLOCK * (k + 1);
		block(stemX - 1, y, NAVY);
		block(stemX + 1, y, NAVY);
		pixel(shapes, stemX, y, FOREST, SEED_BLOCK);
	}
	if (stem >= 3) {
		block(stemX - SEED_BLOCK * 2, stemTop + 1, NAVY);
		block(stemX - SEED_BLOCK, stemTop, GREEN);
		block(stemX + SEED_BLOCK * 2, stemTop - 1, NAVY);
		block(stemX + SEED_BLOCK, stemTop - 2, GREEN);
	}
	if (age < SPROUT_MS) return;

	const flight = age - SPROUT_MS;
	// The pop: a ring of sparkles that spreads from the top of the sprout.
	if (flight < 160) {
		const spread = 3 + Math.round(flight / 20);
		for (const [dx, dy] of [
			[-1, 0],
			[1, 0],
			[0, -1],
			[-1, -1],
			[1, -1],
		] as const) {
			pixel(
				shapes,
				stemX + dx * spread,
				stemTop - 4 + dy * spread,
				flight < 80 ? WHITE : YELLOW,
			);
		}
	}

	const flightAt = (ms: number) => {
		const t = ms / 1000;
		return {
			x: stemX + Math.round(Math.sin(t * 11) * 3),
			y: stemTop - 8 - Math.round(t * 45 + t * t * 110),
		};
	};
	for (const [index, back] of [60, 120, 180, 240, 300].entries()) {
		if (flight < back) break;
		const spot = flightAt(flight - back);
		pixel(
			shapes,
			spot.x + (index % 2 === 0 ? 3 : -2),
			spot.y + 8,
			index < 2 ? YELLOW : WHITE,
			index === 0 ? 2 : 1,
		);
	}
	const seed = flightAt(flight);
	// The seed: a brown pod with a light side and a leaf, outlined like every sprite.
	const pod: ReadonlyArray<readonly [number, number, number]> = [
		[0, 0, GREEN],
		[1, -1, GREEN],
		[-1, 1, BROWN],
		[0, 1, BROWN],
		[1, 1, PEACH],
		[-1, 2, BROWN],
		[0, 2, BROWN],
		[1, 2, BROWN],
		[0, 3, BROWN],
	];
	for (const [dx, dy] of pod) {
		for (const [ox, oy] of [
			[-1, 0],
			[1, 0],
			[0, -1],
			[0, 1],
		] as const) {
			block(
				seed.x + (dx + ox) * SEED_BLOCK,
				seed.y + (dy + oy) * SEED_BLOCK,
				NAVY,
			);
		}
	}
	for (const [dx, dy, color] of pod)
		block(seed.x + dx * SEED_BLOCK, seed.y + dy * SEED_BLOCK, color);
};

// MARK: Crater

/** How many pieces of a deleted world still float where it was. */
const CRATER_PIECES = 8;

/** The pieces drift in this many layers, each at its own pace. */
export const CRATER_LAYERS = 3;

const craters = new Map<
	string,
	{
		readonly ring: ReadonlyArray<Shape>;
		readonly layers: ReadonlyArray<ReadonlyArray<Shape>>;
	}
>();

/**
 * What stays where a world was, at the size of its island: a broken dotted
 * outline of the land that is gone, a small star where its middle was, and
 * pieces of its own rim tiles floating around the hole, in a few layers so
 * they can drift apart.
 */
export const craterOf = (worldId: string, hue: number) => {
	const key = `${worldId}:${hue}`;
	const known = craters.get(key);
	if (known !== undefined) return known;

	const middle = { x: ART_W / 2, y: 54 };
	const ring: Array<Shape> = [];
	const corners = [
		{ x: ART_W / 2, y: 24 },
		{ x: ART_W - 8, y: 54 },
		{ x: ART_W / 2, y: 84 },
		{ x: 8, y: 54 },
	];
	for (const [index, from] of corners.entries()) {
		const to = corners[(index + 1) % corners.length] ?? from;
		const steps = Math.round(Math.hypot(to.x - from.x, to.y - from.y) / 6);
		for (let step = 0; step < steps; step++) {
			// The outline is broken here and there, as torn land.
			if ((step * 7 + index * 3) % 5 === 0) continue;
			pixel(
				ring,
				Math.round(from.x + ((to.x - from.x) * step) / steps) - 1,
				Math.round(from.y + ((to.y - from.y) * step) / steps) - 1,
				LAVENDER,
				2,
			);
		}
	}
	for (const [dx, dy] of [
		[0, -2],
		[0, -1],
		[0, 1],
		[0, 2],
		[-2, 0],
		[-1, 0],
		[1, 0],
		[2, 0],
	] as const) {
		pixel(ring, middle.x + dx, middle.y + dy, YELLOW);
	}
	pixel(ring, middle.x, middle.y, WHITE);

	const layers: Array<Array<Shape>> = Array.from(
		{ length: CRATER_LAYERS },
		() => [],
	);
	const rim = crumbleOrder(tilesOf(worldId)).slice(0, CRATER_PIECES);
	for (const [index, tile] of rim.entries()) {
		const origin = tileOrigin(tile);
		const dx = origin.x + 8 - middle.x;
		const dy = origin.y + 4 - middle.y;
		const length = Math.max(1, Math.hypot(dx, dy));
		const push = 10 + (index % 3) * 4;
		const drop = 6 + ((index * 5) % 9);
		const layer = layers[index % CRATER_LAYERS] ?? [];
		paintRuns(
			layer,
			tileChunk(worldId, hue, tile),
			Math.round((dx / length) * push),
			Math.round((dy / length) * push) + drop,
		);
	}

	const crater = { ring, layers };
	craters.set(key, crater);
	return crater;
};
