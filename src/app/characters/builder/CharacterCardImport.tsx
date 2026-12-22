"use client";

import { IdCard, Loader2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { CARD_FILE_MAX_BYTES, cardInFile, isPngFile, personInCard, type CardLeftover, type CardPerson } from "@/lib/characters/character-card-logic";
import { cn } from "@/lib/cn";
import { blobToDataUrl, exportCanvas, loadImage } from "@/lib/image-encode";
import { useT } from "@/lib/locale";
import type { SheetAttachment } from "@/lib/schemas/sheet";
import { ui } from "@/lib/ui";

const PORTRAIT_SIDE = 768;

// The card's picture as a portrait: a square off the top, where a tall card
// holds the face. Drawn anew, so the record the file carried (its prompts and
// lorebook) is never uploaded with it. Null when it could not be kept, which
// costs the companion a face and nothing else.
async function portraitFrom(file: File, name: string): Promise<SheetAttachment | null> {
  try {
    const image = await loadImage(file);
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = Math.min(side, PORTRAIT_SIDE);
    canvas.getContext("2d")?.drawImage(image, (image.naturalWidth - side) / 2, 0, side, side, 0, 0, canvas.width, canvas.height);
    const { blob, type } = await exportCanvas(canvas, { quality: 0.9 });
    const response = await fetch("/api/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dataUrl: await blobToDataUrl(blob), name, type }),
    });
    const kept = (await response.json().catch(() => ({}))) as Partial<SheetAttachment>;
    return response.ok && kept.url ? { id: kept.id, name: kept.name, type: kept.type, url: kept.url } : null;
  } catch {
    return null;
  }
}

type Outcome = { person: CardPerson; face: "kept" | "lost" | "none" };

// "Use a character card" on the companion builder's first step: a card made
// for SillyTavern (or a tool that writes the same file) fills in who the
// companion is. It changes no pick already made, and says what it brought and
// what it left out, since a card is mostly read by people who did not write it.
export function CharacterCardImport({ onPerson }: { onPerson: (person: CardPerson, portrait: SheetAttachment | null) => void }) {
  const t = useT();
  const hintId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  async function pick(file: File | undefined) {
    if (!file) {
      return;
    }
    setError("");
    setOutcome(null);
    if (file.size > CARD_FILE_MAX_BYTES) {
      setError(t("That file is too large to be a character card."));
      return;
    }
    setBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const card = cardInFile(bytes);
      if (!card) {
        // A picture saved off a web page or sent through a chat app has
        // usually been written anew, and the card in it is gone.
        setError(
          isPngFile(bytes)
            ? t("That picture has no character card in it. Use the original PNG: a copy or a screenshot loses the card.")
            : t("That file is not a character card. Pick a card's PNG or JSON file."),
        );
        return;
      }
      const person = personInCard(card, t("the party", { context: "companion.card.reader" }));
      const portrait = isPngFile(bytes) ? await portraitFrom(file, person.name) : null;
      onPerson(person, portrait);
      setOutcome({ person, face: portrait ? "kept" : isPngFile(bytes) ? "lost" : "none" });
    } catch {
      setError(t("That file could not be read."));
    } finally {
      setBusy(false);
    }
  }

  const leftWords: Record<CardLeftover, string> = {
    instructions: t("Its instructions to the AI were left out: the GM plays by this table's rules."),
    lorebook: t("Its lorebook was left out."),
    scene: t("Its opening scene was left out: your story is the scene."),
  };

  return (
    <div data-character-card="" className="mb-3 mt-2 rounded-lg border border-stone-800 bg-stone-950/40 px-3 py-2 text-xs text-stone-400">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <input
          ref={input}
          type="file"
          accept=".png,.json,image/png,application/json"
          className="hidden"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(event) => {
            void pick(event.target.files?.[0]);
            // The same file picked twice is a second try, not nothing.
            event.target.value = "";
          }}
        />
        <button type="button" onClick={() => input.current?.click()} disabled={busy} aria-busy={busy} aria-describedby={hintId} className={cn(ui.btnSmall, "min-h-10")}>
          {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <IdCard className="size-3.5" aria-hidden="true" />}
          {t("Use a character card")}
        </button>
        <p id={hintId} className="min-w-0 flex-1 basis-48">
          {t("A SillyTavern card (PNG or JSON) fills in who they are and how they talk. You still pick their class and species.")}
        </p>
      </div>
      <div role="status">
        {outcome ? (
          <div className="reveal mt-2 space-y-1 border-t border-stone-800 pt-2">
            <p className="text-stone-200">{t("{name} is filled in. Read them over on the last steps before you add them.", { name: outcome.person.name })}</p>
            {outcome.face === "lost" ? <p>{t("The card's picture could not be kept. You can upload one yourself.")}</p> : null}
            {outcome.person.speech ? null : <p>{t("The card had no lines of theirs to learn their voice from.")}</p>}
            {outcome.person.shortened ? <p>{t("Their story was longer than a sheet holds, so its end was cut.")}</p> : null}
            {outcome.person.left.map((kind) => (
              <p key={kind}>{leftWords[kind]}</p>
            ))}
          </div>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-red-300">
          {error}
        </p>
      ) : null}
    </div>
  );
}
