#include "WaterSensor.h"

WaterSensor::WaterSensor(int pin, float thresholdCm) {
  _pin = pin;
  _thresholdCm = thresholdCm;
}

void WaterSensor::begin() {
  pinMode(_pin, INPUT);
  analogReadResolution(12);
}

int WaterSensor::readValue() {
  return analogRead(_pin);
}

// 实测标定：
// 0cm -> ADC 0
// 1cm -> ADC 1900
// 2cm -> ADC 2000
float WaterSensor::readDepthCm() {
  int adc = analogRead(_pin);
  float cm = 0.0;

  if (adc <= 1900) {
    // 0 ~ 1 cm
    cm = map(adc, 0, 1900, 0, 10) / 10.0;
  } else if (adc <= 2000) {
    // 1 ~ 2 cm
    cm = 1.0 + map(adc, 1900, 2000, 0, 10) / 10.0;
  } else {
    // 超过 2cm 暂按线性外推，2~5cm 对应 ADC 2000~2600
    cm = 2.0 + map(adc, 2000, 2600, 0, 30) / 10.0;
  }

  if (cm < 0) cm = 0;
  if (cm > 5.0) cm = 5.0;
  return cm;
}

bool WaterSensor::isAlarm() {
  return readDepthCm() > _thresholdCm;
}