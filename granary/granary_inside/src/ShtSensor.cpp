#include "ShtSensor.h"

ShtSensor::ShtSensor(float tempFanOn, float tempAlarm, float humiLimit) {
  _tempFanOn = tempFanOn;
  _tempAlarm = tempAlarm;
  _humiLimit = humiLimit;
}

bool ShtSensor::begin(int sdaPin, int sclPin) {
  Wire.begin(sdaPin, sclPin);
  if (!_sht3x.begin(0x44)) return false;   // SHT30 常见地址 0x44
  return true;
}

bool ShtSensor::readAndEvaluate(float &temperature, float &humidity, bool &shouldFanOn) {
  float t = _sht3x.readTemperature();
  float h = _sht3x.readHumidity();

  if (isnan(t) || isnan(h)) {
    temperature = -999.0;
    humidity = -999.0;
    shouldFanOn = false;
    return false;
  }

  temperature = t;
  humidity = h;

  bool isAlarm = false;
  shouldFanOn = false;

  if (temperature > _tempFanOn || humidity > _humiLimit) {
    shouldFanOn = true;
  }
  if (temperature > _tempAlarm || humidity > _humiLimit) {
    isAlarm = true;
  }

  return isAlarm;
}