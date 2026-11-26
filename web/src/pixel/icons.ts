/**
 * Pixel icons, drawn as rows of `#`. Each becomes a CSS mask, so an icon takes
 * the text color of its button and fits light and dark themes alike.
 */
import type { Html } from "@effect/ui/html";

const ICONS = {
	back: ["..#....", ".##....", "#######", ".##....", "..#...."],
	lock: [".###.", "#...#", "#...#", "#####", "##.##", "##.##", "#####"],
	unlock: [".###.", "#...#", "....#", "#####", "##.##", "##.##", "#####"],
	trash: [".###.", "#####", ".....", "#####", "#.#.#", "#.#.#", "#####"],
	speaker: ["...#", "..##", "####", "####", "####", "..##", "...#"],
	muted: ["#...#", ".#.#.", "..#..", ".#.#.", "#...#"],
	eye: ["..###..", ".#...#.", "#..#..#", ".#...#.", "..###.."],
	share: [
		"...#...",
		"..###..",
		".#.#.#.",
		"...#...",
		"#..#..#",
		"#.....#",
		"#######",
	],
	help: [".###.", "#...#", "....#", "..##.", "..#..", ".....", "..#.."],
	cross: ["#...#", ".#.#.", "..#..", ".#.#.", "#...#"],
	plus: ["..#..", "..#..", "#####", "..#..", "..#.."],
	undo: [
		"..#....",
		".##....",
		"######.",
		".##...#",
		"..#...#",
		"......#",
		"..####.",
	],
	seed: [
		"##...##",
		"###.###",
		".##.##.",
		"...#...",
		"...#...",
		"..###..",
		".#####.",
	],
	home: [
		"...#...",
		"..###..",
		".#####.",
		"#######",
		".#...#.",
		".#.#.#.",
		".#####.",
	],
} as const;

export type IconName = keyof typeof ICONS;

const maskOf = (rows: ReadonlyArray<string>) => {
	const rects = rows.flatMap((row, y) =>
		[...row].flatMap((char, x) =>
			char === "#" ? [`<rect x='${x}' y='${y}' width='1' height='1'/>`] : [],
		),
	);
	const width = Math.max(...rows.map((row) => row.length));
	const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${rows.length}' shape-rendering='crispEdges'>${rects.join("")}</svg>`;
	return {
		url: `url("data:image/svg+xml,${encodeURIComponent(svg)}")`,
		width,
		height: rows.length,
	};
};

const MASKS = Object.fromEntries(
	Object.entries(ICONS).map(([name, rows]) => [name, maskOf(rows)]),
) as Record<IconName, ReturnType<typeof maskOf>>;

/** Inline style for an icon `span` at `scale` CSS pixels per icon pixel. */
export const iconStyle = (
	name: IconName,
	scale = 3,
): Html.Style => {
	const mask = MASKS[name];
	return {
		width: `${mask.width * scale}px`,
		height: `${mask.height * scale}px`,
		maskImage: mask.url,
		webkitMaskImage: mask.url,
		maskSize: "100% 100%",
		webkitMaskSize: "100% 100%",
	};
};
