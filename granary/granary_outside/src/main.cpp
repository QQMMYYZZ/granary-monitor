#include <Arduino.h>
#include <WiFi.h>
#include <PubSubClient.h>
#include "WaterSensor.h"
#include "EnvSensor.h"
#include "OledDisplay.h"

// ---------------- 引脚定义 ----------------
#define I2C_SDA 21
#define I2C_SCL 22
#define WATER_PIN 34
#define BUZZER_PIN 4

// ---------------- WiFi / MQTT ----------------
const char* ssid = "Ronronner";
const char* password = "hxh26615";
const char* mqtt_server = "47.109.197.83";
const int mqtt_port = 1883;
const char* topic_data = "grain/outside/data";
const char* topic_cmd  = "grain/outside/cmd";

WiFiClient espClient;
PubSubClient client(espClient);

// ---------------- 阈值 ----------------
float WATER_THRESHOLD_CM = 1.0;
const float WATER_HYST_CM = 0.2;
float HUMI_THRESHOLD = 85.0;

// ---------------- 实例化 ----------------
WaterSensor waterSensor(WATER_PIN, WATER_THRESHOLD_CM);
EnvSensor envSensor(HUMI_THRESHOLD);
OledDisplay oled;

// ---------------- 全局变量 ----------------
float lastTemp = 0.0;
float lastHumi = 0.0;
float lastWaterCm = 0.0;
int lastWaterAdc = 0;

bool waterAlarmState = false;

unsigned long previousMillis = 0;
const long interval = 2000;

// ---------------- MQTT 回调 ----------------
void callback(char* topic, byte* payload, unsigned int length) {
  String cmd;
  for (unsigned int i = 0; i < length; i++) cmd += (char)payload[i];
  cmd.trim();
  Serial.printf("MQTT 收到命令: %s\n", cmd.c_str());

  if (cmd.startsWith("SET,")) {
    float waterCm, humi;
    if (sscanf(cmd.c_str(), "SET,%f,%f", &waterCm, &humi) == 2) {
      WATER_THRESHOLD_CM = waterCm;
      HUMI_THRESHOLD = humi;
      Serial.printf("阈值已更新: 水位=%.1fcm, 湿度=%.1f%%\n",
                    WATER_THRESHOLD_CM, HUMI_THRESHOLD);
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
    String clientId = "grain-outside-" + String(random(0xffff), HEX);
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
  Serial.println("\n--- 仓外节点启动 (SHT40 + 水位 + 蜂鸣器) ---");

  if (!oled.begin(I2C_SDA, I2C_SCL)) Serial.println("【错误】OLED 初始化失败");
  if (!envSensor.begin(I2C_SDA, I2C_SCL)) Serial.println("【错误】SHT40 初始化失败");

  waterSensor.begin();

  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, HIGH); // 低电平触发，初始关闭

  setup_wifi();
  client.setServer(mqtt_server, mqtt_port);
  client.setCallback(callback);
  client.setBufferSize(512);
}

void loop() {
  if (!client.connected()) reconnect();
  client.loop();

  unsigned long currentMillis = millis();
  if (currentMillis - previousMillis >= interval) {
    previousMillis = currentMillis;

    // 1. 水位
    lastWaterAdc = waterSensor.readValue();
    lastWaterCm = waterSensor.readDepthCm();

    if (!waterAlarmState && lastWaterCm > WATER_THRESHOLD_CM) {
      waterAlarmState = true;
    } else if (waterAlarmState && lastWaterCm < (WATER_THRESHOLD_CM - WATER_HYST_CM)) {
      waterAlarmState = false;
    }
    bool waterAlarm = waterAlarmState;

    // 2. 温湿度
    float temp = 0.0, humi = 0.0;
    envSensor.readData(temp, humi);
    bool humiAlarm = envSensor.isAlarm(humi);

    if (temp != -999.0) {
      lastTemp = temp;
      lastHumi = humi;
    }

    // 3. 综合报警
    bool isAlarm = waterAlarm || humiAlarm;

    // 4. 蜂鸣器
    if (isAlarm) digitalWrite(BUZZER_PIN, LOW);
    else digitalWrite(BUZZER_PIN, HIGH);

    // 5. 串口
    if (isAlarm) {
      Serial.printf("水位ADC:%d | 水深:%.1fcm | 温度:%.1fC | 湿度:%.1f%% | 报警！\n",
                    lastWaterAdc, lastWaterCm, lastTemp, lastHumi);
    } else {
      Serial.printf("水位ADC:%d | 水深:%.1fcm | 温度:%.1fC | 湿度:%.1f%% | 正常\n",
                    lastWaterAdc, lastWaterCm, lastTemp, lastHumi);
    }

    // 6. OLED
    oled.showData(lastTemp, lastHumi, (int)lastWaterCm, isAlarm);

    // 7. MQTT 发布
    char payload[200];
    snprintf(payload, sizeof(payload),
             "{\"waterAdc\":%d,\"waterCm\":%.1f,\"temp\":%.1f,\"humi\":%.1f,"
             "\"alarm\":%d}",
             lastWaterAdc, lastWaterCm, lastTemp, lastHumi,
             isAlarm ? 1 : 0);

    if (client.publish(topic_data, payload)) {
      Serial.printf("MQTT 已发布: %s\n", payload);
    } else {
      Serial.println("MQTT 发布失败");
    }
  }
}