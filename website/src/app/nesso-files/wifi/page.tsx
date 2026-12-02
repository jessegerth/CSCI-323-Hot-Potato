import Script from "next/script";

export const metadata = { title: "Set up Nesso Wi-Fi | Hot Potato" };

export default function NessoWifi() {
  return <><Script src="/nesso-files/wifi-setup.js?v=2" strategy="afterInteractive" />
  <main className="nesso-setup">
    <header><a href="/nesso-files">Back to Nesso firmware</a><h1>Set up Nesso Wi-Fi</h1><p>Your browser sends the settings directly to the Nesso over USB.</p></header>
    <form id="wifi-form" autoComplete="off" aria-label="Wi-Fi settings">
      <ol><li>Install the latest Hot Potato firmware, then let the Nesso start normally.</li><li>Leave the Nesso connected by USB. Close the firmware installer’s serial dialog if it is still open.</li><li>Enter the same Wi-Fi network the bridge computer uses and choose the Nesso’s serial port when prompted.</li></ol>
      <div className="wifi-field"><label htmlFor="ssid">Wi-Fi network name</label><input id="ssid" type="text" maxLength={32} required spellCheck={false} autoCapitalize="off" /></div>
      <div className="wifi-field"><label htmlFor="password">Wi-Fi password</label><input id="password" type="password" maxLength={64} aria-describedby="password-hint" /><p id="password-hint">Leave blank for an open network.</p></div>
      <button type="submit" disabled>Connect Nesso to Wi-Fi</button><p id="wifi-status" role="status" aria-atomic="true">Use Chrome or Edge on a computer with JavaScript enabled.</p>
    </form>
    <form id="bridge-form" autoComplete="off" aria-labelledby="bridge-title">
      <h2 id="bridge-title">Connect directly to the bridge</h2><p>If the Nesso has Wi-Fi but can’t find the bridge, enter the IPv4 address shown in the running bridge window. Leave the field blank to switch back to automatic discovery.</p>
      <div className="wifi-field"><label htmlFor="bridge-ip">Bridge computer’s IPv4 address</label><input id="bridge-ip" type="text" maxLength={15} inputMode="decimal" placeholder="192.168.1.10" spellCheck={false} /></div>
      <button type="submit" disabled>Save bridge address</button><button id="check-bridge" type="button" disabled>Check connection</button><p id="bridge-status" role="status" aria-atomic="true" />
    </form>
  </main></>;
}
