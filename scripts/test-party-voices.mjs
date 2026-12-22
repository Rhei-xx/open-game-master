// Companions speaking for themselves (src/lib/dm/party-voices.ts): who speaks
// after a narration, what each is asked and never shown, what of the answer
// the table hears, and whole turns against the scripted model.
import assert from "node:assert/strict";
import { openWorld } from "./lib/enforce-world.mjs";
import { failure, fakeModel, held, reply, settleQueue } from "./lib/enforce-narrator.mjs";
import { suite } from "./lib/enforce-harness.mjs";

const { test, finish } = suite("test-party-voices");
const logic = await import("../src/lib/dm/party-voices-logic.ts");
const { voicedByServer } = await import("../src/lib/dm/ooc-question.ts");
const { listRecentMessages, getLatestDmMessage, insertCampaignMessage } = await import("../src/lib/db/messages.ts");
const { allocateSeq } = await import("../src/lib/db/campaigns.ts");
const { companionRules } = await import("../src/lib/dm/prompt.ts");
const { claimNarrationSeq } = await import("../src/lib/dm/narration-slot.ts");
const { lastNarration } = await import("../src/lib/dm/player-word.ts");
const npcs = await import("../src/lib/db/npcs.ts");

// ---- the pure half ----

const nim = { id: "nim", name: "Nim Ashveil", aliases: [], talk: 0.3 };
const vex = { id: "vex", name: "Vex the Bold", aliases: ["Captain"], talk: 0.3 };
const sol = { id: "sol", name: "Sol", aliases: [], talk: 0.3 };
const scene = (extra = {}) => ({ playerWords: "", narration: "The door creaks.", spoke: new Set(), spokeLast: new Set(), ...extra });
const never = () => 0.999;
const always = () => 0;
const ids = (chosen) => chosen.map((one) => one.id);

await test("a companion the players name answers, in the order named, two at most", () => {
  assert.deepEqual(logic.chooseVoices([nim, vex, sol], scene({ playerWords: "Sol? nim, what now?" }), never), [
    { id: "sol", addressed: true },
    { id: "nim", addressed: true },
  ]);
  assert.deepEqual(ids(logic.chooseVoices([nim, vex, sol], scene({ playerWords: "Vex, Sol, Nim!" }), always)), ["vex", "sol"]);
  assert.deepEqual(ids(logic.chooseVoices([vex], scene({ playerWords: "Captain, a word?" }), never)), ["vex"], "by another name");
});

await test("unasked, at most one speaks up, and nobody is an answer", () => {
  assert.deepEqual(logic.chooseVoices([nim, vex, sol], scene(), never), []);
  assert.equal(logic.chooseVoices([nim, vex, sol], scene(), always).length, 1);
  assert.deepEqual(logic.chooseVoices([], scene(), always), []);
});

await test("one the narration already quoted keeps quiet, even when named", () => {
  assert.deepEqual(logic.chooseVoices([nim], scene({ playerWords: "Nim?", spoke: new Set(["nim"]) }), always), []);
});

await test("a companion the scene turns on is likelier to speak, one who just spoke less", () => {
  const roll = (value) => () => value;
  assert.deepEqual(ids(logic.chooseVoices([nim], scene(), roll(0.4))), []);
  assert.deepEqual(ids(logic.chooseVoices([nim], scene({ narration: "The door opens on Nim." }), roll(0.4))), ["nim"]);
  assert.deepEqual(ids(logic.chooseVoices([nim], scene({ spokeLast: new Set(["nim"]) }), roll(0.2))), []);
  assert.deepEqual(ids(logic.chooseVoices([vex], scene({ narration: "It was a bold move." }), roll(0.4))), [], "a common word is not a name");
});

await test("the warm and bold talk more than the composed, within bounds", () => {
  const talk = (warmth, boldness, composure) => logic.talkativeness({ warmth, boldness, composure });
  assert.ok(talk(2, 1, 0) > talk(0, 0, 0));
  assert.ok(talk(0, 0, 0) > talk(0, 0, 2));
  assert.ok(talk(3, 3, -3) <= 0.6 && talk(-3, -3, 3) >= 0.05);
  assert.equal(logic.talkativeness(null), talk(0, 0, 0));
});

