// Companions speaking for themselves (src/lib/dm/party-voices.ts), the
// control: at a table the AI narrates with a lasting companion, the Bonds
// group of the table's settings has one switch, off by default, that says who
// speaks for the companions. Finger-sized on a phone, usable by keyboard,
// saved by the server, clean under axe by night and by day. At a table a
// person narrates it is not there: nothing would read it.
import { axeViolations, check, eventually, openPanelTab, openSettingsGroup, untilStill } from "../lib.mjs";

export default {
  name: "companion-voices",
  viewports: ["desktop", "phone"],
  async run(t) {
    const { page, root, ids, base, api, viewport } = t;
    const table = ids.pacts.consent[viewport];
    const saved = async () => (await (await api.get(`${base}/api/campaigns/${table.id}`)).json()).campaign?.gameSettings?.companionVoices;
    const row = page.locator(`${root}[data-settings-row="companion-voices"]`).locator("visible=true").first();
    const axeClean = async (where) => {
      await untilStill(page);
      const found = await axeViolations(page, `${root}[data-settings-row="companion-voices"]`);
      check(!found.length, `axe on ${where}: ${found.map((entry) => `${entry.id}: ${entry.help}`).join("; ").slice(0, 600)}`);
    };

    await t.open(`/campaigns/${table.id}`);
    await openPanelTab(t, "settings");
    await openSettingsGroup(t, "bonds");
    await eventually(() => row.count(), { timeoutMs: 30_000, label: "the Companion talk row" });
    await row.scrollIntoViewIfNeeded();
    await untilStill(page);
    const toggle = row.locator("label.pk-setting").first();
    const knob = row.getByRole("switch").first();
    check(/The GM speaks for companions/.test((await toggle.textContent()) ?? ""), "off by default, said in words");
    check(/as part of the narration/.test((await row.textContent()) ?? ""), "a plain hint, there without hovering");
    check((await saved()) === "off", "the server agrees");
    const box = await toggle.boundingBox();
    check(box && box.height >= (t.touch ? 40 : 28), `the switch is finger-sized on a phone (${box?.height}px)`);
    await axeClean("the row at night");
    await t.shot("off");

    check(((await knob.getAttribute("aria-label")) ?? "").includes("speaks for companions"), "the switch is named for screen readers");
    await knob.focus();
    await page.keyboard.press("Space");
    await eventually(async () => /Companions speak for themselves/.test((await toggle.textContent()) ?? ""), { label: "switched on by keyboard" });
    await eventually(async () => (await saved()) === "on", { label: "the server keeps it" });
    await page.evaluate(() => (document.documentElement.dataset.theme = "light"));
    await axeClean("the row by day");
    await t.shot("on-day");
    await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));

    await toggle.click();
    await eventually(async () => (await saved()) === "off", { label: "and off again" });

    await t.open(`/campaigns/${ids.conscience[viewport].id}`);
    await openPanelTab(t, "settings");
    await openSettingsGroup(t, "bonds");
    await eventually(() => page.locator(`${root}[data-settings-row="conscience"]`).locator("visible=true").count(), { timeoutMs: 30_000, label: "the Bonds group of a table a person narrates" });
    check((await row.count()) === 0, "nothing to switch where a person narrates");
  },
};
