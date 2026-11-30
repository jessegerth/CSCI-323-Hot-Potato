"use strict";

const screen = document.querySelector("main");
const form = document.querySelector("#join-form");
const codeField = document.querySelector("#code");
const joinButton = form.querySelector("button");
const joinStatus = document.querySelector("#join-status");
const round = document.querySelector("#round");
const player = document.querySelector("#player");
const status = document.querySelector("#status");
const question = document.querySelector("#question");
const instruction = document.querySelector("#instruction");
const pass = document.querySelector("#pass");
const id = Array.from(crypto.getRandomValues(new Uint8Array(16)),
  byte => byte.toString(16).padStart(2, "0")).join("");

let code = "";
let turn = 0;
let timer;
let busy = false;
let queuedPass = 0;

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function showState(state) {
  const labels = {
    H: "You have the potato!",
    W: "Waiting for the potato",
    L: "You lost!",
    R: state.round_active ? "You’re in the next round" : "Waiting for the host",
  };
  screen.dataset.state = state.state;
  setText(player, state.name);
  setText(status, labels[state.state]);
  setText(question, state.question);
  setText(instruction, state.state === "H" ? "Say a correct answer out loud, then pass."
    : state.state === "R" && !state.round_active ? state.message : "");
  turn = state.turn;
  pass.disabled = state.state !== "H" || queuedPass !== 0;
  form.hidden = true;
  round.hidden = false;
  player.hidden = false;
}

async function checkIn(passTurn = 0) {
  if (!code || busy) return;
  clearTimeout(timer);
  busy = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2000);
  try {
    const response = await fetch("/hot-potato/check-in", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, code, turn: passTurn }),
      signal: controller.signal,
    });
    if (response.status === 403) {
      code = "";
      turn = 0;
      form.hidden = false;
      round.hidden = true;
      player.hidden = true;
      screen.dataset.state = "join";
      setText(joinStatus, "Ask the host for the current join code.");
      return;
    }
    if (!response.ok) throw new Error("Check-in failed");
    showState(await response.json());
  } catch {
    turn = 0;
    pass.disabled = true;
    screen.dataset.state = "offline";
    if (round.hidden) {
      code = "";
      setText(joinStatus, "The host is offline. Try again when the game is running.");
    } else {
      setText(status, "Reconnecting to the host…");
      setText(instruction, "");
    }
  } finally {
    clearTimeout(timeout);
    busy = false;
    joinButton.disabled = false;
    codeField.disabled = false;
    if (queuedPass) {
      const nextPass = queuedPass;
      queuedPass = 0;
      if (code && turn === nextPass) {
        void checkIn(nextPass);
        return;
      }
    }
    if (code) timer = setTimeout(checkIn, 650);
  }
}

form.addEventListener("submit", event => {
  event.preventDefault();
  screen.dataset.state = "join";
  code = codeField.value.trim();
  joinButton.disabled = true;
  codeField.disabled = true;
  setText(joinStatus, "Connecting to the host…");
  void checkIn();
});

pass.addEventListener("click", () => {
  if (!turn) return;
  pass.disabled = true;
  if (busy) queuedPass = turn;
  else void checkIn(turn);
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void checkIn();
});
