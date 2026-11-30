"""Desktop host for the local Hot Potato game."""

import argparse
import json
from pathlib import Path
from queue import Empty, SimpleQueue
from threading import Event, Thread

from controllers import run_bluetooth, wifi_server
from game import Game
from web import web_server

QUESTIONS = Path(__file__).with_name("questions.json")


def load_questions(path):
    questions = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(questions, list) or not questions or any(
        not isinstance(prompt, str) or not prompt.strip() for prompt in questions
    ):
        raise ValueError("Use a nonempty JSON list of question strings.")
    return list(dict.fromkeys(prompt.strip() for prompt in questions))


def show_window(root, game, demo, status, bluetooth_updates, join_code=None):
    from tkinter import BOTH, END, LEFT, X, Listbox, ttk

    root.title("Hot Potato")
    root.geometry("700x480")
    root.minsize(440, 380)

    frame = ttk.Frame(root, padding=24)
    frame.pack(fill=BOTH, expand=True)
    ttk.Label(frame, text="Hot Potato", font=("TkDefaultFont", 16, "bold")).pack(anchor="w")
    question = ttk.Label(frame, font=("TkDefaultFont", 24, "bold"), wraplength=600)
    question.pack(fill=X, pady=(16, 10))
    frame.bind("<Configure>", lambda event: question.configure(wraplength=max(250, event.width - 48)))
    message = ttk.Label(frame, wraplength=390)
    message.pack(fill=X)
    ttk.Label(frame, text="Connected players").pack(anchor="w", pady=(16, 4))
    players = Listbox(frame, height=5, activestyle="none", takefocus=False)
    players.pack(fill=BOTH, expand=True)

    controls = ttk.Frame(frame)
    controls.pack(fill=X, pady=(12, 0))
    start = ttk.Button(controls, text="Start round", command=game.start)
    start.pack(side=LEFT)
    skip = ttk.Button(controls, text="Skip round", command=lambda: game.start(replace_active=True))
    skip.pack(side=LEFT, padx=(8, 0))

    def demo_pass():
        _, _, holder, turn, _, _ = game.snapshot()
        if holder:
            game.check_in(holder, "Demo", turn)

    if demo:
        pass_button = ttk.Button(controls, text="Pass potato", command=demo_pass)
        pass_button.pack(side=LEFT, padx=8)
    initial = f"{status}   •   Starting BLE…" if bluetooth_updates is not None else status
    connection = ttk.Label(frame, text=initial, wraplength=390)
    connection.pack(anchor="w", pady=(12, 0))

    if join_code is not None:
        browser_controls = ttk.Frame(frame)
        browser_controls.pack(anchor="w", pady=(4, 0))
        ttk.Label(browser_controls, text=f"Browser join code: {join_code}").pack(side=LEFT)
        reset_copy = None

        def restore_copy_label():
            nonlocal reset_copy
            reset_copy = None
            copy_button.configure(text="Copy")

        def copy_join_code():
            nonlocal reset_copy
            root.clipboard_clear()
            root.clipboard_append(join_code)
            copy_button.configure(text="Copied")
            if reset_copy is not None:
                root.after_cancel(reset_copy)
            reset_copy = root.after(1500, restore_copy_label)

        copy_button = ttk.Button(browser_controls, text="Copy", width=8, command=copy_join_code)
        copy_button.pack(side=LEFT, padx=(8, 0))

    last_snapshot = None

    def refresh():
        nonlocal last_snapshot
        if bluetooth_updates is not None:
            try:
                connection.configure(text=f"{status}   •   {bluetooth_updates.get_nowait()}")
            except Empty:
                pass

        prompt, notice, holder, _, loser, connected = game.snapshot()
        rows = tuple(
            f"{player.name}  ·  {player.transport}" +
            ("  ·  Holding the potato" if player.id == holder else "")
            for player in connected
        )
        snapshot = (prompt, notice, holder, loser, rows)
        if snapshot != last_snapshot:
            last_snapshot = snapshot
            question.configure(text=prompt or "Ready for a question?")
            message.configure(text=notice)
            players.delete(0, END)
            for row in rows:
                players.insert(END, row)
            enough_players = len(rows) >= 2
            start.configure(state="normal" if not holder and enough_players else "disabled")
            start.configure(text="Next round" if prompt and not holder else "Start round")
            can_skip = holder and enough_players and len(game.questions) > 1
            skip.configure(state="normal" if can_skip else "disabled")
            if demo:
                pass_button.configure(state="normal" if holder else "disabled")
        root.after(100, refresh)

    refresh()
    root.mainloop()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bind", default="0.0.0.0", help="address for Wi-Fi controllers")
    parser.add_argument("--port", default=8765, type=int)
    parser.add_argument("--web-port", type=int, help="enable browser play on this loopback port")
    parser.add_argument("--no-ble", action="store_true")
    parser.add_argument("--demo", action="store_true", help="play on the computer with three demo players")
    args = parser.parse_args()

    try:
        from tkinter import Tk, TclError
    except ImportError:
        parser.exit(1, "This program needs Python with Tkinter support.\n")

    try:
        game = Game(load_questions(QUESTIONS))
        root = Tk()
    except (OSError, ValueError, TclError) as error:
        parser.exit(1, f"{error}\n")

    stop = Event()
    updates = None
    server = None
    browser_server = None
    join_code = None
    ble_thread = None
    try:
        if args.demo:
            for name in ("Player 1", "Player 2", "Player 3"):
                game.check_in(name, "Demo")
            status = "Demo mode"
        else:
            server = wifi_server(game, args.bind, args.port)
            Thread(target=server.serve_forever, daemon=True).start()
            status = f"Wi-Fi listening on port {server.server_port}"
            if not args.no_ble:
                updates = SimpleQueue()
                ble_thread = Thread(target=run_bluetooth, args=(game, stop, updates.put), daemon=True)
                ble_thread.start()
        if args.web_port is not None:
            browser_server, join_code = web_server(game, args.web_port)
            Thread(target=browser_server.serve_forever, daemon=True).start()
            print(f"Browser play: http://127.0.0.1:{browser_server.server_port}/hot-potato/")
            print(f"Browser join code: {join_code}", flush=True)
        show_window(root, game, args.demo, status, updates, join_code)
    except OSError as error:
        parser.exit(1, f"Could not start a controller listener: {error}\n")
    finally:
        stop.set()
        if browser_server is not None:
            browser_server.shutdown()
            browser_server.server_close()
        if server is not None:
            server.shutdown()
            server.server_close()
        if ble_thread is not None:
            ble_thread.join(timeout=3)


if __name__ == "__main__":
    main()
