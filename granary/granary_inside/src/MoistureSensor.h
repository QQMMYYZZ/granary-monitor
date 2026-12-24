#ifndef MOISTURE_SENSOR_H
#define MOISTURE_SENSOR_H

#include <Arduino.h>

class MoistureSensor {
  private:
    int _pin;

  public:
    MoistureSensor(int pin);
    void begin();
    int readRawValue();            // 读取原始 ADC 值 (0-4095)
    int readMoisturePercentage();  // 返回 0-100% 的百分比
};

#endif