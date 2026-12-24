#ifndef ENV_SENSOR_H
#define ENV_SENSOR_H

#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_SHT4x.h>

class EnvSensor {
  private:
    Adafruit_SHT4x _sht4;
    float _humiThreshold;

  public:
    EnvSensor(float humiThreshold);
    bool begin(int sdaPin, int sclPin);
    void readData(float &temperature, float &humidity);
    bool isAlarm(float humidity);
};

#endif