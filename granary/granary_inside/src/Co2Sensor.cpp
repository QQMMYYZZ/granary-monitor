#include "Co2Sensor.h"

Co2Sensor::Co2Sensor(int uartNum, int rxPin, int txPin) {
  _serial = new HardwareSerial(uartNum);
  _rxPin = rxPin;
  _txPin = txPin;
}

void Co2Sensor::begin() {
  // JW01 默认 9600 波特率
  _serial->begin(9600, SERIAL_8N1, _rxPin, _txPin);
}

int Co2Sensor::readValue() {
  uint8_t buffer[9];
  
  if (_serial->available() < 9) {
    return -1;
  }

  // 搜索帧头 0x42 0x4D (9字节协议)
  while (_serial->available() > 0) {
    if (_serial->read() == 0x42) {
      if (_serial->peek() == 0x4D) { 
        _serial->read(); 
        
        for (int i = 2; i < 9; i++) {
          if (_serial->available() > 0) {
            buffer[i] = _serial->read();
          } else {
            return -1;
          }
        }
        
        int co2 = (buffer[2] << 8) | buffer[3];
        return co2;
      }
    }
  }
  return -1;
}