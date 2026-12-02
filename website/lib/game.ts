import { randomBytes, randomInt, createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import questions from "./questions.json";

export const ROOM_TIMEOUT = 7200;
const PLAYER_LIMIT = 24;
const BRIDGE_LIMIT = 8;
type Player = { name: string; transport: "Web" | "Wi-Fi" | "BLE"; seen: number; bridge?: string };
type Room = {
  updated: number; host: string; players: Record<string, Player>; bridges: Record<string, number>;
  sequence: number; question: string; deck: string[]; order: string[]; holder: string | null;
  loser: string | null; deadline: number; turn: number; round: number; message: string;
};
type RecordUpdate<State, Result> = { __record: State; value: Result };
type RateRecord = { minute: number; ips: Record<string, Partial<Record<"create" | "join", number>>> };
type Device = { id: string; transport: "Wi-Fi" | "BLE"; turn: number };
export class GameError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

const stateDir = () => process.env.HOT_POTATO_STATE_DIR || path.join(process.cwd(), "state");
const id = () => randomBytes(16).toString("hex");
const nowSeconds = () => Date.now() / 1000;
const playerTimeout = (p: Player) => p.transport === "Web" ? 30 : 6;
const connected = (p: Player, now: number) => now - p.seen <= playerTimeout(p);
const activePlayers = (room: Room, now: number) => Object.entries(room.players).filter(([, p]) => connected(p, now));

function hasErrorCode(error: unknown, code: string) {
  return error instanceof Error && "code" in error && error.code === code;
}

function replacesRecord<State, Result>(result: Result | RecordUpdate<State, Result>): result is RecordUpdate<State, Result> {
  return typeof result === "object" && result !== null && Object.hasOwn(result, "__record");
}

async function updateRecord<State, Result>(
  key: string,
  update: (record: State | null) => Result | RecordUpdate<State, Result>,
): Promise<Result> {
  const dir = stateDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${key}.json`);
  const lock = path.join(dir, `${key}.lock`);
  const deadline = Date.now() + 5000;
  let locked = false;
  while (!locked) {
    try { await mkdir(lock, { mode: 0o700 }); locked = true; }
    catch (error) {
      if (!hasErrorCode(error, "EEXIST")) throw error;
      try {
        const info = await stat(lock);
        if (Date.now() - info.mtimeMs > 15000) { await rm(lock, { recursive: true, force: true }); continue; }
      } catch { continue; }
      if (Date.now() >= deadline) throw new Error("Timed out waiting for game storage.");
      await new Promise(resolve => setTimeout(resolve, 20 + Math.floor(Math.random() * 30)));
    }
  }
  try {
    let record: State | null = null;
    try { record = JSON.parse(await readFile(file, "utf8")) as State | null; }
    catch (error) { if (!hasErrorCode(error, "ENOENT")) throw error; }
    const updateResult = update(record);
    const replacement = replacesRecord(updateResult);
    if (replacement) record = updateResult.__record;
    if (record !== null) {
      const temp = path.join(dir, `write-${id()}.tmp`);
      await writeFile(temp, JSON.stringify(record), { mode: 0o600 });
      await rename(temp, file);
    }
    return replacement ? updateResult.value : updateResult;
  } finally { await rm(lock, { recursive: true, force: true }); }
}

function newRoom(now: number, host: string): Room {
  return { updated: now, host, players: {}, bridges: {}, sequence: 0, question: "", deck: [], order: [], holder: null, loser: null, deadline: 0, turn: randomInt(1, 2147483648), round: 0, message: "Connect at least two players." };
}
function removePlayer(room: Room, playerId: string) {
  if (room.holder === playerId) { room.holder = null; room.message = "The holder disconnected. Start a new round."; }
  delete room.players[playerId];
}
function tick(room: Room, now: number) {
  if (room.players[room.host]) {
    const hostWasHolder = room.holder === room.host;
    removePlayer(room, room.host);
    room.order = room.order.filter(x => x !== room.host);
    if (hostWasHolder || room.loser === room.host) { room.loser = null; room.message = "Start a new round with the joined players."; }
  }
  const holder = room.holder;
  if (holder !== null && room.players[holder]) {
    const player = room.players[holder];
    const offlineAt = player.seen + playerTimeout(player);
    if (room.deadline <= now && room.deadline <= offlineAt) {
      room.loser = holder; room.holder = null; room.message = `${player.name} lost the round!`;
    } else if (offlineAt < now) { room.holder = null; room.message = "The holder disconnected. Start a new round."; }
  }
  for (const [playerId, player] of Object.entries(room.players)) {
    if (now - player.seen > (player.transport === "Web" ? 300 : 30)) delete room.players[playerId];
  }
  for (const [token, seen] of Object.entries(room.bridges)) if (now - seen > 300) delete room.bridges[token];
}
function joinPhone(room: Room, now: number, name: string) {
  if (activePlayers(room, now).length >= PLAYER_LIMIT) throw new GameError("This game is full.", 409);
  const playerId = id();
  room.sequence++;
  const label = name || `Player ${room.sequence}`;
  const used = Object.values(room.players).map(p => p.name);
  let displayName = label;
  for (let suffix = 2; used.includes(displayName); suffix++) displayName = `${label} (${suffix})`;
  room.players[playerId] = { name: displayName, transport: "Web", seen: now };
  return playerId;
}
function advanceTurn(room: Room) { room.turn = room.turn === 4294967295 ? 1 : room.turn + 1; }
function startRound(room: Room, now: number, skip: boolean) {
  const players = activePlayers(room, now);
  if (players.length < 2 || (room.holder !== null) !== skip) return;
  if (!room.deck.length) {
    room.deck = [...questions];
    for (let i = room.deck.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [room.deck[i], room.deck[j]] = [room.deck[j], room.deck[i]];
    }
    const last = room.deck.length - 1;
    if (last > 0 && room.deck[last] === room.question) [room.deck[0], room.deck[last]] = [room.deck[last], room.deck[0]];
  }
  room.question = room.deck.pop()!;
  room.order = players.map(([key]) => key);
  room.holder = players[randomInt(players.length)][0];
  room.loser = null;
  room.deadline = now + randomInt(20000, 45001) / 1000;
  room.round++;
  advanceTurn(room);
  room.message = "Say a correct answer aloud, then pass the potato.";
}
function passPotato(room: Room, playerId: string, turn: number, now: number) {
  if (room.holder !== playerId || room.turn !== turn) return;
  const index = room.order.indexOf(playerId);
  const next = [...room.order.slice(index + 1), ...room.order.slice(0, index)];
  for (const peer of next) if (room.players[peer] && connected(room.players[peer], now)) { room.holder = peer; break; }
  advanceTurn(room);
}
function playerStatus(room: Room, playerId: string): [string, number] {
  if (room.holder === playerId) return ["H", room.turn];
  if (room.loser === playerId) return ["L", 0];
  if (room.holder !== null && room.order.includes(playerId)) return ["W", 0];
  return ["R", 0];
}
function phoneState(room: Room, playerId: string) {
  const [state, turn] = playerStatus(room, playerId);
  return { host: false, name: room.players[playerId].name, state, turn, question: room.question, round_active: room.holder !== null };
}
function hostState(room: Room, now: number) {
  const players = activePlayers(room, now).map(([key, p]) => ({ name: p.name, transport: p.transport, holder: key === room.holder }));
  return { host: true, question: room.question, round: room.round, round_active: room.holder !== null, message: room.message, holder: room.holder === null ? null : room.players[room.holder]?.name ?? null, players };
}
function newToken() { return id(); }

export async function createGame() {
  for (let attempt = 0; attempt < 100; attempt++) {
    const code = String(randomInt(0, 10000)).padStart(4, "0");
    const state = await updateRecord(`room-${code}`, (room: Room | null) => {
      const now = nowSeconds();
      if (room && now - room.updated <= ROOM_TIMEOUT) return null;
      const token = newToken();
      const newState = newRoom(now, token);
      return { __record: newState, value: { token, ...hostState(newState, now) } };
    });
    if (state) return { code, ...state };
  }
  throw new GameError("All game codes are busy. Try again later.", 503);
}

function match(value: unknown, pattern: RegExp): value is string { return typeof value === "string" && pattern.test(value); }
function validTurn(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 4294967295;
}
function validateDevices(value: unknown): Device[] {
  if (!Array.isArray(value) || value.length > PLAYER_LIMIT) throw new GameError("Invalid controller list.");
  const used = new Set<string>();
  return (value as unknown[]).map(device => {
    if (!device || typeof device !== "object") throw new GameError("Invalid controller.");
    const { id, transport, turn } = device as Record<string, unknown>;
    if (!match(id, /^[0-9a-f]{12}$/) || (transport !== "Wi-Fi" && transport !== "BLE") || !validTurn(turn) || used.has(id)) throw new GameError("Invalid controller.");
    used.add(id);
    return { id, transport, turn };
  });
}
function validateName(value: unknown) {
  const name = typeof value === "string" ? value.trim() : null;
  if (name === null || [...name].length > 30 || /[\u0000-\u001f\u007f-\u009f]/u.test(name)) throw new GameError("Enter a name of up to 30 characters.");
  return name;
}
async function limitEntryRequests(action: string, ip: string) {
  const hash = createHash("sha256").update(ip).digest("hex");
  const type = action === "create" ? "create" : "join";
  const limit = type === "create" ? 8 : 40;
  const minute = Math.floor(Date.now() / 60000);
  await updateRecord(`rate-${hash.slice(0, 2)}`, (record: RateRecord | null) => {
    const activeRecord = record?.minute === minute ? record : { minute, ips: {} };
    const count = (activeRecord.ips[hash]?.[type] ?? 0) + 1;
    if (count > limit) throw new GameError("Too many attempts. Try again in a minute.", 429);
    activeRecord.ips[hash] ??= {};
    activeRecord.ips[hash][type] = count;
    return { __record: activeRecord, value: true };
  });
}

export async function handleRequest(request: Record<string, unknown>, ip: string) {
  const action = request.action;
  const actions = ["create", "join", "connect", "poll", "pass", "start", "skip", "bridge", "disconnect", "leave"];
  if (typeof action !== "string" || !actions.includes(action)) throw new GameError("Unknown game action.");
  if (["create", "join", "connect"].includes(action)) await limitEntryRequests(action, ip);
  if (action === "create") return createGame();
  const code = request.code;
  const token = typeof request.token === "string" ? request.token : "";
  if (!match(code, /^[0-9]{4}$/)) throw new GameError("Enter a four-digit game code.");
  if (!["join", "connect"].includes(action) && !match(token, /^[0-9a-f]{32}$/)) throw new GameError("This connection has expired. Rejoin the game.", 403);
  const turn = typeof request.turn === "number" ? request.turn : NaN;
  const round = request.round;
  if ((action === "pass" && !validTurn(turn)) || (["start", "skip"].includes(action) && (typeof round !== "number" || !Number.isInteger(round) || round < 0))) throw new GameError("Invalid round action.");
  const devices = action === "bridge" ? validateDevices(request.devices) : [];
  const name = action === "join" ? validateName(request.name ?? "") : "";

  return updateRecord(`room-${code}`, (room: Room | null) => {
    const now = nowSeconds();
    if (!room || now - room.updated > ROOM_TIMEOUT) throw new GameError("Game code not found or expired.", 404);
    tick(room, now);
    room.updated = now;
    if (action === "connect") {
      if (Object.keys(room.bridges).length >= BRIDGE_LIMIT) throw new GameError("This game has reached its bridge limit.", 409);
      const bridgeToken = newToken();
      room.bridges[bridgeToken] = now;
      return { token: bridgeToken };
    }
    if (action === "bridge" || action === "disconnect") {
      if (!room.bridges[token]) throw new GameError("This bridge connection has expired. Reconnect with the game code.", 403);
      if (action === "disconnect") {
        for (const [playerId, player] of Object.entries(room.players)) if (player.bridge === token) removePlayer(room, playerId);
        delete room.bridges[token];
        return { disconnected: true };
      }
      room.bridges[token] = now;
      let activeCount = activePlayers(room, now).length;
      const accepted: Record<string, number> = {};
      for (const device of devices) {
        const playerId = `nesso:${device.id}`;
        const existing = room.players[playerId];
        if (existing && connected(existing, now)) { if (existing.bridge !== token) continue; }
        else if (activeCount >= PLAYER_LIMIT) continue;
        else activeCount++;
        room.players[playerId] = { name: `Nesso ${device.id.toUpperCase()}`, transport: device.transport, seen: now, bridge: token };
        accepted[playerId] = device.turn;
      }
      for (const [playerId, playerTurn] of Object.entries(accepted)) if (playerTurn > 0) passPotato(room, playerId, playerTurn, now);
      const statuses: Record<string, string> = {};
      for (const playerId of Object.keys(accepted)) {
        const [status, nextTurn] = playerStatus(room, playerId);
        statuses[playerId.slice(6)] = `${status} ${nextTurn}`;
      }
      return { devices: statuses };
    }
    if (action === "join") {
      const playerId = joinPhone(room, now, name);
      return { code, token: playerId, ...phoneState(room, playerId) };
    }
    if (token === room.host) {
      if (action === "pass") throw new GameError("Only joined players can pass the potato.", 403);
      if (action === "leave") { room.updated = 0; return { left: true }; }
      if (["start", "skip"].includes(action) && round === room.round) startRound(room, now, action === "skip");
      return { code, token, ...hostState(room, now) };
    }
    if (!room.players[token] || room.players[token].transport !== "Web") throw new GameError("This player connection has expired. Rejoin the game.", 403);
    if (["start", "skip"].includes(action)) throw new GameError("Only the host can control the round.", 403);
    if (action === "leave") { removePlayer(room, token); return { left: true }; }
    if (!connected(room.players[token], now) && activePlayers(room, now).length >= PLAYER_LIMIT) throw new GameError("This game is full.", 409);
    room.players[token].seen = now;
    if (action === "pass") passPotato(room, token, turn, now);
    return { code, token, ...phoneState(room, token) };
  });
}
