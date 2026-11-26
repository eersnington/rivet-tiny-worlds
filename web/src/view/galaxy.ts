import { Canvas, type Html } from "@effect/ui/html";
import { Rect, type Shape } from "@effect/ui/html/Canvas";
import { MAX_WORLDS } from "../../../shared/api.ts";
import { isGalaxyFull, knownParentOf, ownedWorlds } from "../galaxy.ts";
import { Message } from "../message.ts";
import { type KnownWorld, landOf, type Model, type Preview } from "../model.ts";
import { toRuns } from "../pixel/bitmap.ts";
import { ART_H, ART_W } from "../pixel/island.ts";
import { LAVENDER, ORANGE, PALETTE, YELLOW } from "../pixel/palette.ts";
import { craterOf, islandScene } from "../pixel/scene.ts";
import { HAND } from "../pixel/sprites.ts";
import {
	focusClass,
	type H,
	hash,
	Icon,
	KeyHint,
	SoundToggle,
	shortId,
	Tip,
} from "./shared.ts";


/**
 * Grid cells for the planets and the empty slot, nearest the middle first.
 * Your worlds go in the middle, newest first, then the worlds you visited,
 * and the empty slot last. An empty galaxy is the slot alone, in the middle.
 */
const galaxyLayout = (
	galaxy: ReadonlyArray<KnownWorld>,
	viewportWidth: number,
	scale: number,
) => {
	const planets = galaxy;
	const count = planets.length + 1;
	const cellW = ART_W * scale + 24;
	const cellH = ART_H * scale + 40;
	// The grid fits the planets, so a small galaxy sits in the middle of the sky.
	const maxColumns = Math.max(1, Math.floor((viewportWidth - 16) / cellW));
	const columns = Math.max(1, Math.min(maxColumns, count));
	const rows = Math.max(1, Math.ceil(count / columns));
	const cells = Array.from({ length: columns * rows }, (_, index) => ({
		column: index % columns,
		row: Math.floor(index / columns),
	}));
	const middle = { column: (columns - 1) / 2, row: (rows - 1) / 2 };
	cells.sort(
		(a, b) =>
			Math.hypot(a.column - middle.column, (a.row - middle.row) * 1.4) -
			Math.hypot(b.column - middle.column, (b.row - middle.row) * 1.4),
	);
	const ordered = [...planets].sort(
		(a, b) => Number(b.isMine) - Number(a.isMine) || b.seenAt - a.seenAt,
	);
	const slotCell = cells[planets.length] ?? { column: 0, row: rows };
	return {
		width: columns * cellW,
		height: rows * cellH,
		slot: { left: slotCell.column * cellW + 12, top: slotCell.row * cellH },
		spots: ordered.map((planet, index) => {
			const cell = cells[index] ?? { column: 0, row: index };
			const jitterX =
				Math.round(((hash(planet.id, 1) - 0.5) * 20) / scale) * scale;
			const jitterY =
				Math.round(((hash(planet.id, 2) - 0.5) * 24) / scale) * scale;
			return {
				planet,
				left: cell.column * cellW + 12 + jitterX,
				top: cell.row * cellH + jitterY,
			};
		}),
	};
};

/** The middle of an island's top, in art pixels from its planet's corner. */
const ISLAND_MIDDLE = { x: ART_W / 2, y: 54 };

/** The dots of a seed trail stay this far out of each island, in art pixels. */
const TRAIL_CLEARANCE = { x: 52, y: 34 };
const TRAIL_GAP = 5;
/** How far a trail's curve may bend away from a straight line, in art pixels. */
const TRAIL_MAX_BEND = 80;
const TRAIL_PHASES = 3;

/**
 * Seed trails from each copy back to the nearest world in your galaxy that it
 * grew from: dots in art pixels, numbered from the parent's end. A trail arcs
 * over the planets between, and dots under any island are left out.
 */
