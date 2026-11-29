/**
 * The murder flag and pardons.
 *
 * In 1.6 the victim's client sent `IWMD` to the player who last hit it after its death lock, and
 * the killer's client set its murder flag and printed the line. SSO does both on the server,
 * crediting the player by id: a monster never flags, and a player named like a monster flags like
 * anyone. The credit is whoever last hit, if that hit landed within `killCreditFrames()` (balance `timings.killCreditFrames`) of the death
 * (a bug fixed: 1.6 credited the last hit however long ago). An arena death never reaches here, and
 * a death while a Lightning Assassin's game runs flags no one: its deaths carry no penalties (a bug
 * fixed: 1.6 still flagged the killer).
 */
import { CHAT_COLOR, pardonedLine, pvpKillWords, wantedLine } from "@secondstaronline/shared";

import { glowsRed, type Outgoing, type Player, type World } from "../world/world.ts";
import { lightningOn } from "./assassin.ts";

/**
 * `IWMD` at the end of `p`'s death lock: an unflagged victim (`gnL = 0`) flags the player who
 * last hit it, unless that is itself or a Lightning game is running. Killing a wanted player is free
 * (kept on purpose: the flag marks murderers, and hunting one is not murder). The line goes out
 * on every flagging, even to a killer already wanted. A killer who is no longer online is not
 * flagged: 1.6's message to an absent name was lost.
 */
export function flagKiller(world: World, p: Player): { out: Outgoing[]; killer: Player | null } {
  const id = p.lastToHitId;
  if (p.char.wanted || id === null || id === p.id || lightningOn(world)) {
    return { out: [], killer: null };
  }
  const killer = world.players.get(id);
  if (!killer) {
    return { out: [], killer: null };
  }
  killer.char.wanted = true;
  // A world may count player kills (`social.murder.pvpKills`; Classic counts none): this one counts.
  if (pvpKillWords()) {
    killer.char.pvpKills = (killer.char.pvpKills ?? 0) + 1;
  }
  return {
    out: [
      { to: killer.id, msg: { t: "chat", text: wantedLine(p.name), color: CHAT_COLOR.normal } },
    ],
    killer,
  };
}

/**
 * The murder flag clears (a staff pardon or a `pardon` effect). Where murderers glow red the map is
 * told with the next tick's `murderer` event. Jail is another matter: it stays.
 */
export function clearMurder(target: Player): void {
  target.char.wanted = false;
}

/** `PRDN`: the flag clears and the target is told who pardoned it. */
export function pardon(target: Player, by: string): Outgoing[] {
  clearMurder(target);
  return [{ to: target.id, msg: { t: "chat", text: pardonedLine(by), color: CHAT_COLOR.normal } }];
}

/**
 * The `murderer` event when `p`'s red glow changed since the map was last told (flagged, pardoned,
 * or the world's `social.murder.glow` turned on or off). Null when nothing changed.
 */
export function murdererShownChange(p: Player): { e: "murderer"; id: string; on: boolean } | null {
  const on = glowsRed(p);
  if (on === (p.murdererShown === true)) {
    return null;
  }
  if (on) {
    p.murdererShown = true;
  } else {
    delete p.murdererShown;
  }
  return { e: "murderer", id: p.id, on };
}
