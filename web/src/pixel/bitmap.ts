import { type Color, OUTLINE, PALETTE } from "./palette.ts";

/** A grid of palette indices. `-1` is transparent. */
export interface Bitmap {
	readonly width: number;
	readonly height: number;
	readonly pixels: Int8Array;
}

export const TRANSPARENT = -1;

export const makeBitmap = (width: number, height: number): Bitmap => ({
	width,
	height,
	pixels: new Int8Array(width * height).fill(TRANSPARENT),
});

export const setPixel = (
	bitmap: Bitmap,
	x: number,
	y: number,
	color: Color,
) => {
	if (x < 0 || y < 0 || x >= bitmap.width || y >= bitmap.height) return;
	bitmap.pixels[y * bitmap.width + x] = color;
};

export const getPixel = (bitmap: Bitmap, x: number, y: number): Color =>
	x < 0 || y < 0 || x >= bitmap.width || y >= bitmap.height
		? TRANSPARENT
		: (bitmap.pixels[y * bitmap.width + x] ?? TRANSPARENT);

/**
 * Parses hand-drawn rows. Each character is a palette digit (`0`-`9`,
 * `a`-`f`) or `.` for transparent. Short rows pad with transparent pixels.
 */
export const parseSprite = (rows: ReadonlyArray<string>): Bitmap => {
	const width = Math.max(...rows.map((row) => row.length));
	const bitmap = makeBitmap(width, rows.length);
	rows.forEach((row, y) => {
		for (let x = 0; x < row.length; x++) {
			const char = row[x] ?? ".";
			if (char !== ".") setPixel(bitmap, x, y, Number.parseInt(char, 16));
		}
	});
	return bitmap;
};

/** Copies `source` onto `target` with its top-left corner at `x`, `y`. */
export const blit = (target: Bitmap, source: Bitmap, x: number, y: number) => {
	for (let sy = 0; sy < source.height; sy++) {
		for (let sx = 0; sx < source.width; sx++) {
			const color = getPixel(source, sx, sy);
			if (color !== TRANSPARENT) setPixel(target, x + sx, y + sy, color);
		}
	}
};

/** Draws a 1px outline around every opaque shape, in the space around it. */
export const outline = (bitmap: Bitmap, color: Color = OUTLINE): Bitmap => {
	const result: Bitmap = {
		width: bitmap.width,
		height: bitmap.height,
		pixels: bitmap.pixels.slice(),
	};
	for (let y = 0; y < bitmap.height; y++) {
		for (let x = 0; x < bitmap.width; x++) {
			if (getPixel(bitmap, x, y) !== TRANSPARENT) continue;
			const touches =
				getPixel(bitmap, x - 1, y) !== TRANSPARENT ||
				getPixel(bitmap, x + 1, y) !== TRANSPARENT ||
				getPixel(bitmap, x, y - 1) !== TRANSPARENT ||
				getPixel(bitmap, x, y + 1) !== TRANSPARENT;
			if (touches) setPixel(result, x, y, color);
		}
	}
	return result;
};

/**
 * Resizes with nearest-neighbour sampling, so the result stays on the pixel
 * grid. Squash and stretch use it instead of a blurry CSS transform.
 */
export const resample = (
	bitmap: Bitmap,
	width: number,
	height: number,
): Bitmap => {
	const result = makeBitmap(width, height);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const sx = Math.min(
				bitmap.width - 1,
				Math.floor((x * bitmap.width) / width),
			);
			const sy = Math.min(
				bitmap.height - 1,
				Math.floor((y * bitmap.height) / height),
			);
			setPixel(result, x, y, getPixel(bitmap, sx, sy));
		}
	}
	return result;
};

/** A horizontal run of one color, ready to paint as one rectangle. */
export interface Run {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly fill: string;
}

/** Merges each row into runs of one color, so a bitmap paints with few rectangles. */
export const toRuns = (bitmap: Bitmap): ReadonlyArray<Run> => {
	const runs: Array<Run> = [];
	for (let y = 0; y < bitmap.height; y++) {
		let x = 0;
		while (x < bitmap.width) {
			const color = getPixel(bitmap, x, y);
			let end = x + 1;
			while (end < bitmap.width && getPixel(bitmap, end, y) === color) end++;
			if (color !== TRANSPARENT) {
				runs.push({ x, y, width: end - x, fill: PALETTE[color] ?? PALETTE[0] });
			}
			x = end;
		}
	}
	return runs;
};
