#include "OledDisplay.h"

OledDisplay::OledDisplay() : _display(128, 64, &Wire, -1) {}

bool OledDisplay::begin(int sdaPin, int sclPin) {
  Wire.begin(sdaPin, sclPin);
  if(!_display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    return false; 
  }
  _display.clearDisplay();
  _display.setTextSize(1);
  _display.setTextColor(SSD1306_WHITE);
  _display.setCursor(0, 0);
  _display.println("System Booting...");
  _display.display();
  return true;
}

void OledDisplay::showData(float temp, float humi, int waterValue, bool isAlarm) {
  _display.clearDisplay();
  
  _display.setTextSize(1); // 全部统一小号字体
  _display.setTextColor(SSD1306_WHITE);
  
  // 第一行：标题
  _display.setCursor(0, 0);
  _display.println("Barn Outside Node");
  
  // 第二行：温度
  _display.setCursor(0, 16);
  _display.printf("Temp: %.1f C", temp);
  
  // 第三行：湿度
  _display.setCursor(0, 28);
  _display.printf("Humi: %.1f %%", humi);
  
  // 第四行：水位
  _display.setCursor(0, 40);
  _display.printf("Water: %d", waterValue);
  
  // 第五行：状态
  _display.setCursor(0, 54);
  if (isAlarm) {
    _display.println("!! WATER ALARM !!");
  } else {
    _display.println("Status: Safe");
  }
  
  _display.display(); 
}