const seedTrails = (
	spots: ReadonlyArray<{
		readonly planet: KnownWorld;
		readonly left: number;
		readonly top: number;
	}>,
	galaxy: ReadonlyArray<KnownWorld>,
	scale: number,
) => {
	const middles = spots.map((spot) => ({
		id: spot.planet.id,
		x: Math.round(spot.left / scale) + ISLAND_MIDDLE.x,
		y: Math.round(spot.top / scale) + ISLAND_MIDDLE.y,
	}));
	const isUnderAnIsland = (dot: { readonly x: number; readonly y: number }) =>
		middles.some(
			(middle) =>
				((dot.x - middle.x) / TRAIL_CLEARANCE.x) ** 2 +
					((dot.y - middle.y) / TRAIL_CLEARANCE.y) ** 2 <
				1,
		);
	return spots.flatMap((spot) => {
		const parent = knownParentOf(galaxy, spot.planet);
		const from = middles.find(({ id }) => id === parent?.id);
		const to = middles.find(({ id }) => id === spot.planet.id);
		if (from === undefined || to === undefined) return [];

		// A quadratic curve whose bend points up, or left for a straight drop.
		const dx = to.x - from.x;
		const dy = to.y - from.y;
		const length = Math.hypot(dx, dy);
		const bend = Math.min(length * 0.5, TRAIL_MAX_BEND);
		const side = dx === 0 ? -1 : Math.sign(dx);
		const control = {
			x: (from.x + to.x) / 2 + (dy / length) * bend * side,
			y: (from.y + to.y) / 2 - (Math.abs(dx) / length) * bend,
		};
		const steps = Math.floor((length + bend) / TRAIL_GAP);
		return Array.from({ length: steps }, (_, index) => {
			const t = index / steps;
			const u = 1 - t;
			return {
				x: Math.round(u * u * from.x + 2 * u * t * control.x + t * t * to.x),
				y: Math.round(u * u * from.y + 2 * u * t * control.y + t * t * to.y),
				index,
			};
		}).filter((dot) => !isUnderAnIsland(dot));
	});
};

/**
 * The trails as pixel canvases: dim dots, and one bright canvas per phase.
 * The phases light up in turn, so sparks run from each world to its copies.
 */
const TrailView = (
	h: H,
	dots: ReadonlyArray<{
		readonly x: number;
		readonly y: number;
		readonly index: number;
	}>,
	width: number,
	height: number,
	scale: number,
) => {
	const canvasOf = (color: number, only: (index: number) => boolean) =>
		dots
			.filter(({ index }) => only(index))
			.map(
				({ x, y }): Shape =>
					Rect({
						x,
						y,
						width: 2,
						height: 2,
						fill: PALETTE[color] ?? PALETTE[0],
					}),
			);
	const layer = (shapes: ReadonlyArray<Shape>, phase: number | null) =>
		h.span
			.class(phase === null ? "trail-layer" : "trail-layer trail-spark")
			.style(phase === null ? {} : { "--phase": `${phase}` })
			.children(
				Canvas.view(h, { width, height, shapes }).class(
					"pixel-canvas trail-canvas",
				),
			);
	return h.div
		.attrs({ "aria-hidden": "true", id: "trails" })
		.class("trails")
		.style({ "--px": `${scale}px`, "--w": `${width}`, "--h": `${height}` })
		.children(
			layer(
				canvasOf(LAVENDER, () => true),
				null,
			),
			Array.from({ length: TRAIL_PHASES }, (_, phase) =>
				layer(
					canvasOf(YELLOW, (index) => index % TRAIL_PHASES === phase),
					phase,
				),
			),
		);
};

/**
 * The empty slot: a dotted outline of an island's top with a plus in the
 * middle. The bright one blinks over the dim one, so the slot breathes.
 */
