/**
 * The PICO-8 palette. Every pixel in the app uses one of these 16 colors.
 * Sprites name a color by its hex digit, so `b` is green and `1` dark blue.
 */
export const PALETTE = [
	"#000000",
	"#1d2b53",
	"#7e2553",
	"#008751",
	"#ab5236",
	"#5f574f",
	"#c2c3c7",
	"#fff1e8",
	"#ff004d",
	"#ffa300",
	"#ffec27",
	"#00e436",
	"#29adff",
	"#83769c",
	"#ff77a8",
	"#ffccaa",
] as const;

/** A palette index from 0 to 15. */
export type Color = number;

export const BLACK = 0;
export const NAVY = 1;
export const PLUM = 2;
export const FOREST = 3;
export const BROWN = 4;
export const SLATE = 5;
export const SILVER = 6;
export const WHITE = 7;
export const RED = 8;
export const ORANGE = 9;
export const YELLOW = 10;
export const GREEN = 11;
export const BLUE = 12;
export const LAVENDER = 13;
export const PINK = 14;
export const PEACH = 15;

/** The outline color of every sprite and island. */
export const OUTLINE = NAVY;
