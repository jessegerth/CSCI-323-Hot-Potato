#include <Arduino.h>
#include <Arduino_Nesso_N1.h>
#include <HTTPClient.h>
#include <NimBLEDevice.h>
#include <Preferences.h>
#include <WiFi.h>
#include <lwip/sockets.h>

#include "improv_serial.h"

#if __has_include("wifi_config.h")
#include "wifi_config.h"
#else
constexpr char WIFI_SSID[] = "";
constexpr char WIFI_PASSWORD[] = "";
constexpr char GAME_HOST[] = "";
constexpr uint16_t GAME_PORT = 8765;
#endif

namespace {
constexpr char SERVICE[] = "50d6d001-50ea-4257-92ff-4bcac3d32350";
constexpr char IDENTITY[] = "50d6d002-50ea-4257-92ff-4bcac3d32350";
constexpr char STATUS[] = "50d6d003-50ea-4257-92ff-4bcac3d32350";
constexpr char BUTTON[] = "50d6d004-50ea-4257-92ff-4bcac3d32350";
constexpr char WIFI_SETTINGS_KEY[] = "wifi-creds";
constexpr char BRIDGE_ADDRESS_KEY[] = "bridge-ip";
constexpr char FIRMWARE_VERSION[] = "1.1.1";
constexpr unsigned long PROVISION_TIMEOUT_MS = 18000;
constexpr char DISCOVERY_QUERY[] = "HOT_POTATO_DISCOVER_1";
constexpr char DISCOVERY_REPLY[] = "HOT_POTATO_BRIDGE_1";
constexpr unsigned long BATTERY_POLL_MS = 5000;
constexpr uint8_t BATTERY_STATE_OF_CHARGE = 0x2c;

struct Status {
    char code = '?';
    unsigned long turn = 0;
};

struct WifiSettings {
    char ssid[33]{};
    char password[65]{};
    uint8_t enabled = 1;
};

struct Key {
    unsigned long lastChange = 0;
    int raw = HIGH;
    int stable = HIGH;

