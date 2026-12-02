"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import type { GameState } from "@/lib/game";

type Session = Pick<GameState, "code" | "token">;
type Action = "create" | "join" | "poll" | "pass" | "start" | "skip" | "leave";

const STORAGE_KEY = "hot-potato-room";

// Rendering and queued requests need to read the same session, even before React re-renders.
function createSessionStore() {
  let session: Session | null | undefined;
  let notify: (() => void) | undefined;

  return {
    get() {
      if (session !== undefined) return session;
      session = null;
      try {
        const saved = sessionStorage.getItem(STORAGE_KEY);
        const parsed: unknown = saved && JSON.parse(saved);
        if (parsed && typeof parsed === "object" && "code" in parsed && "token" in parsed &&
            typeof parsed.code === "string" && /^[0-9]{4}$/.test(parsed.code) &&
            typeof parsed.token === "string" && /^[0-9a-f]{32}$/.test(parsed.token)) {
          session = { code: parsed.code, token: parsed.token };
        }
      } catch { /* Browsers can deny access to sessionStorage. */ }
      return session;
    },
    subscribe(onChange: () => void) {
      notify = onChange;
      return () => { notify = undefined; };
    },
    set(next: Session | null) {
      session = next;
      try {
        if (next) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        else sessionStorage.removeItem(STORAGE_KEY);
      } catch { /* Keep the active session in memory if persistence is unavailable. */ }
      notify?.();
    },
  };
}

