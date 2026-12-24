#ifndef GAS_SENSOR_H
#define GAS_SENSOR_H

#include <Arduino.h>

class GasSensor {
  private:
    int _pin;
    int _threshold;

  public:
    GasSensor(int pin, int threshold);
    void begin();
    int readRaw();
    bool isAlarm();
};

#endif 