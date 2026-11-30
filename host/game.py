"""Shared game state for the desktop window and all controllers."""

import random
import secrets
import time
from dataclasses import dataclass
from threading import Lock

PLAYER_TIMEOUT = 5


@dataclass(frozen=True)
class Player:
    id: str
    transport: str
    seen: float

    @property
    def name(self):
        if self.transport == "Web":
            return f"Browser {self.id[-6:].upper()}"
        return self.id if self.transport == "Demo" else f"Nesso {self.id.upper()}"


class Game:
    def __init__(self, questions):
        self.players = {}
        self.question = ""
        self.deck = []
        self.questions = questions
        self.turn_order = []
        self.holder = None
        self.loser = None
        self.loser_id = None
        self.deadline = 0
        self.message = "Connect at least two players."
        self.turn = secrets.randbits(31) + 1
        self.lock = Lock()

    def _tick(self):
        now = time.monotonic()
        # Resolve an earlier deadline before removing a holder that went offline.
        if self.holder and now >= self.deadline:
            player = self.players[self.holder]
            if self.deadline <= player.seen + PLAYER_TIMEOUT or player.transport == "Demo":
                self.loser = player.name
                self.loser_id = player.id
                self.holder = None
                self.message = f"{self.loser} lost the round!"
        for player_id, player in list(self.players.items()):
            if player.transport != "Demo" and now - player.seen > PLAYER_TIMEOUT:
                del self.players[player_id]
        if self.holder and self.holder not in self.players:
            self.holder = None
            self.message = "The holder disconnected. Start a new round."
        return now

    def start(self, *, replace_active=False):
        with self.lock:
            now = self._tick()
            if len(self.players) < 2 or bool(self.holder) != replace_active:
                return
            if replace_active and len(self.questions) < 2:
                return
            if not self.deck:
                self.deck = random.sample(self.questions, len(self.questions))
                if len(self.deck) > 1 and self.deck[-1] == self.question:
                    self.deck[-1], self.deck[0] = self.deck[0], self.deck[-1]
            self.question = self.deck.pop()
            self.turn_order = list(self.players)
            self.loser = None
            self.loser_id = None
            self.holder = random.choice(self.turn_order)
            self.turn += 1
            self.deadline = now + random.uniform(20, 45)
            self.message = "Say a correct answer, then press KEY1 or Pass potato."

    def check_in(self, player_id, transport, pass_turn=0):
        with self.lock:
            state, turn = self._check_in(player_id, transport, pass_turn)
            return f"{state} {turn}"

    def web_check_in(self, player_id, pass_turn):
        with self.lock:
            state, turn = self._check_in(player_id, "Web", pass_turn)
            return {
                "name": self.players[player_id].name,
                "question": self.question,
                "state": state,
                "turn": turn,
                "round_active": self.holder is not None,
                "message": self.message,
            }

    def _check_in(self, player_id, transport, pass_turn):
        now = self._tick()
        self.players[player_id] = Player(player_id, transport, now)
        if self.holder == player_id and pass_turn == self.turn:
            index = self.turn_order.index(player_id)
            next_players = self.turn_order[index + 1:] + self.turn_order[:index]
            next_player = next((peer for peer in next_players if peer in self.players), None)
            if next_player:
                self.holder = next_player
            self.turn += 1
        if self.holder == player_id:
            return "H", self.turn
        if self.loser and self.loser_id == player_id:
            return "L", 0
        if self.holder and player_id in self.turn_order:
            return "W", 0
        return "R", 0

    def snapshot(self):
        with self.lock:
            self._tick()
            return (
                self.question,
                self.message,
                self.holder,
                self.turn,
                self.loser,
                list(self.players.values()),
            )
