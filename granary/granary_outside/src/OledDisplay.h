#ifndef OLED_DISPLAY_H
#define OLED_DISPLAY_H

#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

class OledDisplay {
  private:
    Adafruit_SSD1306 _display;

  public:
    OledDisplay();
    bool begin(int sdaPin, int sclPin);
    // 传入4个参数
    void showData(float temp, float humi, int waterValue, bool isAlarm);
};

#endif