import { Option } from "effect";
import { view as canvasView } from "foldkit/canvas";
import type { Html, HtmlBuilder } from "foldkit/html";
import type { Thing } from "../../../shared/api.ts";
import { Message } from "../message.ts";
import {
	type Drop,
	isOwnerOf,
	type Model,
	type Tool,
	type Visit,
} from "../model.ts";
import { ART_H, ART_W, islandOf } from "../pixel/island.ts";
import {
	cueTile,
	DROP_MS,
	islandScene,
	type SceneThing,
	spriteScene,
} from "../pixel/scene.ts";
import { visitLand } from "../visit.ts";
import { TOOLS, tileKey } from "../controls.ts";
import { isGalaxyFull } from "../galaxy.ts";
import { thingOnTile } from "../visit.ts";
import {
	focusClass,
	icon,
	keyHint,
	pixelButton,
	tip,
	shortId,
	soundToggle,
} from "./shared.ts";

const HEADER_H = 64;

/** The bottom bar's height: the palette, or the visitor's choices. */
const footerHeight = (model: Model) => (model.viewport.width < 480 ? 92 : 112);

const sceneThings = (
	things: ReadonlyArray<Thing>,
	drops: ReadonlyArray<Drop>,
): ReadonlyArray<SceneThing> =>
	things.map((thing) => ({
		thing,
		droppedAt:
			drops.find(({ id }) => id === thing.id)?.at ?? Number.NEGATIVE_INFINITY,
	}));

