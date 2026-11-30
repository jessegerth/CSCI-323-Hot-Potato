#pragma once

#include <Arduino.h>

namespace improv {
constexpr uint8_t MAGIC[] = {'I', 'M', 'P', 'R', 'O', 'V'};
constexpr uint8_t VERSION = 1;
constexpr size_t HEADER_SIZE = sizeof(MAGIC) + 3;
constexpr size_t MAX_PAYLOAD = 100;

enum Type : uint8_t { STATE = 1, ERROR = 2, COMMAND = 3, RESULT = 4 };
enum Command : uint8_t {
    WIFI_SETTINGS = 1, GET_STATE = 2, GET_INFO = 3,
    GET_BRIDGE_STATUS = 0x80, SET_BRIDGE_ADDRESS = 0x81,
};
enum State : uint8_t { AUTHORIZED = 2, PROVISIONING = 3, PROVISIONED = 4 };
enum Error : uint8_t { NO_ERROR = 0, INVALID_RPC = 1, UNKNOWN_RPC = 2, UNABLE_TO_CONNECT = 3, UNKNOWN_ERROR = 255 };

inline uint8_t checksum(const uint8_t* data, size_t size) {
    uint8_t sum = 0;
    for (size_t index = 0; index < size; ++index) {
        sum += data[index];
    }
    return sum;
}

inline void send(Stream& serial, Type type, const uint8_t* payload, uint8_t length) {
    uint8_t frame[HEADER_SIZE + MAX_PAYLOAD + 2];
    memcpy(frame, MAGIC, sizeof(MAGIC));
    frame[6] = VERSION;
    frame[7] = type;
    frame[8] = length;
    memcpy(frame + HEADER_SIZE, payload, length);
    const size_t end = HEADER_SIZE + length;
    frame[end] = checksum(frame, end);
    frame[end + 1] = '\n';
    serial.write(frame, end + 2);
}

class Receiver {
public:
    bool read(Stream& serial, unsigned long now) {
        if (now - lastByte > 500) {
            clear();
        }
        for (size_t count = 0; count < sizeof(frame) && serial.available(); ++count) {
            const uint8_t byte = serial.read();
            lastByte = now;
            if (used < sizeof(MAGIC) && byte != MAGIC[used]) {
                used = byte == MAGIC[0] ? 1 : 0;
                continue;
            }
            frame[used++] = byte;
            if (used == HEADER_SIZE &&
                (frame[6] != VERSION || frame[8] > MAX_PAYLOAD)) {
                clear();
            }
            if (used >= HEADER_SIZE && used == HEADER_SIZE + frame[8] + 1) {
                if (checksum(frame, used - 1) == byte) {
                    return true;
                }
                clear();
            }
        }
        return false;
    }

    uint8_t type() const { return frame[7]; }
    size_t length() const { return frame[8]; }
    const uint8_t* payload() const { return frame + HEADER_SIZE; }

    void clear() {
        memset(frame, 0, used);
        used = 0;
    }

private:
    uint8_t frame[HEADER_SIZE + MAX_PAYLOAD + 1]{};
    size_t used = 0;
    unsigned long lastByte = 0;
};
}  // namespace improv
