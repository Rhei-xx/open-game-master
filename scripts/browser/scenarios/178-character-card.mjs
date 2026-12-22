// A SillyTavern character card in the companion builder
// (src/app/characters/builder/CharacterCardImport.tsx): the button on the
// first step reads the picture, fills in who they are, keeps the class
// already picked, says what was left out, and the last steps show the lines
// they talk like. A plain picture is refused in words. Reached by keyboard,
// finger-sized on a phone, clean under axe by night and by day; and a new
// player character is not offered it.
import { axeViolations, check, eventually, untilStill } from "../lib.mjs";
import { cardPng } from "../../lib/character-card.mjs";

const CARD = {
  spec: "chara_card_v2",
  data: {
    name: "Mira Vell",
    description: "{{char}} grew up on the river ferries.\n[Never speak for {{user}}.]\nAppearance: tall, one grey eye",
    personality: "wry, loyal",
    mes_example: '<START>\n{{char}}: "Only the tide." *She shrugs.*\n{{char}}: "Mind the third step."',
    first_mes: "*A boat in the fog.*",
    character_book: { entries: [{ keys: ["ferry"], content: "x" }] },
  },
};
const file = (name, records) => ({ name, mimeType: "image/png", buffer: Buffer.from(cardPng(records, { width: 200, height: 300 })) });

export default {
  name: "character-card",
  viewports: ["desktop", "phone"],
  async run(t) {
    const { page, root } = t;
    const shown = (selector) => page.locator(`${root}${selector}`).locator("visible=true");
    const block = shown("[data-character-card]").first();
    const button = block.getByRole("button", { name: "Use a character card" });
    const axeClean = async (where, selector) => {
      await untilStill(page);
      const found = await axeViolations(page, `${root}${selector}`);
      check(!found.length, `axe on ${where}: ${found.map((entry) => `${entry.id}: ${entry.help}`).join("; ").slice(0, 600)}`);
    };

    await t.open("/characters/new?as=companion");
    const fresh = shown("button").filter({ hasText: /^Start fresh$/ });
    const barbarian = shown('section[data-active] .creator-card[aria-label^="Barbarian"]').first();
    await barbarian.waitFor({ state: "visible", timeout: 30_000 });
    if (await fresh.count()) {
      await t.tap(fresh.first());
    }
    await t.tap(barbarian);
    const box = await button.boundingBox();
    check(box && box.height >= (t.touch ? 40 : 28), `the button is finger-sized (${box?.height}px)`);
    await axeClean("the button at night", "[data-character-card]");
    await t.shot("offered");

    // From the keyboard, a plain picture first.
    const chooser = page.waitForEvent("filechooser");
    await button.focus();
    await page.keyboard.press("Enter");
    await (await chooser).setFiles(file("holiday.png", {}));
    await eventually(async () => /no character card in it/.test((await block.innerText()) ?? ""), { label: "a plain picture refused in words" });

    await block.locator('input[type="file"]').setInputFiles(file("mira.png", { chara: CARD }));
    await eventually(async () => /Mira Vell is filled in/.test(await block.innerText()), { timeoutMs: 20_000, label: "the card read" });
    const said = await block.innerText();
    check(!/no character card/.test(said), "the refusal is gone");
    check(/instructions to the AI were left out/.test(said) && /lorebook was left out/.test(said) && /opening scene was left out/.test(said), `what was left out is said (${said})`);
    check((await barbarian.getAttribute("aria-pressed")) === "true", "the class picked before the card is still picked");
    await axeClean("what the card brought, at night", "[data-character-card]");
    await t.shot("read");
    await page.evaluate(() => (document.documentElement.dataset.theme = "light"));
    await axeClean("what the card brought, by day", "[data-character-card]");
    await t.shot("read-day");
    await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));

    // Who they are waits on the step that asks it, past the picks a card
    // cannot make: those are filled in by the builder here.
    const room = await block.evaluate((node) => {
      const pane = node.closest("section[data-active]")?.getBoundingClientRect();
      return pane ? pane.height : 0;
    });
    check(room >= 150, `the note leaves the step its room (${room}px)`);
    const field = (label) => shown("section[data-active]").first().getByRole("textbox", { name: label, exact: true });
    await t.tap(shown("section[data-active] [data-quick-fill]").first());
    const keep = shown("[data-quick-readback] button").filter({ hasText: /^Keep them$/ });
    await eventually(() => keep.count(), { timeoutMs: 20_000, label: "the open picks filled" });
    await t.tap(keep.first());
    const hero = shown('button[aria-label^="Go to step 5"]').first();
    await eventually(async () => (await hero.count()) && hero.isEnabled(), { label: "the Hero step open" });
    await t.tap(hero);
    await eventually(() => field("How they talk").count(), { label: "the lines on the Hero step" });
    check((await field("Name").inputValue()) === "Mira Vell", "their name");
    check((await field("Appearance").inputValue()) === "tall, one grey eye", "how they look");
    check((await field("Backstory").inputValue()) === "Mira Vell grew up on the river ferries.", "their story, without the order to the model");
    const talk = field("How they talk");
    check((await talk.inputValue()) === "Only the tide.\nMind the third step.", "how they talk");
    check((await shown('section[data-active] img[alt="Mira Vell"]').count()) === 1, "the card's picture is their portrait");
    await talk.scrollIntoViewIfNeeded();
    await untilStill(page);
    await t.shot("talk");
    // Emptied by hand, the box stays to be written in again.
    await talk.fill("");
    check((await talk.count()) === 1, "the box stays while it is empty");

    await t.open("/characters/new?as=pc");
    await barbarian.waitFor({ state: "visible", timeout: 30_000 });
    check((await shown("[data-character-card]").count()) === 0, "a player's own hero is not offered a card");

    // The same door at a table, in the party's "Build a companion" dialog.
    await t.open(`/campaigns/${t.ids.commandTableId}`);
    const build = shown('button[title^="Build a companion yourself"]').first();
    for (const selector of ['[data-tour="tab-party"]', ".cine-party button"]) {
      if (await build.count()) break;
      const door = shown(selector).first();
      if (await door.count()) {
        await t.tap(door);
        await eventually(() => build.count(), { timeoutMs: 3_000 }).catch(() => 0);
      }
    }
    await eventually(() => build.count(), { timeoutMs: 30_000, label: "Build a companion in the party panel" });
    await t.tap(build);
    const inDialog = page.locator("[data-companion-builder] [data-character-card]").locator("visible=true").first();
    await eventually(() => inDialog.count(), { timeoutMs: 30_000, label: "the card door in the dialog" });
    await inDialog.locator('input[type="file"]').setInputFiles({ name: "mira.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(CARD)) });
    await eventually(async () => /Mira Vell is filled in/.test(await inDialog.innerText()), { timeoutMs: 20_000, label: "a JSON card read in the dialog" });
    await untilStill(page);
    await t.shot("dialog");
  },
};
