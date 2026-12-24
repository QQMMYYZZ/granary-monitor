#include <Arduino.h>
#include <WiFi.h>
#include <PubSubClient.h>
#include <Preferences.h>
#include "ShtSensor.h"
#include "TempSensor.h"
#include "MoistureSensor.h"
#include "GasSensor.h"
#include "OledDisplay.h"

// ---------------- 引脚定义 ----------------
#define I2C_SDA 21
#define I2C_SCL 22

#define FAN_PIN_A 13
#define FAN_PIN_B 25

#define CO2_RX_PIN 16
#define CO2_TX_PIN 17

#define ONE_WIRE_PIN 4
#define MOISTURE_PIN 34

#define BUZZER_PIN 27
#define MQ135_PIN 35

// ---------------- WiFi / MQTT ----------------
const char* ssid = "Ronronner";
const char* password = "hxh26615";
const char* mqtt_server = "47.109.197.83";
const int mqtt_port = 1883;
const char* topic_data = "grain/inside/data";
const char* topic_cmd  = "grain/inside/cmd";

WiFiClient espClient;
PubSubClient client(espClient);

// ---------------- 阈值 ----------------
float TEMP_FAN_ON = 28.0;
float TEMP_ALARM = 35.0;
float HUMI_THRESHOLD = 70.0;
float GRAIN_TEMP_WARN = 25.0;
float GRAIN_TEMP_ALARM = 35.0;
int MOISTURE_WARN = 14;
int MOISTURE_ALARM = 16;
int CO2_ALARM = 1200;
int GAS_ALARM = 1500;

// ---------------- 实例化 ----------------
ShtSensor sht(25.0, 35.0, 70.0);
TempSensor tempSensors(ONE_WIRE_PIN);
MoistureSensor moistureSensor(MOISTURE_PIN);
GasSensor gasSensor(MQ135_PIN, GAS_ALARM);
OledDisplay oled;
HardwareSerial Co2Serial(2);

// ---------------- 风扇状态 ----------------
int fanOverride = 0;   // 0=自动, 1=强制开, -1=强制关
bool fanManual = false;
unsigned long fanManualEnd = 0;
const unsigned long MANUAL_HOLD_MS = 10UL * 60UL * 1000UL;

// ---------------- 全局变量 ----------------
float lastTemp = 0.0, lastHumi = 0.0;
float topTemp = 0.0, botTemp = 0.0;
int moisturePct = 0;
int lastCo2 = 400;
int lastGas = 0;

unsigned long previousMillis = 0;
const long interval = 2000;

// ---------------- JW01 CO2 ----------------
int readCO2() {
  uint8_t buffer[6];
  if (Co2Serial.available() >= 6) {
    if (Co2Serial.read() == 0x2C) {
      for (int i = 1; i < 6; i++) {
        if (Co2Serial.available() > 0) buffer[i] = Co2Serial.read();
        else return -1;
      }
      uint8_t sum = 0x2C + buffer[1] + buffer[2] + buffer[3] + buffer[4];
      if (sum == buffer[5]) {
        return (buffer[1] << 8) | buffer[2];
      }
    }
  }
  return -1;
}

// ---------------- 氧气估算 ----------------
float estimateO2Percent(int adcValue) {
  int limited = constrain(adcValue, 1000, 3000);
  return map(limited, 1000, 3000, 210, 180) / 10.0;
}

// ---------------- 风扇控制：L9110 ----------------
void fanSet(bool on) {
  if (on) {
    digitalWrite(FAN_PIN_A, LOW);
    digitalWrite(FAN_PIN_B, HIGH);
  } else {
    digitalWrite(FAN_PIN_A, HIGH);
    digitalWrite(FAN_PIN_B, HIGH);
  }

  Serial.printf("风机 %s -> A(13)=%s B(25)=%s\n",
                on ? "开" : "关",
                digitalRead(FAN_PIN_A) ? "HIGH" : "LOW",
                digitalRead(FAN_PIN_B) ? "HIGH" : "LOW");
}

// ---------------- 阈值保存/加载 ----------------
Preferences thrPrefs;

