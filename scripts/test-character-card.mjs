// A SillyTavern character card in the companion builder
// (src/lib/characters/character-card-logic.ts): what is read from each version
// of the format, what is left out, and that the way a companion talks reaches
// the sheet, the GM and their own voice (src/lib/dm/party-voices.ts).
import assert from "node:assert/strict";
import { openWorld } from "./lib/enforce-world.mjs";
import { LEGAL_FIGHTER, PORTRAIT } from "./lib/enforce-creation.mjs";
import { suite } from "./lib/enforce-harness.mjs";
import { cardPng } from "./lib/character-card.mjs";

const { test, finish } = suite("test-character-card");
const { cardInFile, personInCard, fitText } = await import("../src/lib/characters/character-card-logic.ts");
const { voiceSystem } = await import("../src/lib/dm/party-voices-logic.ts");
const { describeSheet } = await import("../src/lib/dm/prompt.ts");
const { personaOrNothing, speechSamples } = await import("../src/lib/backgrounds/persona-logic.ts");
const { createSheetSchema, SPEECH_MAX, PERSONA_ENTRY_MAX } = await import("../src/lib/schemas/sheet.ts");
const characters = await import("../src/lib/db/characters.ts");

const bytes = (value) => new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));
const person = (fields) => personInCard(cardInFile(bytes({ name: "Mira", description: "A ferryman's daughter.", ...fields })), "the party");

await test("versions 1, 2 and 3 are read, from JSON and from a picture", () => {
  const data = { name: "Zoë", description: "Keeps bees." };
  for (const card of [data, { spec: "chara_card_v2", data }, { spec: "chara_card_v3", name: "old copy", data }]) {
    assert.equal(cardInFile(bytes(card)).name, "Zoë");
    assert.equal(cardInFile(cardPng({ chara: card })).name, "Zoë", "UTF-8 inside the picture's base64");
  }
  assert.equal(cardInFile(cardPng({ chara: { name: "Old", description: "x" }, ccv3: { data } })).name, "Zoë", "the newer record wins");
});

await test("anything else is no card, and never throws", () => {
  const good = cardPng({ chara: { name: "Zoë", description: "x" } });
  const files = [
    bytes(""), bytes("null"), bytes("[]"), bytes("7"), bytes("{"), bytes({ name: "package", version: "1.0.0" }), bytes({ data: { name: "", description: "x" } }),
    cardPng({}), cardPng({ chara: "%%%" }), good.subarray(0, 60), Uint8Array.from([...good.subarray(0, 8), 255, 255, 255, 255, 116, 69, 88, 116, 0, 0, 0, 0]),
  ];
  for (const file of files) {
    assert.equal(cardInFile(file), null);
  }
});

await test("a field of the wrong kind reads as blank", () => {
  const card = cardInFile(bytes({ name: "Mira", description: "Tall.", personality: 7, mes_example: null, character_book: "x", extensions: [] }));
  assert.equal(card.description, "Tall.");
  assert.equal(card.personality, "");
  assert.deepEqual(personInCard(card, "the party").left, []);
});

await test("the open names are filled in and the markup goes", () => {
  const { backstory } = person({ description: "{{char}} owes {{user}} a debt. {{random:a,b}}<br><USER> forgot. ![x](https://example.com/x.png)" });
  assert.equal(backstory, "Mira owes the party a debt. the party forgot.");
});

await test("traits and looks are found in lists and in plain fields, each once", () => {
  const listed = person({ personality: "wry", description: '[Character("Mira"){\nAge("24")\nPersonality("wry" + "loyal")\nBody("tall" + "scarred")\n}]' });
  assert.deepEqual([listed.trait, listed.appearance, listed.backstory], ["wry, loyal", "tall, scarred", "Age: 24"]);
  const plist = person({ description: "[Mira's Personality= \"wry\", \"loyal\"]\n[Mira's body= \"tall\"]" });
  assert.deepEqual([plist.trait, plist.appearance, plist.backstory], ["wry, loyal", "tall", ""]);
  const prose = person({ description: "Appearance: one grey eye\nPersonality: gruff, kind\nHer personality is a mystery." });
  assert.deepEqual([prose.trait, prose.appearance, prose.backstory], ["gruff, kind", "one grey eye", "Her personality is a mystery."]);
});

await test("orders to the model, the lorebook and the scene are left out, and named", () => {
  const taken = person({
    description: "A ferryman's daughter.\n[Never speak for {{user}}.]\n[System note: write four paragraphs]",
    system_prompt: "SECRET ONE",
    post_history_instructions: "SECRET TWO",
    extensions: { depth_prompt: { prompt: "SECRET THREE" } },
    character_book: { entries: [{ keys: ["x"], content: "SECRET FOUR" }] },
    scenario: "SECRET FIVE",
    creator_notes: "SECRET SIX",
    first_mes: "You wake on a boat.",
  });
  assert.deepEqual(taken.left, ["instructions", "lorebook", "scene"]);
  assert.equal(taken.backstory, "A ferryman's daughter.");
  assert.doesNotMatch(JSON.stringify(taken), /SECRET|wake on a boat|paragraphs/);
  assert.deepEqual(person({ description: "Tall.\n[Never speak for {{user}}.]" }).left, ["instructions"], "an order in the description alone");
  assert.deepEqual(person({}).left, []);
});

