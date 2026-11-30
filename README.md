# CSCI 323 Hot Potato

The Python host shows the question, connected players, and who has the potato. It loads its prompts from [host/questions.json](host/questions.json) on startup. Nesso N1 controllers can join over Wi-Fi or Bluetooth LE (BLE) in the same round.

## Run the host

From the project root, use Python 3.9 or newer with Tkinter. You can check your Tkinter installation with `python3 -m tkinter`.

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r host/requirements.txt
python host/main.py
```

For Wi-Fi only, run `python3 host/main.py --no-ble`. To play with three simulated players on the computer, run `python3 host/main.py --demo`. Either command works with Tkinter and the Python standard library alone.

On macOS, allow Bluetooth access for the terminal or app running Python if prompted. BLE controllers join automatically when the host is scanning.

## Play on donkee.app

From the project root on the Mac that hosts the game, run:

```sh
sh deploy/play-online.sh
```

The launcher opens the VPS tunnel and starts the desktop host. Unlock the VPS SSH key if your terminal prompts for its passphrase. Use `sh deploy/play-online.sh --no-ble` for browser and Wi-Fi play, or `sh deploy/play-online.sh --demo` to add three simulated players.

1. Open [donkee.app](https://donkee.app/) on a phone, tablet, or computer. Enter the four-digit **Browser join code** from the desktop window. Use **Copy** next to the code to put it on the host’s clipboard.
2. Match the browser’s player name to the entry in the desktop window. The host can start the round when at least two browser or Nesso players are connected.
3. When your browser says **You have the potato!**, answer aloud and tap **Pass potato**. Keep the page in the foreground while playing. The host times out a controller after five seconds without a check-in.

### VPS connection

This uses **HTTP**, option B. nginx serves the browser page over HTTPS from the VPS and forwards only the browser check-in requests to its loopback port 18766. The Mac opens an outbound SSH tunnel that forwards these HTTP requests to its own loopback port 8766. No router port forwarding is needed. Closing the desktop host ends the tunnel. The join page remains available and shows an offline message when players try to join with the host closed.

For local browser testing, start `python host/main.py --web-port 8766` and visit [the local game page](http://127.0.0.1:8766/hot-potato/). On the VPS, the assets from `host/browser/` are served from `/var/www/hot-potato/`. The [HTTPS routes](deploy/nginx.hot-potato.conf) and [HTTP home page redirect](deploy/nginx.hot-potato-http.conf) are installed as `nginx.ssl.conf_hot-potato` and `nginx.conf_hot-potato` under `/home/Jesse/conf/web/donkee.app/`.

## Flash a Nesso N1

Open this folder in PlatformIO. The project uses `platformio.ini` at the root, `src/main.cpp` for firmware, and `include/` for configuration headers.

For Wi-Fi, copy `include/wifi_config.example.h` to `include/wifi_config.h` and set the network name, password, and computer's LAN IP address. Connect the computer and Nesso to the same network. The host listens on TCP port 8765 by default. If you start the host with a different `--port`, set `GAME_PORT` to the same value before uploading.

For BLE only, you can leave the Wi-Fi header absent. With the header configured, a freshly flashed board defaults to Wi-Fi unless a mode has already been saved. Tap KEY2 on the Nesso to restart it in the other mode. The board remembers its selection across restarts.

Connect each board by USB and upload through PlatformIO, or run:

```sh
pio run -t upload
```

Match the full ID shown on each Nesso screen to its entry under **Connected players** in the Python window. The top-right corner of the Nesso screen shows its battery percentage. The host discovers BLE controllers automatically. Each advertises as `HotPotato-<ID>`.

### If PlatformIO cannot find the upload port

1. Connect the Nesso directly to your computer with a USB-C data cable. On macOS, unlock the Mac and select **Allow** if it asks to connect the accessory.
2. With USB connected, press and hold the Nesso's side **Power** button to enter download mode. Release it and run `pio device list`. [Nesso N1 user manual](https://docs.arduino.cc/tutorials/nesso-n1/user-manual)
3. Use the new serial port from that list. On macOS it typically starts with `/dev/cu.usbmodem`. Replace the example port below with the one you see. [PlatformIO upload options](https://docs.platformio.org/en/stable/userguide/cmd_run.html)

```sh
pio run -e nesso_n1 -t upload --upload-port /dev/cu.usbmodem12301
```

If the list still shows only Bluetooth and debug ports, try another USB data cable or another port on the Mac, then repeat the download-mode step.

## Play

1. Connect at least two controllers and select **Start round**. The laptop displays a prompt, picks the first holder, and starts a hidden timer.
2. The holder's screen highlights their turn. The holder says a correct answer out loud, and the group judges it together. Press **KEY1** on a Nesso or **Pass potato** in the browser to pass to the next connected player in the round. In demo mode, the desktop also has a **Pass potato** button.
3. When the timer expires, the laptop names the loser and that player's controller displays **You lost**. Select **Next round** for another question.

Players who join mid-round can play in the following round. If the current holder disconnects, the round ends once the host detects the lost connection.

Select **Skip round** during play to start a new question with a fresh hidden timer and a randomly selected holder. The skipped round has no loser.
