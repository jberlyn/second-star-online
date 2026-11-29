/**
 * The game's name (`bindings.json` `game`) and the created message built from it. Classic keeps
 * 1.6's created message word for word.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { classicData } from "@secondstaronline/data/classic";

import { createdText, gameCredits, gameName } from "../../src/content/game.ts";
import { buildContentStore, type ContentData, installContent } from "../../src/content/store.ts";

function install(change: (d: ContentData) => void = () => {}) {
  const d = structuredClone(classicData) as ContentData;
  change(d);
  installContent(buildContentStore(d));
}

afterEach(() => install());

describe("the game's name", () => {
  test("Classic: Second Star Online, 1.6's credit and created message", () => {
    install();
    expect(gameName()).toBe("Second Star Online");
    expect(gameCredits()).toEqual([
      "A remake of First Star Online 1.6",
      "originally by unFun Games",
    ]);
    expect(createdText()).toBe(
      "Character has been successfully created. You can now play First Star Online!",
    );
  });

  test("a named world's created message names its game", () => {
    install((d) => {
      d.bindings.game = { name: "Moonfall" };
    });
    expect(gameName()).toBe("Moonfall");
    expect(gameCredits()).toEqual([]);
    expect(createdText()).toBe(
      "Character has been successfully created. You can now play Moonfall!",
    );
  });

  test("a world can word the created message itself", () => {
    install((d) => {
      d.bindings.game = { name: "Moonfall", created: "Welcome to Moonfall!" };
    });
    expect(createdText()).toBe("Welcome to Moonfall!");
  });

  test("a world with no game section is the engine's", () => {
    install((d) => {
      delete d.bindings.game;
    });
    expect(gameName()).toBe("Second Star Online");
    expect(gameCredits()).toEqual([]);
    expect(createdText()).toBe(
      "Character has been successfully created. You can now play Second Star Online!",
    );
  });
});
