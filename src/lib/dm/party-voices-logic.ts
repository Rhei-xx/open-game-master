// The party's companions speaking for themselves (game setting
// `companionVoices`), the pure half: who has something to say after a
// narration, what that one companion is asked, and what of the answer the
// table hears. The rim is src/lib/dm/party-voices.ts.
//
// One model call played everyone: the rules, the tools, the scene and each
// companion's voice, from a line of personality in a prompt of tens of
// thousands of tokens, so companions at one table came to sound alike. Here
// each is asked alone, in a small prompt that holds who they are, how they
// feel about the party and what was just told, and nothing of the rules.
//
// It is also told nothing the companion could not know: no GAME STATE, no
// story arc, no enemy numbers. A line cannot give away what its speaker was
// never shown.
//
// Pure, so scripts/test-party-voices.mjs loads it directly.

import { spokenNames } from "@/lib/dm/dialogue-turn-logic";
import { spokenWords, unfenced } from "@/lib/dm/direct-npc-question";
import { namesPattern, textKey } from "@/lib/language/text-logic";

// Two at most: a third remark on one moment is a crowd, and each is a call.
export const MOST_VOICES = 2;
// Room for two or three spoken sentences. Longer is a speech, and the players
// are waiting to act.
export const VOICE_LINE_MAX = 320;
const TRANSCRIPT_CHARS = 6_000;
const ENTRY_CHARS = 1_800;

const TALK_DEFAULT = 0.25;
const TALK_LEAST = 0.05;
const TALK_MOST = 0.6;

// How readily a companion speaks up unasked, from the personality the engine
// already keeps for them (npc-logic.ts, each axis -3..3): the warm and the
// bold talk more, the composed keep it to themselves.
export function talkativeness(personality: { warmth: number; boldness: number; composure: number } | null): number {
  if (!personality) {
    return TALK_DEFAULT;
  }
  const talk = TALK_DEFAULT + 0.07 * personality.warmth + 0.05 * personality.boldness - 0.05 * personality.composure;
  return Math.max(TALK_LEAST, Math.min(TALK_MOST, talk));
}

// `addressed`: a player named them, so they have someone to answer.
export type ChosenVoice = { id: string; addressed: boolean };
export type VoiceCandidate = { id: string; name: string; aliases: readonly string[]; talk: number };

// Who speaks after this narration, in order. A companion the players named
// answers; past those, at most one speaks up unasked, by their own
// talkativeness, likelier when the narration turned on them and less likely
// when they spoke up the beat before. Nobody is a good answer too: a table of
// people has its own talk. `spoke` are those the narration already quoted.
export function chooseVoices(
  candidates: readonly VoiceCandidate[],
  scene: { playerWords: string; narration: string; spoke: ReadonlySet<string>; spokeLast: ReadonlySet<string> },
  random: () => number,
): ChosenVoice[] {
  const silent = candidates.filter((one) => !scene.spoke.has(one.id));
  // A player may type a name in lower case; the narration writes it as a name,
  // so "a bold move" there is not Vex the Bold.
  const foundAt = (one: VoiceCandidate, text: string, flags: "u" | "iu") => {
    const names = [one.name, ...one.aliases].flatMap((name) => spokenNames([name]));
    return names.length ? text.search(namesPattern(names, flags)) : -1;
  };
  const addressed = silent
    .map((one) => ({ id: one.id, at: foundAt(one, scene.playerWords, "iu") }))
    .filter((one) => one.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((one): ChosenVoice => ({ id: one.id, addressed: true }))
    .slice(0, MOST_VOICES);
  if (addressed.length >= MOST_VOICES) {
    return addressed;
  }
  const unasked = silent
    .filter((one) => !addressed.some(({ id }) => id === one.id))
    .map((one) => ({ one, order: random() }))
    .sort((a, b) => a.order - b.order)
    .find(({ one }) => {
      const drawn = foundAt(one, scene.narration, "u") >= 0 ? 1.5 : 1;
      const rested = scene.spokeLast.has(one.id) ? 0.4 : 1;
      return random() < one.talk * drawn * rested;
    });
  return unasked ? [...addressed, { id: unasked.one.id, addressed: false }] : addressed;
}

export type TranscriptEntry = { who: string; text: string };

// The newest of the scene, oldest first, within its room. The last entry (the
// narration being answered) is always kept, cut at its start when it is long:
// a reply answers where a passage ends.
export function voiceTranscript(entries: readonly TranscriptEntry[]): string {
  const lines: string[] = [];
  let room = TRANSCRIPT_CHARS;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const text = entries[index].text.trim();
    if (!text) {
      continue;
    }
    const line = `${entries[index].who}: ${text.length > ENTRY_CHARS ? `…${text.slice(-ENTRY_CHARS)}` : text}`;
    if (lines.length && line.length > room) {
      break;
    }
    lines.unshift(line);
    room -= line.length;
  }
  return lines.join("\n\n");
}

