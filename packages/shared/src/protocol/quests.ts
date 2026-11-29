/**
 * Authored quests: the NPC Bio window's quest list, a quest's text with Accept, Turn in and the
 * rewards to pick from, and the journal. The server works out what each player may see and checks
 * every intent: a quest is accepted or turned in only at the NPC whose Bio window the player has
 * open, and only when the server's own checks pass.
 */
import { z } from "zod";

import type { NpcQuestState, QuestView } from "../rules/quests/authored.ts";

const questId = z.string().min(1).max(60);

/** A quest in the open Bio window's list, picked: the server answers with its `questText`. */
export const questOpenSchema = z.strictObject({ t: z.literal("questOpen"), quest: questId });

/**
 * The Quest window closed: the Bio window it was opened from comes back (`bio`) while that NPC is
 * still there, or the NPC's windows close (`npcClosed`).
 */
export const npcReopenSchema = z.strictObject({ t: z.literal("npcReopen") });

/** Accept on a quest's text: the NPC must be the giver, and the quest still available. */
export const questAcceptSchema = z.strictObject({ t: z.literal("questAccept"), quest: questId });

/**
 * Turn in on a quest's text, with the picked reward (its index in the quest's pick-one list) when it
 * has one to pick.
 */
export const questTurnInSchema = z.strictObject({
  t: z.literal("questTurnIn"),
  quest: questId,
  choice: z.number().int().min(0).max(7).optional(),
  /**
   * The picked reward as the window showed it: a publish that changed the list since is refused
   * rather than giving another reward than the one picked.
   */
  picked: z.string().max(200).optional(),
});

/** Abandon in the journal: the quest's progress goes, and the quest items only it needs. */
export const questGiveUpSchema = z.strictObject({ t: z.literal("questGiveUp"), quest: questId });

/** The journal opened (the server sends it, and its changes while it is open) or closed. */
export const journalOpenSchema = z.strictObject({ t: z.literal("journalOpen") });
export const journalCloseSchema = z.strictObject({ t: z.literal("journalClose") });

/** A quest an NPC lists for the player. */
export interface NpcQuestView {
  id: string;
  name: string;
  state: NpcQuestState;
}

/** What an NPC says about a quest, by where it stands. */
export type QuestTextState = "offer" | "progress" | "ready" | "done";

/** A quest in the journal. */
export interface JournalQuestView extends QuestView {
  /** Every objective is met: it can be turned in. */
  ready: boolean;
}

export type QuestServerMsg =
  /**
   * A quest's text as an NPC says it, with what the quest asks and gives: `offer` shows Accept,
   * `ready` Turn in and the rewards to pick from, `progress` neither, `done` the closing line.
   */
  | {
      t: "questText";
      npc: string;
      state: QuestTextState;
      text: string;
      quest: QuestView;
    }
  /** The open Bio window's quest list, after a change (an accept, a turn-in). */
  | { t: "npcQuests"; npc: string; quests: NpcQuestView[] }
  /**
   * The journal: every quest in hand with its objectives' progress, and the most a character may
   * hold. `open` opens the window; a refresh while it is open leaves it out.
   */
  | { t: "journal"; quests: JournalQuestView[]; max: number; open?: boolean };