void applyThresholdsToSensors() {
  sht.setThresholds(TEMP_FAN_ON, TEMP_ALARM, HUMI_THRESHOLD);
}

void printThresholds() {
  Serial.printf("[阈值] 开风:%.1fC 报警:%.1fC 湿度:%.1f%% | 粮温预警:%.1f 报警:%.1f | 水分预警:%d 报警:%d | CO2:%d | 气体:%d\n",
                TEMP_FAN_ON, TEMP_ALARM, HUMI_THRESHOLD,
                GRAIN_TEMP_WARN, GRAIN_TEMP_ALARM,
                MOISTURE_WARN, MOISTURE_ALARM, CO2_ALARM, GAS_ALARM);
}

void saveThresholds() {
  thrPrefs.begin("thr", false);
  thrPrefs.putFloat("tFan", TEMP_FAN_ON);
  thrPrefs.putFloat("tA",   TEMP_ALARM);
  thrPrefs.putFloat("hA",   HUMI_THRESHOLD);
  thrPrefs.putFloat("gW",   GRAIN_TEMP_WARN);
  thrPrefs.putFloat("gA",   GRAIN_TEMP_ALARM);
  thrPrefs.putInt("mW",     MOISTURE_WARN);
  thrPrefs.putInt("mA",     MOISTURE_ALARM);
  thrPrefs.putInt("cA",     CO2_ALARM);
  thrPrefs.putInt("gasA",   GAS_ALARM);
  thrPrefs.end();
}

void loadThresholds() {
  thrPrefs.begin("thr", true);
  TEMP_FAN_ON      = thrPrefs.getFloat("tFan", TEMP_FAN_ON);
  TEMP_ALARM       = thrPrefs.getFloat("tA",   TEMP_ALARM);
  HUMI_THRESHOLD   = thrPrefs.getFloat("hA",   HUMI_THRESHOLD);
  GRAIN_TEMP_WARN  = thrPrefs.getFloat("gW",   GRAIN_TEMP_WARN);
  GRAIN_TEMP_ALARM = thrPrefs.getFloat("gA",   GRAIN_TEMP_ALARM);
  MOISTURE_WARN    = thrPrefs.getInt("mW",     MOISTURE_WARN);
  MOISTURE_ALARM   = thrPrefs.getInt("mA",     MOISTURE_ALARM);
  CO2_ALARM        = thrPrefs.getInt("cA",     CO2_ALARM);
  GAS_ALARM        = thrPrefs.getInt("gasA",   GAS_ALARM);
  thrPrefs.end();
  applyThresholdsToSensors();
  printThresholds();
}

void parseThrCommand(const String& cmd) {
  int i = 3, n = 0;
  while (i < (int)cmd.length()) {
    while (i < (int)cmd.length() && cmd[i] == ' ') i++;
    int eq = cmd.indexOf('=', i);
    if (eq < 0) break;
    int sp = cmd.indexOf(' ', eq);
    if (sp < 0) sp = (int)cmd.length();

    String k = cmd.substring(i, eq);
    k.trim();
    float v = cmd.substring(eq + 1, sp).toFloat();

    if      (k == "tFan") TEMP_FAN_ON      = v;
    else if (k == "tA")   TEMP_ALARM       = v;
    else if (k == "hA" || k == "hFan") HUMI_THRESHOLD = v;
    else if (k == "gW")   GRAIN_TEMP_WARN  = v;
    else if (k == "gA")   GRAIN_TEMP_ALARM = v;
    else if (k == "mW")   MOISTURE_WARN    = (int)v;
    else if (k == "mA")   MOISTURE_ALARM   = (int)v;
    else if (k == "cA")   CO2_ALARM        = (int)v;
    else if (k == "gasA") GAS_ALARM        = (int)v;
    else { i = sp + 1; continue; }

    n++;
    i = sp + 1;
  }
  applyThresholdsToSensors();
  saveThresholds();
  Serial.printf("[阈值] 已更新 %d 项并掉电保存\n", n);
  printThresholds();
}

