# /// script
# requires-python = ">=3.9"
# dependencies = ["bleak>=0.22,<4"]
# ///
"""Connect Hot Potato Nesso controllers to a game on donkee.app."""

import argparse
import asyncio
import json
import logging
import re
import socket
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from queue import Empty, SimpleQueue
from threading import Event, Lock, Thread
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen

SERVICE = "50d6d001-50ea-4257-92ff-4bcac3d32350"
IDENTITY = "50d6d002-50ea-4257-92ff-4bcac3d32350"
STATUS = "50d6d003-50ea-4257-92ff-4bcac3d32350"
BUTTON = "50d6d004-50ea-4257-92ff-4bcac3d32350"
PLAYER_ID = re.compile(r"[0-9a-f]{12}")
PASS_TOKEN = re.compile(r"[0-9]{1,12}")


def wifi_server(game, address, port):
    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            super().setup()
            self.connection.settimeout(2)

        def do_POST(self):
            url = urlsplit(self.path)
            if url.path != "/controller":
                self.send_error(404)
                return
            query = parse_qs(url.query)
            player_id = query.get("id", [""])[0]
            token = query.get("pass", ["0"])[0]
            if not PLAYER_ID.fullmatch(player_id) or not PASS_TOKEN.fullmatch(token):
                self.send_error(400)
                return
            data = game.check_in(player_id, "Wi-Fi", int(token)).encode("ascii")
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *_args):
            pass

    return ThreadingHTTPServer((address, port), Handler)


async def bluetooth_players(game, stop, report):
    from bleak import BleakClient, BleakScanner
    from bleak.exc import BleakError

    tasks = {}

    async def follow(device):
        try:
            async with BleakClient(device, timeout=8) as client:
                identity = (await asyncio.wait_for(client.read_gatt_char(IDENTITY), 3)).decode("ascii")
                if not PLAYER_ID.fullmatch(identity):
                    return
                status = game.check_in(identity, "BLE")
                last_status = None
                last_write = 0
                while client.is_connected and not stop.is_set():
                    now = time.monotonic()
                    # The firmware also needs a heartbeat when its display state hasn't changed.
                    if status != last_status or now - last_write >= 1:
                        await asyncio.wait_for(
                            client.write_gatt_char(STATUS, status.encode("ascii"), response=True), 3
                        )
                        last_status, last_write = status, now
                    await asyncio.sleep(0.1)
                    token = 0
                    if status.startswith("H "):
                        value = await asyncio.wait_for(client.read_gatt_char(BUTTON), 3)
                        if PASS_TOKEN.fullmatch(value.decode("ascii")):
                            token = int(value)
                    status = game.check_in(identity, "BLE", token)
        except (BleakError, OSError, asyncio.TimeoutError, UnicodeError) as error:
            logging.debug("BLE controller %s: %s", device.address, error)
        finally:
            # Give a disconnected controller time to resume advertising.
            await asyncio.sleep(0.5)

    def detected(device, _advertisement):
        if device.address not in tasks:
            task = asyncio.create_task(follow(device))
            tasks[device.address] = task
            task.add_done_callback(lambda _: tasks.pop(device.address, None))

    try:
        async with BleakScanner(detected, service_uuids=[SERVICE]):
            report("BLE ready")
            while not stop.is_set():
                await asyncio.sleep(0.2)
    finally:
        for task in list(tasks.values()):
            task.cancel()
        await asyncio.gather(*list(tasks.values()), return_exceptions=True)


def run_bluetooth(game, stop, report):
    try:
        asyncio.run(bluetooth_players(game, stop, report))
    except ImportError:
        report("Bluetooth unavailable. Launch the bridge with uv run nesso_bridge.py.")
    except Exception as error:
        report(f"BLE unavailable: {error}")


API_URL = "https://donkee.app/hot-potato/api"
USER_AGENT = "HotPotatoNessoBridge/1.1"
DISCOVERY_QUERY = b"HOT_POTATO_DISCOVER_1"
DISCOVERY_REPLY = b"HOT_POTATO_BRIDGE_1"
STATUS_PATTERN = re.compile(r"[HRWL] [0-9]{1,10}")
MAX_DEVICES = 24


class RoomError(Exception):
    """The website rejected a game request."""

    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def post(url, **data):
    request = Request(
        url, json.dumps(data).encode(),
        {"Content-Type": "application/json", "User-Agent": USER_AGENT},
    )
    try:
        with urlopen(request, timeout=3) as response:
            return json.load(response)
    except HTTPError as error:
        try:
            message = json.load(error).get("error")
        except (ValueError, AttributeError):
            message = None
        raise RoomError(error.code, message or f"Game server returned HTTP {error.code}.") from error


