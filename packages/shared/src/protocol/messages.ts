/**
 * The wire protocol: JSON over WebSocket.
 *
 * Client → server messages are intents only, and each has a strict Zod schema; the gateway
 * drops anything that does not parse. Server → client messages are plain types: the server
 * builds them, so they need no runtime check.
 *
 * Identity comes from the authenticated session, never from a message.
 */
import { z } from "zod";

import {
  type AdminServerMsg,
  activityQuerySchema,
  characterEditSchema,
  characterHousePreviewSchema,
  characterHouseRevokeSchema,
  characterHouseTransferSchema,
  characterModerateSchema,
  characterOpenSchema,
  characterSearchSchema,
  characterUndoSchema,
  contentMapRestoreSchema,
  contentMapSaveSchema,
  contentMapsSchema,
  controlPanelOpenSchema,
  editCloseSchema,
  type editorMapSchema,
  reconcileQuerySchema,
  reconcileRunSchema,
  roleAssignSchema,
  roleDeleteSchema,
  roleSaveSchema,
  settingsCloseSchema,
  settingsOpenSchema,
  settingsSaveSchema,
} from "./admin.ts";
import {
  bjBidSchema,
  bjHitSchema,
  bjLeaveSchema,
  bjStandSchema,
  type CasinoServerMsg,
  ckCloseSchema,
  ckMoveSchema,
  slotCloseSchema,
  slotPullSchema,
} from "./casino.ts";
import {
  awaySchema,
  type ChatServerMsg,
  chatSchema,
  imSchema,
  roomEnterSchema,
  roomLeaveSchema,
  roomSaySchema,
} from "./chat.ts";
import { attackSchema } from "./combat.ts";
import {
  type ContentServerMsg,
  contentBalanceSchema,
  contentBalanceSetSchema,
  contentBodyArtSchema,
  contentBodySchema,
  contentBodySheetSchema,
  contentClassRemoveSchema,
  contentClassUsageSchema,
  contentDiscardSchema,
  contentDraftSchema,
  contentFxArtSchema,
  contentFxSchema,
  contentFxSheetSchema,
  contentGatheringSchema,
  contentGatheringSetSchema,
  contentItemArtSchema,
  contentItemSetSchema,
  contentItemsSchema,
  contentListSchema,
  contentMonsterSetSchema,
  contentMonsterSpellsSchema,
  contentMonstersSchema,
  contentNoticeSchema,
  contentNpcFileSchema,
  contentNpcFileSetSchema,
  contentNpcSaveSchema,
  contentNpcsSchema,
  contentOverviewSchema,
  contentPackApplySchema,
  contentPackRemoveSchema,
  contentPacksSchema,
  contentPictureSchema,
  contentProblemsSchema,
  contentPublishSchema,
  contentRemoveSchema,
  contentRowSchema,
  contentSkillRemoveSchema,
  contentSkillSetSchema,
  contentSkillsSchema,
  contentSkillUsageSchema,
  contentSoundArtSchema,
  contentSoundSchema,
  contentTileArtSchema,
  contentTileSchema,
  contentTileSheetSchema,
  contentUndoSchema,
  contentUploadTicketSchema,
  contentUsageSchema,
  contentWornArtSchema,
  contentWornSchema,
  contentWornSheetSchema,
} from "./content.ts";
import {
  type CoreServerMsg,
  createSchema,
  loginSchema,
  logoutSchema,
  mapReadySchema,
  moveSchema,
  resumeSchema,
  stepSchema,
} from "./core.ts";
import {
  buySchema,
  classOpenSchema,
  classPromoteSchema,
  type EconomyServerMsg,
  npcClickSchema,
  npcCloseSchema,
  sellSchema,
  shopCancelSchema,
  shopListSchema,
  tradeAcceptSchema,
  tradeCancelSchema,
  tradeOfferSchema,
  tradeOpenSchema,
  trainSchema,
  vaultTakeSchema,
} from "./economy.ts";
import { type HousingServerMsg, placeCancelSchema, placeHouseSchema } from "./housing.ts";
import {
  actionSchema,
  arrangeSchema,
  craftSchema,
  crystalsSchema,
  dropSchema,
  equipSchema,
  giveSchema,
  goldSchema,
  type InventoryServerMsg,
  pickupSchema,
  recipeCloseSchema,
  recipeMakeSchema,
  recipeStopSchema,
  storageSchema,
  unequipSchema,
  useSchema,
} from "./inventory.ts";
import {
  artSaveSchema,
  boardCloseSchema,
  boardPostSchema,
  type MailServerMsg,
  mailDeleteSchema,
  mailSendSchema,
  mailUiSchema,
  newspaperLoadSchema,
  newspaperSaveSchema,
  paintUiSchema,
  viewCloseSchema,
} from "./mail.ts";
import {
  ignoreAddSchema,
  ignoreRemoveSchema,
  type PreferencesServerMsg,
  prefsSaveSchema,
  whoOpenSchema,
} from "./preferences.ts";
import {
  journalCloseSchema,
  journalOpenSchema,
  npcReopenSchema,
  type QuestServerMsg,
  questAcceptSchema,
  questGiveUpSchema,
  questOpenSchema,
  questTurnInSchema,
} from "./quests.ts";
import {
  assassinGameSchema,
  bioRequestSchema,
  friendRemoveSchema,
  guildActionSchema,
  guildCloseSchema,
  guildCreateSchema,
  guildViewSchema,
  profileSaveSchema,
  type SocialServerMsg,
} from "./social.ts";
import { castSchema, type SpellsServerMsg } from "./spells.ts";