const slotScene = (dot: number, plus: number) => {
	const corners = [
		{ x: ART_W / 2, y: 22 },
		{ x: ART_W - 4, y: 54 },
		{ x: ART_W / 2, y: 86 },
		{ x: 4, y: 54 },
	];
	const shapes: Array<Shape> = [];
	const fill = (color: number) => PALETTE[color] ?? PALETTE[0];
	for (const [index, from] of corners.entries()) {
		const to = corners[(index + 1) % corners.length] ?? from;
		const steps = Math.round(Math.hypot(to.x - from.x, to.y - from.y) / 6);
		for (let step = 0; step < steps; step++) {
			shapes.push(
				Rect({
					x: Math.round(from.x + ((to.x - from.x) * step) / steps) - 1,
					y: Math.round(from.y + ((to.y - from.y) * step) / steps) - 1,
					width: 2,
					height: 2,
					fill: fill(dot),
				}),
			);
		}
	}
	shapes.push(
		Rect({ x: ART_W / 2 - 7, y: 52, width: 14, height: 4, fill: fill(plus) }),
		Rect({ x: ART_W / 2 - 2, y: 47, width: 4, height: 14, fill: fill(plus) }),
	);
	return { width: ART_W, height: ART_H, shapes };
};

const DIM_SLOT = slotScene(LAVENDER, LAVENDER);
const BRIGHT_SLOT = slotScene(ORANGE, ORANGE);

type SlotState = "open" | "born" | "full";

/**
 * Where a new world grows. It breathes while there is room, flares while a
 * world is being born, and greys out when every slot is taken.
 */
const SlotView = (
	h: H,
	state: SlotState,
	isFirst: boolean,
	left: number,
	top: number,
	scale: number,
) =>
	h.button
		.key("new-world")
		.attrs({
			type: "button",
			id: "new-world",
			"data-state": state,
			"aria-label": state === "full" ? "galaxy full" : "new world",
			"aria-keyshortcuts": "N",
		})
		.disabled(state === "full")
		.on("click", Message.ClickedNewWorld())
		.class(`planet slot absolute is-${state}`, focusClass)
		.style({
			left: `${left}px`,
			top: `${top}px`,
			"--px": `${scale}px`,
			"--w": `${ART_W}`,
			"--h": `${ART_H}`,
		})
		.children(
			h.span
				.class("slot-art relative block")
				.children(
					Canvas.view(h, DIM_SLOT).class("pixel-canvas island-canvas"),
					state !== "full" &&
						Canvas.view(h, BRIGHT_SLOT).class(
							"pixel-canvas island-canvas slot-bright",
						),
				),
			h.span
				.class("planet-label pixel-font")
				.children(
					h.span
						.class("relative flex items-center gap-2 text-[16px]")
						.children(
							state === "full" ? "galaxy full" : "new world",
							state !== "full" && KeyHint(h, "N"),
						),
					h.span
						.class("slot-hint block text-[8px] text-dim")
						.children(
							state === "full"
								? "delete one to make room"
								: isFirst
									? "tap to grow your first world"
									: "",
						),
				),
		);

const HAND_SCENE = {
	width: HAND.width,
	height: HAND.height,
	shapes: toRuns(HAND).map((run) =>
		Rect({ x: run.x, y: run.y, width: run.width, height: 1, fill: run.fill }),
	),
};

/**
 * A deleted world leaves a crater the size of its island: the broken
 * outline of its land, and pieces of its own rim drifting in the hole. Its
 * name stays, struck through, with a "gone" tag. Pointing at it or focusing
 * it shows a "×" that sweeps it away, as do Delete and Backspace.
 */
