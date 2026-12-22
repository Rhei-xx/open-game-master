import { type Campaign } from "@/lib/db/campaigns";
import { companionNpcFor } from "@/lib/db/companion-npcs";
import type { DmTurn } from "@/lib/db/dm-turns";
import { getActiveEncounter } from "@/lib/db/encounters";
import { listRecentMessages, type CampaignMessage } from "@/lib/db/messages";
import { listRelationshipsForSubject } from "@/lib/db/relationships";
import { listSheets } from "@/lib/db/sheets";
import { personaLine, speechSamples } from "@/lib/backgrounds/persona-logic";
import { heroFell } from "@/lib/characters/fallen-logic";
import { canAct } from "@/lib/dm/can-act";
import { consciousCompanions } from "@/lib/dm/conscience";
import { assertJobLive, DmJobStopped } from "@/lib/dm/job-control";
import { requestDmMessage } from "@/lib/dm/model";
import { isNarration, isOocAnswer, voicedByServer } from "@/lib/dm/ooc-question";
import { elsewhereBySheet, sceneHistory } from "@/lib/dm/party-split";
import { cutForRoom } from "@/lib/dm/prompt";
import { chooseVoices, talkativeness, voiceLine, voiceRequest, voiceSystem, voiceTranscript, type TranscriptEntry } from "@/lib/dm/party-voices-logic";
import { friendshipTier, TIER_LABEL } from "@/lib/dm/relationship-logic";
import { lineViolations } from "@/lib/dm/safety-lines-logic";
import { normalizeSafety, renderSafetyBlock } from "@/lib/dm/safety-logic";
import type { SpokenLine } from "@/lib/dm/speech";
import { readLines } from "@/lib/dm/speech-lines";
import { withLanguage } from "@/lib/dm/table-language-logic";
import type { CharacterSheet } from "@/lib/schemas/sheet";
import { stripReasoningArtifacts } from "@/lib/story-prompt";

// The party's companions speaking for themselves (game setting
// `companionVoices`), the rim around src/lib/dm/party-voices-logic.ts. Called
// by the turn (src/lib/dm/turn.ts) once its narration has passed every check
// and before it is stored; the lines are posted right after it, the way a
// conscience's line is (conscience-voice.ts sayAsCompanion).
//
// Words only, by construction: the call has no tools, its answer is one
// string, and nothing here writes to a sheet, the clock or the map. A call
// that fails, runs long or answers in another shape costs the table that one
// remark and never the turn.

// The table is waiting to act on a narration it can already read.
const VOICE_TIMEOUT_MS = 30_000;
// Room for a model that thinks first whatever it is asked: a reply cut off in
// its thoughts would be silence every time.
const VOICE_OUTPUT_TOKENS = 1_024;
const HISTORY_MESSAGES = 60;
const TRANSCRIPT_MESSAGES = 12;
const OWN_LINES = 5;

// Who could speak: a lasting companion in the scene, awake, still with the
// party. Fights are left out: every table keeps them brisk (narration-style-
// logic.ts FIGHT_LENGTH_TEXT), and there the narrator says the odd line.
function presentCompanions(campaign: Campaign, sheets: CharacterSheet[]): CharacterSheet[] {
  const elsewhere = elsewhereBySheet(campaign.id, sheets);
  return consciousCompanions(sheets).filter((sheet) => !heroFell(sheet) && !elsewhere.has(sheet.id) && canAct({ sheet, encounter: null, kind: "free" }).ok);
}

function transcriptOf(messages: readonly CampaignMessage[], sheets: readonly CharacterSheet[], narration: string): TranscriptEntry[] {
  const names = new Map(sheets.map((sheet) => [sheet.id, sheet.name]));
  const entries = messages.flatMap((message): TranscriptEntry[] => {
    if (message.authorType === "system" || isOocAnswer(message.content)) {
      return [];
    }
    if (message.authorType === "player") {
      return [{ who: (message.characterId && names.get(message.characterId)) || "A traveller", text: message.content }];
    }
    // A companion's own line is stored as `Name: "..."` already.
    if (voicedByServer(message)) {
      return [{ who: message.speech[0].speaker.name, text: `"${message.speech[0].line}"` }];
    }
    return [{ who: "The scene", text: message.content.replace(/\[roll:[0-9a-f-]{36}\]\s*/g, "") }];
  });
  return [...entries.slice(-TRANSCRIPT_MESSAGES), { who: "The scene", text: narration }];
}

// How this companion feels about each hero, as the Bonds tab words it. An act
// they are putting on (relationships.pretense) is the storyteller's secret,
// and is not handed to a call nobody checks for it.
function feelingsOf(campaign: Campaign, companion: CharacterSheet, sheets: readonly CharacterSheet[]): string[] {
  if (campaign.gameSettings.relationships === "off") {
    return [];
  }
  const heroes = new Set(sheets.filter((sheet) => !sheet.isCompanion && !heroFell(sheet)).map((sheet) => sheet.id));
  return listRelationshipsForSubject(campaign.id, companion.name)
    .filter((bond) => heroes.has(bond.characterId) && !bond.pretense)
    .map((bond) => `${bond.characterName}: ${TIER_LABEL[friendshipTier(bond.approval)]}`);
}

