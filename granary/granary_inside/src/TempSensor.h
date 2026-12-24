#ifndef TEMP_SENSOR_H
#define TEMP_SENSOR_H

#include <Arduino.h>
#include <OneWire.h>
#include <DallasTemperature.h>

class TempSensor {
  private:
    OneWire* _oneWire;
    DallasTemperature* _sensors;

  public:
    TempSensor(int pin);
    void begin();
    // 读取两个探头温度，通过引用传出
    void readTemperatures(float &temp1, float &temp2);
};

#endif