<?php
declare(strict_types=1);
header('Cache-Control: no-cache');
header("Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
header('Permissions-Policy: serial=(self)');
header('Referrer-Policy: no-referrer');
?>
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#171717">
  <title>Set up Nesso Wi-Fi | Hot Potato</title>
  <link rel="icon" type="image/svg+xml" href="/hot-potato/favicon.svg">
  <link rel="stylesheet" href="/hot-potato/game.css">
  <link rel="stylesheet" href="/nesso-files/installer.css">
  <script src="/nesso-files/wifi-setup.js?v=2" defer></script>
</head>
<body>
  <main class="nesso-setup">
    <header>
      <a href="/nesso-files">Back to Nesso firmware</a>
      <h1>Set up Nesso Wi-Fi</h1>
      <p>Your browser sends the settings directly to the Nesso over USB.</p>
    </header>
    <form id="wifi-form" autocomplete="off" aria-label="Wi-Fi settings">
      <ol>
        <li>Install the latest Hot Potato firmware, then let the Nesso start normally.</li>
        <li>Leave the Nesso connected by USB. Close the firmware installer’s serial dialog if it is still open.</li>
        <li>Enter the same Wi-Fi network the bridge computer uses and choose the Nesso’s serial port when prompted.</li>
      </ol>
      <div class="wifi-field">
        <label for="ssid">Wi-Fi network name</label>
        <input id="ssid" type="text" maxlength="32" required spellcheck="false" autocapitalize="off">
      </div>
      <div class="wifi-field">
        <label for="password">Wi-Fi password</label>
        <input id="password" type="password" maxlength="64" aria-describedby="password-hint">
        <p id="password-hint">Leave blank for an open network.</p>
      </div>
      <button type="submit" disabled>Connect Nesso to Wi-Fi</button>
      <p id="wifi-status" role="status" aria-atomic="true">Use Chrome or Edge on a computer with JavaScript enabled.</p>
    </form>
    <form id="bridge-form" autocomplete="off" aria-labelledby="bridge-title">
      <h2 id="bridge-title">Connect directly to the bridge</h2>
      <p>If the Nesso has Wi-Fi but can’t find the bridge, enter the IPv4 address shown in the running bridge window. Leave the field blank to switch back to automatic discovery.</p>
      <div class="wifi-field">
        <label for="bridge-ip">Bridge computer’s IPv4 address</label>
        <input id="bridge-ip" type="text" maxlength="15" inputmode="decimal" placeholder="192.168.1.10" spellcheck="false">
      </div>
      <button type="submit" disabled>Save bridge address</button>
      <button id="check-bridge" type="button" disabled>Check connection</button>
      <p id="bridge-status" role="status" aria-atomic="true"></p>
    </form>
  </main>
</body>
</html>
