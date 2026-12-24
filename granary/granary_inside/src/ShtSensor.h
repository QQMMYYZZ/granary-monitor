#ifndef SHT_SENSOR_H
#define SHT_SENSOR_H

#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_SHT31.h>

class ShtSensor {
  private:
    Adafruit_SHT31 _sht3x;
    float _tempFanOn;
    float _tempAlarm;
    float _humiLimit;

  public:
    ShtSensor(float tempFanOn, float tempAlarm, float humiLimit);
    void setThresholds(float tempFanOn, float tempAlarm, float humiLimit) {
      _tempFanOn = tempFanOn;
      _tempAlarm = tempAlarm;
      _humiLimit = humiLimit;
    }
    bool begin(int sdaPin, int sclPin);
    bool readAndEvaluate(float &temperature, float &humidity, bool &shouldFanOn);
};

#endif
