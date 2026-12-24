#ifndef WATER_SENSOR_H
#define WATER_SENSOR_H

#include <Arduino.h>

class WaterSensor {
  private:
    int _pin;
    float _thresholdCm;

  public:
    WaterSensor(int pin, float thresholdCm);
    void begin();
    int readValue();
    float readDepthCm();
    bool isAlarm();
};

#endif