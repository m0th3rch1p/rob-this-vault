import { useState } from "preact/hooks";

/** Copies text, and shows it to be copied by hand where the browser will not. */
export function CopyButton({ text, label, done, kind = "secondary" }: { text: string; label: string; done: string; kind?: "primary" | "secondary" | "quiet" }) {
  const [copied, setCopied] = useState<"" | "yes" | "no">("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  };
  return (
    <>
      <button type="button" class={`btn ${kind}`} onClick={() => void copy()}>{copied === "yes" ? done : label}</button>
      {copied === "no" && <p class="small break">Copy this by hand: {text}</p>}
      <p class="sr" role="status">{copied === "yes" ? `${done}.` : ""}</p>
    </>
  );
}
