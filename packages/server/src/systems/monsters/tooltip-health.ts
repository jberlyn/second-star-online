import { content } from "@secondstaronline/shared";

import type { Settings } from "../../settings.ts";
import type { Room } from "../world/world.ts";
import { npcFileNamed } from "./npcfiles.ts";
import { species } from "./slots.ts";

export type TooltipHealthSettings = Pick<
  Settings,
  "showMonsterTooltipHp" | "showNpcTooltipHp" | "showPlayerTooltipHp"
>;

/** NPCs and monsters share roster slots. Player shopkeepers have a file but no species. */
export function sharesSlotHp(
  settings: TooltipHealthSettings | undefined,
  room: Room,
  name: string,
): boolean {
  if (!settings?.showMonsterTooltipHp && !settings?.showNpcTooltipHp) {
    return false;
  }
  const key = name.toLowerCase();
  const npc =
    content().monsters.editorLists.npcEditor.npcs.some((entry) => entry.toLowerCase() === key) ||
    (!species(name) && npcFileNamed(room.npcs, name) !== null);
  return npc ? settings.showNpcTooltipHp : settings.showMonsterTooltipHp;
}