/** Before login: only these are accepted. */
export const preAuthSchema = z.discriminatedUnion("t", [loginSchema, createSchema, resumeSchema]);
/** In game. */
export const inGameSchema = z.discriminatedUnion("t", [
  moveSchema,
  stepSchema,
  mapReadySchema,
  logoutSchema,
  chatSchema,
  attackSchema,
  useSchema,
  equipSchema,
  dropSchema,
  giveSchema,
  arrangeSchema,
  craftSchema,
  recipeMakeSchema,
  recipeStopSchema,
  recipeCloseSchema,
  storageSchema,
  placeHouseSchema,
  placeCancelSchema,
  unequipSchema,
  pickupSchema,
  actionSchema,
  crystalsSchema,
  goldSchema,
  npcClickSchema,
  npcCloseSchema,
  shopListSchema,
  trainSchema,
  classOpenSchema,
  classPromoteSchema,
  buySchema,
  sellSchema,
  shopCancelSchema,
  vaultTakeSchema,
  tradeOpenSchema,
  tradeOfferSchema,
  tradeAcceptSchema,
  tradeCancelSchema,
  castSchema,
  contentMapsSchema,
  contentMapSaveSchema,
  contentMapRestoreSchema,
  editCloseSchema,
  controlPanelOpenSchema,
  settingsOpenSchema,
  settingsSaveSchema,
  settingsCloseSchema,
  roleSaveSchema,
  roleDeleteSchema,
  roleAssignSchema,
  activityQuerySchema,
  reconcileQuerySchema,
  reconcileRunSchema,
  contentOverviewSchema,
  contentListSchema,
  contentRowSchema,
  contentDraftSchema,
  contentDiscardSchema,
  contentPublishSchema,
  contentUndoSchema,
  contentNoticeSchema,
  contentUsageSchema,
  contentRemoveSchema,
  contentClassUsageSchema,
  contentClassRemoveSchema,
  contentProblemsSchema,
  contentUploadTicketSchema,
  contentPacksSchema,
  contentPackApplySchema,
  contentPackRemoveSchema,
  contentItemArtSchema,
  contentPictureSchema,
  contentWornArtSchema,
  contentWornSheetSchema,
  contentWornSchema,
  contentBodyArtSchema,
  contentBodySheetSchema,
  contentBodySchema,
  contentFxArtSchema,
  contentFxSheetSchema,
  contentFxSchema,
  contentTileArtSchema,
  contentTileSheetSchema,
  contentTileSchema,
  contentSoundArtSchema,
  contentSoundSchema,
  contentBalanceSchema,
  contentBalanceSetSchema,
  contentItemsSchema,
  contentItemSetSchema,
  contentNpcFileSchema,
  contentNpcFileSetSchema,
  contentMonstersSchema,
  contentMonsterSetSchema,
  contentMonsterSpellsSchema,
  contentSkillsSchema,
  contentSkillSetSchema,
  contentSkillUsageSchema,
  contentSkillRemoveSchema,
  contentGatheringSchema,
  contentGatheringSetSchema,
  contentNpcsSchema,
  contentNpcSaveSchema,
  characterSearchSchema,
  characterOpenSchema,
  characterModerateSchema,
  characterEditSchema,
  characterUndoSchema,
  characterHousePreviewSchema,
  characterHouseRevokeSchema,
  characterHouseTransferSchema,
  assassinGameSchema,
  guildCreateSchema,
  guildCloseSchema,
  slotPullSchema,
  slotCloseSchema,
  bjBidSchema,
  bjHitSchema,
  bjStandSchema,
  bjLeaveSchema,
  ckMoveSchema,
  ckCloseSchema,
  guildViewSchema,
  guildActionSchema,
  mailUiSchema,
  mailSendSchema,
  mailDeleteSchema,
  boardPostSchema,
  boardCloseSchema,
  paintUiSchema,
  viewCloseSchema,
  artSaveSchema,
  newspaperLoadSchema,
  newspaperSaveSchema,
  imSchema,
  awaySchema,
  roomEnterSchema,
  roomLeaveSchema,
  roomSaySchema,
  bioRequestSchema,
  profileSaveSchema,
  friendRemoveSchema,
  prefsSaveSchema,
  ignoreAddSchema,
  ignoreRemoveSchema,
  whoOpenSchema,
  questOpenSchema,
  npcReopenSchema,
  questAcceptSchema,
  questTurnInSchema,
  questGiveUpSchema,
  journalOpenSchema,
  journalCloseSchema,
]);