const CraterView = (
	h: H,
	planet: KnownWorld,
	isSweeping: boolean,
	style: Html.Style,
) => {
	const crater = craterOf(landOf(planet.id, planet.lineage), planet.hue);
	const clear = Message.ClickedClearCrater({ worldId: planet.id });
	return h.div
		.key(`crater-${planet.id}`)
		.attrs({
			"data-planet": planet.id,
			"data-state": "crater",
			role: "group",
			"aria-label": `${planet.name}, gone. Press Delete to clear it.`,
			tabindex: "0",
		})
		.on(
			"keydown",
			({ key }) =>
				key === "Delete" || key === "Backspace" ? clear : undefined,
			{ preventDefault: true },
		)
		.class("planet crater absolute", isSweeping && "is-swept", focusClass)
		.style(style)
		.children(
			h.span.class("crater-art relative block").children(
				Canvas.view(h, {
					width: ART_W,
					height: ART_H,
					shapes: crater.ring,
				}).class("pixel-canvas island-canvas crater-ring"),
				crater.layers.map((shapes, layer) =>
					h.span
						.class("crater-debris")
						.style({
							"--drift-time": `${3 + layer * 1.3 + hash(planet.id, layer) * 1.5}s`,
							"--drift-delay": `-${hash(planet.id, layer + 10) * 3}s`,
						})
						.children(
							Canvas.view(h, { width: ART_W, height: ART_H, shapes }).class(
								"pixel-canvas island-canvas",
							),
						),
				),
				h.button
					.attrs({
						type: "button",
						"aria-label": `clear ${planet.name}`,
						tabindex: "-1",
					})
					.on("click", clear)
					.class("crater-clear has-tip pixel-button")
					.children(Icon(h, "cross", 2), Tip(h, "clear", "below")),
			),
			h.span
				.class("planet-label pixel-font")
				.children(
					h.span
						.class("flex items-center gap-2 text-[16px]")
						.children(
							h.span.class("crater-name").children(planet.name.toLowerCase()),
							h.span.class("gone-tag").children("gone"),
						),
				),
		);
};

/**
 * One planet. The galaxy builds it with `h.lazy`, so a render that changes
 * nothing about this planet repaints none of its canvas.
 */
const PlanetView = (
	h: H,
	planet: KnownWorld,
	preview: Preview | undefined,
	isOwn: boolean,
	isNewest: boolean,
	isSweeping: boolean,
	/** A short second line under the name, such as where a copy grew from. */
	subtitle: string,
	left: number,
	top: number,
	scale: number,
) => {
	const style = {
		left: `${left}px`,
		top: `${top}px`,
		"--px": `${scale}px`,
		"--w": `${ART_W}`,
		"--h": `${ART_H}`,
		"--drift-time": `${2.4 + hash(planet.id, 5) * 2}s`,
		"--drift-delay": `-${hash(planet.id, 6) * 3}s`,
	};
	if (planet.collapsedAt !== null)
		return CraterView(h, planet, isSweeping, style);

	const isFogged = preview === "private";
	const things = Array.isArray(preview) ? preview : [];
	// Only your newest world shows the tapping hand while it is empty.
	const isEmptyOwn =
		isOwn && isNewest && Array.isArray(preview) && preview.length === 0;
	return h.button
		.key(`planet-${planet.id}`)
		.attrs({
			type: "button",
			"data-planet": planet.id,
			"data-state": isOwn ? "mine" : isFogged ? "private" : "open",
			"aria-label": isOwn ? `${planet.name}, yours` : planet.name,
		})
		.on("click", Message.ClickedPlanet({ worldId: planet.id }))
		.class(
			"planet group has-tip absolute",
			isOwn && "planet-mine",
			focusClass,
		)
		.style(style)
		.children(
			isEmptyOwn &&
				h.span
					.attr("aria-hidden", "true")
					.class("cue-hand")
					.children(
						Canvas.view(h, HAND_SCENE).class("pixel-canvas hand-canvas"),
					),
			h.span.class("drift block").children(
				// A new thing remounts this span, so the planet bumps.
				h.span
					.key(`bump-${things.length}`)
					.class("bump block")
					.children(
						Canvas.view(h, {
							width: ART_W,
							height: ART_H,
							shapes: islandScene({
								worldId: landOf(planet.id, planet.lineage),
								hue: planet.hue,
								things: isFogged
									? []
									: things.map((thing) => ({
											thing,
											droppedAt: Number.NEGATIVE_INFINITY,
										})),
								now: hash(planet.id, 7) * 20000,
								isAnimated: false,
								fog: isFogged ? "full" : undefined,
							}),
						}).class("pixel-canvas island-canvas"),
					),
			),
			h.span
				.class("planet-label pixel-font", isOwn && "planet-label-mine")
				.children(
					h.span
						.class("flex items-center gap-2 text-[16px]")
						.children(
							planet.lineage.length > 0 && Icon(h, "seed", 2),
							planet.name.toLowerCase(),
						),
					h.span
						.class("planet-subtitle block text-[8px] text-dim")
						.children(isFogged ? "private" : subtitle),
					// The Rivet detail stays quiet: it shows only while pointed at.
					Tip(h, `actor ${shortId(planet.id)} · its own sqlite`, "below"),
				),
		);
};