await test("only plain speech in the shape asked for reaches the table", () => {
  const line = (raw, own = []) => logic.voiceLine(raw, own);
  assert.equal(line('{"line":"I never liked doors."}'), "I never liked doors.");
  assert.equal(line('```json\n{"line":"\\"I never liked doors.\\""}\n```'), "I never liked doors.");
  assert.equal(line('{"line":"*sighs* Fine, you first."}'), "Fine, you first.");
  assert.equal(line('{"line":""}'), null, "silence");
  assert.equal(line("Nim opens the door and finds a chest."), null, "prose is no answer");
  assert.equal(line('["I never liked doors."]'), null);
  assert.equal(line('{"line":"Roll a d20 for it."}'), null, "dice");
  assert.equal(line('{"line":"You have 12 HP left."}'), null, "the sheet's figures");
  assert.equal(line(`{"line":"${"On and on. ".repeat(40)}"}`), null, "a speech");
  assert.equal(line('{"line":"I never liked doors."}', ["I never liked doors."]), null, "said before");
});

await test("the transcript keeps its newest entry and the end of a long one", () => {
  const long = `${"x".repeat(3000)} the end`;
  const text = logic.voiceTranscript([{ who: "The scene", text: "old ".repeat(400) }, ...Array.from({ length: 6 }, () => ({ who: "Arin", text: "word ".repeat(300) })), { who: "The scene", text: long }]);
  assert.ok(text.endsWith("the end"));
  assert.ok(!text.includes("old"), "the oldest gives way");
  assert.ok(text.length < 8_500, String(text.length));
});

// ---- whole turns ----

const model = await fakeModel();
const NARRATION = "The cellar door swings open on darkness and the smell of old wine.";

// Boldness and composure hold every companion at the least talkative, so only
// one the players name has much to say.
async function table({ companions = ["Mira"], quiet = true, gameSettings = {} } = {}) {
  const world = await openWorld({ gameSettings: { companions: "full", companionVoices: "on", ttsEnabled: false, ...gameSettings } });
  const hero = world.addHero({ name: "Arin", level: 1 });
  const party = {};
  for (const name of companions) {
    const added = await world.invoke("add_companion", { name, class: "fighter", race: "human", level: 1, kind: "party", gender: "Female", personality: `${name} hates cellars and says so.` });
    assert.ok(added.ok, added.error);
    party[name] = world.sheets().find((sheet) => sheet.name === name);
    if (quiet) {
      const row = npcs.listNpcs(world.campaignId).find((npc) => npc.name === name);
      npcs.patchNpcAgency(row.id, { personality: { drive: 0, diligence: 0, boldness: -3, warmth: -3, empathy: 0, composure: 3 } });
    }
  }
  model.pointAt(world);
  const say = (line, script) => {
    model.script(script);
    return model.turn(world, line, hero.id);
  };
  const told = () => listRecentMessages(world.campaignId, 40).filter((message) => message.authorType === "dm");
  const voiceCalls = () => model.requests.filter((body) => /^TABLE SAFETY[^]*You are \w+, a human fighter/.test(String(body.messages[0].content)));
  return { world, hero, party, say, told, voiceCalls };
}
const says = (line) => reply({ text: JSON.stringify({ line }) });

await test("a named companion answers in a message of their own, right after the narration", async () => {
  const { world, party, say, told, voiceCalls } = await table();
  await say('"Mira, shall we go down?"  I push the door open.', [reply({ text: NARRATION }), says("After you. I have met cellars before.")]);
  const [narration, line] = told();
  assert.equal(told().length, 2);
  assert.equal(narration.content, NARRATION);
  assert.equal(line.content, 'Mira: "After you. I have met cellars before."');
  assert.deepEqual(line.speech, [{ line: "After you. I have met cellars before.", speaker: { kind: "pc", id: party.Mira.id, name: "Mira" } }]);
  assert.ok(voicedByServer(line));
  assert.equal(getLatestDmMessage(world.campaignId).id, narration.id, "Reroll and Continue still work on the narration");
  assert.equal(lastNarration(world.campaignId).content, NARRATION, "what a player's yes answers is the narration, not her remark");
  // What she was asked: who she is and what was told, with no tools, no rules
  // and nothing of the game's state.
  const [asked] = voiceCalls();
  assert.ok(!asked.tools?.length);
  const prompt = asked.messages.map((message) => message.content).join("\n");
  assert.match(prompt, /Mira hates cellars and says so/);
  assert.ok(prompt.includes(NARRATION) && prompt.includes("shall we go down?"));
  assert.match(prompt, /A player spoke to you or of you/);
  assert.doesNotMatch(prompt, /GAME STATE|ENGINE BOUNDARY/);
  assert.ok(prompt.length < 12_000, String(prompt.length));
  world.close();
});

