// The window that stands on the page while a wallet app on a phone is asked. It says the same after either PIN.
import { useEffect, useRef, useState } from "preact/hooks";
import { CopyButton } from "./copy-link";
import { Button } from "./parts";
import type { PhoneApp } from "./phone-app";

export function PhoneWindow({ phone }: { phone: PhoneApp }) {
  const [asks, setAsks] = useState(() => phone.asks());
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => phone.subscribe(() => setAsks(phone.asks())), [phone]);
  useEffect(() => {
    if (asks && box.current && !box.current.open) box.current.showModal();
  }, [asks]);
  if (!asks) return null;
  const { what, name, code, picture, link } = asks;
  return (
    <dialog ref={box} class="practicewallet phonewindow" aria-labelledby="phonewindow" onCancel={(e) => { e.preventDefault(); asks.cancel(); }}>
      <h2 id="phonewindow">{what === "pay" ? "Confirm in your wallet app" : phone.onThisPhone ? "Open your wallet app" : "Scan this with your wallet app"}</h2>
      {what === "pay" ? (
        <p>Check the sum and the address in {name}, and confirm there. In Varial both are under “Transaction details”.{phone.onThisPhone && " Then come back here, so that the payment leaves."}</p>
      ) : !code ? (
        <p role="status">One moment…</p>
      ) : phone.onThisPhone ? (
        <p>It asks whether this page may see your account. Say yes there, then come back here.</p>
      ) : (
        <p>Then it asks whether this page may see your account. In Varial, the scan button is at the top of the first screen.</p>
      )}
      {picture && (
        <svg class="qr" viewBox={`0 0 ${picture.side} ${picture.side}`} role="img" aria-label="The code for your wallet app" shape-rendering="crispEdges">
          <rect width={picture.side} height={picture.side} fill="#fff" />
          <path d={picture.path} fill="#000" />
        </svg>
      )}
      {link && <a class="btn primary" href={link} {...(/^https:/i.test(link) && { target: "_blank", rel: "noreferrer" })}>{what === "pay" ? `Open ${name}` : "Open Varial"}</a>}
      {code && link && <a class="btn secondary" href={code}>Another wallet app</a>}
      {code && <CopyButton text={code} label="Copy the code" done="Code copied" kind="quiet" />}
      <Button kind="quiet" onClick={asks.cancel}>Cancel</Button>
      {code && <p class="small">The app has to speak WalletConnect. It never gives this page its key.</p>}
    </dialog>
  );
}
