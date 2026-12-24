#include "EnvSensor.h"

EnvSensor::EnvSensor(float humiThreshold) {
  _humiThreshold = humiThreshold;
}

bool EnvSensor::begin(int sdaPin, int sclPin) {
  Wire.begin(sdaPin, sclPin);
  if (!_sht4.begin()) {
    return false;
  }
  _sht4.setPrecision(SHT4X_HIGH_PRECISION);
  return true;
}

void EnvSensor::readData(float &temperature, float &humidity) {
  sensors_event_t humi, temp;
  _sht4.getEvent(&humi, &temp);
  temperature = temp.temperature;
  humidity = humi.relative_humidity;
}

bool EnvSensor::isAlarm(float humidity) {
  return humidity > _humiThreshold;
}