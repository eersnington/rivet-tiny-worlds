/** The localStorage key of who this browser is and which world it owns. */
export const IDENTITY_STORAGE_KEY = "tiny-worlds";

/** The localStorage key of the worlds this browser knows. */
export const GALAXY_STORAGE_KEY = "tiny-worlds-galaxy";

/** The localStorage key of the mute switch. */
export const MUTED_STORAGE_KEY = "tiny-worlds-muted";

/** The galaxy keeps this many worlds, newest first. */
export const GALAXY_SIZE = 24;

/** The wait before a lost live connection opens again. */
export const RECONNECT_DELAY = "3 seconds";

/**
 * The wait before a refused visitor tries again. A refused visitor hears
 * nothing from the world, so only a new try shows that it went public.
 */
export const REFUSED_RETRY_DELAY = "20 seconds";

/** Things already on an island rain in one after another when you arrive. */
export const RAIN_GAP_MS = 60;

/** The pause before the first arriving thing starts to fall. */
export const RAIN_START_MS = 150;

/** How many arriving things play their note. More would be a crowd. */
export const RAIN_NOTES = 14;

/** How long a thing falls before it lands and plays its note. */
export const FALL_SECONDS = 0.3;

/** How long an erased thing stays on screen to poof away. */
export const POOF_KEEP_MS = 600;

/** How long the delete button waits for a second press. */
export const DELETE_CONFIRM_DELAY = "2500 millis";

/** How long a toast stays. */
export const TOAST_DELAY = "4 seconds";

/** How long the view waits after a crumble before it returns to the galaxy. */
export const CRUMBLE_EXIT_PAUSE_MS = 700;

/** The least time a copy's seed flies before the view follows it to the copy. */
export const SEED_FLIGHT_MS = 900;

/** The least time a new world's birth plays before the view flies into it. */
export const BIRTH_MS = 800;

/** How long a press on a thing is held before it erases it, as on a touch screen. */
export const LONG_PRESS_MS = 450;

/** How many of your own edits in one world you can undo. */
export const HISTORY_SIZE = 40;

/** How long a crater takes to be swept away. */
export const SWEEP_MS = 450;

/** A crater is a memory in this browser only. After this long it fades from the galaxy. */
export const CRATER_KEEP_MS = 3 * 24 * 60 * 60 * 1000;

/** How long the clipboard may take before the toast shows the link instead. */
export const CLIPBOARD_TIMEOUT = "1 second";