    bool pressed(int value, unsigned long now) {
        if (raw != value) {
            raw = value;
            lastChange = now;
        }
        if (stable != raw && now - lastChange >= 25) {
            stable = raw;
            return stable == LOW;
        }
        return false;
    }
};

NessoDisplay display;
Preferences preferences;
Key passKey;
Key modeKey;
char identity[13];
bool useWifi = false;
bool hasSavedWifi = false;
WifiSettings savedWifi;
WifiSettings pendingWifi;
improv::Receiver usbSetup;
bool provisioning = false;
unsigned long provisioningStarted = 0;
unsigned long restartStarted = 0;
Status status;
unsigned long pendingPass = 0;
unsigned long lastStatus = 0;
unsigned long lastWifiPoll = 0;
unsigned long lastDiscovery = 0;
int discoverySocket = -1;
IPAddress bridgeAddress;
IPAddress manualBridgeAddress;
uint8_t bridgeFailures = 0;
unsigned long discoverySent = 0;
unsigned long discoveryReplies = 0;
int discoveryError = 0;
int bridgeHttpStatus = 0;
QueueHandle_t receivedStatus;
NimBLECharacteristic* buttonCharacteristic = nullptr;

bool decodeStatus(const char* text, Status& result) {
    return sscanf(text, "%c %lu", &result.code, &result.turn) == 2 &&
           strchr("HRWL", result.code) != nullptr;
}

class StatusCallbacks : public NimBLECharacteristicCallbacks {
    void onWrite(NimBLECharacteristic* characteristic, NimBLEConnInfo&) override {
        Status received;
        const auto value = characteristic->getValue();
        if (decodeStatus(value.c_str(), received)) {
            xQueueOverwrite(receivedStatus, &received);
        }
    }
};

class ServerCallbacks : public NimBLEServerCallbacks {
    void onDisconnect(NimBLEServer*, NimBLEConnInfo&, int) override {
        Status disconnected;
        xQueueOverwrite(receivedStatus, &disconnected);
        NimBLEDevice::getAdvertising()->start(0);
    }
};

StatusCallbacks statusCallbacks;
ServerCallbacks serverCallbacks;

void startBluetooth() {
    receivedStatus = xQueueCreate(1, sizeof(Status));
    char bluetoothName[sizeof("HotPotato-") + sizeof(identity) - 1];
    snprintf(bluetoothName, sizeof(bluetoothName), "HotPotato-%s", identity);
    NimBLEDevice::init(bluetoothName);
    auto* server = NimBLEDevice::createServer();
    server->setCallbacks(&serverCallbacks);
    auto* service = server->createService(SERVICE);
    service->createCharacteristic(IDENTITY, NIMBLE_PROPERTY::READ)->setValue(identity);
    auto* statusCharacteristic = service->createCharacteristic(STATUS, NIMBLE_PROPERTY::WRITE);
    statusCharacteristic->setCallbacks(&statusCallbacks);
    buttonCharacteristic = service->createCharacteristic(BUTTON, NIMBLE_PROPERTY::READ);
    buttonCharacteristic->setValue("0");
    server->start();

    NimBLEExtAdvertisement advertisement;
    advertisement.setLegacyAdvertising(true);
    advertisement.setScannable(true);
    advertisement.setConnectable(true);
    advertisement.setFlags(BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP);
    advertisement.setCompleteServices(NimBLEUUID(SERVICE));
    auto* advertising = NimBLEDevice::getAdvertising();
    advertising->setInstanceData(0, advertisement);

    NimBLEExtAdvertisement scanResponse;
    scanResponse.setLegacyAdvertising(true);
    scanResponse.setName(bluetoothName);
    advertising->setScanResponseData(0, scanResponse);
    advertising->start(0);
}

void applyStatus(Status received) {
    if (received.code != status.code || received.turn != status.turn) {
        pendingPass = 0;
        if (buttonCharacteristic) {
            buttonCharacteristic->setValue("0");
        }
    }
    status = received;
    lastStatus = millis();
}

bool hasWifi() {
    return hasSavedWifi || WIFI_SSID[0];
}

void startSavedWifi() {
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(hasSavedWifi ? savedWifi.ssid : WIFI_SSID,
               hasSavedWifi ? savedWifi.password : WIFI_PASSWORD);
}

void sendSetupState(improv::State state) {
    const uint8_t payload[] = {state};
    improv::send(Serial, improv::STATE, payload, sizeof(payload));
}

void sendSetupError(improv::Error error) {
    const uint8_t payload[] = {error};
    improv::send(Serial, improv::ERROR, payload, sizeof(payload));
}

void appendResultString(uint8_t* payload, size_t& length, const char* value) {
    const size_t size = strlen(value);
    payload[length++] = size;
    memcpy(payload + length, value, size);
    length += size;
}

void sendSetupResult(improv::Command command) {
    uint8_t payload[improv::MAX_PAYLOAD] = {command, 0};
    size_t length = 2;
    if (command == improv::GET_INFO) {
        const char* info[] = {"Hot Potato", FIRMWARE_VERSION, "Nesso N1", identity};
        for (const char* value : info) {
            appendResultString(payload, length, value);
        }
    } else if (command == improv::GET_BRIDGE_STATUS) {
        appendResultString(payload, length, WiFi.localIP().toString().c_str());
        const IPAddress target = manualBridgeAddress ? manualBridgeAddress : bridgeAddress;
        appendResultString(payload, length, target.toString().c_str());
        char counters[50];
        snprintf(counters, sizeof(counters), "%lu,%lu,%d,%d",
                 discoverySent, discoveryReplies, discoveryError, bridgeHttpStatus);
        appendResultString(payload, length, counters);
    }
    payload[1] = length - 2;
    improv::send(Serial, improv::RESULT, payload, length);
}

bool readWifiSettings(const uint8_t* data, size_t length, WifiSettings& settings) {
    if (length < 3) {
        return false;
    }
    const size_t ssidLength = data[0];
    if (ssidLength == 0 || ssidLength >= sizeof(settings.ssid) || ssidLength + 2 > length) {
        return false;
    }
    const size_t passwordLength = data[ssidLength + 1];
    const uint8_t* password = data + ssidLength + 2;
    if (passwordLength >= sizeof(settings.password) || ssidLength + passwordLength + 2 != length ||
        memchr(data + 1, 0, ssidLength) || memchr(password, 0, passwordLength)) {
        return false;
    }
    settings = WifiSettings{};
    memcpy(settings.ssid, data + 1, ssidLength);
    memcpy(settings.password, password, passwordLength);
    return true;
}

void closeDiscovery() {
    if (discoverySocket >= 0) {
        close(discoverySocket);
        discoverySocket = -1;
    }
}

void setBridgeAddress(const uint8_t* data, size_t length) {
    if ((length != 0 && length != 4) ||
        (length == 4 && (data[0] == 0 || data[0] == 127 || data[0] >= 224))) {
        sendSetupError(improv::INVALID_RPC);
        return;
    }
    const IPAddress address = length ? IPAddress(data) : IPAddress();
    if (preferences.putUInt(BRIDGE_ADDRESS_KEY, address) != sizeof(uint32_t)) {
        sendSetupError(improv::UNKNOWN_ERROR);
        return;
    }
    manualBridgeAddress = address;
    bridgeAddress = IPAddress();
    bridgeHttpStatus = 0;
    closeDiscovery();
    applyStatus(Status{});
    sendSetupResult(improv::SET_BRIDGE_ADDRESS);
}

void startWifiSetup() {
    applyStatus(Status{});
    closeDiscovery();
    bridgeAddress = IPAddress();
    WiFi.setAutoReconnect(false);
    WiFi.mode(WIFI_OFF);
    WiFi.mode(WIFI_STA);
    WiFi.begin(pendingWifi.ssid, pendingWifi.password);
    provisioningStarted = millis();
    provisioning = true;
    sendSetupState(improv::PROVISIONING);
}

void handleSetupCommand() {
    const uint8_t* data = usbSetup.payload();
    const size_t length = usbSetup.length();
    if (length < 2 || length != static_cast<size_t>(data[1]) + 2) {
        sendSetupError(improv::INVALID_RPC);
        return;
    }
    sendSetupError(improv::NO_ERROR);
    switch (data[0]) {
        case improv::GET_INFO:
            sendSetupResult(improv::GET_INFO);
            break;
        case improv::GET_BRIDGE_STATUS:
            sendSetupResult(improv::GET_BRIDGE_STATUS);
            break;
        case improv::SET_BRIDGE_ADDRESS:
            setBridgeAddress(data + 2, data[1]);
            break;
        case improv::GET_STATE:
            if (provisioning) {
                sendSetupState(improv::PROVISIONING);
            } else if (useWifi && WiFi.status() == WL_CONNECTED) {
                sendSetupState(improv::PROVISIONED);
                sendSetupResult(improv::WIFI_SETTINGS);
            } else {
                sendSetupState(improv::AUTHORIZED);
            }
            break;
        case improv::WIFI_SETTINGS:
            if (provisioning || restartStarted || !readWifiSettings(data + 2, data[1], pendingWifi)) {
                sendSetupError(improv::INVALID_RPC);
            } else {
                startWifiSetup();
            }
            break;
        default:
            sendSetupError(improv::UNKNOWN_RPC);
            break;
    }
}

void pollUsbSetup(unsigned long now) {
    if (usbSetup.read(Serial, now)) {
        if (usbSetup.type() == improv::COMMAND) {
            handleSetupCommand();
        }
        usbSetup.clear();
    }
    if (!provisioning) {
        return;
    }
    if (WiFi.status() == WL_CONNECTED) {
        if (preferences.putBytes(WIFI_SETTINGS_KEY, &pendingWifi, sizeof(pendingWifi)) == sizeof(pendingWifi)) {
            pendingWifi = WifiSettings{};
            provisioning = false;
            sendSetupState(improv::PROVISIONED);
            sendSetupResult(improv::WIFI_SETTINGS);
            restartStarted = millis();
            return;
        }
        sendSetupError(improv::UNKNOWN_ERROR);
    } else {
        // millis() can advance in startWifiSetup(), so use a fresh reading here.
        if (millis() - provisioningStarted < PROVISION_TIMEOUT_MS) {
            return;
        }
        sendSetupError(improv::UNABLE_TO_CONNECT);
    }
    pendingWifi = WifiSettings{};
    provisioning = false;
    WiFi.mode(WIFI_OFF);
    if (useWifi) {
        startSavedWifi();
    }
    sendSetupState(improv::AUTHORIZED);
}

bool openDiscovery() {
    discoverySocket = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    const int broadcast = 1;
    if (discoverySocket < 0 ||
        setsockopt(discoverySocket, SOL_SOCKET, SO_BROADCAST, &broadcast, sizeof(broadcast)) < 0) {
        discoveryError = errno;
        closeDiscovery();
        return false;
    }
    return true;
}

void sendDiscovery(IPAddress destination) {
    sockaddr_in target{};
    target.sin_family = AF_INET;
    target.sin_port = htons(GAME_PORT);
    target.sin_addr.s_addr = static_cast<uint32_t>(destination);
    const int sent = sendto(discoverySocket, DISCOVERY_QUERY, sizeof(DISCOVERY_QUERY) - 1, 0,
                            reinterpret_cast<sockaddr*>(&target), sizeof(target));
    if (sent < 0) {
        discoveryError = errno;
    } else {
        ++discoverySent;
    }
}

void discoverBridge(unsigned long now) {
    if (bridgeAddress) {
        return;
    }
    if (discoverySocket < 0) {
        if (!openDiscovery()) {
            return;
        }
        lastDiscovery = now - 2000;
    }
    sockaddr_in sender{};
    socklen_t senderSize = sizeof(sender);
    char reply[sizeof(DISCOVERY_REPLY)];
    const int size = recvfrom(discoverySocket, reply, sizeof(reply), MSG_DONTWAIT,
                              reinterpret_cast<sockaddr*>(&sender), &senderSize);
    if (size == sizeof(DISCOVERY_REPLY) - 1 && ntohs(sender.sin_port) == GAME_PORT &&
        memcmp(reply, DISCOVERY_REPLY, size) == 0) {
        ++discoveryReplies;
        bridgeAddress = IPAddress(sender.sin_addr.s_addr);
        bridgeFailures = 0;
        lastWifiPoll = now - 200;
        closeDiscovery();
        return;
    }
    if (now - lastDiscovery >= 2000) {
        lastDiscovery = now;
        const IPAddress local = WiFi.localIP();
        const IPAddress mask = WiFi.subnetMask();
        IPAddress broadcast;
        for (size_t octet = 0; octet < 4; ++octet) {
            broadcast[octet] = local[octet] | ~mask[octet];
        }
        const IPAddress limitedBroadcast(255, 255, 255, 255);
        sendDiscovery(broadcast);
        if (broadcast != limitedBroadcast) {
            sendDiscovery(limitedBroadcast);
        }
    }
}

void pollWifi(unsigned long now) {
    if (WiFi.status() != WL_CONNECTED) {
        closeDiscovery();
        bridgeAddress = IPAddress();
        return;
    }
    if (!manualBridgeAddress) {
        discoverBridge(now);
    }
    const IPAddress target = manualBridgeAddress ? manualBridgeAddress : bridgeAddress;
    if ((!target && !GAME_HOST[0]) || now - lastWifiPoll < 200) {
        return;
    }
    lastWifiPoll = now;
    char path[80];
    snprintf(path, sizeof(path), "/controller?id=%s&pass=%lu", identity, pendingPass);
    WiFiClient client;
    HTTPClient request;
    request.setConnectTimeout(450);
    request.setTimeout(600);
    const String host = target ? target.toString() : String(GAME_HOST);
    bool receivedStatus = false;
    bridgeHttpStatus = 0;
    if (request.begin(client, host, GAME_PORT, path)) {
        bridgeHttpStatus = request.POST("");
        if (bridgeHttpStatus == HTTP_CODE_OK) {
            Status received;
            const String body = request.getString();
            if (decodeStatus(body.c_str(), received)) {
                applyStatus(received);
                receivedStatus = true;
            }
        }
        request.end();
    }
    if (bridgeAddress) {
        if (receivedStatus) {
            bridgeFailures = 0;
        } else if (++bridgeFailures >= 3) {
            bridgeAddress = IPAddress();
        }
    }
}

int readBatteryPercent() {
    constexpr uint8_t address = NessoBattery::BQ27220_I2C_ADDR;
    Wire.beginTransmission(address);
    Wire.write(BATTERY_STATE_OF_CHARGE);
    if (Wire.endTransmission(false) != 0 || Wire.requestFrom(address, 2) != 2) {
        return -1;
    }
    const int low = Wire.read();
    const int high = Wire.read();
    return high == 0 && low >= 0 && low <= 100 ? low : -1;
}

void drawStatus(unsigned long now) {
    static unsigned long lastBatteryPoll = now;
    static int batteryPercent = readBatteryPercent();
    if (now - lastBatteryPoll >= BATTERY_POLL_MS) {
        batteryPercent = readBatteryPercent();
        lastBatteryPoll = now;
    }

    static char lastCode = '\0';
    static bool lastFlash = false;
    static int lastBatteryPercent = -1;
    const bool holding = status.code == 'H';
    const bool flash = status.code == 'L' && (now / 250) % 2 == 0;
    if (lastCode == status.code && lastFlash == flash && lastBatteryPercent == batteryPercent) {
        return;
    }
    lastCode = status.code;
    lastFlash = flash;
    lastBatteryPercent = batteryPercent;

    const uint16_t background = holding ? TFT_YELLOW : TFT_BLACK;
    const uint16_t foreground = holding ? TFT_BLACK : TFT_WHITE;
    display.fillScreen(background);
    display.setTextColor(foreground, background);
    display.setTextSize(1);
    display.setCursor(12, 14);
    display.printf("NESSO %s  |  %s", identity, useWifi ? "Wi-Fi" : "BLE");

    char batteryLabel[5] = "--%";
    if (batteryPercent >= 0) {
        snprintf(batteryLabel, sizeof(batteryLabel), "%d%%", batteryPercent);
    }
    display.drawRightString(batteryLabel, display.width() - 12, 14);

    display.setTextSize(3);
    display.setTextColor(flash ? TFT_RED : foreground, background);
    display.setCursor(12, 48);
    switch (status.code) {
        case 'H': display.print("YOUR TURN"); break;
        case 'W': display.print("WAIT"); break;
        case 'L': display.print("YOU LOST"); break;
        case 'R': display.print("READY"); break;
        default: display.print("CONNECTING"); break;
    }
    display.setTextSize(1);
    display.setTextColor(foreground, background);
    display.setCursor(12, 93);
    display.print(holding ? "Say an answer, then press KEY1." : "Waiting for the host");
    if (hasWifi()) {
        display.setCursor(12, 113);
        display.print("KEY2: Switch connection mode");
    }
}
}  // namespace

