import { Schema } from "effect";
import { defineMessageUnion } from "foldkit/message";
import { UrlRequest } from "foldkit/navigation";
import { Url } from "foldkit/url";
import { Thing, WorldInfo } from "../../shared/api.ts";
import {
	Galaxy,
	Identity,
	Preview,
	Tool,
	Via,
	Viewport,
	WorldLook,
} from "./model.ts";

/** A key that does something somewhere. `update` decides what, from where you are. */
export const Shortcut = Schema.Literals([
	"tool-prev",
	"tool-next",
	"up",
	"down",
	"left",
	"right",
	"place",
	"erase",
	"undo",
	"redo",
	"back",
	"escape",
	"privacy",
	"copy",
	"help",
	"new-world",
]);
export type Shortcut = typeof Shortcut.Type;

export const Message = defineMessageUnion({
	// Page
	ClickedLink: { request: UrlRequest },
	ChangedUrl: { url: Url },
	CompletedNavigate: {},
	Resized: { viewport: Viewport },
	Ticked: { deltaTime: Schema.Number },
	CompletedSaveIdentity: {},
	CompletedSaveGalaxy: {},
	ChangedIdentityInOtherTab: { identity: Identity },
	ChangedGalaxyInOtherTab: { galaxy: Galaxy },
	ExpiredToast: {},
	Failed: { error: Schema.String },

	// Sound
	InteractedWithPage: {},
	AcquiredSpeaker: {},
	ReleasedSpeaker: {},
	FailedAcquireSpeaker: { error: Schema.String },
	ClickedSound: {},
	CompletedSetMuted: {},
	CompletedPlayCues: {},
	MeasuredSoundLevel: { level: Schema.Number },

	// Keys
	PressedShortcut: { shortcut: Shortcut },
	PressedToolKey: { index: Schema.Number },
	ClickedHelp: {},

	// Identity
	SucceededSignIn: { user: Schema.String, pass: Schema.String },
	ExpiredPass: {},

	// Galaxy
	ClickedNewWorld: {},
	SucceededCreateWorld: { info: WorldInfo, at: Schema.Number },
	RefusedFullGalaxy: {},
	ClickedPlanet: { worldId: Schema.String },
	SucceededLoadPreview: {
		worldId: Schema.String,
		preview: Preview,
		/** The world's name and color, when it is public or yours. */
		maybeLook: Schema.Option(WorldLook),
	},
	/** The world is gone: deleted, or it expired while empty. */
	MissedPreview: { worldId: Schema.String, at: Schema.Number },
	ClickedClearCrater: { worldId: Schema.String },
	SweptCrater: { worldId: Schema.String },
	FailedLoadPreview: {},

	// World
	ClickedBack: {},
	ClickedShare: {},
	CopiedLink: { text: Schema.String },
	PointedAtIsland: { x: Schema.Number, y: Schema.Number },
	PressedIsland: {
		x: Schema.Number,
		y: Schema.Number,
		button: Schema.Number,
		isShift: Schema.Boolean,
	},
	ReleasedPointer: {},
	HeldPress: { id: Schema.Number },
	BlockedMenu: {},
	ClickedUndo: {},
	SucceededPlace: { worldId: Schema.String, thing: Thing, via: Via },
	SucceededErase: { worldId: Schema.String, thing: Thing, via: Via },
	SelectedTool: { tool: Tool },
	ClickedPrivacy: {},
	ClickedDelete: {},
	ExpiredDeleteConfirm: {},
	FinishedCrumble: { worldId: Schema.String, at: Schema.Number },
	ClickedCopy: {},
	SucceededCopyWorld: { info: WorldInfo, at: Schema.Number },
	SucceededLoadWorld: { info: WorldInfo, at: Schema.Number },
	FoundWorldPrivate: { worldId: Schema.String },
	FoundWorldGone: { worldId: Schema.String },
	CompletedWorldChange: {},

	// Live world
	OpenedWorld: { worldId: Schema.String },
	ArrivedThing: { worldId: Schema.String, thing: Thing },
	ErasedThing: { worldId: Schema.String, id: Schema.Number },
	ChangedPrivacy: { worldId: Schema.String, isPrivate: Schema.Boolean },
	HeardCollapse: { worldId: Schema.String, at: Schema.Number },
	RefusedVisit: { worldId: Schema.String },
	LostWorld: { worldId: Schema.String },
});
export type Message = typeof Message.Type;
