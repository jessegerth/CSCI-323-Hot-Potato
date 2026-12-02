import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const port = Number(process.env.HOT_POTATO_SMOKE_TEST_PORT || 39487);
assert.ok(Number.isInteger(port) && port > 0 && port < 65536, "smoke-test port must be a valid TCP port");
const base = `http://127.0.0.1:${port}`;

async function page(path, text) {
  const response = await fetch(`${base}${path}`);
  assert.equal(response.status, 200, `${path} should return HTTP 200`);
  assert.ok((await response.text()).includes(text), `${path} should contain ${JSON.stringify(text)}`);
}

async function post(data) {
  const response = await fetch(`${base}/hot-potato/api`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
  const result = await response.json();
  assert.equal(response.ok, true, result.error || `API returned HTTP ${response.status}`);
  return result;
}

const stateDir = await mkdtemp(join(tmpdir(), "hot-potato-smoke-"));
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
  env: { ...process.env, HOT_POTATO_STATE_DIR: stateDir },
  stdio: "ignore",
});
const serverExit = new Promise(resolve => server.once("exit", resolve));

try {
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (server.exitCode !== null) throw new Error(`Next.js server exited early with code ${server.exitCode}`);
    try {
      const response = await fetch(base);
      if (response.ok) { ready = true; break; }
    } catch { /* Wait for Next.js to finish starting. */ }
    await delay(500);
  }
  assert.equal(ready, true, "Next.js server should become ready within 30 seconds");

  await page("/", "Host a game");
  await page("/nesso-files", "Install Nesso firmware");
  await page("/nesso-files/wifi", "Set up Nesso Wi-Fi");

  const host = await post({ action: "create" });
  assert.match(host.code, /^\d{4}$/);
  assert.match(host.token, /^[0-9a-f]{32}$/);

  const p1 = await post({ action: "join", code: host.code, name: "Smoke A" });
  const p2 = await post({ action: "join", code: host.code, name: "Smoke B" });
  const started = await post({ action: "start", code: host.code, token: host.token, round: 0 });
  assert.equal(started.round_active, true, "host should start a round");
  assert.ok(started.question, "started round should include a question");

  const playerStates = await Promise.all([
    post({ action: "poll", code: host.code, token: p1.token }),
    post({ action: "poll", code: host.code, token: p2.token }),
  ]);
  const holders = playerStates.filter(player => player.state === "H");
  assert.equal(holders.length, 1, "exactly one player should hold the potato");
  const holder = holders[0];
  const passed = await post({ action: "pass", code: host.code, token: holder.token, turn: holder.turn });
  assert.notEqual(passed.state, "H", "potato should pass to the other player");

  const skipped = await post({ action: "skip", code: host.code, token: host.token, round: started.round });
  assert.equal(skipped.round, started.round + 1, "skip should advance to the next round");
  assert.equal(skipped.round_active, true, "skipped round should be active");
  assert.notEqual(skipped.question, started.question, "adjacent rounds should use different questions");

  assert.deepEqual(await post({ action: "leave", code: host.code, token: host.token }), { left: true });
  console.log("Smoke test passed: pages and create/join/start/pass/skip/leave flow.");
} finally {
  if (server.exitCode === null) server.kill("SIGTERM");
  await Promise.race([serverExit, delay(5000)]);
  if (server.exitCode === null) { server.kill("SIGKILL"); await serverExit; }
  await rm(stateDir, { recursive: true, force: true });
}
