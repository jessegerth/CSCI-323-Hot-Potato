<?php
declare(strict_types=1);
header('Cache-Control: no-cache');
?>
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#171717">
  <title>Install Nesso firmware | Hot Potato</title>
  <link rel="icon" type="image/svg+xml" href="/hot-potato/favicon.svg">
  <link rel="stylesheet" href="/hot-potato/game.css">
  <link rel="stylesheet" href="/nesso-files/installer.css">
  <script type="module"
          src="https://unpkg.com/esp-web-tools@10.5.2/dist/web/install-button.js?module"
          integrity="sha384-uQhM5kDV6czBIEMWEEZQdBxyK0SnK89Vw1cZGoNxhsrSJF4PzW4OHqYPdZ41doTl"
          crossorigin="anonymous"></script>
</head>
<body>
  <main class="nesso-setup">
    <header>
      <a href="/">Back to Hot Potato</a>
      <h1>Install Nesso firmware</h1>
      <p>Put Hot Potato on an Arduino Nesso N1 over USB.</p>
    </header>
    <section aria-labelledby="install-title">
      <h2 id="install-title">Install over USB</h2>
      <ol>
        <li>Open this page in Chrome or Edge on a computer.</li>
        <li>Connect your Nesso N1 with a USB-C data cable. Hold its side <strong>Power</strong> button to enter bootloader mode.</li>
        <li>Select <strong>Install firmware</strong>, choose the Nesso’s serial port, then follow the installer. Keep the board plugged in until it finishes.</li>
      </ol>
      <p class="install-notice">Installing Hot Potato replaces the firmware on the board and can clear saved settings.</p>
      <esp-web-install-button manifest="/nesso-files/manifest.json">
        <button type="button" slot="activate">Install firmware</button>
        <p slot="unsupported">Use Chrome or Edge on a computer to install from this page.</p>
        <p slot="not-allowed">Open the installer on <a href="https://donkee.app/nesso-files">donkee.app over HTTPS</a>.</p>
        <p class="installer-fallback">The browser installer needs JavaScript. You can also download the firmware below.</p>
      </esp-web-install-button>
      <a href="/nesso-files/hot-potato-nesso-n1.bin" download>Download firmware (.bin)</a>
    </section>
    <section aria-labelledby="connect-title">
      <h2 id="connect-title">Connect to a game</h2>
      <p>The Nesso starts in Bluetooth mode until you set up Wi-Fi.</p>
      <a href="/nesso-files/wifi">Set up Wi-Fi over USB</a>
      <p>Open the Nesso bridge on your computer and enter the game’s four-digit code.</p>
      <a href="/hot-potato/nesso_bridge.py" download>Download the Nesso bridge</a>
    </section>
  </main>
</body>
</html>
