#include "GasSensor.h"

GasSensor::GasSensor(int pin, int threshold) {
  _pin = pin;
  _threshold = threshold;
}

void GasSensor::begin() {
  pinMode(_pin, INPUT);
  analogReadResolution(12);
}

int GasSensor::readRaw() {
  return analogRead(_pin);
}

bool GasSensor::isAlarm() {
  return readRaw() > _threshold;
}