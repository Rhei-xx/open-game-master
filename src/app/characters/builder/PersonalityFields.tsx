"use client";

import { useId, useState } from "react";
import { useLocale, useT } from "@/lib/locale";
import { personaSpeaks, translateContext, type Locale } from "@/lib/i18n/translate";
import { cn } from "@/lib/cn";
import {
  PERSONA_HINTS,
  PERSONA_KEYS,
  PERSONA_LABELS,
  speechSamples,
  type PersonaKey,
  type PersonaLists,
} from "@/lib/backgrounds/persona-logic";
import { PERSONA_ENTRY_MAX, SPEECH_MAX, type Persona } from "@/lib/schemas/sheet";
import { ui } from "@/lib/ui";
import OptionPicker, { type PickerGroup } from "./OptionPicker";

// A saved line can be free text. For newly enabled catalogs, require
// the suggestion context so "Attack" stays as its author wrote it.
function suggestionName(locale: Locale, line: string, t: ReturnType<typeof useT>) {
  if (!personaSpeaks(locale)) return line;
  return locale === "zh" ? t(line, { context: "builder.persona.suggestion" }) : translateContext(locale, line, "builder.persona.suggestion");
}

// The two ids the picker holds that are not suggestions.
const OWN = "__own";
const NONE = "__none";

// The four personality lines (trait, ideal, bond, flaw), each a pick from
// the background's suggestions or a line of the player's own, all optional.
// Used by the builder's Identity step and by the sheet in play
// (src/app/campaigns/[campaignId]/SheetPersonality.tsx), so both ask the
// same way. A line not among the suggestions (typed, or a pack's old line)
// shows in the box it was written in.
export function PersonalityFields({
  value,
  onChange,
  suggestions,
  backgroundName,
}: {
  value: Persona;
  onChange: (next: Persona) => void;
  suggestions: { lists: PersonaLists; fromBackground: boolean };
  backgroundName?: string;
}) {
  const t = useT();
  const locale = useLocale();
  const baseId = useId();
  // Lines the player chose to write, kept open while still blank.
  const [writing, setWriting] = useState<Partial<Record<PersonaKey, boolean>>>({});
  // Lines a character card brought (character-card-logic.ts), shown to be read
  // over or cleared. The box stays while it is being emptied; a character
  // with no such lines is never asked for them.
  const [hasSpeech, setHasSpeech] = useState(Boolean(value.speech));
  if (value.speech && !hasSpeech) {
    setHasSpeech(true);
  }
  const set = (key: PersonaKey, text: string) => onChange({ ...value, [key]: text });

  return (
    <div className="grid grid-cols-1 gap-4">
      {PERSONA_KEYS.map((key) => {
        const list = suggestions.lists[key];
        const current = value[key] ?? "";
        const own = writing[key] || (current !== "" && !list.includes(current));
        const captionId = `${baseId}-${key}`;
        const groups: PickerGroup[] = [
          {
            label: suggestions.fromBackground && backgroundName ? t("Suggested for {background}", { background: backgroundName }) : t("Suggestions"),
            options: list.map((line) => ({ id: line, name: suggestionName(locale, line, t) })),
          },
          {
            label: null,
            options: [
              { id: OWN, name: t("Write my own") },
              ...(current || own ? [{ id: NONE, name: t("Leave it blank") }] : []),
            ],
          },
        ];
        return (
          <div key={key} role="group" aria-labelledby={captionId} className="min-w-0">
            <span id={captionId} className="block text-sm font-medium text-stone-200">
              {t(PERSONA_LABELS[key])}
            </span>
            <span className="mb-1.5 block text-xs text-stone-500">{t(PERSONA_HINTS[key])}</span>
            <OptionPicker
              value={own ? OWN : current}
              groups={groups}
              labelledBy={captionId}
              placeholder={t("Pick one, or write your own")}
              className={cn(ui.input, "min-h-10")}
              onChange={(picked) => {
                if (picked === OWN) {
                  setWriting((open) => ({ ...open, [key]: true }));
                  return;
                }
                setWriting((open) => ({ ...open, [key]: false }));
                set(key, picked === NONE ? "" : picked);
              }}
            />
            {own ? (
              <input
                value={current}
                onChange={(event) => set(key, event.target.value)}
                maxLength={PERSONA_ENTRY_MAX}
                // eslint-disable-next-line jsx-a11y/no-autofocus -- the focus moves in only when the player just picked writing their own and the box is still empty
                autoFocus={writing[key] && current === ""}
                placeholder={suggestionName(locale, list[0] ?? "", t)}
                aria-label={t("{field}, in your own words", { field: t(PERSONA_LABELS[key]) })}
                className={cn(ui.input, "reveal mt-2 min-h-10 w-full")}
              />
            ) : null}
          </div>
        );
      })}
      {hasSpeech ? (
        <div className="min-w-0">
          <label htmlFor={`${baseId}-speech`} className="block text-sm font-medium text-stone-200">
            {t("How they talk")}
          </label>
          <span id={`${baseId}-speech-hint`} className="mb-1.5 block text-xs text-stone-500">
            {t("Lines they might say, one on each row. The GM copies their manner, not their words.")}
          </span>
          <textarea
            id={`${baseId}-speech`}
            value={value.speech ?? ""}
            onChange={(event) => onChange({ ...value, speech: event.target.value })}
            aria-describedby={`${baseId}-speech-hint`}
            rows={4}
            maxLength={SPEECH_MAX}
            className={cn(ui.input, "w-full resize-y")}
          />
        </div>
      ) : null}
    </div>
  );
}

// The four lines, and how a companion talks, as the sheet shows them,
// read-only; nothing when none was given.
export function PersonaLines({ persona }: { persona?: Partial<Persona> | null }) {
  const t = useT();
  const locale = useLocale();
  const given = PERSONA_KEYS.filter((key) => (persona?.[key] ?? "").trim());
  const speech = speechSamples(persona);
  if (!given.length && !speech.length) {
    return null;
  }
  return (
    <dl className="space-y-1.5 text-sm">
      {given.map((key) => (
        <div key={key}>
          <dt className="text-xs uppercase tracking-wide text-stone-500">{t(PERSONA_LABELS[key])}</dt>
          <dd className="font-serif leading-relaxed text-stone-300">{suggestionName(locale, persona?.[key] ?? "", t)}</dd>
        </div>
      ))}
      {speech.length ? (
        <div>
          <dt className="text-xs uppercase tracking-wide text-stone-500">{t("How they talk")}</dt>
          {speech.map((line) => (
            <dd key={line} className="font-serif leading-relaxed text-stone-300">{line}</dd>
          ))}
        </div>
      ) : null}
    </dl>
  );
}
