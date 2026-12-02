import type { Metadata } from "next";
import Link from "next/link";
import Script from "next/script";
import type { ComponentType, ReactNode } from "react";

const EspWebInstallButton = "esp-web-install-button" as unknown as ComponentType<{ manifest?: string; children?: ReactNode }>;

export const metadata: Metadata = { title: "Install Nesso firmware | Hot Potato" };

export default function NessoInstaller() {
  return (
    <>
      <Script
        type="module"
        src="https://unpkg.com/esp-web-tools@10.5.2/dist/web/install-button.js?module"
        strategy="afterInteractive"
        integrity="sha384-uQhM5kDV6czBIEMWEEZQdBxyK0SnK89Vw1cZGoNxhsrSJF4PzW4OHqYPdZ41doTl"
        crossOrigin="anonymous"
      />
      <main className="page-shell grid content-start gap-4">
        <header className="mb-2 grid gap-2">
          <Link className="text-link justify-self-start" href="/">Back to Hot Potato</Link>
          <h1 className="page-title leading-[1.15]">Install Nesso firmware</h1>
          <p className="text-muted">Put Hot Potato on an Arduino Nesso N1 over USB.</p>
        </header>
        <section className="panel" aria-labelledby="install-title">
          <h2 className="panel-title" id="install-title">Install over USB</h2>
          <ol className="list-decimal space-y-2 ps-[1.4rem]">
            <li>Open this page in Chrome or Edge on a computer.</li>
            <li>Connect your Nesso N1 with a USB-C data cable. Hold its side <strong>Power</strong> button to enter bootloader mode.</li>
            <li>Select <strong>Install firmware</strong>, choose the Nesso’s serial port, then follow the installer. Keep the board plugged in until it finishes.</li>
          </ol>
          <p className="border-s-2 border-accent ps-3 text-muted">
            Installing Hot Potato replaces the firmware on the board and can clear saved settings.
          </p>
          <EspWebInstallButton manifest="/nesso-files/manifest.json">
            <button type="button" className="action" slot="activate">Install firmware</button>
            <p slot="unsupported">Use Chrome or Edge on a computer to install from this page.</p>
            <p slot="not-allowed">Open the installer on <a className="text-link" href="https://donkee.app/nesso-files">donkee.app over HTTPS</a>.</p>
            <p className="installer-fallback">The browser installer needs JavaScript. You can also download the firmware below.</p>
          </EspWebInstallButton>
          <a className="text-link justify-self-start" href="/nesso-files/hot-potato-nesso-n1.bin" download>Download firmware (.bin)</a>
        </section>
        <section className="panel" aria-labelledby="connect-title">
          <h2 className="panel-title" id="connect-title">Connect to a game</h2>
          <p>The Nesso starts in Bluetooth mode until you set up Wi-Fi.</p>
          {/* The Web Serial script attaches to this route's forms on a fresh page load. */}
          <a className="text-link justify-self-start" href="/nesso-files/wifi">Set up Wi-Fi over USB</a>
          <p>Open the Nesso bridge on your computer and enter the game’s four-digit code.</p>
          <a className="text-link justify-self-start" href="/hot-potato/nesso_bridge.py" download>Download the Nesso bridge</a>
        </section>
      </main>
    </>
  );
}