export type VoiceBrief = {
  name: string;
  // "human cleric"
  calling: string;
  personality: string;
  backstory: string;
  // One line a hero: "Arin: friendly".
  feelings: readonly string[];
  // Lines they would say, from their character card.
  samples: readonly string[];
  // What they said lately, newest last.
  ownLines: readonly string[];
};

export function voiceSystem(brief: VoiceBrief): string {
  return [
    `You are ${brief.name}${brief.calling ? `, a ${brief.calling}` : ""}, travelling with the heroes of a tabletop roleplaying game. You are only ${brief.name}. The Game Master tells the story, the players speak for their own characters, and every other companion speaks for themselves.`,
    [
      `WHO YOU ARE:`,
      `- Personality: ${brief.personality || "plain and steady"}`,
      ...(brief.backstory ? [`- Past: ${brief.backstory}`] : []),
      ...(brief.feelings.length ? [`- How you feel about the others, shown in your tone and never announced: ${brief.feelings.join("; ")}`] : []),
    ].join("\n"),
    ...(brief.samples.length
      ? [`HOW YOU SOUND, from other days. Speak in this manner; the words, people and places in these are not this scene's, so never repeat them:\n${brief.samples.map((line) => `- ${line}`).join("\n")}`]
      : []),
    ...(brief.ownLines.length
      ? [`THINGS YOU SAID LATELY. Keep this voice, and do not repeat these lines or their point:\n${brief.ownLines.map((line) => `- ${line}`).join("\n")}`]
      : []),
    `HOW YOU SPEAK:
- Say one thing out loud, one to three short sentences, in the first person, the way this one person would put it. Let your personality choose the words, the rhythm and what you care about.
- React to something particular in the newest moment: tease, worry, argue, admire, remember, ask. Never sum up what everybody just saw, and never hand out a list of options.
- When someone spoke to you, answer them first.
- Speech only: no narration, no stage directions, no asterisks, nobody else's words, not your own name in front.
- You only talk. Do not announce something you are doing or have done, and do not claim a thing was found, given, cast, healed or won unless the scene says so. Never decide or say what a player's character does.
- You know only what the scene shows. If you guess, say it as a guess. Never mention dice, numbers, rules or a game.
- Silence is fine. If you have nothing worth saying, answer with an empty line.`,
  ].join("\n\n");
}

export function voiceRequest(name: string, transcript: string, addressed: boolean): string {
  return `THE SCENE SO FAR, newest last:\n\n${transcript}\n\n${addressed ? `A player spoke to you or of you. ` : ""}What does ${name} say now? Return only {"line":"the words ${name} says aloud"}, or {"line":""} to stay silent.`;
}

// A figure in a spoken line is the game talking ("a d20", "12 HP", "DC 15"),
// in any language: people in a story say "three".
const FIGURE = /\p{Nd}/u;

// The companion's words, or null when there is nothing the table should hear:
// silence, a reply in no shape the server asked for (it may be narration, and
// nothing here may narrate), a speech, a figure of the game's, or a line they said
// before.
export function voiceLine(raw: string, ownLines: readonly string[]): string | null {
  let said: unknown;
  try {
    const answer: unknown = JSON.parse(unfenced(raw));
    said = answer && typeof answer === "object" && !Array.isArray(answer) ? (answer as { line?: unknown }).line : undefined;
  } catch {
    return null;
  }
  if (typeof said !== "string") {
    return null;
  }
  // "*sighs* Fine.": the words stand without the stage direction.
  const line = spokenWords(said.replace(/\*[^*]*\*/g, " ").replace(/\s+/g, " "));
  if (!line || line.length > VOICE_LINE_MAX || line.includes("*") || FIGURE.test(line)) {
    return null;
  }
  const key = textKey(line);
  return ownLines.some((own) => textKey(own) === key) ? null : line;
}

// The narrator's side of it, in place of the rule that has the narrator speak
// for every companion (prompt.ts companionRules).
export const COMPANIONS_SPEAK_RULE = `- You play companions' deeds; they do their own talking. Out of a fight, a companion may speak up right after your narration, in their own words, and the transcript shows what they said as theirs. So leave their banter, opinions and asides to them. Quote a companion yourself only in a fight, when a player asks what they can do, or when what happens turns on their words, and then in a voice matching their personality brief. They are supporting cast: they never make the party's decisions, never outshine the players, and never speak for a player character.`;