void updateThresholds(float newTempAlarm, float newTempFanOn,
                      int newCo2Alarm, int newMoistureAlarm) {
  TEMP_ALARM = newTempAlarm;
  TEMP_FAN_ON = newTempFanOn;
  CO2_ALARM = newCo2Alarm;
  MOISTURE_ALARM = newMoistureAlarm;
  applyThresholdsToSensors();
  saveThresholds();
  printThresholds();
}

// ---------------- 串口命令 ----------------
void checkSerialCommand() {
  if (Serial.available()) {
    String cmd = Serial.readStringUntil('\n');
    cmd.trim();

    String upper = cmd;
    upper.toUpperCase();

    if (cmd.startsWith("SET,")) {
      float ta, tf; int ca, ma;
      if (sscanf(cmd.c_str(), "SET,%f,%f,%d,%d", &ta, &tf, &ca, &ma) == 4) {
        updateThresholds(ta, tf, ca, ma);
      } else {
        Serial.println("格式错误: SET,报警温度,风扇温度,CO2阈值,水分阈值");
      }
    }
    else if (upper == "FAN,ON" || cmd == "fan_on") {
      fanOverride = 1;
      fanManual = true;
      fanManualEnd = millis() + MANUAL_HOLD_MS;
      fanSet(true);
      Serial.println("风扇: 强制开启");
    }
    else if (upper == "FAN,OFF" || cmd == "fan_off") {
      fanOverride = -1;
      fanManual = true;
      fanManualEnd = millis() + MANUAL_HOLD_MS;
      fanSet(false);
      Serial.println("风扇: 强制关闭");
    }
    else if (upper == "FAN,AUTO" || cmd == "fan_auto") {
      fanOverride = 0;
      fanManual = false;
      Serial.println("风扇: 自动模式");
    }
  }
}

// ---------------- MQTT 回调 ----------------
void callback(char* topic, byte* payload, unsigned int length) {
  String cmd;
  for (unsigned int i = 0; i < length; i++) cmd += (char)payload[i];
  cmd.trim();

  Serial.printf("MQTT 收到命令: %s\n", cmd.c_str());

  String upper = cmd;
  upper.toUpperCase();

  if (upper == "FAN,ON" || cmd == "fan_on") {
    fanOverride = 1;
    fanManual = true;
    fanManualEnd = millis() + MANUAL_HOLD_MS;
    fanSet(true);
    Serial.println("（手动开风机，10 分钟后回自动）");
  }
  else if (upper == "FAN,OFF" || cmd == "fan_off") {
    fanOverride = -1;
    fanManual = true;
    fanManualEnd = millis() + MANUAL_HOLD_MS;
    fanSet(false);
    Serial.println("（手动关风机，10 分钟后回自动）");
  }
  else if (upper == "FAN,AUTO" || cmd == "fan_auto") {
    fanOverride = 0;
    fanManual = false;
    Serial.println("风机恢复自动");
  }
  else if (cmd.startsWith("thr")) {
    parseThrCommand(cmd);
  }
  else if (cmd.startsWith("SET,")) {
    float ta, tf; int ca, ma;
    if (sscanf(cmd.c_str(), "SET,%f,%f,%d,%d", &ta, &tf, &ca, &ma) == 4) {
      updateThresholds(ta, tf, ca, ma);
    }
  }
}

// ---------------- WiFi / MQTT ----------------
void setup_wifi() {
  WiFi.begin(ssid, password);
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.println("\nWiFi connected");
  Serial.println(WiFi.localIP());
}

void reconnect() {
  while (!client.connected()) {
    String clientId = "grain-inside-" + String(random(0xffff), HEX);
    if (client.connect(clientId.c_str())) {
      Serial.println("MQTT connected");
      client.subscribe(topic_cmd);
    } else {
      Serial.printf("MQTT failed rc=%d\n", client.state());
      delay(3000);
    }
  }
}