class Bridge:
    def __init__(self, url, code, token):
        self.url = url
        self.code = code
        self.token = token
        self.devices = {}
        self.statuses = {}
        self.last_sync = 0
        self.lock = Lock()
        self.sync_needed = Event()

    def check_in(self, player_id, transport, pass_turn=0):
        now = time.monotonic()
        with self.lock:
            new_device = player_id not in self.devices
            if new_device and len(self.devices) >= MAX_DEVICES:
                return "R 0"
            _, _, saved_pass = self.devices.get(player_id, (0, None, 0))
            self.devices[player_id] = (now, transport, pass_turn or saved_pass)
            status = self.statuses.get(player_id, "R 0")
            if new_device or (pass_turn != saved_pass and status == f"H {pass_turn}"):
                self.sync_needed.set()
            if now - self.last_sync > 3:
                return "R 0"
            return status

    def sync(self):
        now = time.monotonic()
        with self.lock:
            # A pass arriving after this snapshot must wake the next sync.
            self.sync_needed.clear()
            self.devices = {
                player_id: entry for player_id, entry in self.devices.items() if now - entry[0] <= 2
            }
            devices = [
                {"id": player_id, "transport": transport, "turn": turn}
                for player_id, (_, transport, turn) in self.devices.items()
            ]
        result = post(self.url, action="bridge", code=self.code, token=self.token, devices=devices)
        statuses = {
            player_id: value for player_id, value in result["devices"].items()
            if PLAYER_ID.fullmatch(player_id) and STATUS_PATTERN.fullmatch(value)
        }
        with self.lock:
            self.statuses = statuses
            self.last_sync = time.monotonic()
            for sent in devices:
                player_id = sent["id"]
                current = self.devices.get(player_id)
                if current and current[2] == sent["turn"]:
                    self.devices[player_id] = (current[0], current[1], 0)
        return list(statuses), len(devices)


def listen_for_discovery(sock, stop):
    while not stop.is_set():
        try:
            data, sender = sock.recvfrom(128)
            if data == DISCOVERY_QUERY:
                sock.sendto(DISCOVERY_REPLY, sender)
        except socket.timeout:
            pass
        except OSError:
            if not stop.is_set():
                logging.debug("Wi-Fi discovery stopped", exc_info=True)
            return


def bridge_ipv4(url):
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as route:
            route.connect((urlsplit(url).hostname, 443))
            address = route.getsockname()[0]
            return "" if address.startswith("127.") else address
    except (OSError, TypeError):
        return ""


def run_bridge(url, code, port, use_ble, stop, report):
    server = discovery = None
    token = None
    threads = []
    try:
        token = post(url, action="connect", code=code)["token"]
        if stop.is_set():
            return
        bridge = Bridge(url, code, token)

        def launch(callback, *args):
            worker = Thread(target=callback, args=args, daemon=True)
            worker.start()
            threads.append(worker)

        try:
            server = wifi_server(bridge, "0.0.0.0", port)
            launch(server.serve_forever)
            address = bridge_ipv4(url)
            report("wifi", f"Wi-Fi bridge address {address} · port {port}" if address
                   else f"Wi-Fi listening on port {port}")
            discovery = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            discovery.settimeout(0.4)
            discovery.bind(("", port))
            launch(listen_for_discovery, discovery, stop)
        except OSError as error:
            report("wifi", f"Wi-Fi {'discovery' if server else 'listener'} unavailable: {error}")
            if not use_ble and server is None:
                report("status", f"Could not open the Wi-Fi listener: {error}")
                return

        if use_ble:
            report("ble", "Starting Bluetooth…")
            launch(run_bluetooth, bridge, stop, lambda message: report("ble", message))

        previous = None
        while not stop.is_set():
            try:
                ids, detected = bridge.sync()
                message = f"Connected to game {code} · {len(ids)} Nesso"
                if detected > len(ids):
                    message += " · Some controllers could not join (room full or already connected)."
                if message != previous:
                    report("status", message)
                    report("players", ids)
                    previous = message
                elif ids:
                    report("players", ids)
                bridge.sync_needed.wait(0.15 if detected else 1.1)
            except RoomError as error:
                if error.status in (400, 403, 404):
                    raise
                report("status", "Reconnecting to the game…")
                previous = None
                stop.wait(1)
            except (OSError, ValueError, KeyError, AttributeError):
                report("status", "Reconnecting to the game…")
                previous = None
                stop.wait(1)
    except RoomError as error:
        report("status", str(error))
    except (OSError, ValueError, KeyError):
        report("status", "Could not reach the game server. Check your connection and try again.")
    finally:
        requested_stop = stop.is_set()
        stop.set()
        if discovery is not None:
            discovery.close()
        if server is not None:
            server.shutdown()
            server.server_close()
        for worker in threads:
            worker.join(timeout=1)
        if token is not None and requested_stop:
            try:
                post(url, action="disconnect", code=code, token=token)
            except (RoomError, OSError, ValueError):
                logging.debug("Game server did not confirm bridge disconnect", exc_info=True)
        report("finished", None)