await test("their own spoken words are kept from the example chats, and nobody else's", () => {
  const { speech } = person({
    description: "Tall.\r\n<START>\r\n{{user}}: \"Who goes there?\"\r\n{{char}}: *She shrugs.* \"Only the tide.\" *She grins.*",
    mes_example: "<START>\n{{user}}: Hello there, friend\n{{char}}: *She nods.* Took you long enough, {{user}}. *smiles*\nMira: \"Mind the third step.\"\n{{user}}: \"I will.\"",
    first_mes: '*A boat.* "You look half drowned."',
  });
  assert.deepEqual(speech.split("\n"), ["Took you long enough.", "Mind the third step.", "Only the tide.", "You look half drowned."]);
  assert.equal(person({ description: "{{char}}: a ferryman's daughter." }).backstory, "Mira: a ferryman's daughter.", "a heading is no chat");
  assert.equal(person({ first_mes: "She walks along the quay without a word." }).speech, "", "narration is not speech");
});

await test("everything fits the sheet, and says so when it was cut", () => {
  const long = person({
    name: "M".repeat(90),
    description: "She sailed far. ".repeat(400),
    personality: "steadfast and slow to anger, ".repeat(3) + Array.from({ length: 60 }, (_, index) => `trait${index}`).join(", "),
    mes_example: Array.from({ length: 30 }, (_, index) => `{{char}}: "${`Word${index} after word. `.repeat(30)}"`).join("\n"),
  });
  assert.ok(long.shortened);
  assert.ok(long.trait.length <= PERSONA_ENTRY_MAX && long.speech.length <= SPEECH_MAX && long.speech.length > 200);
  assert.ok(long.backstory.endsWith("."), "cut at a sentence");
  const { name, appearance, backstory, trait, speech } = long;
  const sheet = createSheetSchema.safeParse({ ...LEGAL_FIGHTER, name, appearance, backstory, portrait: null, persona: { trait, speech } });
  assert.ok(sheet.success, JSON.stringify(sheet.error?.issues));
  const wordy = person({ description: "Tall.", personality: Array.from({ length: 60 }, (_, index) => `trait${index}`).join(", ") });
  assert.ok(wordy.backstory.includes("trait59") && !wordy.shortened, "a long list of traits is told whole in the story");
  assert.equal(fitText("一。".repeat(30), 20).length <= 20, true);
});

await test("a hostile card costs no time", () => {
  const started = Date.now();
  for (const text of ["[".repeat(50_000), "*".repeat(50_000), `${"a ".repeat(25_000)}:`, "{{".repeat(25_000), `Personality("${"a".repeat(50_000)}`, "<a".repeat(25_000), "![".repeat(25_000), "\n".repeat(50_000), " ".repeat(50_000)]) {
    person({ description: text, personality: text, mes_example: `{{char}}: ${text}`, first_mes: text });
  }
  assert.ok(Date.now() - started < 3_000, `${Date.now() - started}ms`);
});

// ---- where the lines go ----

const SPEECH = "Only the tide.\nMind the third step.\nYou look half drowned.";

await test("how they talk is kept on the sheet and in the library, and told to the GM of a companion alone", async () => {
  const world = await openWorld({ gameSettings: { companions: "full" } });
  world.addHero({ name: "Lead" });
  const route = await world.route("campaigns/[campaignId]/companions/create");
  world.signIn(world.owner);
  const sheet = { ...LEGAL_FIGHTER, name: "Mira", portrait: PORTRAIT, persona: { trait: "wry", speech: SPEECH } };
  const response = await route.POST(
    new Request("http://test/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sheet }) }),
    { params: Promise.resolve({ campaignId: world.campaignId }) },
  );
  assert.equal(response.status, 201, JSON.stringify(await response.json()));
  const seated = world.sheets().find((one) => one.name === "Mira");
  assert.equal(seated.persona.speech, SPEECH);
  const kept = characters.listCharactersForUser(world.owner.id, "companion").find((one) => one.name === "Mira");
  assert.equal(kept.sheet.persona.speech, SPEECH, "another table can bring them along as they are");
  const told = describeSheet(seated);
  assert.match(told, /Talks like this \(their manner, never lines to repeat\): "Only the tide\." "Mind the third step\."(?:\n|$)/);
  assert.doesNotMatch(told, /half drowned/, "two are enough for the GM");
  assert.doesNotMatch(describeSheet({ ...seated, isCompanion: false }), /Talks like this/);
  world.close();
});

await test("lines alone are a personality, and blank ones are none", () => {
  assert.equal(personaOrNothing({ speech: " Only the tide. " }).speech, "Only the tide.");
  assert.equal(personaOrNothing({ speech: " \n " }), undefined);
  assert.equal("speech" in personaOrNothing({ trait: "wry" }), false);
  assert.deepEqual(speechSamples({ speech: SPEECH }).length, 3);
});

await test("a companion who speaks for themselves is shown how they sound, only when a card said", () => {
  const brief = { name: "Mira", calling: "a human fighter", personality: "wry", backstory: "", feelings: [], ownLines: [] };
  assert.match(voiceSystem({ ...brief, samples: speechSamples({ speech: SPEECH }) }), /HOW YOU SOUND[^]*- Only the tide\.\n- Mind the third step\./);
  assert.doesNotMatch(voiceSystem({ ...brief, samples: [] }), /HOW YOU SOUND/);
});

await finish();
