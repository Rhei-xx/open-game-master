// A character card from SillyTavern and the tools that share its format
// (Tavern card versions 1 to 3): a JSON record, or a PNG that carries one in a
// text chunk. Read for the companion builder, which it fills in part: who the
// person is, how they look and how they talk. Class, species and every number
// are still the player's to pick, by the table's rules.
//
// A card is also a set of orders to a chat model: a system prompt, an
// instruction to follow last, a lorebook, an opening scene with the reader in
// it. None of that is a person, and here it would argue with the GM's rules
// and the table's story, so it is left out and the player is told.
//
// Written from the published format. Pure and free of Node, since the browser
// reads the file (src/app/campaigns/[campaignId]/CharacterCardImport.tsx).

import { z } from "zod";
import { QUOTE, quotedText } from "@/lib/dm/quote-logic";
import { textKey } from "@/lib/language/text-logic";
import { PERSONA_ENTRY_MAX, SPEECH_MAX } from "@/lib/schemas/sheet";

// A picture this large is no card, and the page would read all of it.
export const CARD_FILE_MAX_BYTES = 25 * 1024 * 1024;

const NAME_MAX = 60;
const BACKSTORY_MAX = 2_000;
const APPEARANCE_MAX = 500;
const SAMPLE_MAX = 200;
const SAMPLE_LEAST = 10;
const MOST_SAMPLES = 4;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function isPngFile(bytes: Uint8Array): boolean {
  return PNG_SIGNATURE.every((byte, index) => bytes[index] === byte);
}

// The record a picture carries, or null for a plain picture. Version 3 writes
// its record under a name of its own beside the older one; the newer is read.
function recordInPng(bytes: Uint8Array): string | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const latin = new TextDecoder("latin1");
  const found = new Map<string, string>();
  let at = PNG_SIGNATURE.length;
  while (at + 12 <= bytes.length) {
    const length = view.getUint32(at);
    const start = at + 8;
    if (start + length + 4 > bytes.length) {
      break;
    }
    if (latin.decode(bytes.subarray(at + 4, start)) === "tEXt") {
      const chunk = bytes.subarray(start, start + length);
      const split = chunk.indexOf(0);
      if (split > 0) {
        found.set(textKey(latin.decode(chunk.subarray(0, split))), latin.decode(chunk.subarray(split + 1)));
      }
    }
    at = start + length + 4;
  }
  const packed = found.get("ccv3") ?? found.get("chara");
  if (!packed) {
    return null;
  }
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(packed.trim()), (char) => char.charCodeAt(0)));
  } catch {
    return null;
  }
}

// Cards are written by many tools, so a field of the wrong kind reads as
// blank rather than failing the card. Far more than any person fills is cut
// before it is read, so a file made to stall the page cannot.
const FIELD_READ_MAX = 60_000;
const text = z
  .string()
  .catch("")
  .transform((value) => value.slice(0, FIELD_READ_MAX).replace(/\r\n?/g, "\n"));
const cardSchema = z.object({
  name: z.string().trim().min(1),
  nickname: text,
  description: text,
  personality: text,
  scenario: text,
  first_mes: text,
  mes_example: text,
  system_prompt: text,
  post_history_instructions: text,
  character_book: z.object({ entries: z.union([z.array(z.unknown()), z.record(z.string(), z.unknown())]) }).nullish().catch(null),
  extensions: z.object({ depth_prompt: z.object({ prompt: text }).nullish().catch(null) }).nullish().catch(null),
});
export type CharacterCard = z.infer<typeof cardSchema>;

// The card in a file, or null when the file holds none. Version 1 keeps its
// fields at the top; later ones under `data`, with the old copy beside it.
export function cardInFile(bytes: Uint8Array): CharacterCard | null {
  const json = isPngFile(bytes) ? recordInPng(bytes) : new TextDecoder().decode(bytes);
  if (!json) {
    return null;
  }
  try {
    const record: unknown = JSON.parse(json);
    if (!record || typeof record !== "object") {
      return null;
    }
    const inner = (record as { data?: unknown }).data;
    const card = cardSchema.safeParse(inner && typeof inner === "object" ? inner : record);
    // Any JSON with a name would pass otherwise: a character sheet, a package.
    return card.success && [card.data.description, card.data.personality, card.data.first_mes, card.data.mes_example].some((field) => field.trim()) ? card.data : null;
  } catch {
    return null;
  }
}

// ---- the words ----

const START = /<START>/i;
const CHARACTER = /\{\{char\}\}|<(?:BOT|CHAR)>/gi;
const READER = /\{\{user\}\}|<USER>/gi;

