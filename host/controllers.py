"""Controller I/O. The game handles both transports through check_in()."""

import asyncio
import logging
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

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
                while client.is_connected and not stop.is_set():
                    await asyncio.wait_for(
                        client.write_gatt_char(STATUS, status.encode("ascii"), response=True), 3
                    )
                    await asyncio.sleep(0.2)
                    token = 0
                    if status.startswith("H "):
                        value = await asyncio.wait_for(client.read_gatt_char(BUTTON), 3)
                        if PASS_TOKEN.fullmatch(value.decode("ascii")):
                            token = int(value)
                    status = game.check_in(identity, "BLE", token)
        except (BleakError, OSError, TimeoutError, UnicodeError) as error:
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
        report("BLE unavailable. Install host/requirements.txt.")
    except Exception as error:
        report(f"BLE unavailable: {error}")