/** Where a copy grew from, when that world is in your galaxy. */
const subtitleOf = (galaxy: ReadonlyArray<KnownWorld>, planet: KnownWorld) => {
	const parent = knownParentOf(galaxy, planet);
	return parent === undefined ? "" : `from ${parent.name.toLowerCase()}`;
};

/** The seed trails, built with `h.lazy` like the planets, so a render that moves no planet repaints none. */
const TrailsView = (
	h: H,
	galaxy: ReadonlyArray<KnownWorld>,
	viewportWidth: number,
	scale: number,
) => {
	const layout = galaxyLayout(galaxy, viewportWidth, scale);
	const dots = seedTrails(layout.spots, galaxy, scale);
	return dots.length === 0
		? h.span
		: TrailView(
				h,
				dots,
				Math.ceil(layout.width / scale),
				Math.ceil(layout.height / scale),
				scale,
			);
};

export const GalaxyView = (h: H, model: Model) => {
	const scale = model.viewport.width >= 1000 ? 2 : 1;
	const owned = ownedWorlds(model.galaxy).length;
	const layout = galaxyLayout(model.galaxy, model.viewport.width, scale);
	const slotState: SlotState = model.isCreating
		? "born"
		: isGalaxyFull(model.galaxy)
			? "full"
			: "open";
	return h.main
		.key("galaxy")
		.id("galaxy")
		.class("relative z-10 flex min-h-dvh flex-col")
		.children(
			h.header
				.class("flex items-center justify-between gap-3 px-4 py-3 sm:px-8")
				.children(
					h.span.class("pixel-font text-[16px]").children("tiny worlds"),
					h.div
						.class("flex items-center gap-4")
						.children(
							h.span
								.attrs({
									id: "count",
									"aria-label": `${owned} of ${MAX_WORLDS} worlds are yours`,
									tabindex: "0",
								})
								.class(
									"has-tip relative pixel-font flex items-center gap-2 text-[16px] text-dim",
									focusClass,
								)
								.children(
									`${owned}/${MAX_WORLDS} worlds`,
									Tip(h, `you can keep ${MAX_WORLDS}`, "below"),
								),
							SoundToggle(h, model),
						),
				),
			h.div.class("flex flex-1 items-center justify-center pb-24").children(
				h.div
					.class("relative")
					.style({
						width: `${layout.width}px`,
						height: `${layout.height}px`,
					})
					.children(
						h.lazy(TrailsView, model.galaxy, model.viewport.width, scale),
						layout.spots.map(({ planet, left, top }) =>
							h.lazy(
								PlanetView,
								planet,
								model.previews[planet.id],
								planet.isMine,
								planet.id === model.identity.worldId,
								model.sweeping.includes(planet.id),
								subtitleOf(model.galaxy, planet),
								left,
								top,
								scale,
							),
						),
						SlotView(
							h,
							slotState,
							model.galaxy.length === 0,
							layout.slot.left,
							layout.slot.top,
							scale,
						),
					),
			),
		);
};
