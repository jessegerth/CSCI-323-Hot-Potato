"use strict";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const magic = encoder.encode("IMPROV");
const headerSize = 9;
const command = 3;
const error = 2;
const result = 4;
const getInfo = 3;
const wifiSettings = 1;
const getBridgeStatus = 0x80;
const setBridgeAddress = 0x81;
const form = document.querySelector("#wifi-form");
const ssidField = document.querySelector("#ssid");
const passwordField = document.querySelector("#password");
const submit = form.querySelector("button");
const status = document.querySelector("#wifi-status");
const bridgeForm = document.querySelector("#bridge-form");
const bridgeField = document.querySelector("#bridge-ip");
const bridgeStatus = document.querySelector("#bridge-status");
const checkBridgeButton = document.querySelector("#check-bridge");
const bridgeSubmit = bridgeForm.querySelector('button[type="submit"]');
const controls = [submit, ssidField, passwordField, bridgeSubmit, bridgeField, checkBridgeButton];

function checksum(bytes) {
  return bytes.reduce((sum, byte) => (sum + byte) & 0xff, 0);
}

function commandFrame(id, data = new Uint8Array()) {
  const length = headerSize + 2 + data.length;
  const frame = new Uint8Array(length + 2);
  frame.set(magic);
  frame.set([1, command, data.length + 2, id, data.length], 6);
  frame.set(data, headerSize + 2);
  frame[length] = checksum(frame.subarray(0, length));
  frame[length + 1] = 10;
  return frame;
}

async function* readFrames(reader) {
  const frame = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) return;
    for (const byte of value) {
      if (frame.length < magic.length && byte !== magic[frame.length]) {
        frame.length = 0;
        if (byte === magic[0]) frame.push(byte);
        continue;
      }
      frame.push(byte);
      if (frame.length === headerSize && (frame[6] !== 1 || frame[8] > 100)) {
        frame.length = 0;
      }
      if (frame.length >= headerSize && frame.length === headerSize + frame[8] + 1) {
        const received = frame.splice(0);
        if (checksum(received.slice(0, -1)) === byte) {
          yield { type: received[7], data: received.slice(headerSize, -1) };
        }
      }
    }
  }
}

async function readResult(frames, reader, id, timeout, timeoutMessage) {
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void reader.cancel().catch(() => {});
  }, timeout);
  try {
    while (true) {
      const { value, done } = await frames.next();
      if (done) throw new Error(timedOut ? timeoutMessage : "The Nesso’s USB connection closed.");
      if (value.type === error && value.data[0]) {
        switch (value.data[0]) {
          case 1: throw new Error("The Nesso could not accept these settings. Check them and try again.");
          case 2: throw new Error("Install the latest Hot Potato firmware to use this feature.");
          case 3: throw new Error("The Nesso could not join Wi-Fi. Check the network name and password, then retry.");
          default: throw new Error("The Nesso could not complete Wi-Fi setup. Check its firmware and try again.");
        }
      }
      if (value.type === result && value.data[0] === id &&
          value.data[1] === value.data.length - 2) return value.data.slice(2);
    }
  } finally {
    clearTimeout(timer);
  }
}

function readStrings(data) {
  const strings = [];
  let position = 0;
  while (position < data.length) {
    const length = data[position++];
    if (position + length > data.length) return [];
    strings.push(decoder.decode(Uint8Array.from(data.slice(position, position + length))));
    position += length;
  }
  return strings;
}

