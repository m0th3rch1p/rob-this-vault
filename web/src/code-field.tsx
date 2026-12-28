// A code from a card, typed or pasted. All cards are written the same way.
export const grouped = (text: string) => text.toUpperCase().replace(/[^0-9A-Z]/g, "").match(/.{1,4}/g)?.join("-") ?? "";

export function CodeField({ value, onChange, missing, onEnter, label = "Panic code" }: { label?: string; value: string; onChange: (value: string) => void; missing: boolean; onEnter: (event: Event) => void }) {
  const typed = value.replace(/[^0-9a-z]/gi, "").length;
  const onType = (field: HTMLTextAreaElement) => {
    // Group while typing at the end; leave edits in the middle alone so the cursor stays put.
    const atEnd = field.selectionStart === field.value.length;
    const next = atEnd && !/[-\s]$/.test(field.value) ? grouped(field.value) : field.value.toUpperCase();
    field.value = next;
    onChange(next);
  };
  return (
    <>
      <label for="panic">{label}</label>
      <textarea
        id="panic"
        rows={2}
        value={value}
        autocomplete="off"
        autocorrect="off"
        autocapitalize="characters"
        spellcheck={false}
        aria-invalid={missing || undefined}
        aria-describedby={missing ? "panic-hint panic-error" : "panic-hint"}
        onInput={(e) => onType(e.currentTarget)}
        onKeyDown={(e) => e.key === "Enter" && onEnter(e)}
      />
      <p id="panic-hint" class="small">7 groups of 4. Capitals, spaces and dashes do not matter.{typed > 0 && ` ${typed} of 28.`}</p>
    </>
  );
}