void setup() {
    Serial.begin(115200);
    snprintf(identity, sizeof(identity), "%012llx", ESP.getEfuseMac());
    display.begin();
    display.setRotation(1);
    pinMode(KEY1, INPUT_PULLUP);
    pinMode(KEY2, INPUT_PULLUP);
    passKey.raw = passKey.stable = digitalRead(KEY1);
    modeKey.raw = modeKey.stable = digitalRead(KEY2);
    preferences.begin("hot-potato", false);
    manualBridgeAddress = IPAddress(preferences.getUInt(BRIDGE_ADDRESS_KEY, 0));
    hasSavedWifi = preferences.getBytesLength(WIFI_SETTINGS_KEY) == sizeof(savedWifi) &&
                   preferences.getBytes(WIFI_SETTINGS_KEY, &savedWifi, sizeof(savedWifi)) == sizeof(savedWifi) &&
                   savedWifi.ssid[0] && savedWifi.ssid[32] == '\0' && savedWifi.password[64] == '\0';
    useWifi = hasSavedWifi ? savedWifi.enabled == 1 : hasWifi() && preferences.getBool("wifi", true);
    WiFi.persistent(false);
    if (useWifi) {
        startSavedWifi();
    } else {
        startBluetooth();
    }
}

void loop() {
    const unsigned long now = millis();
    pollUsbSetup(now);
    if (restartStarted && millis() - restartStarted >= 900) {
        ESP.restart();
    }
    if (provisioning || restartStarted) {
        drawStatus(millis());
        delay(5);
        return;
    }
    if (modeKey.pressed(digitalRead(KEY2), now) && hasWifi()) {
        if (hasSavedWifi) {
            WifiSettings updated = savedWifi;
            updated.enabled = !useWifi;
            if (preferences.putBytes(WIFI_SETTINGS_KEY, &updated, sizeof(updated)) == sizeof(updated)) {
                ESP.restart();
            }
        } else if (preferences.putBool("wifi", !useWifi)) {
            ESP.restart();
        }
    }
    if (passKey.pressed(digitalRead(KEY1), now) && status.code == 'H') {
        pendingPass = status.turn;
        if (buttonCharacteristic) {
            char value[16];
            snprintf(value, sizeof(value), "%lu", pendingPass);
            buttonCharacteristic->setValue(value);
        }
    }
    if (useWifi) {
        pollWifi(now);
    } else {
        Status received;
        if (xQueueReceive(receivedStatus, &received, 0) == pdTRUE) {
            applyStatus(received);
        }
    }
    if (status.code != '?' && millis() - lastStatus > 4000) {
        applyStatus(Status{});
    }
    drawStatus(millis());
    delay(5);
}
