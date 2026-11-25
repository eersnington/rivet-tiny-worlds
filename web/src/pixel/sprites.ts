import type { ThingKind } from "../../../shared/api.ts";
import {
	type Bitmap,
	getPixel,
	makeBitmap,
	outline,
	parseSprite,
	resample,
	setPixel,
	TRANSPARENT,
} from "./bitmap.ts";
import { OUTLINE, WHITE } from "./palette.ts";

// Hand-drawn without outlines: `outline` adds the same 1px border to all of
// them. Light comes from the top left, so right and bottom edges are shaded.

const TREE = parseSprite([
	"...bbbbb...",
	".bbabbbbbb.",
	"bbabbbbbbb3",
	"bbbbbbbbb33",
	"bbbbbbbbb33",
	"3bbbbbbb333",
	".33bbb3333.",
	"...33333...",
	"....443....",
	"....442....",
	"....442....",
]);

const HOUSE = parseSprite([
	".....888.....",
	"....88888....",
	"...8888888...",
	"..888888882..",
	".88888888822.",
	"8888888888222",
	"2222222222222",
	".77777777776.",
	".7cc777cc776.",
	".7cc777cc776.",
	".77774477776.",
	".77774477776.",
]);

const ROCK = parseSprite([
	"...6666...",
	"..677666..",
	".67776665.",
	"6666666655",
	"6666666555",
	"5566665555",
	".55555555.",
]);

const BLOB = parseSprite([
	"...eeee...",
	".eeeeeeee.",
	"ee77ee77ee",
	"ee70ee70ee",
	"e8eeeeee8e",
	"eeee22eeee",
	"2eeeeeeee2",
	".22222222.",
]);

const BLOB_BLINK = parseSprite([
	"...eeee...",
	".eeeeeeee.",
	"eeeeeeeeee",
	"ee00ee00ee",
	"e8eeeeee8e",
	"eeee22eeee",
	"2eeeeeeee2",
	".22222222.",
]);

const FLOWER = parseSprite([
	"..777..",
	".77777.",
	"777a776",
	".77776.",
	"..766..",
	"...3...",
	".b33...",
	"..b3...",
	"...3...",
]);

const MUSHROOM = parseSprite([
	"..88888..",
	".8878888.",
	"887788882",
	"888888722",
	"222222222",
	"...fff...",
	"...ff6...",
	"...ff6...",
]);

const SPRITES: Record<ThingKind, Bitmap> = {
	tree: outline(TREE),
	house: outline(HOUSE),
	rock: outline(ROCK),
	blob: outline(BLOB),
	flower: outline(FLOWER),
	mushroom: outline(MUSHROOM),
};

const BLOB_BLINK_OUTLINED = outline(BLOB_BLINK);

export const KINDS: ReadonlyArray<ThingKind> = [
	"tree",
	"house",
	"blob",
	"flower",
	"mushroom",
	"rock",
];

/** The sprite of a thing. Creatures blink now and then. */
export const spriteOf = (kind: ThingKind, isBlinking = false): Bitmap =>
	kind === "blob" && isBlinking ? BLOB_BLINK_OUTLINED : SPRITES[kind];

const squashed = new Map<string, Bitmap>();

/**
 * The sprite squashed or stretched by whole pixels. `dx` and `dy` add to its
 * width and height, so it stays on the pixel grid. Results are kept.
 */
export const squashOf = (kind: ThingKind, dx: number, dy: number): Bitmap => {
	const key = `${kind}:${dx}:${dy}`;
	const known = squashed.get(key);
	if (known !== undefined) return known;
	const base = SPRITES[kind];
	const result = resample(base, base.width + dx, base.height + dy);
	squashed.set(key, result);
	return result;
};

/** The eraser tool: a pink block with a white sleeve. */
export const ERASER = outline(
	parseSprite([
		"...eeee77",
		"..eeee777",
		".eeee7776",
		"eeee7776.",
		"2222666..",
	]),
);

/** A hand pointing down, for the "do this" cue. */
export const HAND = outline(
	parseSprite([
		".666666...",
		".777777...",
		"77777777..",
		"777777777.",
		"767767767.",
		"777777777.",
		".77777776.",
		"..7777766.",
		"..777.....",
		"..777.....",
		"..777.....",
		"..776.....",
		"...6......",
	]),
);

/**
 * The ghost of a sprite: its outline in white and a checkered body, the
 * pixel-art way to draw something see-through.
 */
const ghosts = new Map<ThingKind, Bitmap>();

export const ghostOf = (kind: ThingKind): Bitmap => {
	const known = ghosts.get(kind);
	if (known !== undefined) return known;
	const sprite = SPRITES[kind];
	const ghost = makeBitmap(sprite.width, sprite.height);
	for (let y = 0; y < sprite.height; y++) {
		for (let x = 0; x < sprite.width; x++) {
			const color = getPixel(sprite, x, y);
			if (color === TRANSPARENT) continue;
			if (color === OUTLINE || (x + y) % 2 === 0) setPixel(ghost, x, y, WHITE);
		}
	}
	ghosts.set(kind, ghost);
	return ghost;
};

const previews = new Map<ThingKind, Bitmap>();

/**
 * What a thing will look like where it would land: its outline, and its
 * own colors on every other pixel, so it reads as not there yet.
 */
export const previewOf = (kind: ThingKind): Bitmap => {
	const known = previews.get(kind);
	if (known !== undefined) return known;
	const sprite = SPRITES[kind];
	const preview = makeBitmap(sprite.width, sprite.height);
	for (let y = 0; y < sprite.height; y++) {
		for (let x = 0; x < sprite.width; x++) {
			const color = getPixel(sprite, x, y);
			if (color === TRANSPARENT) continue;
			if (color === OUTLINE || (x + y) % 2 === 0)
				setPixel(preview, x, y, color);
		}
	}
	previews.set(kind, preview);
	return preview;
};