def show_bridge(root, args):
    from tkinter import END, Listbox, StringVar, ttk

    root.title("Hot Potato · Nesso Bridge")
    root.minsize(430, 350)
    frame = ttk.Frame(root, padding=20)
    frame.pack(fill="both", expand=True)
    frame.columnconfigure(0, weight=1)
    frame.rowconfigure(6, weight=1)
    ttk.Label(frame, text="Nesso Bridge", font=("TkDefaultFont", 16, "bold")).grid(sticky="w")
    ttk.Label(frame, text="Game code from donkee.app").grid(sticky="w", pady=(12, 3))
    form = ttk.Frame(frame)
    form.grid(sticky="ew")
    code = StringVar()
    entry = ttk.Entry(form, textvariable=code, width=8)
    entry.pack(side="left")
    button = ttk.Button(form, text="Connect")
    button.pack(side="left", padx=8)

    status = StringVar()
    wifi = StringVar()
    ble = StringVar(value="Bluetooth disabled" if args.no_ble else "")
    for value in (status, wifi, ble):
        ttk.Label(frame, textvariable=value, wraplength=390).grid(sticky="w", pady=(5, 0))
    controllers = Listbox(frame, height=5, takefocus=False)
    controllers.grid(sticky="nsew", pady=(12, 0))
    updates = SimpleQueue()
    connection = None
    last_ids = []
    closing = False

    def connect():
        nonlocal connection
        if connection is not None:
            connection.set()
            button.configure(state="disabled")
            status.set("Disconnecting…")
            return
        entered = code.get().strip()
        if not re.fullmatch(r"[0-9]{4}", entered):
            status.set("Enter the four-digit game code.")
            return
        connection = Event()
        status.set(f"Connecting to game {entered}…")
        entry.configure(state="disabled")
        button.configure(text="Disconnect")

        def report(kind, value):
            updates.put((kind, value))

        Thread(
            target=run_bridge,
            args=(args.url, entered, args.port, not args.no_ble, connection, report),
            daemon=True,
        ).start()

    def refresh():
        nonlocal connection, last_ids
        while True:
            try:
                kind, value = updates.get_nowait()
            except Empty:
                break
            if kind == "players":
                if value != last_ids:
                    last_ids = value
                    controllers.delete(0, END)
                    for player_id in value:
                        controllers.insert(END, "Nesso " + player_id.upper())
            elif kind == "finished":
                if closing:
                    root.destroy()
                    return
                connection = None
                if status.get() == "Disconnecting…":
                    status.set("Disconnected.")
                last_ids = []
                controllers.delete(0, END)
                wifi.set("")
                if not args.no_ble:
                    ble.set("")
                entry.configure(state="normal")
                button.configure(text="Connect", state="normal")
            else:
                {"status": status, "wifi": wifi, "ble": ble}[kind].set(value)
        root.after(100, refresh)

    def close():
        nonlocal closing
        if connection is None:
            root.destroy()
        else:
            closing = True
            connection.set()
            button.configure(state="disabled")
            status.set("Disconnecting…")

    button.configure(command=connect)
    entry.bind("<Return>", lambda _event: connect())
    entry.focus_set()
    root.protocol("WM_DELETE_WINDOW", close)
    refresh()
    root.mainloop()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--no-ble", action="store_true", help="use Wi-Fi only")
    parser.add_argument("--port", type=int, default=8765, help="local Wi-Fi controller port")
    parser.add_argument("--url", default=API_URL, help="game API URL")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("--port must be between 1 and 65535")
    try:
        from tkinter import Tk, TclError
    except ImportError:
        parser.exit(
            1,
            "This bridge needs Python with Tkinter support. Select one with "
            "uv run --python <path-to-python> nesso_bridge.py.\n",
        )
    try:
        root = Tk()
    except TclError as error:
        parser.exit(1, f"Could not open the bridge window: {error}\n")
    show_bridge(root, args)


if __name__ == "__main__":
    main()
