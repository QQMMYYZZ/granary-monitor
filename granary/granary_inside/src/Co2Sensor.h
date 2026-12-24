#ifndef CO2_SENSOR_H
#define CO2_SENSOR_H

#include <Arduino.h>

class Co2Sensor {
  private:
    HardwareSerial* _serial;
    int _rxPin;
    int _txPin;

  public:
    // 接收 3 个参数：串口号(uartNum), rxPin, txPin
    Co2Sensor(int uartNum, int rxPin, int txPin);
    void begin();
    int readValue();
};

#endif