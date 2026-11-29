/** The landscape used when a database first creates its starting map. */
import { z } from "zod";

import { TILE_CODE_MAX, TILE_CODE_PATTERN } from "./tiles.ts";

/** 17 tile codes, each one the World page can save again (`TILE_CODE_PATTERN`). */
const row = z
  .string()
  .refine((s) => /^(\S+ ){16}\S+$/.test(s), {
    message: "a map row must contain 17 space-separated tile codes",
  })
  .refine((s) => s.split(" ").every((code) => TILE_CODE_PATTERN.test(code)), {
    message: `each tile code is 1 to ${TILE_CODE_MAX} letters, digits or punctuation other than , and *`,
  });
const layer = z.array(row).length(12);

export const seedMapDataSchema = z.strictObject({
  title: z.string().min(1).max(200),
  layers: z.tuple([layer, layer, layer, layer]),
});

export type SeedMapData = z.infer<typeof seedMapDataSchema>;