async function withNesso(port, task) {
  await port.open({ baudRate: 115200 });
  let reader;
  let writer;
  try {
    reader = port.readable.getReader();
    writer = port.writable.getWriter();
    const frames = readFrames(reader);
    await writer.write(commandFrame(getInfo));
    const wait = (id, timeout = 4000, message = "No reply from the Nesso. Check the USB connection.") =>
      readResult(frames, reader, id, timeout, message);
    const info = readStrings(await wait(getInfo, 4000,
      "No reply from Hot Potato firmware. Install the latest firmware and restart the Nesso normally."));
    if (info.length < 4 || info[0] !== "Hot Potato" || info[2] !== "Nesso N1") {
      throw new Error("Choose a Nesso N1 running the latest Hot Potato firmware.");
    }
    await task(writer, wait);
  } finally {
    if (reader) {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    writer?.releaseLock();
    await port.close().catch(() => {});
  }
}

async function usbTask(message, task) {
  controls.forEach(control => { control.disabled = true; });
  message.textContent = "Select the Nesso’s USB serial port.";
  try {
    const port = await navigator.serial.requestPort();
    message.textContent = "Checking the Nesso firmware…";
    await withNesso(port, task);
  } catch (failure) {
    message.textContent = failure.name === "NotFoundError" ? "No USB port selected."
      : failure.message || "Could not connect to the Nesso.";
  } finally {
    controls.forEach(control => { control.disabled = false; });
  }
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (submit.disabled) return;

  const ssid = encoder.encode(ssidField.value);
  const password = encoder.encode(passwordField.value);
  if (!ssid.length || ssid.length > 32 || ssid.includes(0) || password.length > 64 || password.includes(0)) {
    password.fill(0);
    status.textContent = "Enter a network name of up to 32 bytes and a password of up to 64 bytes.";
    return;
  }

  passwordField.value = "";
  await usbTask(status, async (writer, wait) => {
    status.textContent = "The Nesso is connecting to Wi-Fi…";
    const data = new Uint8Array(ssid.length + password.length + 2);
    data[0] = ssid.length;
    data.set(ssid, 1);
    data[ssid.length + 1] = password.length;
    data.set(password, ssid.length + 2);
    const frame = commandFrame(wifiSettings, data);
    data.fill(0);
    password.fill(0);
    try {
      await writer.write(frame);
    } finally {
      frame.fill(0);
    }
    await wait(wifiSettings, 24000,
      "No Wi-Fi confirmation from the Nesso. Check the USB connection and try again.");
    status.textContent = "Wi-Fi saved. The Nesso is restarting. Open the bridge and enter your game code.";
  });
  password.fill(0);
});

function parseIPv4(value) {
  const parts = value.split(".");
  if (parts.length !== 4 || parts.some(part => !/^[0-9]{1,3}$/.test(part) || Number(part) > 255)) {
    return null;
  }
  const bytes = Uint8Array.from(parts, Number);
  return bytes[0] > 0 && bytes[0] !== 127 && bytes[0] < 224 ? bytes : null;
}

bridgeForm.addEventListener("submit", event => {
  event.preventDefault();
  if (bridgeSubmit.disabled) return;
  const value = bridgeField.value.trim();
  const address = value ? parseIPv4(value) : new Uint8Array();
  if (address === null) {
    bridgeStatus.textContent = "Enter the bridge computer’s IPv4 address, such as 192.168.1.10.";
    return;
  }
  void usbTask(bridgeStatus, async (writer, wait) => {
    await writer.write(commandFrame(setBridgeAddress, address));
    await wait(setBridgeAddress);
    bridgeStatus.textContent = value ? `Bridge address saved. The Nesso will try ${address.join(".")}.`
      : "Automatic bridge discovery restored.";
  });
});

checkBridgeButton.addEventListener("click", () => {
  void usbTask(bridgeStatus, async (writer, wait) => {
    await writer.write(commandFrame(getBridgeStatus));
    const [nesso, bridge, counters] = readStrings(await wait(getBridgeStatus));
    if (!nesso || !bridge || !counters) throw new Error("The Nesso returned an incomplete connection status.");
    const http = Number(counters.split(",")[3]);
    if (nesso === "0.0.0.0") {
      bridgeStatus.textContent = "The Nesso is waiting for a Wi-Fi address.";
    } else if (bridge === "0.0.0.0") {
      bridgeStatus.textContent = `The Nesso is on Wi-Fi at ${nesso} and has yet to find the bridge.`;
    } else {
      bridgeStatus.textContent = http === 200
        ? `The Nesso at ${nesso} reached the bridge at ${bridge}.`
        : `The Nesso at ${nesso} is waiting for a reply from ${bridge}.`;
    }
  });
});

if (window.isSecureContext && "serial" in navigator) {
  [submit, bridgeSubmit, checkBridgeButton].forEach(button => { button.disabled = false; });
  status.textContent = "";
}
