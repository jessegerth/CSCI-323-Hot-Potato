import type { Metadata } from "next";
import Link from "next/link";
import Script from "next/script";

export const metadata: Metadata = { title: "Set up Nesso Wi-Fi | Hot Potato" };

export default function NessoWifi() {
  return (
    <>
      <Script src="/nesso-files/wifi-setup.js?v=2" strategy="afterInteractive" />
      <main className="page-shell grid content-start gap-4">
        <header className="mb-2 grid gap-2">
          <Link className="text-link justify-self-start" href="/nesso-files">Back to Nesso firmware</Link>
          <h1 className="page-title leading-[1.15]">Set up Nesso Wi-Fi</h1>
          <p className="text-muted">Your browser sends the settings directly to the Nesso over USB.</p>
        </header>
        <form className="panel" id="wifi-form" autoComplete="off" aria-label="Wi-Fi settings">
          <ol className="list-decimal space-y-2 ps-[1.4rem]">
            <li>Install the latest Hot Potato firmware, then let the Nesso start normally.</li>
            <li>Leave the Nesso connected by USB. Close the firmware installer’s serial dialog if it is still open.</li>
            <li>Enter the same Wi-Fi network the bridge computer uses and choose the Nesso’s serial port when prompted.</li>
          </ol>
          <div className="grid gap-1.5">
            <label className="font-bold" htmlFor="ssid">Wi-Fi network name</label>
            <input className="field" id="ssid" type="text" maxLength={32} required spellCheck={false} autoCapitalize="off" />
          </div>
          <div className="grid gap-1.5">
            <label className="font-bold" htmlFor="password">Wi-Fi password</label>
            <input className="field" id="password" type="password" maxLength={64} aria-describedby="password-hint" />
            <p className="text-sm text-muted" id="password-hint">Leave blank for an open network.</p>
          </div>
          <button className="action" type="submit" disabled>Connect Nesso to Wi-Fi</button>
          <p className="text-muted empty:hidden" id="wifi-status" role="status" aria-atomic="true">Use Chrome or Edge on a computer with JavaScript enabled.</p>
        </form>
        <form className="panel" id="bridge-form" autoComplete="off" aria-labelledby="bridge-title">
          <h2 className="panel-title" id="bridge-title">Connect directly to the bridge</h2>
          <p className="text-muted">If the Nesso has Wi-Fi but can’t find the bridge, enter the IPv4 address shown in the running bridge window. Leave the field blank to switch back to automatic discovery.</p>
          <div className="grid gap-1.5">
            <label className="font-bold" htmlFor="bridge-ip">Bridge computer’s IPv4 address</label>
            <input className="field" id="bridge-ip" type="text" maxLength={15} inputMode="decimal" placeholder="192.168.1.10" spellCheck={false} />
          </div>
          <button className="action" type="submit" disabled>Save bridge address</button>
          <button className="action" id="check-bridge" type="button" disabled>Check connection</button>
          <p className="text-muted empty:hidden" id="bridge-status" role="status" aria-atomic="true" />
        </form>
      </main>
    </>
  );
}
