/**
 * The game's own name and the words about it players see (`bindings.json` `game`): the browser
 * tab's title, the title screen's picture name and credit lines, and the message after a character
 * is made. A world that leaves `game` out is the engine's, Second Star Online, with no credit lines.
 * The client has the store before the title screen shows (it is fetched before connecting).
 */
import { content, hasContent } from "./store.ts";

/** The engine's name, for a world that names no game of its own. */
export const ENGINE_NAME = "Second Star Online";

/** The game's name: `bindings.json` `game.name`, or the engine's. */
export function gameName(): string {
  return (hasContent() ? content().bindings.game?.name : undefined) ?? ENGINE_NAME;
}

/** The title screen's credit lines, top to bottom (none unless the world gives some). */
export function gameCredits(): readonly string[] {
  return (hasContent() ? content().bindings.game?.credits : undefined) ?? [];
}

/** The message after a character is made: `game.created`, or one naming the game. */
export function createdText(): string {
  const own = hasContent() ? content().bindings.game?.created : undefined;
  return own ?? `Character has been successfully created. You can now play ${gameName()}!`;
}
