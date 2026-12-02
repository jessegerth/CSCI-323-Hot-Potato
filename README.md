# CSCI 323 Hot Potato

Play Hot Potato on [donkee.app](https://donkee.app/). The host and other players can use their phone browsers. The Python bridge adds optional Nesso N1 controllers over Wi-Fi or Bluetooth LE.

| Folder | Contents |
| --- | --- |
| [nesso/](nesso/) | Nesso N1 firmware and PlatformIO configuration |
| [website/](website/) | Next.js game, API, Nesso setup pages, and deployment files |
| [bridge/](bridge/) | Downloadable Python bridge with inline uv dependencies |

## Play on donkee.app

1. Select **Create room** and share the four-digit code. Players can enter their name and the code under **Join game**.
2. With at least two joined players, the host selects **Start round**. The host sees the player list and whose turn it is while the joined players take turns. Keep the page in the foreground while playing.
3. When you have the potato, say a correct answer aloud and tap **Pass potato** or press **KEY1** on a Nesso.

The timer is hidden. When it expires, the game names the player holding the potato. The host can select **Next round** or use **Skip round** during play to start a fresh question. Players who join mid-round can take a turn in the next round.

## Connect Nesso controllers

Install [uv](https://docs.astral.sh/uv/getting-started/installation/). On donkee.app, open **Connect Nesso controllers** and download `nesso_bridge.py`. Run the following from the download folder.

```sh
uv run nesso_bridge.py
```

Enter the four-digit game code in the bridge window and select **Connect**. Leave the bridge running while you play. Allow Python to use Bluetooth and the local network if prompted. Wi-Fi boards discover the bridge over UDP port 8765 and communicate over TCP port 8765. Put the board and computer on the same Wi-Fi network. If the network isolates devices, use BLE or a network that allows direct device-to-device connections.

uv installs Bleak automatically from the script metadata. The bridge needs Python 3.9 or newer with Tkinter. If the selected Python is missing Tkinter, run `uv run --python <path-to-python> nesso_bridge.py` with an interpreter that provides it.

From this repository, run `uv run bridge/nesso_bridge.py`. Add `--no-ble` after the script path for Wi-Fi only.

## Flash a Nesso N1

Open the [Nesso firmware installer](https://donkee.app/nesso-files) in Chrome or Edge on a computer. Connect the board with a USB-C data cable, hold its side **Power** button to enter bootloader mode, and select **Install firmware**. The Nesso starts in Bluetooth mode until Wi-Fi is configured.

### Set up Wi-Fi over USB

After installation, close the flashing dialog and let the board start normally. Leave it plugged in and open [Set up Nesso Wi-Fi](https://donkee.app/nesso-files/wifi). Enter the network name and password and select the board’s serial port. The browser sends the credentials over USB. The Nesso saves them after joining successfully and restarts in Wi-Fi mode. Keep the bridge computer on the same network. Tap **KEY2** to switch between Wi-Fi and Bluetooth.

If Wi-Fi works but automatic bridge discovery fails, enter the IPv4 address shown in the bridge window under **Connect directly to the bridge** on the Wi-Fi setup page. The board uses that address until you save a blank address to restore automatic discovery. **Check connection** reports whether the board reached the bridge. The two devices need a network route between them.

### Build and flash with PlatformIO

Open the `nesso/` folder in PlatformIO. For optional build-time defaults, copy `nesso/include/wifi_config.example.h` to `nesso/include/wifi_config.h`. Credentials saved over USB take precedence. Leave `GAME_HOST` blank for automatic discovery or set it to the bridge computer’s LAN address as a fallback. If you use a different `--port` in the bridge, set `GAME_PORT` to the same value before uploading.

For BLE only, leave the Wi-Fi header absent. When Wi-Fi is configured, a freshly flashed board defaults to Wi-Fi unless it has a saved mode. Tap **KEY2** to restart in the other mode.

Connect the board over USB and upload from the repository root.

```sh
pio run -d nesso -t upload
```

Match the full ID on the Nesso screen to the website’s **Players** list. In BLE mode, each board advertises as `HotPotato-<ID>`.

If PlatformIO cannot find the board, use a USB-C data cable. On macOS, unlock the Mac and allow the accessory if prompted. Hold the Nesso’s side **Power** button to enter download mode and run `pio device list`. Pass the resulting port to `pio run -d nesso -t upload --upload-port <device>`. [Nesso N1 user manual](https://docs.arduino.cc/tutorials/nesso-n1/user-manual)

## Run the Next.js website locally

The website requires Node.js 20.9 or newer. Start it from the `website/` directory:

```sh
cd website
npm ci
npm run dev
```

Open `http://localhost:3000`. The game API runs in the Next.js Node server and stores room state in `website/state` by default. Set `HOT_POTATO_STATE_DIR` to move that data outside the project directory.

App Router routes live in `website/app/`, and shared game logic lives in `website/lib/`. Tailwind CSS is configured through `website/app/globals.css`. Run `npm run lint` and `npm run build` from `website/` before pushing changes.

## Deploy with Coolify

In Coolify, add a GitHub App source and install it for `jessegerth/CSCI-323-Hot-Potato` only. Create an application through that source and select the `main` branch.

| Setting | Value |
| --- | --- |
| Build pack | Dockerfile |
| Base Directory | `/website` |
| Dockerfile Location | `/Dockerfile` |
| Ports Exposes | `3000` |
| Domain | `https://donkee.app` targeting internal port `3000` |
| Health check | Use the Dockerfile check by leaving Coolify's dashboard health check disabled |

Under **Persistent Storage**, add a **Volume Mount** named `hot-potato-state` with destination `/app/state`. The image sets `HOT_POTATO_STATE_DIR` to that directory. Next.js serves the game API and the Nesso downloads in the same container.

Point the `donkee.app` DNS record at the VPS and make ports 80 and 443 reachable by the Coolify proxy. If Cloudflare proxying interferes with automatic certificate issuance, use a DNS challenge or set the record to DNS only. Select **Deploy** for the first release, then verify HTTPS, create a game with two browser players, and open the [Nesso firmware installer](https://donkee.app/nesso-files).

Under **Advanced → Deployment**, confirm **Auto deploy** is set to **Deploy on push (webhooks)**. GitHub must be able to reach the Coolify App's webhook endpoint. After committing a change to `main`, run `git push origin main`. Check **Deployment Logs** in Coolify for the pushed commit and the build result.

## Deploy to a VPS with Hestia

The included deployment script expects the existing Debian/Ubuntu VPS setup for `donkee.app`, Hestia, and nginx, plus Node.js 20.9 or newer and npm. Build the public Nesso firmware from the repository root on a computer with PlatformIO; the build excludes local Wi-Fi credentials and copies the binary into Next.js's public assets.

```sh
sh website/deploy/build-nesso-firmware.sh
tar -czf hot-potato-site.tar.gz website bridge
scp hot-potato-site.tar.gz Jesse@donkee.app:~/
```

On the VPS, unpack the release and run the installer from the repository root. It builds and smoke-tests a versioned Next.js release before activating it, installs a systemd service on `127.0.0.1:3000`, configures the Hestia nginx include, and keeps game state under `/home/Jesse/tmp/hot-potato-state`.

```sh
mkdir -p ~/hot-potato
tar -xzf ~/hot-potato-site.tar.gz -C ~/hot-potato
cd ~/hot-potato
sudo sh website/deploy/install-website.sh
```

The app keeps the existing `/hot-potato/api`, bridge download, `/nesso-files`, and `/nesso-files/wifi` paths. Nginx proxies these routes to the Next.js server. Rooms expire after two hours without activity.
