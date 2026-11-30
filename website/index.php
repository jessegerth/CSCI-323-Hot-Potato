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
  <title>Hot Potato</title>
  <link rel="icon" type="image/svg+xml" href="/hot-potato/favicon.svg">
  <link rel="stylesheet" href="/hot-potato/game.css">
  <link rel="stylesheet" href="/hot-potato/website.css?v=3">
  <script src="/hot-potato/game.js?v=2" defer></script>
</head>
<body>
  <main data-state="join">
    <header>
      <h1>Hot Potato</h1>
      <p id="player" hidden></p>
      <div id="room-badge" hidden>
        <p>Game code</p>
        <p id="room-code"></p>
        <button id="copy" type="button" class="secondary" hidden>Copy code</button>
      </div>
    </header>
    <div id="lobby" class="stack">
      <section aria-labelledby="create-title">
        <h2 id="create-title">Host a game</h2>
        <p>Create a room and share its four-digit code. Once at least two players join, select <strong>Start round</strong>.</p>
        <button id="create" type="button">Create room</button>
      </section>
      <form id="join-form" aria-labelledby="join-title">
        <h2 id="join-title">Join a game</h2>
        <p>Enter the host’s four-digit code and keep this page open during play.</p>
        <label for="name">Your name <span>(optional)</span></label>
        <input id="name" name="name" maxlength="30" autocomplete="nickname" dir="auto">
        <label for="code">Join code</label>
        <input id="code" name="code" required pattern="[0-9]{4}" maxlength="4"
               inputmode="numeric" spellcheck="false" autocomplete="off" placeholder="0000">
        <button type="submit" class="secondary">Join game</button>
      </form>
      <section aria-labelledby="play-title">
        <h2 id="play-title">How to play</h2>
        <p>When you have the potato, answer the question aloud, then tap <strong>Pass potato</strong> on your phone or press <strong>KEY1</strong> on a Nesso.</p>
        <p>Whoever holds the potato when the hidden timer runs out loses. The host can then select <strong>Next round</strong>.</p>
      </section>
    </div>
    <p id="entry-status" role="status"></p>
    <div id="game" class="stack" hidden>
      <section id="round" aria-label="Current round">
        <p id="status" role="status" aria-atomic="true"></p>
        <h2 id="question" aria-live="polite"></h2>
        <p id="instruction"></p>
        <button id="pass" type="button" hidden>Pass potato</button>
        <div id="host-controls" hidden>
          <button id="start" type="button">Start round</button>
          <button id="skip" type="button" class="secondary" hidden>Skip round</button>
        </div>
      </section>
      <section id="roster" aria-labelledby="players-title" hidden>
        <h2 id="players-title">Players</h2>
        <p id="roster-empty">No players have joined yet.</p>
        <ul id="players" aria-labelledby="players-title"></ul>
      </section>
      <button id="exit" type="button" class="secondary">Leave game</button>
    </div>
    <details id="nesso">
      <summary>Connect Nesso controllers</summary>
      <ol>
        <li>If this is your first time using the board, <a href="/nesso-files">install the Hot Potato firmware</a> over USB in Chrome or Edge.</li>
        <li>On the bridge computer, <a href="https://docs.astral.sh/uv/getting-started/installation/">install uv</a>, <a href="/hot-potato/nesso_bridge.py" download>download the bridge</a>, and run <code>uv run nesso_bridge.py</code> from your download folder. The bridge uses Python 3.9+ with Tkinter.</li>
        <li>Enter the same four-digit game code in the bridge window and select <strong>Connect</strong>. Leave it open during play. Connected boards appear in the host’s player list.</li>
      </ol>
      <dl>
        <dt>Bluetooth</dt>
        <dd>Turn on Bluetooth on the bridge computer and put the Nesso in BLE mode. Tap <strong>KEY2</strong> to switch modes if Wi-Fi is configured.</dd>
        <dt>Wi-Fi</dt>
        <dd>Use <a href="/nesso-files/wifi">Wi-Fi setup over USB</a> to join the bridge computer’s network. If the Nesso can’t find the bridge, save the IPv4 address shown in the bridge window under <strong>Connect directly to the bridge</strong> on that page.</dd>
      </dl>
    </details>
    <noscript>Enable JavaScript to create or join a game.</noscript>
  </main>
</body>
</html>