export const worldView = (
	model: Model,
	visit: Visit,
	h: HtmlBuilder<Message>,
): Html => {
	const info = Option.getOrNull(visit.maybeInfo);
	const planet = model.galaxy.find(({ id }) => id === visit.worldId);
	const hue = info?.hue ?? planet?.hue ?? 0;
	const isOwner = info !== null && isOwnerOf(model, info);
	const canBuild = isOwner && visit.status === "open";
	const land = visitLand(model, visit);
	const island = islandOf(land, hue);
	// The island takes the room between the bars, at a whole-number scale.
	const roomW = model.viewport.width - 16;
	const roomH = model.viewport.height - HEADER_H - footerHeight(model) - 8;
	const scale = Math.max(1, Math.floor(Math.min(roomW / ART_W, roomH / ART_H)));
	const hover = Option.getOrNull(
		Option.flatMap(visit.maybeHover, (point) =>
			Option.fromNullishOr(
				island.tiles.find((tile) => tile.c === point.c && tile.r === point.r),
			),
		),
	);
	const isFogged = visit.status === "private";
	const things =
		info === null || isFogged ? [] : sceneThings(info.things, visit.drops);
	const isSettling = visit.drops.some(
		({ at }) => model.now - at < DROP_MS + 400,
	);
	// The first-visit cue: until the first thing lands, a ghost tree shows where to tap.
	const cue =
		canBuild && info !== null && info.things.length === 0
			? cueTile(island, info.things)
			: undefined;
	const name = (info?.name ?? planet?.name ?? "").toLowerCase();
	const isPrivate = info?.isPrivate ?? false;
	const isSeeding = visit.copyStartedAt !== null;
	const isFull = isGalaxyFull(model.galaxy);
	// What the tile under the cursor would do with the picked tool.
	const target =
		hover === null || info === null
			? undefined
			: thingOnTile(info.things, hover.c, hover.r);
	const isPending = hover !== null && visit.pending.includes(tileKey(hover));
	const cursor =
		hover === null || !canBuild
			? undefined
			: model.tool === "eraser"
				? target === undefined
					? undefined
					: ("erase" as const)
				: hover.kind === "water" || target !== undefined || isPending
					? ("blocked" as const)
					: ("place" as const);
	// Owners copy from the header. Visitors get the bigger button in their bar.
	const canCopy = visit.status === "open" && info !== null;
	const parentId = info?.lineage.at(-1) ?? null;

	return h.keyed("main")(
		`world-${visit.worldId}`,
		[
			h.Id("world"),
			h.DataAttribute("status", visit.status),
			h.DataAttribute("role", isOwner ? "owner" : "visitor"),
			h.DataAttribute("settling", isSettling ? "yes" : "no"),
			h.DataAttribute("cue", cue === undefined ? "no" : "yes"),
			h.Class("relative z-10 flex h-dvh flex-col overflow-hidden"),
		],
		[
			h.header(
				[
					h.Class(
						"flex shrink-0 items-center justify-between gap-2 px-3 sm:px-8",
					),
					h.Style({ height: `${HEADER_H}px` }),
				],
				[
					pixelButton(h, {
						id: "back",
						label: "back",
						hint: "G",
						onClick: Message.ClickedBack(),
						icon: "back",
						showLabel: "wide",
					}),
					h.div(
						[h.Class("min-w-0 flex-1 text-center")],
						[
							h.h1(
								[h.Class("pixel-font truncate text-[16px] sm:text-[24px]")],
								[name],
							),
							parentId === null
								? h.p(
										[
											h.Class(
												"pixel-font truncate text-[8px] text-dim sm:text-[16px]",
											),
										],
										[
											`actor ${shortId(visit.worldId)} · own sqlite${info === null ? "" : ` v${info.schemaVersion}`}`,
										],
									)
								: h.button(
										[
											h.Type("button"),
											h.Id("grown-from"),

											h.OnClick(Message.ClickedPlanet({ worldId: parentId })),
											h.Class(
												`grown-from has-tip relative pixel-font mx-auto flex max-w-full items-center gap-1 text-[8px] text-dim sm:text-[16px] ${focusClass}`,
											),
										],
										[
											tip(
												`actor ${shortId(visit.worldId)} · own sqlite v${info?.schemaVersion ?? ""}`,
												h,
												"below",
											),
											icon("seed", h, 2),
											h.span(
												[h.Class("truncate")],
												[
													h.span([h.Class("hidden sm:inline")], ["grown "]),
													`from ${(info?.parentName ?? "").toLowerCase()}`,
												],
											),
										],
									),
						],
					),
					h.div(
						[h.Class("flex items-center gap-2")],
						[
							pixelButton(h, {
								id: "share",
								label: "share",
								onClick: Message.ClickedShare(),
								icon: "share",
								showLabel: "wide",
							}),
							...(isOwner && canCopy
								? [
										pixelButton(h, {
											id: "copy",
											label: isFull ? "full" : "copy",
											hint: "C",
											onClick: Message.ClickedCopy(),
											icon: "seed",
											showLabel: "wide",
											isPressed: isSeeding,
											className: isFull ? "is-full" : isSeeding ? "is-on" : "",
										}),
									]
								: []),
							...(isOwner
								? [
										pixelButton(h, {
											id: "privacy",
											label: isPrivate ? "private" : "public",
											hint: "P",
											onClick: Message.ClickedPrivacy(),
											icon: isPrivate ? "lock" : "unlock",
											showLabel: "wide",
											isPressed: isPrivate,
											className: isPrivate ? "is-on" : "",
										}),
										pixelButton(h, {
											id: "delete",
											label: visit.isConfirmingDelete ? "sure?" : "delete",
											onClick: Message.ClickedDelete(),
											icon: "trash",
											showLabel: visit.isConfirmingDelete ? "always" : "wide",
											className: visit.isConfirmingDelete ? "is-danger" : "",
										}),
									]
								: []),
							pixelButton(h, {
								id: "keys-button",
								label: "keys",
								onClick: Message.ClickedHelp(),
								icon: "help",
								showLabel: "never",
								className: "hidden sm:flex",
							}),
							soundToggle(model, h),
						],
					),
				],
			),

			h.div(
				[h.Class("flex min-h-0 flex-1 items-center justify-center")],
				[
					h.div(
						[
							h.Class(
								`island-stage ${canBuild ? "is-buildable" : ""} ${isSeeding ? "is-seeding" : ""}`,
							),
							h.Style({
								width: `${ART_W * scale}px`,
								height: `${ART_H * scale}px`,
								"--px": `${scale}px`,
							}),
						],
						[
							canvasView(
								{
									width: ART_W,
									height: ART_H,
									shapes: islandScene({
										worldId: land,
										hue,
										things,
										now: model.now,
										isAnimated: true,
										hover: canBuild ? (hover ?? undefined) : undefined,
										cursor,
										ghost: model.tool === "eraser" ? undefined : model.tool,
										poofs: visit.poofs,
										fog: isFogged
											? "full"
											: isPrivate && isOwner
												? "wisps"
												: undefined,
										crumbleAge:
											visit.status === "collapsing"
												? model.now - visit.collapseAt
												: undefined,
										cue,
										seedAge:
											visit.copyStartedAt === null
												? undefined
												: model.now - visit.copyStartedAt,
									}),
									className: "pixel-canvas world-canvas",
								},
								h,
							),
						],
					),
				],
			),

			h.footer(
				[
					h.Class("flex shrink-0 items-start justify-center"),
					h.Style({ height: `${footerHeight(model)}px` }),
				],
				[
					canBuild
						? paletteView(
								model.tool,
								cue !== undefined,
								visit.history.length > 0,
								h,
							)
						: visitorBar(model, visit, isFull, h),
				],
			),
		],
	);
};