export async function speakForCompanions(
  campaign: Campaign,
  turn: Pick<DmTurn, "id" | "createdAt" | "narrationParts">,
  spoken: readonly SpokenLine[],
  random: () => number = Math.random,
): Promise<SpokenLine[]> {
  const narration = turn.narrationParts.join("\n\n").trim();
  if (campaign.gameSettings.companionVoices !== "on" || !narration || getActiveEncounter(campaign.id)) {
    return [];
  }
  const sheets = listSheets(campaign.id);
  const present = presentCompanions(campaign, sheets);
  if (!present.length) {
    return [];
  }
  // As the turn read it: a line posted while it ran is the next turn's.
  const history = sceneHistory(campaign, listRecentMessages(campaign.id, HISTORY_MESSAGES)).filter((message) => message.createdAt <= turn.createdAt);
  const lastTold = history.findLastIndex((message) => isNarration(message) && !voicedByServer(message));
  const playerWords = history
    .slice(lastTold + 1)
    .filter((message) => message.authorType === "player" && !isOocAnswer(message.content))
    .map((message) => message.content)
    .join("\n");
  const idsOf = new Map(present.map((sheet) => [sheet.id, [sheet.id, companionNpcFor(sheet)?.id ?? sheet.id]]));
  const spokeIn = (lines: readonly SpokenLine[]) =>
    new Set(present.filter((sheet) => lines.some((line) => idsOf.get(sheet.id)!.includes(line.speaker.id))).map((sheet) => sheet.id));
  const order = chooseVoices(
    present.map((sheet) => {
      const npc = companionNpcFor(sheet);
      return { id: sheet.id, name: sheet.name, aliases: npc?.aliases ?? [], talk: talkativeness(npc?.agency.personality ?? null) };
    }),
    {
      playerWords,
      narration,
      // Read off the words too: the guard's read names no speakers when it is
      // off or its call failed, and a companion must not talk twice.
      spoke: spokeIn([...spoken, ...readLines(campaign, narration)]),
      spokeLast: spokeIn(history.slice(Math.max(0, lastTold)).flatMap((message) => message.speech)),
    },
    random,
  );

  const safety = normalizeSafety(campaign.gameSettings.safety);
  const language = campaign.gameSettings.tableLanguage;
  const transcript = transcriptOf(history, sheets, narration);
  const lines: SpokenLine[] = [];
  for (const { id, addressed } of order) {
    const companion = present.find((sheet) => sheet.id === id)!;
    const ownLines = history
      .flatMap((message) => message.speech)
      .filter((line) => idsOf.get(id)!.includes(line.speaker.id))
      .map((line) => line.line)
      .slice(-OWN_LINES);
    const system = voiceSystem({
      name: companion.name,
      calling: [companion.race, companion.class].filter(Boolean).join(" "),
      personality: cutForRoom(personaLine(companion.persona) || companion.personality, 900),
      backstory: companion.backstory && companion.backstory !== companion.personality ? cutForRoom(companion.backstory, 600) : "",
      feelings: feelingsOf(campaign, companion, sheets),
      // One that crosses the table's limits would teach the voice to.
      samples: speechSamples(companion.persona).filter((line) => !lineViolations(line, safety.lines, language).length),
      ownLines,
    });
    // One after another: the second hears the first, and may answer them.
    const heard = [...transcript, ...lines.map((line) => ({ who: line.speaker.name, text: `"${line.line}"` }))];
    const result = await requestDmMessage(
      campaign.settings,
      [
        { role: "system", content: withLanguage(`${renderSafetyBlock(safety)}\n\n${system}`, language) },
        { role: "user", content: voiceRequest(companion.name, voiceTranscript(heard), addressed) },
      ],
      { tools: [], toolChoice: "none", thinking: false, timeoutMs: VOICE_TIMEOUT_MS, maxOutputTokens: VOICE_OUTPUT_TOKENS, meta: { task: "companion_voice", turnId: turn.id } },
    ).catch((error: unknown) => {
      if (error instanceof DmJobStopped) {
        throw error;
      }
      console.warn(`[dm-turn] turn ${turn.id}: ${companion.name} had no line (${error instanceof Error ? error.message : "the call failed"}).`);
      return null;
    });
    assertJobLive();
    const raw = result && !result.error && typeof result.message?.content === "string" ? stripReasoningArtifacts(result.message.content) : "";
    const line = voiceLine(raw, [...ownLines, ...speechSamples(companion.persona)]);
    if (line && !lineViolations(line, safety.lines, language).length) {
      lines.push({ line, speaker: { kind: "pc", id: companion.id, name: companion.name } });
    }
  }
  return lines;
}
