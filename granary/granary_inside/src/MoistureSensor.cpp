#include "MoistureSensor.h"

MoistureSensor::MoistureSensor(int pin) {
  _pin = pin;
}

void MoistureSensor::begin() {
  pinMode(_pin, INPUT);
  analogReadResolution(12);
}

int MoistureSensor::readRawValue() {
  return analogRead(_pin);
}

int MoistureSensor::readMoisturePercentage() {
  int rawValue = analogRead(_pin);

  // 调试打印：方便观察 ADC 原始值
  Serial.printf("Moisture Raw ADC: %d\n", rawValue);

  // 根据你的实测校准：
  // 干燥时 ADC ≈ 2680 -> 对应 0%
  // 湿润时 ADC ≈ 1210 -> 对应 100%
  const int AIR_VALUE = 2680;
  const int WATER_VALUE = 1210;

  // 注意：map 函数要求 fromLow < fromHigh，这里方向相反，
  // 所以先把数值用 constrain 限制在区间内，再手动映射
  int limited = constrain(rawValue, WATER_VALUE, AIR_VALUE);
  int percent = map(limited, AIR_VALUE, WATER_VALUE, 0, 100);

  // 限制在 0-100 之间
  if (percent < 0) percent = 0;
  if (percent > 100) percent = 100;

  return percent;
}