// The card's own shorthand put into words: the two names it leaves open
// filled in; its other macros, comments, pictures and markup gone.
function plain(raw: string, name: string, reader: string): string {
  return raw
    .replace(CHARACTER, () => name)
    .replace(READER, () => reader)
    .replace(/\{\{[^{}]*\}\}/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/<\/?[a-z][^<>]*>/gi, "")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// The start of a text that fits, ended at a sentence where one ends in its
// second half, else at a word.
export function fitText(full: string, max: number): string {
  if (full.length <= max) {
    return full;
  }
  const room = full.slice(0, max - 1);
  const stops = [...room.matchAll(/[.!?…。！？]["”»“]?(?=\s)|\n/gu)];
  const last = stops.at(-1);
  if (last && last.index + last[0].length > max / 2) {
    return room.slice(0, last.index + last[0].length).trim();
  }
  const word = room.search(/\s\S*$/);
  return `${(word > max / 2 ? room.slice(0, word) : room).replace(/[\s,;:]+$/, "")}…`;
}

// Many cards list a person as fields, not sentences: `Personality("kind" +
// "wary")`, `[Mira's body= "tall", "scarred"]`, or a line "Personality: kind,
// wary". These are the format's own field names, which card tools write in
// English whatever language the card is in. The first group is set for looks.
const FIELD = /^[ \t]*[[{(]?[ \t]*(?:[^\n"“=:()[\]{}]{1,60}['’]s[ \t]+)?(?:(appearance|body|looks?|features)|personality|traits?|mind)[ \t]*(?:[=:]+|\()[ \t]*([^\n]+)$/gim;

const listed = (value: string) => {
  const quoted = [...value.matchAll(/"([^"\n]+)"/g)].map((match) => match[1].trim()).filter(Boolean);
  return quoted.length > 1 || (quoted.length === 1 && !value.replace(/"[^"\n]+"/, "").replace(/[\s)\]}+,]/g, ""))
    ? [...new Set(quoted)].join(", ")
    : value.replace(/[\s)\]}]+$/, "").trim();
};

function fieldsIn(description: string): { rest: string; character: string[]; looks: string[] } {
  const character: string[] = [];
  const looks: string[] = [];
  const rest = description.replace(FIELD, (_line, look: string | undefined, value: string) => {
    (look ? looks : character).push(listed(value));
    return "";
  });
  return { rest, character, looks };
}

// What is left of the other fields, as lines a person can read: brackets off,
// `Likes("cats" + "rain")` as "Likes: cats, rain".
function unlisted(rest: string): string {
  return rest
    // The line a list opens on, `[Character("Mira"){`: the name is known.
    .replace(/^[^\n{]*\{[ \t]*$/gm, "")
    .replace(/^([^\n"(]{1,40})\([ \t]*("[^\n]*")[ \t]*\)/gm, (_line, key: string, value: string) => `${key.trim()}: ${listed(value)}`)
    .replace(/^[ \t]*[[{]+[ \t]*|[ \t]*[\]}]+[ \t]*$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Lists of traits as one, each trait once: a card often gives the same list in
// two of its fields.
const unrepeated = (lists: readonly string[]) =>
  [...new Map(lists.flatMap((list) => list.split(/[,;\n]\s*/)).filter(Boolean).map((one) => [textKey(one), one])).values()].join(", ");

// A line in square brackets with no field in it, or one that names itself a
// note to the machine, is an order to the chat model by this format's habit
// ("[Never speak for the reader.]"), not a fact about the person.
const ORDER = /^[ \t]*\[(?:[ \t]*(?:system|ooc|note|author|instructions?)\b[^\]\n]*|[^\]\n"“=:;+(]*)\][ \t]*$/gim;

// ---- how they talk ----

// The turns the character has in a card's example chats, whoever else speaks
// between them. The name is read after the macro, for cards that wrote it out.
function ownTurns(chats: string, name: string): string[] {
  const turns: { own: boolean; text: string }[] = [];
  for (const line of chats.split("\n")) {
    if (START.test(line)) {
      turns.push({ own: false, text: "" });
      continue;
    }
    const speaker = /^\s*(\{\{user\}\}|<USER>|\{\{char\}\}|<BOT>|<CHAR>|[^:"“*\n]{1,60}):\s*(.*)$/i.exec(line);
    if (speaker) {
      const said = speaker[1].trim();
      const own = /^(?:\{\{char\}\}|<BOT>|<CHAR>)$/i.test(said) || said === name;
      if (own || /^(?:\{\{user\}\}|<USER>)$/i.test(said)) {
        turns.push({ own, text: speaker[2] });
        continue;
      }
    }
    const open = turns.at(-1);
    if (open) {
      open.text += `\n${line}`;
    }
  }
  return turns.filter((turn) => turn.own).map((turn) => turn.text);
}

// What a turn says aloud: its quoted lines, or, in a card that writes actions
// between asterisks and speech bare, what is outside them.
function spokenIn(turn: string, name: string, reader: string): string {
  const quoted = [...turn.matchAll(QUOTE)].map(quotedText);
  const bare = turn.includes("*") ? turn.replace(/\*[^*]*\*/g, " ") : "";
  // Said to one reader by name: "Thank you, {{user}}." loses nothing without.
  const lines = (quoted.length ? quoted.join(" ") : bare)
    .replace(/,\s*(?:\{\{user\}\}|<USER>)(?=\s*[.!?,…])/gi, "")
    .replace(/(?:\{\{user\}\}|<USER>)[,.…]+\s*/gi, "");
  return plain(lines, name, reader)
    .replace(/[*_~`"]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function samplesOf(turns: readonly string[], name: string, reader: string): string {
  const samples: string[] = [];
  let room = SPEECH_MAX;
  for (const turn of turns) {
    const line = fitText(spokenIn(turn, name, reader), SAMPLE_MAX);
    if (line.length < SAMPLE_LEAST || samples.includes(line)) {
      continue;
    }
    if (samples.length === MOST_SAMPLES || line.length + 1 > room) {
      break;
    }
    samples.push(line);
    room -= line.length + 1;
  }
  return samples.join("\n");
}

// ---- the person ----

// What a card held and the builder did not take, for the note under it.
export type CardLeftover = "instructions" | "lorebook" | "scene";

export type CardPerson = {
  name: string;
  trait: string;
  appearance: string;
  backstory: string;
  // Lines they would say, one a row (sheet.ts personaSchema `speech`).
  speech: string;
  // Text the sheet has no room for was cut.
  shortened: boolean;
  left: CardLeftover[];
};

// `reader`: what the person the card is written to is called, in the table's
// words ("the hero"): a card speaks to one reader, and a party has several.
export function personInCard(card: CharacterCard, reader: string): CardPerson {
  const name = fitText(card.name.replace(/\s+/g, " "), NAME_MAX);
  const spokenName = card.nickname.trim() || name;
  const words = (raw: string) => plain(raw, spokenName, reader);
  // Some cards keep their example chats at the end of the description. A
  // "{{char}}:" alone does not open one: it also heads a plain description.
  const chatsAt = card.description.search(/<START>|^\s*(?:\{\{user\}\}|<USER>):/im);
  const about = chatsAt < 0 ? card.description : card.description.slice(0, chatsAt);
  const chats = chatsAt < 0 ? "" : card.description.slice(chatsAt);

  const said = words(about);
  const fields = fieldsIn(said.replace(ORDER, ""));
  // The traits as listed; a `personality` written as a field of its own too.
  const own = fieldsIn(words(card.personality));
  const trait = unrepeated([unlisted(own.rest), ...own.character, ...fields.character]);
  const looks = [...own.looks, ...fields.looks].filter(Boolean).join("; ");
  // A sheet's trait is one short line; a longer list is told whole with the
  // story, where the GM reads all of it.
  const long = trait.length > PERSONA_ENTRY_MAX;
  const story = [unlisted(fields.rest), long ? trait : ""].filter(Boolean).join("\n\n");

  const left: CardLeftover[] = [];
  if (said.search(ORDER) >= 0 || [card.system_prompt, card.post_history_instructions, card.extensions?.depth_prompt?.prompt ?? ""].some((field) => field.trim())) {
    left.push("instructions");
  }
  if (Object.keys(card.character_book?.entries ?? {}).length) {
    left.push("lorebook");
  }
  if (card.scenario.trim() || card.first_mes.trim()) {
    left.push("scene");
  }
  return {
    name,
    trait: fitText(trait, PERSONA_ENTRY_MAX),
    appearance: fitText(looks, APPEARANCE_MAX),
    backstory: fitText(story, BACKSTORY_MAX),
    speech: samplesOf([...ownTurns(card.mes_example, card.name.trim()), ...ownTurns(chats, card.name.trim()), card.first_mes], spokenName, reader),
    shortened: looks.length > APPEARANCE_MAX || story.length > BACKSTORY_MAX,
    left,
  };
}
