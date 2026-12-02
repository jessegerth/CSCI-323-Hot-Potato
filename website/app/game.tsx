"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

type Player = { name: string; transport: string; holder: boolean };
type GameState = {
  code: string; token: string; host: boolean; question: string; round: number;
  round_active: boolean; message?: string; holder?: string | null; players?: Player[];
  name?: string; state?: "H" | "W" | "L" | "R"; turn?: number;
};
type Session = { code: string; token: string };
type Action = "create" | "join" | "poll" | "pass" | "start" | "skip" | "leave";

const STORAGE_KEY = "hot-potato-room";

export default function Game() {
  const [session, setSession] = useState<Session | null>(null);
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [entryStatus, setEntryStatus] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [pendingAction, setPendingAction] = useState<Action | null>(null);
  const [copyLabel, setCopyLabel] = useState("Copy code");
  const busy = useRef(false);
  const currentSession = useRef<Session | null>(null);
  const queued = useRef<{ action: Action; fields?: Record<string, unknown> } | null>(null);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Session;
        if (/^[0-9]{4}$/.test(parsed.code) && /^[0-9a-f]{32}$/.test(parsed.token)) {
          currentSession.current = parsed;
          // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage is only available after hydration.
          setSession(parsed);
        } else sessionStorage.removeItem(STORAGE_KEY);
      }
    } catch { /* The game remains usable when browser storage is blocked. */ }
  }, []);

  const reset = useCallback((message = "") => {
    currentSession.current = null;
    setSession(null);
    setGameState(null);
    setPendingAction(null);
    setEntryStatus(message);
    queued.current = null;
    try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* Ignore unavailable storage. */ }
  }, []);

  const request = useCallback(async function request(action: Action, fields: Record<string, unknown> = {}) {
    if (busy.current) {
      if (action !== "poll") queued.current = { action, fields };
      return;
    }
    busy.current = true;
    const snapshot = currentSession.current;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 4500);
    try {
      const response = await fetch("/hot-potato/api", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(snapshot ?? {}), ...fields, action }),
        signal: controller.signal,
      });
      const data = await response.json();
      if (snapshot !== currentSession.current) return;
      if (!response.ok) {
        if (!snapshot || response.status === 403 || response.status === 404) {
          reset(data.error || "Could not enter the game.");
        } else throw new Error(data.error || "Could not reach the game.");
        return;
      }
      if (action === "leave") { reset(); return; }
      if (!snapshot) {
        const next = { code: data.code, token: data.token } as Session;
        currentSession.current = next;
        setSession(next);
        try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* Optional persistence. */ }
      }
      setEntryStatus("");
      setGameState(data as GameState);
    } catch {
      if (snapshot !== currentSession.current) return;
      if (!snapshot) reset("Could not reach the game server. Try again.");
      else setEntryStatus("Reconnecting to the game…");
    } finally {
      window.clearTimeout(timeout);
      busy.current = false;
      setPendingAction(null);
      if (queued.current && currentSession.current) {
        const next = queued.current;
        queued.current = null;
        void request(next.action, next.fields);
      }
    }
  }, [reset]);

  useEffect(() => {
    if (!session) return;
    const timer = window.setTimeout(() => void request("poll"), document.hidden ? 3000 : 700);
    const refresh = () => { if (!document.hidden) void request("poll"); };
    document.addEventListener("visibilitychange", refresh);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [session, gameState, request]);

  function command(action: Action, fields: Record<string, unknown> = {}) {
    if (action !== "poll") setPendingAction(action);
    void request(action, fields);
  }

  async function submitJoin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setEntryStatus("Joining game…");
    await request("join", { code, name: name.trim() });
  }

  async function copyCode() {
    if (!session) return;
    try {
      await navigator.clipboard.writeText(session.code);
      setCopyLabel("Copied");
      window.setTimeout(() => setCopyLabel("Copy code"), 1500);
    } catch { setCopyLabel("Select the code to copy"); }
  }

  const stateLabel = gameState?.state === "H" ? "You have the potato!"
    : gameState?.state === "W" ? "Waiting for the potato"
    : gameState?.state === "L" ? "You lost!"
    : gameState?.round_active ? "You’re in the next round"
    : gameState?.question ? "Waiting for the next round" : "Waiting for the host to start";

  return <main className="page-shell group data-[state=H]:[--panel-border:var(--color-accent)] data-[state=L]:[--panel-border:var(--color-lost)] data-[state=R]:[--panel-border:var(--color-ready)] data-[state=W]:[--panel-border:var(--color-waiting)] data-[state=offline]:[--panel-border:var(--color-offline)]" data-state={gameState?.host ? "host" : gameState?.state ?? (entryStatus.startsWith("Reconnect") ? "offline" : "join")}>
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
          <button type="button" className="action" disabled={Boolean(pendingAction)} onClick={() => { setEntryStatus("Creating game…"); void request("create"); }}>Create room</button>
        </section>
        <form className="panel grid-cols-2" id="join-form" aria-labelledby="join-title" onSubmit={submitJoin}>
          <h2 className="panel-title col-span-full" id="join-title">Join a game</h2>
          <p className="col-span-full text-muted">Enter the host’s four-digit code and keep this page open during play.</p>
          <label className="col-span-full font-bold" htmlFor="name">Your name <span className="font-normal text-muted">(optional)</span></label>
          <input className="field col-span-full" id="name" maxLength={30} autoComplete="nickname" value={name} onChange={event => setName(event.target.value)} />
          <label className="col-span-full font-bold" htmlFor="code">Join code</label>
          <input className="field text-xl tracking-[0.12em] tabular-nums" id="code" required pattern="[0-9]{4}" maxLength={4} inputMode="numeric" autoComplete="off" placeholder="0000" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ""))} />
          <button type="submit" className="action action-secondary" disabled={Boolean(pendingAction)}>Join game</button>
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
          {!gameState.round_active && <button type="button" className="action" disabled={(gameState.players?.length ?? 0) < 2 || Boolean(pendingAction)} onClick={() => command("start", { round: gameState.round })}>{gameState.round ? "Next round" : "Start round"}</button>}
          {gameState.round_active && <button type="button" className="action action-secondary" disabled={Boolean(pendingAction)} onClick={() => command("skip", { round: gameState.round })}>Skip round</button>}
        </div>}
      </section>
      {gameState.host && <section id="roster" className="panel" aria-labelledby="players-title">
        <h2 className="panel-title" id="players-title">Players</h2>
        {(gameState.players?.length ?? 0) === 0 && <p>No players have joined yet.</p>}
        <ul id="players" className="-mt-2" role="list">{gameState.players?.map((member, index) => <li key={`${member.name}-${index}`} className="border-b border-[#474747] py-2 wrap-anywhere data-[holder=true]:text-accent" data-holder={member.holder}>{member.name}{member.transport === "Web" ? "" : ` · ${member.transport}`}{member.holder ? " · Holding the potato" : ""}</li>)}</ul>
      </section>}
      <button id="exit" type="button" className="action action-secondary min-h-11 w-auto justify-self-start px-4" disabled={pendingAction === "leave"} onClick={() => {
        if (gameState.host && !window.confirm("End this game for everyone?")) return;
        command("leave");
      }}>{gameState.host ? "End game" : "Leave game"}</button>
      {entryStatus && <p role="status">{entryStatus}</p>}
    </div>}
  </main>;
}
