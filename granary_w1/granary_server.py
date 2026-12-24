#!/usr/bin/env python3
# -*- coding: utf-8 -*-

import csv
import io
import json
import sqlite3
import threading
import time
from datetime import datetime, timedelta

import paho.mqtt.client as mqtt
from flask import Flask, Response, jsonify, request, send_from_directory

# ==================== 配置 ====================
MQTT_HOST = "127.0.0.1"
MQTT_PORT = 1883
MQTT_TOPIC = "grain/+/data"
DB_PATH = "/root/granary_data.db"
WEB_DIR = "/root/granary_web"
HTTP_PORT = 80

NODE_MAP = {
    "esp32_001": "indoor",
    "indoor_001": "indoor",
    "outdoor_001": "outdoor",
    "esp32_outdoor": "outdoor",
}

DEFAULT_THRESHOLDS = {
    "outTemp":  {"warnLow": -10.0, "warnHigh": 35.0, "alarmLow": -20.0, "alarmHigh": 40.0},
    "outHum":   {"warnLow": 20.0,  "warnHigh": 85.0, "alarmLow": 10.0,  "alarmHigh": 95.0},
    "water":    {"warnLow": None,  "warnHigh": 0.5,  "alarmLow": None,  "alarmHigh": 1.0},
    "airTemp":  {"warnLow": 10.0,  "warnHigh": 25.0, "alarmLow": 5.0,   "alarmHigh": 35.0},
    "airHum":   {"warnLow": 40.0,  "warnHigh": 65.0, "alarmLow": 30.0,  "alarmHigh": 70.0},
    "dust":     {"warnLow": None,  "warnHigh": 75.0, "alarmLow": None,  "alarmHigh": 150.0},
    "moisture": {"warnLow": None,  "warnHigh": 13.5, "alarmLow": None,  "alarmHigh": 16.0},
    "o2":       {"warnLow": 19.5,  "warnHigh": 23.5, "alarmLow": 18.0,  "alarmHigh": 25.0},
    "co2":      {"warnLow": None,  "warnHigh": 1000.0, "alarmLow": None, "alarmHigh": 1200.0},
    "gas":      {"warnLow": None,  "warnHigh": 1200.0, "alarmLow": None, "alarmHigh": 1500.0},
    "grainTempTop": {"warnLow": 0.0, "warnHigh": 25.0, "alarmLow": -5.0, "alarmHigh": 35.0},
    "grainTempBot": {"warnLow": 0.0, "warnHigh": 25.0, "alarmLow": -5.0, "alarmHigh": 35.0},
}

THR_FIELDS = ("warnLow", "warnHigh", "alarmLow", "alarmHigh")

FIELD_DEF = {
    "air_temp":          ("空气温度", "℃", "🌡"),
    "air_humidity":      ("空气湿度", "%", "💧"),
    "grain_temp_top":    ("上层粮温", "℃", "🌾"),
    "grain_temp_bottom": ("下层粮温", "℃", "🌾"),
    "grain_moisture":    ("粮食水分", "%", "🌾"),
    "o2":                ("氧气浓度", "%", "🫧"),
    "co2":               ("CO₂ 浓度", "ppm", "💨"),
    "gas":               ("MQ-135 气体", "ADC", "🧪"),
    "water_depth":       ("积水深度", "cm", "🌊"),
}

OFFLINE_SEC = 60
HISTORY_LIMIT = 60
TABLE_LIMIT = 20

STATE = {"mqtt_connected": False}
STATE_LOCK = threading.Lock()
mqtt_client = None

app = Flask(__name__, static_folder=None)


