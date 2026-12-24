#include "TempSensor.h"

TempSensor::TempSensor(int pin) {
  _oneWire = new OneWire(pin);
  _sensors = new DallasTemperature(_oneWire);
}

void TempSensor::begin() {
  _sensors->begin();
}

void TempSensor::readTemperatures(float &temp1, float &temp2) {
  _sensors->requestTemperatures();
  
  int count = _sensors->getDeviceCount();
  
  if (count >= 1) {
    temp1 = _sensors->getTempCByIndex(0); // 探头1
  } else {
    temp1 = -999.0;
  }

  if (count >= 2) {
    temp2 = _sensors->getTempCByIndex(1); // 探头2
  } else {
    temp2 = -999.0;
  }
}