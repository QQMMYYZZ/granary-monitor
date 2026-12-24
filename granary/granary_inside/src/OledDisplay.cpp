#include "OledDisplay.h"

OledDisplay::OledDisplay() : _display(128, 64, &Wire, -1) {}

bool OledDisplay::begin(int sdaPin, int sclPin) {
  Wire.begin(sdaPin, sclPin);
  if (!_display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) return false;

  _display.clearDisplay();
  _display.setTextColor(SSD1306_WHITE);
  _display.setCursor(0, 0);
  _display.println("Grain Node Booting...");
  _display.display();
  return true;
}

void OledDisplay::showData(float temp, float humi,
                           float topTemp, float botTemp,
                           int moisture, int co2, int gas, float o2Est,
                           bool isAlarm, bool fanStatus) {
  static unsigned long lastSwitch = 0;
  static int page = 0;

  if (millis() - lastSwitch >= 2000) {
    lastSwitch = millis();
    page = (page + 1) % 3;
  }

  _display.clearDisplay();
  _display.setTextSize(1);

  // 第1页：SHT30 仓内温湿度
  if (page == 0) {
    _display.setCursor(0, 0);   _display.println("== SHT30 Inside ==");
    _display.setCursor(0, 16);  if (temp == -999.0) _display.println("Temp: Error"); else _display.printf("Temp: %.1f C", temp);
    _display.setCursor(0, 28);  if (humi == -999.0) _display.println("Humi: Error"); else _display.printf("Humi: %.1f %%", humi);
    _display.setCursor(0, 40);  _display.println(fanStatus ? "Fan: ON" : "Fan: OFF");
    _display.setCursor(0, 54);  _display.println(isAlarm ? "Status: ALARM !!" : "Status: Safe");
  }
  // 第2页：粮堆温度 + 水分
  else if (page == 1) {
    _display.setCursor(0, 0);   _display.println("== Grain Pile ==");
    _display.setCursor(0, 16);  if (topTemp == -999.0) _display.println("Top T: Error"); else _display.printf("Top T: %.1f C", topTemp);
    _display.setCursor(0, 28);  if (botTemp == -999.0) _display.println("Bot T: Error"); else _display.printf("Bot T: %.1f C", botTemp);
    _display.setCursor(0, 40);  _display.printf("Moist: %d %%", moisture);
    _display.setCursor(0, 54);  _display.println(isAlarm ? "Status: ALARM !!" : "Status: Safe");
  }
  // 第3页：CO2 + O2估值
  else {
    _display.setCursor(0, 0);   _display.println("== Air Quality ==");
    _display.setCursor(0, 18);  _display.printf("CO2: %d ppm", co2);
    _display.setCursor(0, 32);  _display.printf("O2 Est: %.1f %%", o2Est);
    _display.setCursor(0, 54);  _display.println(isAlarm ? "Status: ALARM !!" : "Status: Safe");
  }

  _display.display();
}