export default function Game() {
  const [sessionStore] = useState(createSessionStore);
  const session = useSyncExternalStore(sessionStore.subscribe, sessionStore.get, () => null);
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [entryStatus, setEntryStatus] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [pendingAction, setPendingAction] = useState<Action | null>(null);
  const [copyLabel, setCopyLabel] = useState("Copy code");
  const inFlight = useRef<{ action: Action; controller: AbortController } | null>(null);
  const queued = useRef<{ action: Action; fields?: Record<string, unknown> } | null>(null);

  const reset = useCallback((message = "") => {
    sessionStore.set(null);
    setGameState(null);
    setEntryStatus(message);
    queued.current = null;
  }, [sessionStore]);

  const request = useCallback(async function request(action: Action, fields: Record<string, unknown> = {}) {
    if (inFlight.current) {
      if (action !== "poll") {
        queued.current = { action, fields };
        if (inFlight.current.action === "poll") inFlight.current.controller.abort();
      }
      return;
    }
    const snapshot = sessionStore.get();
    if (action === "poll" && !snapshot) return;
    const controller = new AbortController();
    inFlight.current = { action, controller };
    const timeout = window.setTimeout(() => controller.abort(), 4500);
    try {
      const response = await fetch("/hot-potato/api", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...snapshot, ...fields, action }),
        signal: controller.signal,
      });
      const data: GameState | { error: string } | { left: true } = await response.json();
      if (!response.ok) {
        if (!snapshot || response.status === 403 || response.status === 404) {
          reset(("error" in data && data.error) || "Could not enter the game.");
        } else setEntryStatus("Reconnecting to the game…");
        return false;
      }
      if ("left" in data) { reset(); return; }
      if ("error" in data) return;
      if (!snapshot) {
        const { code, token } = data;
        sessionStore.set({ code, token });
      }
      setEntryStatus("");
      setGameState(data);
    } catch {
      if (action === "poll" && controller.signal.aborted && queued.current) return;
      if (!snapshot) reset("Could not reach the game server. Try again.");
      else setEntryStatus("Reconnecting to the game…");
      return false;
    } finally {
      window.clearTimeout(timeout);
      inFlight.current = null;
      if (queued.current && sessionStore.get()) {
        const next = queued.current;
        queued.current = null;
        void request(next.action, next.fields);
      } else setPendingAction(null);
    }
  }, [reset, sessionStore]);

  const roundActive = gameState?.round_active;
  useEffect(() => {
    if (!session) return;
    let timer: number;
    let stopped = false;
    let polling = false;

    function schedule(delay: number) {
      window.clearTimeout(timer);
      timer = window.setTimeout(poll, delay);
    }

    async function poll() {
      if (polling) return;
      polling = true;
      const failed = await request("poll") === false;
      polling = false;
      if (stopped) return;
      schedule(document.hidden ? 3000 : failed ? 1000 : roundActive ? 180 : 400);
    }

    const refresh = () => schedule(document.hidden ? 3000 : 0);
    schedule(document.hidden ? 3000 : 0);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [session, roundActive, request]);

  function command(action: Exclude<Action, "create" | "join" | "poll">, fields?: Record<string, unknown>) {
    setPendingAction(action);
    void request(action, fields);
  }

  function submitJoin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setEntryStatus("Joining game…");
    void request("join", { code, name });
  }

  async function copyCode() {
    if (!session) return;
    try {
      await navigator.clipboard.writeText(session.code);
      setCopyLabel("Copied");
      window.setTimeout(() => setCopyLabel("Copy code"), 1500);
    } catch { setCopyLabel("Select the code to copy"); }
  }

  const playerState = gameState?.host === false ? gameState.state : undefined;
  const stateLabel = playerState === "H" ? "You have the potato!"
    : playerState === "W" ? "Waiting for the potato"
    : playerState === "L" ? "You lost!"
    : gameState?.round_active ? "You’re in the next round"
    : gameState?.question ? "Waiting for the next round" : "Waiting for the host to start";

  return <main className="page-shell group data-[state=H]:[--panel-border:var(--color-accent)] data-[state=L]:[--panel-border:var(--color-lost)] data-[state=R]:[--panel-border:var(--color-ready)] data-[state=W]:[--panel-border:var(--color-waiting)] data-[state=offline]:[--panel-border:var(--color-offline)]" data-state={gameState?.host ? "host" : playerState ?? (entryStatus.startsWith("Reconnect") ? "offline" : "join")}>
    <header className="mb-[clamp(1.25rem,5vh,2.5rem)] grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2">
      <h1 className="page-title">Hot Potato</h1>
      {gameState && !gameState.host && <p id="player" className="col-start-1 row-start-2 text-muted wrap-anywhere">{gameState.name}</p>}
      {session && <div id="room-badge" className="col-start-2 row-span-2 row-start-1 text-right"><p className="text-sm text-muted">Game code</p><p id="room-code" className="text-[2rem]/[1.15] font-extrabold tracking-[0.12em] text-accent tabular-nums">{session.code}</p>
        {gameState?.host && <button type="button" className="action action-secondary mt-2 min-h-11 w-auto px-4" id="copy" onClick={copyCode}>{copyLabel}</button>}
      </div>}
    </header>

    {!gameState ? <>
      <div id="lobby" className="grid gap-4">
        <section className="panel" aria-labelledby="create-title">
          <h2 className="panel-title" id="create-title">Host a game</h2>
          <p className="text-muted">Create a room and share its four-digit code. Once at least two players join, select <strong>Start round</strong>.</p>
          <button type="button" className="action" onClick={() => { setEntryStatus("Creating game…"); void request("create"); }}>Create room</button>
        </section>
        <form className="panel grid-cols-2" id="join-form" aria-labelledby="join-title" onSubmit={submitJoin}>
          <h2 className="panel-title col-span-full" id="join-title">Join a game</h2>
          <p className="col-span-full text-muted">Enter the host’s four-digit code and keep this page open during play.</p>
          <label className="col-span-full font-bold" htmlFor="name">Your name <span className="font-normal text-muted">(optional)</span></label>
          <input className="field col-span-full" id="name" maxLength={30} autoComplete="nickname" value={name} onChange={event => setName(event.target.value)} />
          <label className="col-span-full font-bold" htmlFor="code">Join code</label>
          <input className="field text-xl tracking-[0.12em] tabular-nums" id="code" required pattern="[0-9]{4}" maxLength={4} inputMode="numeric" autoComplete="off" placeholder="0000" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ""))} />
          <button type="submit" className="action action-secondary">Join game</button>
        </form>
        <section className="panel" aria-labelledby="play-title">
          <h2 className="panel-title" id="play-title">How to play</h2>
          <p className="text-muted">When you have the potato, answer the question aloud, then tap <strong>Pass potato</strong> on your phone or press <strong>KEY1</strong> on a Nesso.</p>
          <p className="text-muted">Whoever holds the potato when the hidden timer runs out loses. The host can then select <strong>Next round</strong>.</p>
        </section>
      </div>
      <p id="entry-status" className="mt-4 text-[#ffd890] empty:mt-0" role="status">{entryStatus}</p>
      <details id="nesso" className="my-6 text-muted wrap-anywhere">
        <summary className="cursor-pointer font-bold text-foreground">Connect Nesso controllers</summary>
        <ol className="list-decimal space-y-1.5 ps-6">
          <li>If this is your first time using the board, <Link className="text-link" href="/nesso-files">install the Hot Potato firmware</Link> over USB in Chrome or Edge.</li>
          <li>On the bridge computer, <a className="text-link" href="https://docs.astral.sh/uv/getting-started/installation/">install uv</a>, <a className="text-link" href="/hot-potato/nesso_bridge.py" download>download the bridge</a>, and run <code>uv run nesso_bridge.py</code> from your download folder. The bridge uses Python 3.9+ with Tkinter.</li>
          <li>Enter the same four-digit game code in the bridge window and select <strong>Connect</strong>. Leave it open during play. Connected boards appear in the host’s player list.</li>
        </ol>
        <dl className="mt-4"><dt className="font-bold">Bluetooth</dt><dd className="mb-3">Turn on Bluetooth on the bridge computer and put the Nesso in BLE mode. Tap <strong>KEY2</strong> to switch modes if Wi-Fi is configured.</dd>
          <dt className="font-bold">Wi-Fi</dt><dd className="mb-3">Use <a className="text-link" href="/nesso-files/wifi">Wi-Fi setup over USB</a> to join the bridge computer’s network. If the Nesso can’t find the bridge, save the IPv4 address shown in the bridge window under <strong>Connect directly to the bridge</strong> on that page.</dd></dl>
      </details>
      <noscript>Enable JavaScript to create or join a game.</noscript>
    </> : <div id="game" className="grid gap-4">
      <section id="round" className="panel" aria-label="Current round">
        <p id="status" className="font-extrabold wrap-anywhere empty:hidden group-data-[state=H]:text-accent group-data-[state=L]:text-lost" role="status" aria-atomic="true">{gameState.host ? (gameState.holder === null ? gameState.message : `It’s ${gameState.holder}’s turn.`) : stateLabel}</p>
        <h2 id="question" className="text-[clamp(1.75rem,7vw,3.25rem)]/[1.1] font-bold text-balance empty:hidden" aria-live="polite">{gameState.question}</h2>
        <p id="instruction" className="text-muted empty:hidden">{!gameState.host && gameState.state === "H" ? "Say a correct answer aloud, then pass." : ""}</p>
        {!gameState.host && gameState.state === "H" && <button type="button" className="action" disabled={pendingAction === "pass"} onClick={() => command("pass", { turn: gameState.turn })}>Pass potato</button>}
        {gameState.host && <div id="host-controls" className="grid">
          {!gameState.round_active && <button type="button" className="action" disabled={gameState.players.length < 2 || Boolean(pendingAction)} onClick={() => command("start", { round: gameState.round })}>{gameState.round ? "Next round" : "Start round"}</button>}
          {gameState.round_active && <button type="button" className="action action-secondary" disabled={Boolean(pendingAction)} onClick={() => command("skip", { round: gameState.round })}>Skip round</button>}
        </div>}
      </section>
      {gameState.host && <section id="roster" className="panel" aria-labelledby="players-title">
        <h2 className="panel-title" id="players-title">Players</h2>
        {gameState.players.length === 0 && <p>No players have joined yet.</p>}
        <ul id="players" className="-mt-2" role="list">{gameState.players.map((member, index) => <li key={`${member.name}-${index}`} className="border-b border-[#474747] py-2 wrap-anywhere data-[holder=true]:text-accent" data-holder={member.holder}>{member.name}{member.transport === "Web" ? "" : ` · ${member.transport}`}{member.holder ? " · Holding the potato" : ""}</li>)}</ul>
      </section>}
      <button id="exit" type="button" className="action action-secondary min-h-11 w-auto justify-self-start px-4" disabled={pendingAction === "leave"} onClick={() => {
        if (gameState.host && !window.confirm("End this game for everyone?")) return;
        command("leave");
      }}>{gameState.host ? "End game" : "Leave game"}</button>
      {entryStatus && <p role="status">{entryStatus}</p>}
    </div>}
  </main>;
}
