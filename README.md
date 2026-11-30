# CSCI 323 Hot Potato

Play Hot Potato on [donkee.app](https://donkee.app/). The host and other players can use their phone browsers. The Python bridge adds optional Nesso N1 controllers over Wi-Fi or Bluetooth LE.

| Folder | Contents |
| --- | --- |
| [nesso/](nesso/) | Nesso N1 firmware and PlatformIO configuration |
| [website/](website/) | PHP game, browser interface, questions, and deployment files |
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

## Install on your own VPS

These steps use Debian or Ubuntu with nginx and PHP 8.1 or newer. Point a DNS record for your hostname at the VPS and allow inbound TCP ports 80 and 443. Use your actual hostname in place of `potato.example.com`.

### Prepare the release on your computer

From the repository root, build the firmware with PlatformIO. The build script excludes local Wi-Fi credentials.

```sh
sh website/deploy/build-nesso-firmware.sh
```

Replace `donkee.app` in `bridge/nesso_bridge.py` with your hostname so the downloadable bridge connects to your VPS by default. Update the HTTPS fallback link in `website/nesso-files.php` to use your hostname as well. Copy the `website/` and `bridge/` folders to the VPS, including the generated `website/nesso-files/hot-potato-nesso-n1.bin`.

```sh
tar -czf hot-potato-site.tar.gz website bridge
scp hot-potato-site.tar.gz your-user@potato.example.com:~/
```

### Install and configure the site on the VPS

Install nginx, PHP-FPM, and Certbot. Run the remaining commands from the directory where you unpack the release.

```sh
sudo apt update
sudo apt install nginx php-cli php-fpm certbot python3-certbot-nginx
mkdir -p ~/hot-potato
tar -xzf ~/hot-potato-site.tar.gz -C ~/hot-potato
cd ~/hot-potato
php -v
ls /run/php/php*-fpm.sock
```

Set `php_socket` to the PHP-FPM socket shown above and set `site` to your hostname. The standard Debian and Ubuntu PHP-FPM pool runs as `www-data`. If you use a custom pool, give its user ownership of the room directory.

```sh
site=potato.example.com
php_socket=/run/php/php8.2-fpm.sock
test -S "$php_socket"

sudo install -d -m 0755 /opt/hot-potato/current/nesso-files
sudo install -d -o www-data -g www-data -m 0700 /var/lib/hot-potato
sudo install -m 0644 website/*.php website/game.js website/game.css \
  website/website.css website/questions.json website/favicon.svg \
  bridge/nesso_bridge.py /opt/hot-potato/current/
sudo install -m 0644 website/nesso-files/installer.css \
  website/nesso-files/manifest.json website/nesso-files/wifi-setup.js \
  website/nesso-files/hot-potato-nesso-n1.bin /opt/hot-potato/current/nesso-files/

sed -e "s|/run/php/php8.5-fpm-donkee.app.sock|$php_socket|g" \
  -e 's|/home/Jesse/tmp/hot-potato-state|/var/lib/hot-potato|' \
  -e 's|include fastcgi_params;|include /etc/nginx/fastcgi_params;|' \
  website/deploy/nginx.hot-potato.conf |
  sudo tee /etc/nginx/snippets/hot-potato.conf >/dev/null

sudo tee /etc/nginx/sites-available/hot-potato >/dev/null <<EOF
server {
    listen 80;
    server_name ${site};
    include /etc/nginx/snippets/hot-potato.conf;
    location / { return 404; }
}
EOF
sudo ln -s /etc/nginx/sites-available/hot-potato /etc/nginx/sites-enabled/hot-potato
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx --redirect -d "$site"
```

The nginx include exposes the game routes and downloads, with room state stored separately under `/var/lib/hot-potato`. HTTPS enables the browser’s USB installer and Wi-Fi setup. Open `https://potato.example.com/`, create a room, and join from a second browser. Open `/nesso-files` to check the installer and bridge download. [nginx FastCGI reference](https://nginx.org/en/docs/http/ngx_http_fastcgi_module.html) · [Certbot setup](https://certbot.eff.org/instructions)

## Deploy to donkee.app

From the repository root on a computer with PlatformIO, run `sh website/deploy/build-nesso-firmware.sh` to generate the public firmware. It builds without the local Wi-Fi configuration. Include the generated `website/nesso-files/hot-potato-nesso-n1.bin` in the release copied to the VPS.

Run `sudo sh website/deploy/install-website.sh` from the repository root on the donkee.app VPS. The site requires PHP 8.1 or newer. The installer packages a release under `/opt/hot-potato`, validates the Hestia nginx configuration, and reloads nginx. The PHP-FPM pool writes room state outside the public routes. Rooms expire after two hours of inactivity.
