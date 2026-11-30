"use strict";

const byId = id => document.getElementById(id);
const screen = document.querySelector("main");
const lobby = byId("lobby");
const game = byId("game");
const form = byId("join-form");
const codeField = byId("code");
const nameField = byId("name");
const create = byId("create");
const join = form.querySelector("button");
const entryStatus = byId("entry-status");
const player = byId("player");
const roomBadge = byId("room-badge");
const roomCode = byId("room-code");
const roster = byId("roster");
const nesso = byId("nesso");
const status = byId("status");
const question = byId("question");
const instruction = byId("instruction");
const pass = byId("pass");
const start = byId("start");
const skip = byId("skip");
const copy = byId("copy");
const exit = byId("exit");
const players = byId("players");

let session;
let state;
let timer;
let busy = false;
let pending;
let copyTimer;

function savedSession(value) {
  try {
    if (value === undefined) return JSON.parse(sessionStorage.getItem("hot-potato-room"));
    if (value === null) sessionStorage.removeItem("hot-potato-room");
    else sessionStorage.setItem("hot-potato-room", JSON.stringify(value));
  } catch {
    // The current page still works if browser storage is unavailable.
  }
  return null;
}

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function setEntry(text = "") {
  clearTimeout(timer);
  clearTimeout(copyTimer);
  copy.textContent = "Copy code";
  session = null;
  state = null;
  pending = null;
  savedSession(null);
  game.hidden = true;
  player.hidden = true;
  roomBadge.hidden = true;
  roster.hidden = true;
  players.replaceChildren();
  delete players.dataset.rows;
  nesso.hidden = false;
  lobby.hidden = false;
  screen.dataset.state = "join";
  setText(entryStatus, text);
}

function renderHost(state) {
  const canStart = state.players.length >= 2 && !pending;
  setText(status, state.holder === null ? state.message : `It’s ${state.holder}’s turn.`);
  setText(instruction, "");
  start.hidden = state.round_active;
  start.disabled = !canStart;
  setText(start, state.round ? "Next round" : "Start round");
  skip.hidden = !state.round_active;
  skip.disabled = !canStart;
  byId("roster-empty").hidden = state.players.length !== 0;

  const rows = JSON.stringify(state.players);
  if (players.dataset.rows !== rows) {
    players.dataset.rows = rows;
    players.replaceChildren(...state.players.map(member => {
      const row = document.createElement("li");
      row.textContent = member.name + (member.transport === "Web" ? "" : " · " + member.transport)
        + (member.holder ? " · Holding the potato" : "");
      row.dataset.holder = member.holder;
      return row;
    }));
  }
}

function renderPlayer(state) {
  const labels = {
    H: "You have the potato!",
    W: "Waiting for the potato",
    L: "You lost!",
    R: state.round_active ? "You’re in the next round"
      : state.question ? "Waiting for the next round" : "Waiting for the host to start",
  };
  setText(player, state.name);
  setText(status, labels[state.state]);
  setText(instruction, state.state === "H" ? "Say a correct answer aloud, then pass." : "");
  pass.disabled = Boolean(pending);
}

function render(next) {
  state = next;
  screen.dataset.state = state.host ? "host" : state.state;
  setText(question, state.question);
  setText(roomCode, state.code);
  roomBadge.hidden = false;
  copy.hidden = !state.host || !navigator.clipboard;
  player.hidden = state.host;
  byId("host-controls").hidden = !state.host;
  roster.hidden = !state.host;
  pass.hidden = state.host || state.state !== "H";
  if (state.host) renderHost(state);
  else renderPlayer(state);
  setText(exit, state.host ? "End game" : "Leave game");
  exit.disabled = pending?.action === "leave";
  lobby.hidden = true;
  nesso.hidden = true;
  game.hidden = false;
  entryStatus.textContent = "";
}

async function request(action, fields = {}) {
  if (busy) return;
  clearTimeout(timer);
  busy = true;
  create.disabled = join.disabled = codeField.disabled = nameField.disabled = true;
  const current = session;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const response = await fetch("/hot-potato/api", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...current, ...fields, action }),
      signal: controller.signal,
    });
    const data = await response.json();
    if (current !== session) return;
    if (!response.ok) {
      if (!current || response.status === 403 || response.status === 404) {
        setEntry(data.error || "Could not enter the game.");
        return;
      }
      throw new Error(data.error || "Could not reach the game.");
    }
    if (action === "leave") {
      setEntry();
      create.focus();
      return;
    }
    if (!current) {
      session = { code: data.code, token: data.token };
      savedSession(session);
    }
    render(data);
  } catch (error) {
    if (current !== session) return;
    if (!current) {
      setEntry("Could not reach the game server. Try again.");
    } else {
      screen.dataset.state = "offline";
      setText(game.hidden ? entryStatus : status, "Reconnecting to the game…");
      pass.disabled = start.disabled = skip.disabled = true;
      exit.disabled = false;
    }
  } finally {
    clearTimeout(timeout);
    busy = false;
    create.disabled = join.disabled = codeField.disabled = nameField.disabled = false;
    if (pending && session) {
      const { action: nextAction, fields: nextFields } = pending;
      pending = null;
      void request(nextAction, nextFields);
    } else if (session) {
      timer = setTimeout(() => void request("poll"), document.hidden ? 3000 : 700);
    }
  }
}

function command(action, fields, button) {
  button.disabled = true;
  if (busy) pending = { action, fields };
  else void request(action, fields);
}

create.addEventListener("click", () => {
  setText(entryStatus, "Creating game…");
  void request("create");
});
form.addEventListener("submit", event => {
  event.preventDefault();
  setText(entryStatus, "Joining game…");
  void request("join", { code: codeField.value, name: nameField.value.trim() });
});
pass.addEventListener("click", () => command("pass", { turn: state.turn }, pass));
start.addEventListener("click", () => command("start", { round: state.round }, start));
skip.addEventListener("click", () => command("skip", { round: state.round }, skip));
exit.addEventListener("click", () => {
  if (state.host && !window.confirm("End this game for everyone?")) return;
  command("leave", {}, exit);
});
copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(session.code);
    setText(copy, "Copied");
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => setText(copy, "Copy code"), 1500);
  } catch {
    setText(copy, "Select the code to copy");
  }
});
document.addEventListener("visibilitychange", () => {
  if (session && !document.hidden) void request("poll");
});

session = savedSession() || null;
if (session) void request("poll");
