import { Option } from "effect";
import { view as canvasView, Rect, type Shape } from "foldkit/canvas";
import {
	createKeyedLazy,
	createLazy,
	type Html,
	type HtmlBuilder,
} from "foldkit/html";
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
	hash,
	icon,
	keyHint,
	shortId,
	soundToggle,
	tip,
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
const trailView = (
	dots: ReadonlyArray<{
		readonly x: number;
		readonly y: number;
		readonly index: number;
	}>,
	width: number,
	height: number,
	scale: number,
	h: HtmlBuilder<Message>,
): Html => {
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
		h.span(
			[
				h.Class(phase === null ? "trail-layer" : "trail-layer trail-spark"),
				h.Style(phase === null ? {} : { "--phase": `${phase}` }),
			],
			[
				canvasView(
					{
						width,
						height,
						shapes,
						className: "pixel-canvas trail-canvas",
					},
					h,
				),
			],
		);
	return h.div(
		[
			h.AriaHidden(true),
			h.Id("trails"),
			h.Class("trails"),
			h.Style({ "--px": `${scale}px`, "--w": `${width}`, "--h": `${height}` }),
		],
		[
			layer(
				canvasOf(LAVENDER, () => true),
				null,
			),
			...Array.from({ length: TRAIL_PHASES }, (_, phase) =>
				layer(
					canvasOf(YELLOW, (index) => index % TRAIL_PHASES === phase),
					phase,
				),
			),
		],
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
const slotView = (
	state: SlotState,
	isFirst: boolean,
	left: number,
	top: number,
	scale: number,
	h: HtmlBuilder<Message>,
): Html =>
	h.keyed("button")(
		"new-world",
		[
			h.Type("button"),
			h.Id("new-world"),
			h.DataAttribute("state", state),
			h.AriaLabel(state === "full" ? "galaxy full" : "new world"),
			h.Attribute("aria-keyshortcuts", "N"),
			h.Disabled(state === "full"),
			h.OnClick(Message.ClickedNewWorld()),
			h.Class(`planet slot absolute is-${state} ${focusClass}`),
			h.Style({
				left: `${left}px`,
				top: `${top}px`,
				"--px": `${scale}px`,
				"--w": `${ART_W}`,
				"--h": `${ART_H}`,
			}),
		],
		[
			h.span(
				[h.Class("slot-art relative block")],
				[
					canvasView(
						{ ...DIM_SLOT, className: "pixel-canvas island-canvas" },
						h,
					),
					...(state === "full"
						? []
						: [
								canvasView(
									{
										...BRIGHT_SLOT,
										className: "pixel-canvas island-canvas slot-bright",
									},
									h,
								),
							]),
				],
			),
			h.span(
				[h.Class("planet-label pixel-font")],
				[
					h.span(
						[h.Class("relative flex items-center gap-2 text-[16px]")],
						[
							state === "full" ? "galaxy full" : "new world",
							...(state === "full" ? [] : [keyHint("N", h)]),
						],
					),
					h.span(
						[h.Class("slot-hint block text-[8px] text-dim")],
						[
							state === "full"
								? "delete one to make room"
								: isFirst
									? "tap to grow your first world"
									: "",
						],
					),
				],
			),
		],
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
const craterView = (
	planet: KnownWorld,
	isSweeping: boolean,
	style: Record<string, string>,
	h: HtmlBuilder<Message>,
): Html => {
	const crater = craterOf(landOf(planet.id, planet.lineage), planet.hue);
	const clear = Message.ClickedClearCrater({ worldId: planet.id });
	return h.keyed("div")(
		`crater-${planet.id}`,
		[
			h.DataAttribute("planet", planet.id),
			h.DataAttribute("state", "crater"),
			h.Role("group"),
			h.AriaLabel(`${planet.name}, gone. Press Delete to clear it.`),
			h.Tabindex(0),
			h.OnKeyDownPreventDefault((key) =>
				key === "Delete" || key === "Backspace"
					? Option.some(clear)
					: Option.none(),
			),
			h.Class(
				`planet crater absolute ${isSweeping ? "is-swept" : ""} ${focusClass}`,
			),
			h.Style(style),
		],
		[
			h.span(
				[h.Class("crater-art relative block")],
				[
					canvasView(
						{
							width: ART_W,
							height: ART_H,
							shapes: crater.ring,
							className: "pixel-canvas island-canvas crater-ring",
						},
						h,
					),
					...crater.layers.map((shapes, layer) =>
						h.span(
							[
								h.Class("crater-debris"),
								h.Style({
									"--drift-time": `${3 + layer * 1.3 + hash(planet.id, layer) * 1.5}s`,
									"--drift-delay": `-${hash(planet.id, layer + 10) * 3}s`,
								}),
							],
							[
								canvasView(
									{
										width: ART_W,
										height: ART_H,
										shapes,
										className: "pixel-canvas island-canvas",
									},
									h,
								),
							],
						),
					),
					h.button(
						[
							h.Type("button"),
							h.AriaLabel(`clear ${planet.name}`),
							h.Tabindex(-1),
							h.OnClick(clear),
							h.Class("crater-clear has-tip pixel-button"),
						],
						[icon("cross", h, 2), tip("clear", h, "below")],
					),
				],
			),
			h.span(
				[h.Class("planet-label pixel-font")],
				[
					h.span(
						[h.Class("flex items-center gap-2 text-[16px]")],
						[
							h.span([h.Class("crater-name")], [planet.name.toLowerCase()]),
							h.span([h.Class("gone-tag")], ["gone"]),
						],
					),
				],
			),
		],
	);
};

/**
 * One planet. Its view is cached, so a render that changes nothing about
 * this planet repaints none of its canvas.
 */
const planetView = (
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
	h: HtmlBuilder<Message>,
): Html => {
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
		return craterView(planet, isSweeping, style, h);

	const isFogged = preview === "private";
	const things = Array.isArray(preview) ? preview : [];
	// Only your newest world shows the tapping hand while it is empty.
	const isEmptyOwn =
		isOwn && isNewest && Array.isArray(preview) && preview.length === 0;
	return h.keyed("button")(
		`planet-${planet.id}`,
		[
			h.Type("button"),
			h.DataAttribute("planet", planet.id),
			h.DataAttribute("state", isOwn ? "mine" : isFogged ? "private" : "open"),
			h.AriaLabel(isOwn ? `${planet.name}, yours` : planet.name),
			h.OnClick(Message.ClickedPlanet({ worldId: planet.id })),
			h.Class(
				`planet group has-tip absolute ${isOwn ? "planet-mine" : ""} ${focusClass}`,
			),
			h.Style(style),
		],
		[
			...(isEmptyOwn
				? [
						h.span(
							[h.AriaHidden(true), h.Class("cue-hand")],
							[
								canvasView(
									{ ...HAND_SCENE, className: "pixel-canvas hand-canvas" },
									h,
								),
							],
						),
					]
				: []),
			h.span(
				[h.Class("drift block")],
				[
					// A new thing remounts this span, so the planet bumps.
					h.keyed("span")(
						`bump-${things.length}`,
						[h.Class("bump block")],
						[
							canvasView(
								{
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
									className: "pixel-canvas island-canvas",
								},
								h,
							),
						],
					),
				],
			),
			h.span(
				[
					h.Class(
						`planet-label pixel-font ${isOwn ? "planet-label-mine" : ""}`,
					),
				],
				[
					h.span(
						[h.Class("flex items-center gap-2 text-[16px]")],
						[
							...(planet.lineage.length > 0 ? [icon("seed", h, 2)] : []),
							planet.name.toLowerCase(),
						],
					),
					h.span(
						[h.Class("planet-subtitle block text-[8px] text-dim")],
						[isFogged ? "private" : subtitle],
					),
					// The Rivet detail stays quiet: it shows only while pointed at.
					tip(`actor ${shortId(planet.id)} · its own sqlite`, h, "below"),
				],
			),
		],
	);
};

const lazyPlanet = createKeyedLazy();

/** Where a copy grew from, when that world is in your galaxy. */
const subtitleOf = (galaxy: ReadonlyArray<KnownWorld>, planet: KnownWorld) => {
	const parent = knownParentOf(galaxy, planet);
	return parent === undefined ? "" : `from ${parent.name.toLowerCase()}`;
};

/** The seed trails, cached like the planets, so a render that moves no planet repaints none. */
const trailsView = (
	galaxy: ReadonlyArray<KnownWorld>,
	viewportWidth: number,
	scale: number,
	h: HtmlBuilder<Message>,
): Html => {
	const layout = galaxyLayout(galaxy, viewportWidth, scale);
	const dots = seedTrails(layout.spots, galaxy, scale);
	return dots.length === 0
		? h.span([], [])
		: trailView(
				dots,
				Math.ceil(layout.width / scale),
				Math.ceil(layout.height / scale),
				scale,
				h,
			);
};

const lazyTrails = createLazy();

export const galaxyView = (model: Model, h: HtmlBuilder<Message>): Html => {
	const scale = model.viewport.width >= 1000 ? 2 : 1;
	const owned = ownedWorlds(model.galaxy).length;
	const layout = galaxyLayout(model.galaxy, model.viewport.width, scale);
	const slotState: SlotState = model.isCreating
		? "born"
		: isGalaxyFull(model.galaxy)
			? "full"
			: "open";
	return h.keyed("main")(
		"galaxy",
		[h.Id("galaxy"), h.Class("relative z-10 flex min-h-dvh flex-col")],
		[
			h.header(
				[h.Class("flex items-center justify-between gap-3 px-4 py-3 sm:px-8")],
				[
					h.span([h.Class("pixel-font text-[16px]")], ["tiny worlds"]),
					h.div(
						[h.Class("flex items-center gap-4")],
						[
							h.span(
								[
									h.Id("count"),
									h.AriaLabel(`${owned} of ${MAX_WORLDS} worlds are yours`),
									h.Tabindex(0),
									h.Class(
										`has-tip relative pixel-font flex items-center gap-2 text-[16px] text-dim ${focusClass}`,
									),
								],
								[
									`${owned}/${MAX_WORLDS} worlds`,
									tip(`you can keep ${MAX_WORLDS}`, h, "below"),
								],
							),
							soundToggle(model, h),
						],
					),
				],
			),
			h.div(
				[h.Class("flex flex-1 items-center justify-center pb-24")],
				[
					h.div(
						[
							h.Class("relative"),
							h.Style({
								width: `${layout.width}px`,
								height: `${layout.height}px`,
							}),
						],
						[
							lazyTrails(trailsView, [
								model.galaxy,
								model.viewport.width,
								scale,
								h,
							]) ?? h.span([], []),
							...layout.spots.map(
								({ planet, left, top }) =>
									lazyPlanet(planet.id, planetView, [
										planet,
										model.previews[planet.id],
										planet.isMine,
										planet.id === model.identity.worldId,
										model.sweeping.includes(planet.id),
										subtitleOf(model.galaxy, planet),
										left,
										top,
										scale,
										h,
									]) ?? h.span([], []),
							),
							slotView(
								slotState,
								model.galaxy.length === 0,
								layout.slot.left,
								layout.slot.top,
								scale,
								h,
							),
						],
					),
				],
			),
		],
	);
};