void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("\n--- 仓内+粮堆 整合节点启动 ---");

  loadThresholds();

  if (!oled.begin(I2C_SDA, I2C_SCL)) Serial.println("OLED 失败");
  if (!sht.begin(I2C_SDA, I2C_SCL)) Serial.println("SHT30 初始化失败");

  tempSensors.begin();
  moistureSensor.begin();
  gasSensor.begin();
  Co2Serial.begin(9600, SERIAL_8N1, CO2_RX_PIN, CO2_TX_PIN);

  pinMode(FAN_PIN_A, OUTPUT);
  pinMode(FAN_PIN_B, OUTPUT);
  fanSet(false);

  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, LOW);

  setup_wifi();
  client.setServer(mqtt_server, mqtt_port);
  client.setCallback(callback);
  client.setBufferSize(512);

  Serial.println("MQ-135 预热中，请等待 1~3 分钟...");
}

void loop() {
  checkSerialCommand();

  if (!client.connected()) reconnect();
  client.loop();

  unsigned long currentMillis = millis();
  if (currentMillis - previousMillis >= interval) {
    previousMillis = currentMillis;

    float t, h;
    bool fanStatus = false;
    sht.readAndEvaluate(t, h, fanStatus);
    if (t != -999.0) { lastTemp = t; lastHumi = h; }

    tempSensors.readTemperatures(topTemp, botTemp);

    moisturePct = moistureSensor.readMoisturePercentage();

    int co2Val = readCO2();
    if (co2Val != -1) lastCo2 = co2Val;

    lastGas = gasSensor.readRaw();
    bool gasAlarm = lastGas > GAS_ALARM;

    float o2Est = estimateO2Percent(lastGas);

    bool isAlarm = false;
    if (lastTemp > TEMP_ALARM || lastHumi > HUMI_THRESHOLD ||
        topTemp > GRAIN_TEMP_ALARM || botTemp > GRAIN_TEMP_ALARM ||
        moisturePct > MOISTURE_ALARM || lastCo2 > CO2_ALARM || gasAlarm) {
      isAlarm = true;
    }

    bool autoFan = false;
    if (isAlarm || lastTemp >= TEMP_FAN_ON || lastHumi > HUMI_THRESHOLD ||
        topTemp > GRAIN_TEMP_WARN || botTemp > GRAIN_TEMP_WARN ||
        moisturePct > MOISTURE_WARN || lastCo2 > CO2_ALARM || gasAlarm) {
      autoFan = true;
    }

    if (fanManual && millis() >= fanManualEnd) {
      fanManual = false;
      fanOverride = 0;
      Serial.println("风机手动模式到期，恢复自动");
    }

    if (fanManual) {
      if (fanOverride == 1) fanStatus = true;
      else if (fanOverride == -1) fanStatus = false;
      else fanStatus = autoFan;
    } else {
      fanStatus = autoFan;
    }

    fanSet(fanStatus);

    // 蜂鸣器只跟报警走，高电平触发
    digitalWrite(BUZZER_PIN, isAlarm ? HIGH : LOW);

    Serial.printf("仓内:%.1fC %.1f%% | 粮堆上:%.1fC 下:%.1fC | 水分:%d%% | CO2:%d | MQ135:%d | O2估:%.1f%% | %s\n",
                  lastTemp, lastHumi, topTemp, botTemp, moisturePct, lastCo2, lastGas, o2Est,
                  isAlarm ? "报警" : (fanStatus ? "通风" : "正常"));

    oled.showData(lastTemp, lastHumi, topTemp, botTemp,
                  moisturePct, lastCo2, lastGas, o2Est,
                  isAlarm, fanStatus);

    char payload[320];
    snprintf(payload, sizeof(payload),
             "{\"temp\":%.1f,\"humi\":%.1f,\"topTemp\":%.1f,\"botTemp\":%.1f,"
             "\"moisture\":%d,\"co2\":%d,\"gas\":%d,\"o2Est\":%.1f,"
             "\"alarm\":%d,\"fan\":%d}",
             lastTemp, lastHumi, topTemp, botTemp,
             moisturePct, lastCo2, lastGas, o2Est,
             isAlarm ? 1 : 0, fanStatus ? 1 : 0);

    if (client.publish(topic_data, payload)) {
      Serial.printf("MQTT 已发布: %s\n", payload);
    } else {
      Serial.println("MQTT 发布失败");
    }
  }
}