# ==================== 数据库 ====================
def get_conn():
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = get_conn()
    conn.execute("""
        CREATE TABLE IF NOT EXISTS sensor_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            device_id TEXT,
            node TEXT,
            air_temp REAL,
            air_humidity REAL,
            grain_temp_top REAL,
            grain_temp_bottom REAL,
            grain_moisture REAL,
            o2 REAL,
            co2 REAL,
            gas REAL,
            water_depth REAL,
            created_at TEXT
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_rec_time ON sensor_records(created_at)")

    cols = [r[1] for r in conn.execute("PRAGMA table_info(sensor_records)").fetchall()]
    for col in ("grain_temp_top", "grain_temp_bottom", "gas"):
        if col not in cols:
            conn.execute("ALTER TABLE sensor_records ADD COLUMN %s REAL" % col)

    conn.execute("""
        CREATE TABLE IF NOT EXISTS thresholds (
            key TEXT PRIMARY KEY,
            warn_low REAL,
            warn_high REAL,
            alarm_low REAL,
            alarm_high REAL,
            updated_at TEXT
        )
    """)
    conn.commit()
    conn.close()


# ==================== 阈值 ====================
def load_thresholds():
    result = {k: dict(v) for k, v in DEFAULT_THRESHOLDS.items()}
    try:
        conn = get_conn()
        rows = conn.execute("SELECT * FROM thresholds").fetchall()
        conn.close()
        for r in rows:
            if r["key"] in result:
                result[r["key"]] = {
                    "warnLow": r["warn_low"],
                    "warnHigh": r["warn_high"],
                    "alarmLow": r["alarm_low"],
                    "alarmHigh": r["alarm_high"],
                }
    except Exception as e:
        print("[阈值] 读取失败: %s" % e, flush=True)
    return result


def validate_thresholds(raw):
    errors = []
    out = {}
    for key, item in (raw or {}).items():
        if key not in DEFAULT_THRESHOLDS:
            continue
        if not isinstance(item, dict):
            errors.append("%s 格式错误" % key)
            continue
        vals = {}
        for f in THR_FIELDS:
            v = item.get(f)
            if v is None or v == "":
                vals[f] = None
            else:
                try:
                    vals[f] = float(v)
                except (TypeError, ValueError):
                    errors.append("%s.%s 不是有效数字" % (key, f))
                    vals[f] = None

        wl, wh = vals["warnLow"], vals["warnHigh"]
        al, ah = vals["alarmLow"], vals["alarmHigh"]

        if wl is not None and wh is not None and wl >= wh:
            errors.append("%s 预警下限必须小于预警上限" % key)
        if al is not None and ah is not None and al >= ah:
            errors.append("%s 报警下限必须小于报警上限" % key)
        if wl is not None and al is not None and wl <= al:
            errors.append("%s 预警下限必须大于报警下限" % key)
        if wh is not None and ah is not None and wh >= ah:
            errors.append("%s 预警上限必须小于报警上限" % key)

        out[key] = vals
    return out, errors


def save_thresholds(vals):
    conn = get_conn()
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    for key, v in vals.items():
        conn.execute(
            """INSERT INTO thresholds
               (key, warn_low, warn_high, alarm_low, alarm_high, updated_at)
               VALUES (?,?,?,?,?,?)
               ON CONFLICT(key) DO UPDATE SET
                 warn_low=excluded.warn_low,
                 warn_high=excluded.warn_high,
                 alarm_low=excluded.alarm_low,
                 alarm_high=excluded.alarm_high,
                 updated_at=excluded.updated_at""",
            (key, v["warnLow"], v["warnHigh"], v["alarmLow"], v["alarmHigh"], now),
        )
    conn.commit()
    conn.close()


def reset_thresholds():
    conn = get_conn()
    conn.execute("DELETE FROM thresholds")
    conn.commit()
    conn.close()


def save_record(rec):
    conn = get_conn()
    conn.execute(
        """INSERT INTO sensor_records
           (device_id, node, air_temp, air_humidity, grain_temp_top, grain_temp_bottom,
            grain_moisture, o2, co2, gas, water_depth, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
        (
            rec["device_id"], rec["node"],
            rec["air_temp"], rec["air_humidity"],
            rec["grain_temp_top"], rec["grain_temp_bottom"],
            rec["grain_moisture"], rec["o2"], rec["co2"], rec.get("gas"), rec["water_depth"],
            rec["created_at"],
        ),
    )
    conn.commit()
    conn.close()


# ==================== MQTT ====================
def on_connect(client, userdata, flags, rc, *args):
    if rc == 0:
        client.subscribe(MQTT_TOPIC)
        print("[MQTT] 已连接，订阅主题: " + MQTT_TOPIC, flush=True)
        with STATE_LOCK:
            STATE["mqtt_connected"] = True
    else:
        print("[MQTT] 连接失败，返回码: %s" % rc, flush=True)
        with STATE_LOCK:
            STATE["mqtt_connected"] = False


def on_disconnect(client, userdata, rc, *args):
    print("[MQTT] 连接断开 rc=%s，自动重连" % rc, flush=True)
    with STATE_LOCK:
        STATE["mqtt_connected"] = False


def to_float(v):
    if v is None or v == "":
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def on_message(client, userdata, msg):
    try:
        data = json.loads(msg.payload.decode("utf-8", errors="ignore"))
    except Exception as e:
        print("[MQTT] JSON 解析失败: %s | %s" % (e, msg.payload), flush=True)
        return

    device_id = str(data.get("device_id") or msg.topic.split("/")[1])

    node = data.get("node")
    if node not in ("indoor", "outdoor"):
        if "/outside/" in msg.topic:
            node = "outdoor"
        elif "/inside/" in msg.topic:
            node = "indoor"
        else:
            node = NODE_MAP.get(device_id, "indoor")

    rec = {
        "device_id": device_id,
        "node": node,
        "air_temp": to_float(data.get("air_temp", data.get("temp"))),
        "air_humidity": to_float(data.get("air_humidity", data.get("humi", data.get("humidity")))),
        "grain_temp_top": to_float(data.get("grain_temp_top", data.get("topTemp", data.get("grain_temp")))),
        "grain_temp_bottom": to_float(data.get("grain_temp_bottom", data.get("botTemp"))),
        "grain_moisture": to_float(data.get("grain_moisture", data.get("moisture"))),
        "o2": to_float(data.get("o2", data.get("o2Est"))),
        "co2": to_float(data.get("co2", data.get("gas"))),
        "gas": to_float(data.get("mq135", data.get("gas_raw", data.get("gas")))),
        "water_depth": to_float(data.get("water_depth", data.get("waterCm"))),
        "created_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    }

    try:
        save_record(rec)
    except Exception as e:
        print("[DB] 写入失败: %s" % e, flush=True)

    print("[数据] %s/%s 空气 %s℃ / %s%% CO2 %s" % (
        node, device_id, rec["air_temp"], rec["air_humidity"], rec["co2"]), flush=True)


def start_mqtt():
    global mqtt_client
    while True:
        try:
            try:
                client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION1,
                                     client_id="granary_web_server")
            except AttributeError:
                client = mqtt.Client(client_id="granary_web_server")

            client.on_connect = on_connect
            client.on_disconnect = on_disconnect
            client.on_message = on_message

            mqtt_client = client
            client.connect(MQTT_HOST, MQTT_PORT, 60)
            client.loop_forever()
        except Exception as e:
            print("[MQTT] 异常: %s，5 秒后重试" % e, flush=True)
            with STATE_LOCK:
                STATE["mqtt_connected"] = False
            time.sleep(5)


# ==================== 查询 ====================
def row_to_dict(row):
    d = dict(row)
    for k in FIELD_DEF:
        d[k] = to_float(d.get(k))
    return d


def node_snapshot(node):
    conn = get_conn()
    row = conn.execute(
        "SELECT * FROM sensor_records WHERE node=? ORDER BY id DESC LIMIT 1", (node,)
    ).fetchone()
    conn.close()

    if not row:
        return {"device_id": None, "online": False, "gap": "从未收到数据",
                "last_seen": None, "values": {k: None for k in FIELD_DEF}}

    d = row_to_dict(row)
    try:
        seen = datetime.strptime(d["created_at"], "%Y-%m-%d %H:%M:%S")
        gap = (datetime.now() - seen).total_seconds()
        online = gap <= OFFLINE_SEC
        gap_str = ("%d 秒前" % int(gap)) if gap < 3600 else ("%d 分钟前" % int(gap // 60))
    except Exception:
        online = False
        gap_str = "时间解析失败"

    return {
        "device_id": d["device_id"],
        "online": online,
        "gap": gap_str,
        "last_seen": d["created_at"],
        "values": {k: d.get(k) for k in FIELD_DEF},
    }


def node_history(node, limit=HISTORY_LIMIT):
    conn = get_conn()
    rows = conn.execute(
        "SELECT * FROM sensor_records WHERE node=? ORDER BY id DESC LIMIT ?",
        (node, limit),
    ).fetchall()
    conn.close()
    data = [row_to_dict(r) for r in rows]
    data.reverse()
    return data


def recent_table(limit=TABLE_LIMIT):
    conn = get_conn()
    rows = conn.execute(
        "SELECT * FROM sensor_records ORDER BY id DESC LIMIT ?", (limit,)
    ).fetchall()
    conn.close()
    return [row_to_dict(r) for r in rows]


# ==================== 页面 ====================
@app.route("/")
def index():
    return send_from_directory(WEB_DIR, "index.html")


@app.route("/styles.css")
def styles_css():
    return send_from_directory(WEB_DIR, "styles.css")


@app.route("/app.js")
def app_js():
    return send_from_directory(WEB_DIR, "app.js")


@app.route("/favicon.ico")
def favicon():
    return Response(status=204)


# ==================== API ====================
@app.route("/api/data")
def api_data():
    with STATE_LOCK:
        mqtt_ok = STATE["mqtt_connected"]

    return jsonify({
        "indoor": node_snapshot("indoor"),
        "outdoor": node_snapshot("outdoor"),
        "history": {
            "indoor": node_history("indoor"),
            "outdoor": node_history("outdoor"),
        },
        "rows": recent_table(),
        "fields": {k: {"name": v[0], "unit": v[1], "icon": v[2]} for k, v in FIELD_DEF.items()},
        "thresholds": load_thresholds(),
        "status": {"mqtt": mqtt_ok},
        "server_time": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    })


@app.route("/api/thresholds", methods=["GET"])
def api_thresholds_get():
    return jsonify({
        "ok": True,
        "thresholds": load_thresholds(),
        "defaults": DEFAULT_THRESHOLDS,
    })


@app.route("/api/thresholds", methods=["POST"])
def api_thresholds_post():
    body = request.get_json(force=True, silent=True) or {}
    vals, errors = validate_thresholds(body.get("thresholds"))

    if errors:
        return jsonify({"ok": False, "msg": "；".join(errors[:3]), "errors": errors})

    if not vals:
        return jsonify({"ok": False, "msg": "没有可保存的阈值项"})

    try:
        save_thresholds(vals)
    except Exception as e:
        return jsonify({"ok": False, "msg": "写入失败: %s" % e})

    return jsonify({"ok": True, "msg": "已保存 %d 项阈值" % len(vals),
                    "thresholds": load_thresholds()})


@app.route("/api/thresholds", methods=["DELETE"])
def api_thresholds_reset():
    reset_thresholds()
    return jsonify({"ok": True, "msg": "已恢复默认阈值",
                    "thresholds": load_thresholds(),
                    "defaults": DEFAULT_THRESHOLDS})


# ★ 关键：控制接口
@app.route("/api/control", methods=["POST"])
def api_control():
    data = request.get_json(force=True, silent=True) or {}
    device_id = data.get("device_id") or "esp32_001"
    action = data.get("action", "")

    action_map = {
        "fan_on": "FAN,ON",
        "fan_off": "FAN,OFF",
        "fan_auto": "FAN,AUTO",
        "alarm_on": "BUZZER,OFF",
        "alarm_off": "BUZZER,ON",
    }

    if action not in action_map:
        return jsonify({"ok": False, "msg": "不支持的指令: %s" % action})

    if mqtt_client is None or not mqtt_client.is_connected():
        return jsonify({"ok": False, "msg": "MQTT 未连接，指令未发送"})

    payload = action_map[action]

    # 统一控制 Topic
    if device_id in ("esp32_001", "indoor_001"):
        topic_cmd = "grain/inside/cmd"
    elif device_id in ("outdoor_001", "esp32_outdoor"):
        topic_cmd = "grain/outside/cmd"
    else:
        topic_cmd = "grain/inside/cmd"

    info = m