await test("the second companion hears the first", async () => {
  const { world, say, told, voiceCalls } = await table({ companions: ["Mira", "Ivo"] });
  await say("Mira, Ivo, who goes first?", [reply({ text: NARRATION }), says("Not me."), says("Mira is afraid of the dark.")]);
  assert.deepEqual(told().slice(1).map((message) => message.content), ['Mira: "Not me."', 'Ivo: "Mira is afraid of the dark."']);
  assert.match(voiceCalls()[1].messages.at(-1).content, /Mira: "Not me\."/);
  world.close();
});

await test("a failed, silent or misshapen answer costs the remark and never the turn", async () => {
  for (const answer of [failure(500), says(""), reply({ text: "Mira walks down the stairs and finds a chest." })]) {
    const { world, say, told, voiceCalls } = await table();
    const last = await say("Mira, what now?", [reply({ text: NARRATION }), answer, answer]);
    assert.equal(last.content, NARRATION);
    assert.equal(told().length, 1);
    assert.ok(voiceCalls().length >= 1);
    world.close();
  }
});

await test("a line that crosses one of the table's limits is not said", async () => {
  const { world, say, told } = await table({ gameSettings: { safety: { boundaries: "standard", lines: ["spiders"], veils: [] } } });
  await say("Mira, what now?", [reply({ text: NARRATION }), says("I hope there is no spider down there.")]);
  assert.equal(told().length, 1);
  world.close();
});

await test("one brought from a character card is asked in the manner of their lines, less any that crosses a limit", async () => {
  const { world, party, say, told, voiceCalls } = await table({ gameSettings: { safety: { boundaries: "standard", lines: ["spiders"], veils: [] } } });
  world.patch(party.Mira.id, { persona: { trait: "wry", speech: "Only the tide knows.\nI once ate a spider." } });
  await say("Mira, what now?", [reply({ text: NARRATION }), says("Only the tide knows.")]);
  const asked = String(voiceCalls()[0].messages[0].content);
  assert.match(asked, /HOW YOU SOUND[^]*- Only the tide knows\./);
  assert.doesNotMatch(asked, /ate a spider/);
  assert.equal(told().length, 1, "an example line said back word for word is not theirs to say");
  world.close();
});

await test("a companion the narration quoted is not asked again", async () => {
  const { world, say, told, voiceCalls } = await table();
  await say("Mira, what now?", [reply({ text: `${NARRATION} "Not again," says Mira.` }), says("Never.")]);
  assert.equal(told().length, 1);
  assert.equal(voiceCalls().length, 0);
  world.close();
});

await test("off by default: no call, and the narrator's rules are what they were", async () => {
  const { world, say, told, voiceCalls } = await table({ gameSettings: { companionVoices: undefined } });
  assert.equal(world.campaign().gameSettings.companionVoices, "off");
  await say("Mira, what now?", [reply({ text: NARRATION }), says("Never.")]);
  assert.equal(told().length, 1);
  assert.equal(voiceCalls().length, 0);
  const rules = (companionVoices) => companionRules({ ...world.campaign(), gameSettings: { ...world.campaign().gameSettings, companionVoices } }, "full");
  assert.match(rules("off"), /- You play companions fully\. Speak their dialogue inline/);
  assert.doesNotMatch(rules("off"), /their own talking/);
  assert.match(rules("on"), /they do their own talking/);
  assert.doesNotMatch(rules("on"), /Speak their dialogue inline/);
  world.close();
});

await test("one who is down says nothing", async () => {
  const { world, party, say, told, voiceCalls } = await table();
  world.patch(party.Mira.id, { currentHp: 0 });
  await say("Mira, what now?", [reply({ text: NARRATION }), says("Never.")]);
  assert.equal(told().length, 1);
  assert.equal(voiceCalls().length, 0);
  world.close();
});

await test("a move posted while the companion was being asked is not buried under their line", async () => {
  const { world, hero, say, told, voiceCalls } = await table();
  const waiting = held(says("After you."));
  const running = say("Mira, what now?", [reply({ text: NARRATION }), waiting.entry]);
  for (let tries = 0; !voiceCalls().length && tries < 400; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(voiceCalls().length, 1);
  // As the actions route posts one: it claims the narration's place first.
  claimNarrationSeq(world.campaignId);
  insertCampaignMessage({ campaignId: world.campaignId, seq: allocateSeq(world.campaignId), authorType: "player", userId: world.owner.id, characterId: hero.id, content: "I go down." });
  waiting.release();
  await running;
  assert.equal(told().length, 1, "the next turn answers the move");
  await settleQueue(world.campaignId);
  world.close();
});

model.close();
await finish();