export type LoginMsg = z.infer<typeof loginSchema>;
export type CreateMsg = z.infer<typeof createSchema>;
export type ResumeMsg = z.infer<typeof resumeSchema>;
export type MoveMsg = z.infer<typeof moveSchema>;
export type StepMsg = z.infer<typeof stepSchema>;
export type ChatMsg = z.infer<typeof chatSchema>;
export type AttackMsg = z.infer<typeof attackSchema>;
export type ItemMsg = z.infer<
  | typeof useSchema
  | typeof equipSchema
  | typeof dropSchema
  | typeof giveSchema
  | typeof arrangeSchema
  | typeof craftSchema
  | typeof storageSchema
  | typeof unequipSchema
  | typeof pickupSchema
  | typeof actionSchema
  | typeof crystalsSchema
  | typeof goldSchema
>;
export type CastMsg = z.infer<typeof castSchema>;
export type EditorMapMsg = z.infer<typeof editorMapSchema>;
export type TradeOfferMsg = z.infer<typeof tradeOfferSchema>;
export type PreAuthMsg = z.infer<typeof preAuthSchema>;
export type InGameMsg = z.infer<typeof inGameSchema>;
export type ClientMsg = PreAuthMsg | InGameMsg;

/** Every server → client message, by system. */
export type ServerMsg =
  | CoreServerMsg
  | InventoryServerMsg
  | HousingServerMsg
  | EconomyServerMsg
  | SpellsServerMsg
  | ChatServerMsg
  | AdminServerMsg
  | ContentServerMsg
  | SocialServerMsg
  | CasinoServerMsg
  | MailServerMsg
  | PreferencesServerMsg
  | QuestServerMsg;
