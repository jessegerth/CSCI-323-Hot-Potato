#include <Arduino.h>
#include <Arduino_Nesso_N1.h>
#include <HTTPClient.h>
#include <NimBLEDevice.h>
#include <Preferences.h>
#include <WiFi.h>

#if __has_include("wifi_config.h")
#include "wifi_config.h"
#else
constexpr char WIFI_SSID[] = "MUSTANG";
constexpr char WIFI_PASSWORD[] = "";
constexpr char GAME_HOST[] = "10.1.28.1";
constexpr uint16_t GAME_PORT = 8765;
#endif

namespace {
constexpr char SERVICE[] = "50d6d001-50ea-4257-92ff-4bcac3d32350";
constexpr char IDENTITY[] = "50d6d002-50ea-4257-92ff-4bcac3d32350";
constexpr char STATUS[] = "50d6d003-50ea-4257-92ff-4bcac3d32350";
constexpr char BUTTON[] = "50d6d004-50ea-4257-92ff-4bcac3d32350";
constexpr bool WIFI_CONFIGURED = WIFI_SSID[0] && GAME_HOST[0];
constexpr unsigned long BATTERY_POLL_MS = 5000;
constexpr uint8_t BATTERY_STATE_OF_CHARGE = 0x2c;

struct Status {
    char code = '?';
    unsigned long turn = 0;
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
Status status;
unsigned long pendingPass = 0;
unsigned long lastStatus = 0;
unsigned long lastWifiPoll = 0;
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

void pollWifi(unsigned long now) {
    if (WiFi.status() != WL_CONNECTED || now - lastWifiPoll < 200) {
        return;
    }
    lastWifiPoll = now;
    char path[80];
    snprintf(path, sizeof(path), "/controller?id=%s&pass=%lu", identity, pendingPass);
    WiFiClient client;
    HTTPClient request;
    request.setConnectTimeout(450);
    request.setTimeout(600);
    if (request.begin(client, GAME_HOST, GAME_PORT, path)) {
        if (request.POST("") == HTTP_CODE_OK) {
            Status received;
            const String body = request.getString();
            if (decodeStatus(body.c_str(), received)) {
                applyStatus(received);
            }
        }
        request.end();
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
    if (WIFI_CONFIGURED) {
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
    useWifi = WIFI_CONFIGURED && preferences.getBool("wifi", true);
    if (useWifi) {
        WiFi.mode(WIFI_STA);
        WiFi.setAutoReconnect(true);
        WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    } else {
        startBluetooth();
    }
}

void loop() {
    const unsigned long now = millis();
    if (modeKey.pressed(digitalRead(KEY2), now) && WIFI_CONFIGURED) {
        preferences.putBool("wifi", !useWifi);
        ESP.restart();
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