/** On someone else's world: you can watch, go back, or go to your own. */
const visitorBar = (
	model: Model,
	visit: Visit,
	isFull: boolean,
	h: HtmlBuilder<Message>,
) => {
	const word =
		visit.status === "private"
			? "private"
			: visit.status === "collapsing"
				? "falling"
				: "watching";
	const ownWorldId = model.identity.worldId;
	return h.div(
		[h.Id("visitor-bar"), h.Class("flex items-center gap-3 pt-4")],
		[
			h.span(
				[
					h.Id("visiting"),
					h.Class(
						"pixel-box pixel-font flex items-center gap-2 px-3 py-2 text-[16px]",
					),
				],
				[
					icon(visit.status === "private" ? "lock" : "eye", h),
					word,
					h.span(
						[
							h.AriaHidden(true),
							h.Class(`live-square ${visit.isLive ? "is-live" : ""}`),
						],
						[],
					),
				],
			),
			...(visit.status === "open" && Option.isSome(visit.maybeInfo)
				? [
						pixelButton(h, {
							id: "copy",
							label: isFull ? "galaxy full" : "make it yours",
							onClick: Message.ClickedCopy(),
							icon: "seed",
							hint: "C",
							isPressed: visit.copyStartedAt !== null,
							className: `whitespace-nowrap ${isFull ? "is-full" : visit.copyStartedAt === null ? "copy-cta" : "is-on"}`,
						}),
					]
				: []),
			...(ownWorldId !== null && ownWorldId !== visit.worldId
				? [
						pixelButton(h, {
							id: "go-home",
							label: "mine",
							onClick: Message.ClickedPlanet({ worldId: ownWorldId }),
							icon: "home",
							showLabel: "wide",
						}),
					]
				: []),
		],
	);
};

/** The things to place, with their keys, then the eraser and undo. */
const paletteView = (
	selected: Tool,
	hasCue: boolean,
	canUndo: boolean,
	h: HtmlBuilder<Message>,
) =>
	h.nav(
		[
			h.Id("palette"),
			h.AriaLabel("things"),
			h.Class("flex gap-1 pt-3 sm:gap-3"),
		],
		[
			...TOOLS.map((tool, index) => {
				const sprite = spriteScene(tool);
				const isSelected = tool === selected;
				const key = `${index + 1}`;
				return h.button(
					[
						h.Type("button"),
						h.DataAttribute("kind", tool),
						h.AriaLabel(tool),
						h.Attribute("aria-keyshortcuts", key),
						h.AriaPressed(isSelected ? "true" : "false"),
						h.OnClick(Message.SelectedTool({ tool })),
						h.Style({ "--w": `${sprite.width}`, "--h": `${sprite.height}` }),
						h.Class(
							`palette-slot relative ${tool === "eraser" ? "palette-eraser" : ""} ${isSelected ? "is-selected" : ""} ${hasCue && isSelected ? "cue-bounce" : ""} ${focusClass}`,
						),
					],
					[
						canvasView(
							{
								width: sprite.width,
								height: sprite.height,
								shapes: sprite.shapes,
								className: "pixel-canvas palette-sprite",
							},
							h,
						),
						keyHint(key, h),
					],
				);
			}),
			h.button(
				[
					h.Type("button"),
					h.Id("undo"),
					h.AriaLabel("undo"),
					h.Attribute("aria-keyshortcuts", "Z"),
					h.Disabled(!canUndo),
					h.OnClick(Message.ClickedUndo()),
					h.Class(`palette-slot palette-undo relative ${focusClass}`),
				],
				[icon("undo", h, 4), keyHint("Z", h)],
			),
		],
	);
