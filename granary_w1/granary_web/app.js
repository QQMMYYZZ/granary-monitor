/* ==========================================================================
   禾仓智控 · 粮仓环境监测平台
   页面数据层：模拟源 / WebSocket 接入、报警联动、趋势图与视图切换
   ========================================================================== */
(() => {
  'use strict';

  /* ------------------------------------------------------------------------
     基础工具
  ------------------------------------------------------------------------ */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const pad2 = n => String(n).padStart(2, '0');
  const round = (v, d) => Number(Number(v).toFixed(d));
  const smoothstep = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const escHTML = s => String(s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const setText = (sel, text) => { const el = $(sel); if (el) el.textContent = String(text); };
  const nf0 = new Intl.NumberFormat('en-US');
  const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  const CHECK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

  /* ------------------------------------------------------------------------
     传感器元数据
     仓内节点：airTemp / airHum 检测仓内空气；moisture / o2 / co2 / grainTempTop / grainTempBot 检测粮堆内部
     按器材选型补充：SHT30、SHT40、DS18B20、电容式水分、MH-Z19、CJO2-30、电极式水位
  ------------------------------------------------------------------------ */
  const SENSORS = {
    outTemp: {
      label: '仓外温度', ruleName: '仓外温度', unit: '°C', decimals: 1, storage: 1,
      groupLabel: '仓外环境', model: 'SHT40 防水型',
      base: 7.8, lo: 7.1, hi: 8.5, mid: 7.8, step: 0.22,
      warnLow: -10, warnHigh: 35, alarmLow: -20, alarmHigh: 40,
      ruleShort: '-10 ~ 35 °C',
      ruleText: '仓外温度预警 <-10 或 >35°C；报警 <-20 或 >40°C（SHT40 防水型）'
    },
    outHum: {
      label: '仓外湿度', ruleName: '仓外湿度', unit: '%RH', decimals: 0, storage: 0,
      groupLabel: '仓外环境', model: 'SHT40 防水型',
      base: 52, lo: 48, hi: 56, mid: 52, step: 1.0,
      warnLow: 20, warnHigh: 85, alarmLow: 10, alarmHigh: 95,
      ruleShort: '20 ~ 85 %RH',
      ruleText: '仓外湿度预警 <20 或 >85%RH；报警 <10 或 >95%RH（SHT40 防水型）'
    },
    water: {
      label: '积水深度', ruleName: '积水深度', unit: 'cm', decimals: 1, storage: 1,
      groupLabel: '仓外环境', model: '电极式水位传感器',
      base: 0.0, lo: 0.0, hi: 0.3, mid: 0.03, step: 0.04,
      warnHigh: 0.5, alarmHigh: 1.0,
      ruleShort: '≤ 0.5 cm（≥ 1.0 报警）',
      ruleText: '电极式水位传感器：0.5 cm 一级预警；1.0 cm 二级报警（量程 0–3 cm）'
    },
    airTemp: {
      label: '空气温度', ruleName: '空气温度', unit: '°C', decimals: 1, storage: 1,
      groupLabel: '仓内空气', model: 'SHT30 温湿度传感器',
      base: 16.4, lo: 15.7, hi: 17.1, mid: 16.4, step: 0.16,
      warnLow: 10, warnHigh: 25, alarmLow: 5, alarmHigh: 35,
      ruleShort: '10 ~ 25 °C',
      ruleText: '仓内空气温度预警 <10 或 >25°C（≥25°C 自动开风机）；报警 <5 或 >35°C（SHT30）'
    },
    airHum: {
      label: '空气湿度', ruleName: '空气湿度', unit: '%RH', decimals: 0, storage: 0,
      groupLabel: '仓内空气', model: 'SHT30 温湿度传感器',
      base: 58, lo: 54, hi: 62, mid: 58, step: 1.0,
      warnLow: 40, warnHigh: 65, alarmLow: 30, alarmHigh: 70,
      ruleShort: '40 ~ 65 %RH',
      ruleText: '仓内空气湿度预警 <40 或 >65%RH；报警 <30 或 >70%RH（SHT30；>70%RH 固件同时开风机并鸣响）'
    },
    moisture: {
      label: '粮食水分', ruleName: '粮食水分', unit: '%', decimals: 1, storage: 2,
      groupLabel: '粮堆内部', model: '电容式插针水分传感器',
      base: 13.68, lo: 13.56, hi: 13.84, mid: 13.69, step: 0.045,
      warnHigh: 13.5, alarmHigh: 16.0,
      ruleShort: '≤ 13.5 %（≥ 16.0 报警）',
      ruleText: '粮食水分（电容式插针）>13.5% 预警并开风机；>16% 报警（蜂鸣器）'
    },
    o2: {
      label: 'O₂ 浓度', ruleName: 'O₂ 浓度', unit: '%', decimals: 1, storage: 1,
      groupLabel: '粮堆内部', model: 'MQ-135 气体传感器（模拟量换算）',
      base: 20.4, lo: 20.0, hi: 20.8, mid: 20.4, step: 0.08,
      warnLow: 19.5, warnHigh: 23.5, alarmLow: 18.0, alarmHigh: 25.0,
      ruleShort: '19.5 ~ 23.5 %',
      ruleText: 'O₂ 浓度由 MQ-135 模拟量换算：预警 <19.5 或 >23.5%；报警 <18.0 或 >25.0%'
    },
    co2: {
      label: 'CO₂ 浓度', ruleName: 'CO₂ 浓度', unit: 'ppm', decimals: 0, storage: 0,
      groupLabel: '粮堆内部', model: 'JW01-CO2 NDIR 红外传感器',
      base: 860, lo: 790, hi: 950, mid: 866, step: 26,
      warnHigh: 1000, alarmHigh: 1200,
      ruleShort: '≤ 1000 ppm（≥ 1200 报警）',
      ruleText: 'CO₂ 浓度（JW01-CO2）>1000 ppm 预警；>1200 ppm 报警并开风机'
    },
    grainTempTop: {
      label: '上层粮温', ruleName: '上层粮温', unit: '°C', decimals: 1, storage: 1,
      groupLabel: '粮堆内部', model: 'DS18B20 上层探头',
      base: 15.6, lo: 15.0, hi: 16.2, mid: 15.6, step: 0.14,
      warnLow: 0, warnHigh: 25, alarmLow: -5, alarmHigh: 35,
      ruleShort: '0 ~ 25 °C',
      ruleText: '粮堆上层温度（DS18B20）>25°C 预警并开风机；>35°C 报警（蜂鸣器）'
    },
    grainTempBot: {
      label: '下层粮温', ruleName: '下层粮温', unit: '°C', decimals: 1, storage: 1,
      groupLabel: '粮堆内部', model: 'DS18B20 下层探头',
      base: 13.9, lo: 13.3, hi: 14.5, mid: 13.9, step: 0.14,
      warnLow: 0, warnHigh: 25, alarmLow: -5, alarmHigh: 35,
      ruleShort: '0 ~ 25 °C',
      ruleText: '粮堆下层温度（DS18B20）>25°C 预警并开风机；>35°C 报警（蜂鸣器）'
    }
  };

  const RULE_GROUPS = [
    { title: '仓外环境检测节点', keys: ['outTemp', 'outHum', 'water'] },
    { title: '仓内环境检测节点 · 仓内空气', keys: ['airTemp', 'airHum'] },
    { title: '仓内环境检测节点 · 粮堆内部', keys: ['moisture', 'o2', 'co2', 'grainTempTop', 'grainTempBot'] }
  ];
  const SENSOR_ORDER = RULE_GROUPS.flatMap(g => g.keys);
  const INDOOR_KEYS = ['airTemp', 'airHum', 'moisture', 'o2', 'co2', 'grainTempTop', 'grainTempBot'];
  const OUTDOOR_KEYS = ['outTemp', 'outHum', 'water'];

  const PATH_NAMES = {
    outTemp: '温湿度采集（SHT40 防水型）',
    outHum: '温湿度采集（SHT40 防水型）',
    water: '积水深度检测（电极式水位传感器）',
    airTemp: '温湿度采集（SHT30）',
    airHum: '温湿度采集（SHT30）',
    moisture: '粮食水分含量采集（电容式插针）',
    o2: 'O₂ 浓度采集（MQ-135 模拟量换算）',
    co2: 'CO₂ 浓度采集（JW01-CO2 红外串口）',
    grainTempTop: '粮堆上层温度采集（DS18B20 防水探头）',
    grainTempBot: '粮堆下层温度采集（DS18B20 防水探头）'
  };

  const ADVICE = {
    outTemp: '仓外温度超出参考范围，请检查 SHT40 防水探头的安装位置、线缆连接与供电状态。',
    outHum: '仓外湿度读数超出参考范围，请检查 SHT40 探头表面是否结露、被遮挡或进水。',
    water: '仓外出现积水，存在倒灌与受潮风险。电极式水位传感器已触发分级阈值，请立即检查排水沟、仓门挡水设施并启动排水。',
    airTemp: '仓内空气温度偏离 10~25°C 预警区间。超过 25°C 节点已自动启动双路风机；超过 35°C 会同时鸣响蜂鸣器，请检查通风路径是否畅通。',
    airHum: '仓内空气湿度偏离 40~65%RH 适宜区间。超过 70%RH 节点会开风机并报警，请复查门窗密闭、墙体防潮与通风换气。',
    moisture: '粮堆水分高于 13.5% 预警线（>16% 报警），易引起局部结露与霉变。节点已联动开风机，建议复核粮堆表层水分并检查仓房防潮。',
    o2: 'MQ-135 换算的 O₂ 浓度偏离 19.5~23.5%，提示仓内通风不足或粮食呼吸旺盛。建议结合粮温排查发热点，并评估通风需求。',
    co2: '粮堆内部 CO₂ 浓度高于 1200 ppm（报警线），提示粮食呼吸增强或存在微生物活动。节点已联动开风机，建议结合粮温排查发热点。',
    grainTempTop: '粮堆上层温度超出 0~25°C 适宜区间，上层受外温影响大，建议优先检查仓顶隔热与表层结露。',
    grainTempBot: '粮堆下层温度超出 0~25°C 适宜区间，下层发热多由内部微生物活动引起，建议加密测温并排查发热点。'
  };

  const CHART_META = {
    moisture: { color: '#C7871F', minSpan: 0.35, threshold: 13.5, thresholdLabel: '预警线 13.5%' },
    co2: { color: '#2E7D64', minSpan: 120, threshold: 1200, thresholdLabel: '报警线 1200 ppm' },
    grainTempTop: { color: '#C4663A', minSpan: 1.8, threshold: 25, thresholdLabel: '预警线 25°C' },
    grainTempBot: { color: '#8A6A3F', minSpan: 1.8, threshold: 25, thresholdLabel: '预警线 25°C' },
    airHum: { color: '#3D79A6', minSpan: 6, threshold: 65, thresholdLabel: '预警线 65%RH' }
  };

  const VIEW_META = {
    overview: { title: '实时总览', sub: '1号平房仓 · 仓内仓外环境一体化监测' },
    alarms: { title: '报警中心', sub: '预警处置、阈值规则与执行机构控制 · 报警模块实时联动' },
    history: { title: '历史记录', sub: '一周监测数值回溯 · 按小时聚合，日均值一目了然' }
  };

  const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  /* ------------------------------------------------------------------------
     状态
  ------------------------------------------------------------------------ */
  const state = {
    view: 'overview',
    source: 'cloud',
    running: true,
    values: {},
    history: {},
    alarmSince: {},
    ackMap: {},
    events: [],
    eventSeq: 0,
    packets: [],
    frameTimes: [],
    seq: 28426,
    totalFrames: 28426,
    latency: 38,
    lastFrameAt: Date.now(),
    _streamUiKey: null
  };

  const chart = { metric: 'moisture', range: 24, hoverIndex: null, data: [], geom: null };

  /* ------------------------------------------------------------------------
     时间与数值格式化
  ------------------------------------------------------------------------ */
  const MISSING = new Set();
  window.GrainMissing = MISSING;
  const fmtValue = (key, v) => {
    if (MISSING.has(key)) return '—';
    return Number(v).toFixed(SENSORS[key].decimals);
  };

  function fmtUnit(key, v) {
    if (v == null || !Number.isFinite(Number(v))) return '—';
    const c = SENSORS[key];
    return (c.unit === '%' || c.unit === '%RH' || c.unit === '°C') ? `${fmtValue(key, v)}${c.unit}` : `${fmtValue(key, v)} ${c.unit}`;
  }

  function fmtCompact(key, v) {
    return `${fmtValue(key, v)}${SENSORS[key].unit}`;
  }

  function fmtClock(ts) {
    const d = new Date(ts);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }
  function fmtTimeSec(ts) {
    const d = new Date(ts);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }
  function isToday(ts) {
    const d = new Date(ts), n = new Date();
    return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  }
  function fmtEventTime(ts) {
    if (isToday(ts)) return fmtClock(ts);
    const d = new Date(ts);
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${fmtClock(ts)}`;
  }
  function fmtTipTime(ts) {
    if (isToday(ts)) return `今天 ${fmtTimeSec(ts)}`;
    const d = new Date(ts);
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${fmtTimeSec(ts)}`;
  }
  function fmtTimeMs(ts) {
    const d = new Date(ts);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`;
  }

  function updateClock() {
    const d = new Date();
    setText('#clockTime', `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`);
    setText('#clockDate', `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${WEEK[d.getDay()]}`);
  }

  function hexA(hex, alpha) {
    const h = hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }

  /* ------------------------------------------------------------------------
     状态判定
  ------------------------------------------------------------------------ */
  function statusInfo(key, value) {
    if (MISSING.has(key)) return { level: 'ok', dir: 'ok', missing: true };
    const c = SENSORS[key];
    if (c.alarmHigh != null && value >= c.alarmHigh) return { level: 'alarm', dir: 'high' };
    if (c.alarmLow != null && value <= c.alarmLow) return { level: 'alarm', dir: 'low' };
    if (c.warnHigh != null && value > c.warnHigh) return { level: 'warn', dir: 'high' };
    if (c.warnLow != null && value < c.warnLow) return { level: 'warn', dir: 'low' };
    return { level: 'ok', dir: 'ok' };
  }

  function statusWord(key, info) {
    if (info.level === 'ok') return (key === 'airTemp' || key === 'airHum') ? '适宜' : '正常';
    if (key === 'water') return info.level === 'alarm' ? '报警' : '预警';
    if (info.level === 'alarm') return '报警';
    return info.dir === 'high' ? '偏高' : '偏低';
  }

  function directionWord(key, dir) {
    if (dir === 'high') return key === 'water' ? '超限' : '偏高';
    return '偏低';
  }

  function thresholdValue(cfg, dir, level) {
    if (dir === 'high') return level === 'alarm' ? cfg.alarmHigh : cfg.warnHigh;
    return level === 'alarm' ? cfg.alarmLow : cfg.warnLow;
  }

  function isOutdoorKey(key) {
    return key === 'outTemp' || key === 'outHum' || key === 'water';
  }

  function summarize(keys) {
    let alarm = 0, warn = 0;
    keys.forEach(key => {
      const lv = statusInfo(key, state.values[key]).level;
      if (lv === 'alarm') alarm += 1;
      else if (lv === 'warn') warn += 1;
    });
    return { alarm, warn, total: alarm + warn, level: alarm ? 'alarm' : warn ? 'warn' : 'ok' };
  }

  /* ------------------------------------------------------------------------
     报文构建与解析
  ------------------------------------------------------------------------ */
  function buildPayload(v, ts) {
    const n = (x, d) => Number(Number(x).toFixed(d));
    return {
      gateway: 'GW-01',
      warehouse: '1号平房仓',
      timestamp: ts,
      nodes: {
        outdoor: {
          online: true, rssi: -64,
          temperature: n(v.outTemp, 1), humidity: n(v.outHum, 0), waterLevel: n(v.water, 1)
        },
        indoor: {
          online: true, rssi: -58,
          air: { temperature: n(v.airTemp, 1), humidity: n(v.airHum, 0) },
          grain: {
            moisture: n(v.moisture, 2), o2: n(v.o2, 1), co2: n(v.co2, 0),
            temperatureTop: n(v.grainTempTop, 1), temperatureBottom: n(v.grainTempBot, 1)
          }
        }
      }
    };
  }

  function formatPayloadCompact(p) {
    const o = p.nodes.outdoor, i = p.nodes.indoor;
    const n = (v, d) => Number(v).toFixed(d);
    return [
      '{',
      `  "gateway": "${p.gateway}", "warehouse": "${p.warehouse}", "timestamp": ${p.timestamp},`,
      '  "nodes": {',
      '    "outdoor": {',
      `      "online": ${o.online}, "rssi": ${o.rssi},`,
      `      "temperature": ${n(o.temperature, 1)}, "humidity": ${n(o.humidity, 0)},`,
      `      "waterLevel": ${n(o.waterLevel, 1)}`,
      '    },',
      '    "indoor": {',
      `      "online": ${i.online}, "rssi": ${i.rssi},`,
      `      "air": { "temperature": ${n(i.air.temperature, 1)}, "humidity": ${n(i.air.humidity, 0)} },`,
      '      "grain": {',
      `        "moisture": ${n(i.grain.moisture, 2)}, "o2": ${n(i.grain.o2, 1)},`,
      `        "co2": ${n(i.grain.co2, 0)}, "temperatureTop": ${n(i.grain.temperatureTop, 1)},`,
      `        "temperatureBottom": ${n(i.grain.temperatureBottom, 1)}`,
      '      }',
      '    }',
      '  }',
      '}'
    ].join('\n');
  }

  function formatPayloadPretty(p) {
    const o = p.nodes.outdoor, i = p.nodes.indoor;
    const n = (v, d) => Number(v).toFixed(d);
    return [
      '{',
      `  "gateway": "${p.gateway}",`,
      `  "warehouse": "${p.warehouse}",`,
      `  "timestamp": ${p.timestamp},`,
      '  "nodes": {',
      '    "outdoor": {',
      `      "online": ${o.online}, "rssi": ${o.rssi},`,
      `      "temperature": ${n(o.temperature, 1)}, "humidity": ${n(o.humidity, 0)},`,
      `      "waterLevel": ${n(o.waterLevel, 1)}`,
      '    },',
      '    "indoor": {',
      `      "online": ${i.online}, "rssi": ${i.rssi},`,
      '      "air": {',
      `        "temperature": ${n(i.air.temperature, 1)}, "humidity": ${n(i.air.humidity, 0)}`,
      '      },',
      '      "grain": {',
      `        "moisture": ${n(i.grain.moisture, 2)}, "o2": ${n(i.grain.o2, 1)},`,
      `        "co2": ${n(i.grain.co2, 0)}, "temperatureTop": ${n(i.grain.temperatureTop, 1)},`,
      `        "temperatureBottom": ${n(i.grain.temperatureBottom, 1)}`,
      '      }',
      '    }',
      '  }',
      '}'
    ].join('\n');
  }

  const SCHEMA_EXAMPLE = formatPayloadPretty(buildPayload({
    outTemp: 7.8, outHum: 52, water: 0.0,
    airTemp: 16.4, airHum: 58,
    moisture: 13.68, o2: 20.4, co2: 860, grainTempTop: 15.6, grainTempBot: 13.9
  }, 1797387512000));

  function normalizePayload(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    const nodes = (payload.nodes && typeof payload.nodes === 'object') ? payload.nodes : payload;
    const out = nodes.outdoor || payload.outdoor;
    const ind = nodes.indoor || payload.indoor;
    if (!out || !ind || typeof out !== 'object' || typeof ind !== 'object') return null;

    const air = (ind.air && typeof ind.air === 'object') ? ind.air : (ind.indoorAir || ind);
    const grain = (ind.grain && typeof ind.grain === 'object') ? ind.grain : (ind.grainPile || ind);

    const num = (obj, keys) => {
      if (!obj || typeof obj !== 'object') return NaN;
      for (const k of keys) {
        if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') {
          const n = Number(obj[k]);
          if (Number.isFinite(n)) return n;
        }
      }
      return NaN;
    };

    const vals = {
      outTemp: num(out, ['temperature', 'temp']),
      outHum: num(out, ['humidity', 'hum']),
      water: num(out, ['waterLevel', 'water', 'waterDepth']),
      airTemp: num(air, ['temperature', 'temp']),
      airHum: num(air, ['humidity', 'hum']),
      moisture: num(grain, ['moisture', 'grainMoisture']),
      o2: num(grain, ['o2', 'oxygen', 'o2Concentration']),
      co2: num(grain, ['co2', 'carbonDioxide', 'co2Concentration']),
      grainTempTop: num(grain, ['temperatureTop', 'grainTemperatureTop', 'temperature', 'temp', 'grainTemperature']),
      grainTempBot: num(grain, ['temperatureBottom', 'grainTemperatureBottom', 'temperature2'])
    };

    for (const key of SENSOR_ORDER) {
      if (!Number.isFinite(vals[key])) return null;
    }

    const sane =
      vals.outTemp > -60 && vals.outTemp < 150 &&
      vals.outHum >= 0 && vals.outHum <= 100 &&
      vals.water >= 0 && vals.water <= 100 &&
      vals.airTemp > -60 && vals.airTemp < 150 &&
      vals.airHum >= 0 && vals.airHum <= 100 &&
      vals.moisture >= 0 && vals.moisture <= 100 &&
      vals.o2 >= 0 && vals.o2 <= 100 &&
      vals.co2 >= 0 && vals.co2 <= 10000 &&
      vals.grainTempTop > -60 && vals.grainTempTop < 150 &&
      vals.grainTempBot > -60 && vals.grainTempBot < 150;

    return sane ? vals : null;
  }

  /* ------------------------------------------------------------------------
     历史数据与模拟源
  ------------------------------------------------------------------------ */
  function seedHistory(key, cfg, now) {
    const N = 288;
    const stepMs = 5 * 60 * 1000;
    const pts = [];
    for (let i = 0; i <= N; i++) {
      const f = i / N;
      const t = now - (N - i) * stepMs;
      let v;
      switch (key) {
        case 'outTemp':
          v = cfg.base - 0.9 + f * 0.9 + Math.sin(f * Math.PI * 4) * 0.38 + (Math.random() - .5) * 0.14;
          break;
        case 'outHum':
          v = cfg.base - 3.5 + f * 3.5 + Math.sin(f * Math.PI * 6) * 2.1 + (Math.random() - .5) * 0.8;
          break;
        case 'water':
          v = Math.max(0, Math.sin(f * Math.PI * 8)) * 0.045;
          break;
        case 'airTemp':
          v = cfg.base - 0.6 + f * 0.6 + Math.sin(f * Math.PI * 4) * 0.22 + (Math.random() - .5) * 0.1;
          break;
        case 'airHum':
          v = cfg.base - 2.0 + f * 2.0 + Math.sin(f * Math.PI * 6) * 1.4 + (Math.random() - .5) * 0.7;
          break;
        case 'moisture': {
          // 前段稳定在安全线以下，约 35 分钟前越过 14% 预警线，形成当前预警
          v = 13.10 + 0.33 * f + 0.25 * smoothstep(0.955, 1, f) + Math.sin(f * Math.PI * 18) * 0.016 + (Math.random() - .5) * 0.02;
          break;
        }
        case 'o2':
          v = cfg.base - 0.3 + f * 0.3 + Math.sin(f * Math.PI * 6) * 0.12 + (Math.random() - .5) * 0.05;
          break;
        case 'co2':
          v = cfg.base - 90 + f * 90 + Math.sin(f * Math.PI * 6) * 24 + (Math.random() - .5) * 12;
          break;
        case 'grainTempTop':
          v = cfg.base - 0.6 + f * 0.6 + Math.sin(f * Math.PI * 4) * 0.18 + (Math.random() - .5) * 0.08;
          break;
        case 'grainTempBot':
          v = cfg.base - 0.3 + f * 0.3 + Math.sin(f * Math.PI * 2 + 1) * 0.12 + (Math.random() - .5) * 0.06;
          break;
        default:
          v = cfg.base;
      }
      if (i === N) v = cfg.base;
      pts.push({ t, v: round(v, cfg.storage) });
    }
    return pts;
  }

  function computeAlarmSince(key, now) {
    const hist = state.history[key] || [];
    let first = -1;
    for (let i = hist.length - 1; i >= 0; i--) {
      if (statusInfo(key, hist[i].v).level !== 'ok') first = i;
      else break;
    }
    if (first <= 0) return now - 30 * 60e3;
    return Math.round((hist[first - 1].t + hist[first].t) / 2);
  }

  function nextSimValue(key) {
    const c = SENSORS[key];
    let v = state.values[key];
    v += (c.mid - v) * 0.14 + (Math.random() - .5) * 2 * c.step;
    v = clamp(v, c.lo, c.hi);
    return round(v, c.storage);
  }

  function valueAgo(key, ms) {
    const hist = state.history[key] || [];
    if (!hist.length) return state.values[key];
    const target = Date.now() - ms;
    for (let i = hist.length - 1; i >= 0; i--) {
      if (hist[i].t <= target) return hist[i].v;
    }
    return hist[0].v;
  }

  /* ------------------------------------------------------------------------
     事件与报警
  ------------------------------------------------------------------------ */
  function pushEvent(evt, time) {
    state.events.unshift({ id: ++state.eventSeq, time: time || Date.now(), ...evt });
    if (state.events.length > 40) state.events.length = 40;
  }

  function makeTriggerEvent(key, info) {
    const c = SENSORS[key];
    const v = state.values[key];
    const dt = directionWord(key, info.dir);
    const thr = thresholdValue(c, info.dir, info.level);
    return {
      type: info.level,
      title: `${c.label}${dt}，触发${info.level === 'alarm' ? '报警' : '预警'}`,
      detail: `${c.groupLabel} · 当前 ${fmtUnit(key, v)}，${info.dir === 'high' ? '高于' : '低于'}${info.level === 'alarm' ? '报警' : '预警'}阈值 ${fmtUnit(key, thr)}`
    };
  }

  function makeRecoveryEvent(key) {
    const c = SENSORS[key];
    return {
      type: 'ok',
      title: `${c.label}恢复正常`,
      detail: `${c.groupLabel} · 当前 ${fmtUnit(key, state.values[key])}，已回到安全区间`
    };
  }

  function makeEscalateEvent(key, info) {
    const c = SENSORS[key];
    return {
      type: 'alarm',
      title: `${c.label}${directionWord(key, info.dir)}，升级为报警`,
      detail: `${c.groupLabel} · 当前 ${fmtUnit(key, state.values[key])}，已越过报警阈值 ${fmtUnit(key, thresholdValue(c, info.dir, 'alarm'))}`
    };
  }

  function makeDowngradeEvent(key, info) {
    const c = SENSORS[key];
    return {
      type: 'warn',
      title: `${c.label}由报警回落至预警`,
      detail: `${c.groupLabel} · 当前 ${fmtUnit(key, state.values[key])}，仍${info.dir === 'high' ? '高于' : '低于'}预警阈值 ${fmtUnit(key, thresholdValue(c, info.dir, 'warn'))}`
    };
  }

  function getActiveAlarms() {
    const arr = [];
    SENSOR_ORDER.forEach(key => {
      const v = state.values[key];
      const info = statusInfo(key, v);
      if (info.level === 'ok') return;
      if (!state.alarmSince[key]) state.alarmSince[key] = Date.now();
      arr.push({
        key, cfg: SENSORS[key], value: v,
        level: info.level, dir: info.dir, info,
        since: state.alarmSince[key],
        acked: !!state.ackMap[key],
        word: statusWord(key, info)
      });
    });
    arr.sort((a, b) => (a.level === b.level ? a.since - b.since : a.level === 'alarm' ? -1 : 1));
    return arr;
  }

  function acknowledge(key) {
    const a = getActiveAlarms().find(x => x.key === key && !x.acked);
    if (!a) return;
    state.ackMap[key] = true;
    pushEvent({
      type: 'ack',
      title: `${a.cfg.label}${directionWord(key, a.dir)}预警已确认处置`,
      detail: `${a.cfg.groupLabel} · 当前 ${fmtUnit(key, state.values[key])}，持续跟踪至读数恢复正常`
    });
    showToast('已确认处置，预警解除前系统将持续跟踪', 'ok');
    renderAll();
  }

  /* ------------------------------------------------------------------------
     帧写入
  ------------------------------------------------------------------------ */
  function byteSize(str) {
    try { return new Blob([str]).size; } catch (e) { return str.length * 2; }
  }

  function recordFrame(payload, time, source) {
    state.seq += 1;
    state.totalFrames += 1;
    state.lastFrameAt = time;
    state.frameTimes.push(time);
    while (state.frameTimes.length && state.frameTimes[0] < time - 10000) state.frameTimes.shift();
    const jsonText = formatPayloadCompact(payload);
    state.packets.unshift({ seq: state.seq, time, payload, size: byteSize(jsonText), source });
    if (state.packets.length > 12) state.packets.length = 12;
  }

  function applyFrame(rawPayload, source) {
    const prev = {};
    SENSOR_ORDER.forEach(k => { prev[k] = statusInfo(k, state.values[k]); });

    const vals = normalizePayload(rawPayload);
    if (!vals) return { ok: false, reason: 'schema' };

    const now = Date.now();
    SENSOR_ORDER.forEach(k => {
      const c = SENSORS[k];
      const v = round(vals[k], c.storage);
      state.values[k] = v;
      const hist = state.history[k];
      if (!hist.length || now - hist[hist.length - 1].t >= 500) hist.push({ t: now, v });
      else hist[hist.length - 1] = { t: now, v };
      while (hist.length > 3000 || (hist.length > 2 && hist[0].t < now - 25 * 3600e3)) hist.shift();
    });

    SENSOR_ORDER.forEach(k => {
      const info = statusInfo(k, state.values[k]);
      const pl = prev[k].level;
      const nl = info.level;
      if (pl === 'ok' && nl !== 'ok') {
        state.alarmSince[k] = now;
        delete state.ackMap[k];
        pushEvent(makeTriggerEvent(k, info), now);
      } else if (pl !== 'ok' && nl === 'ok') {
        pushEvent(makeRecoveryEvent(k), now);
        delete state.alarmSince[k];
        delete state.ackMap[k];
      } else if (pl === 'warn' && nl === 'alarm') {
        delete state.ackMap[k];
        pushEvent(makeEscalateEvent(k, info), now);
      } else if (pl === 'alarm' && nl === 'warn') {
        pushEvent(makeDowngradeEvent(k, info), now);
      }
    });

    const canonical = buildPayload(state.values, now);
    if (source === 'sim') {
      state.latency = clamp(Math.round(state.latency + (Math.random() - .5) * 7), 30, 46);
    } else {
      state.latency = clamp(Math.round(28 + Math.random() * 24), 22, 70);
    }
    recordFrame(canonical, now, source);
    return { ok: true };
  }

  /* ------------------------------------------------------------------------
     真实数据接入：轮询云平台 HTTP 接口 /api/data
     —— 后端 granary_server.py 从 MQTT 收 ESP32 数据并写库，这里取最新值
  ------------------------------------------------------------------------ */
  const API_URL = '/api/data';
  let realBooted = false;

  /* 用后端已存的历史记录初始化曲线，避免刚打开页面时曲线空白 */
  function hydrateHistory(d) {
    const build = (rows, keyMap) => {
      if (!Array.isArray(rows) || !rows.length) return;
      const pts = rows.map(r => ({
        t: new Date(String(r.created_at || '').replace(' ', 'T')).getTime(),
        row: r
      })).filter(p => Number.isFinite(p.t));
      if (!pts.length) return;

      Object.keys(keyMap).forEach(k => {
        const arr = [];
        pts.forEach(p => {
          const v = keyMap[k](p.row);
          if (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))) {
            arr.push({ t: p.t, v: Number(v) });
          }
        });
        if (arr.length) state.history[k] = arr;
      });
    };

    build(d.history && d.history.indoor, {
      airTemp: r => r.air_temp,
      airHum: r => r.air_humidity,
      co2: r => r.co2,
      grainTempTop: r => r.grain_temp_top,
      grainTempBot: r => r.grain_temp_bottom,
      moisture: r => r.grain_moisture,
      o2: r => r.o2
    });

    build(d.history && d.history.outdoor, {
      outTemp: r => r.air_temp,
      outHum: r => r.air_humidity,
      water: r => r.water_depth
    });
  }

  function toPayloadFromApi(d) {
    const ind = (d.indoor && d.indoor.values) || {};
    const out = (d.outdoor && d.outdoor.values) || {};

    const isNum = x => x !== null && x !== undefined && x !== '' && Number.isFinite(Number(x));

    MISSING.clear();
    [
      ['airTemp', ind.air_temp], ['airHum', ind.air_humidity],
      ['co2', ind.co2],['grainTempTop', ind.grain_temp_top], ['grainTempBot', ind.grain_temp_bottom],
      ['moisture', ind.grain_moisture], ['o2', ind.o2],
      ['outTemp', out.air_temp], ['outHum', out.air_humidity],
      ['water', out.water_depth]
    ].forEach(([k, v]) => { if (!isNum(v)) MISSING.add(k); });

    const fb = k => Number.isFinite(state.values[k]) ? state.values[k] : SENSORS[k].base;
    const val = (v, k) => isNum(v) ? Number(v) : fb(k);
    const n = (x, d) => Number(Number(x).toFixed(d));

    return {
      gateway: 'GW-01',
      warehouse: '1号平房仓',
      timestamp: Date.now(),
      nodes: {
        outdoor: {
          online: !!(d.outdoor && d.outdoor.online),
          temperature: n(val(out.air_temp, 'outTemp'), 1),
          humidity: n(val(out.air_humidity, 'outHum'), 0),
          waterLevel: n(val(out.water_depth, 'water'), 1)
        },
        indoor: {
          online: !!(d.indoor && d.indoor.online),
          air: {
            temperature: n(val(ind.air_temp, 'airTemp'), 1),
            humidity: n(val(ind.air_humidity, 'airHum'), 0)
          },
          grain: {
            moisture: n(val(ind.grain_moisture, 'moisture'), 2),
            o2: n(val(ind.o2, 'o2'), 1),
            co2: n(val(ind.co2, 'co2'), 0),
            temperatureTop: n(val(ind.grain_temp_top, 'grainTempTop'), 1),
            temperatureBottom: n(val(ind.grain_temp_bottom, 'grainTempBot'), 1)
          }
        }
      }
    };
  }

  /* 默认曲线指标若没有数据，自动切到有数据的那一路，避免打开就是空图 */
  function autoPickChartMetric() {
    if ((state.history[chart.metric] || []).length >= 2) return;
    const alt = Object.keys(CHART_META).find(k => (state.history[k] || []).length >= 2);
    if (!alt) return;
    chart.metric = alt;
    $$('[data-metric-key]').forEach(b => {
      const on = b.dataset.metricKey === alt;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  /* 按后端最近上报时间更新在线节点数 */
  function updateNodeOnline(d) {
    const ind = !!(d.indoor && d.indoor.online);
    const out = !!(d.outdoor && d.outdoor.online);
    const cnt = (ind ? 1 : 0) + (out ? 1 : 0);
    const txt = `${cnt} / 2 在线`;
    const side = $('#nodeOnlineSide');
    if (side) side.textContent = txt;
    const topo = $('#nodeOnlineTopo');
    if (topo) topo.textContent = txt;
    const al = $('#alarmNodeOnline');
    if (al) al.textContent = String(cnt);
  }

  async function pullReal() {
    if (!state.running) return;
    try {
      const res = await fetch(API_URL + '?_=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const d = await res.json();

      if (!realBooted) {
        SENSOR_ORDER.forEach(k => { state.history[k] = []; });
        hydrateHistory(d);
        autoPickChartMetric();
        realBooted = true;
      }

      const r = applyFrame(toPayloadFromApi(d), 'cloud');
      updateNodeOnline(d);
      if (r.ok) {
        renderAll();
        if (state.view === 'access') renderTerminal();
      }
      window.GrainLink = { ok: true, at: Date.now(), server: d.server_time };
    } catch (e) {
      window.GrainLink = { ok: false, at: Date.now(), error: String(e) };
      const chip = $('#streamChip');
      if (chip) chip.innerHTML = '<i class="dot idle"></i><span id="streamChipText">云平台 · 连接中断</span>';
    }
  }

  function tickSim() {
    if (!state.running || state.source !== 'sim') return;
    const now = Date.now();
    const vals = {};
    SENSOR_ORDER.forEach(k => { vals[k] = nextSimValue(k); });
    const res = applyFrame(buildPayload(vals, now), 'sim');
    if (res.ok) {
      renderAll();
      if (state.view === 'access') renderTerminal();
    }
  }

  /* ------------------------------------------------------------------------
     渲染：数值、状态、迷你趋势
  ------------------------------------------------------------------------ */
  function drawSpark(svg) {
    const key = svg.dataset.spark;
    const hist = state.history[key];
    if (!hist || hist.length < 2) return;
    const vb = svg.viewBox && svg.viewBox.baseVal ? svg.viewBox.baseVal : { width: 64, height: 24 };
    const W = vb.width || 64, H = vb.height || 24;
    const data = hist.slice(-28);
    let min = Infinity, max = -Infinity;
    data.forEach(d => { if (d.v < min) min = d.v; if (d.v > max) max = d.v; });
    if (max - min < 1e-9) { max += 1; min -= 1; }
    const padY = 3;
    const span = max - min;
    const pts = data.map((d, i) => {
      const x = (i / (data.length - 1)) * W;
      const y = H - padY - ((d.v - min) / span) * (H - padY * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const path = svg.querySelector('path');
    if (path) path.setAttribute('d', 'M' + pts.join(' L'));
  }

  function renderValues() {
    SENSOR_ORDER.forEach(key => {
      const v = state.values[key];
      const text = fmtValue(key, v);
      $$(`[data-val="${key}"]`).forEach(el => { el.textContent = text; });
      const mapEl = $(`[data-map-val="${key}"]`);
      if (mapEl) mapEl.textContent = text;
    });

    const rhMarker = $('[data-rh-marker]');
    if (rhMarker) rhMarker.style.left = `${clamp(state.values.airHum, 0, 100)}%`;

    const wMarker = $('[data-water-marker]');
    if (wMarker) wMarker.style.left = `${3 + clamp(state.values.water / 3, 0, 1) * 94}%`;

    const note = $('#waterNote');
    if (note) {
      if (MISSING.has('water')) {
        note.textContent = '传感器未接入';
      } else {
        const w = state.values.water;
        note.textContent = w < 0.5 ? '地面干燥，无积水' : w < 1 ? '有少量积水，未达报警线' : '积水已达报警线，请立即排水';
      }
    }

    ['moisture', 'o2', 'co2', 'grainTempTop', 'grainTempBot'].forEach(key => {
      const el = $(`[data-delta="${key}"]`);
      if (!el) return;
      const hist = state.history[key];
      if (!hist || hist.length < 2) { el.textContent = ''; return; }
      const diff = state.values[key] - valueAgo(key, 3600e3);
      const eps = 0.5 * Math.pow(10, -SENSORS[key].storage);
      const arrow = diff > eps ? '↑' : diff < -eps ? '↓' : '→';
      const dp = key === 'moisture' ? 2 : SENSORS[key].decimals;
      el.textContent = `${arrow} ${Math.abs(diff).toFixed(dp)}`;
    });

    $$('.spark[data-spark]').forEach(drawSpark);
  }

  function renderPill(el, s) {
    if (!el) return;
    if (s.level === 'ok') {
      el.className = 'pill ok';
      el.innerHTML = '<i class="dot ok"></i>运行正常';
    } else if (s.level === 'warn') {
      el.className = 'pill warn';
      el.innerHTML = `<i class="dot warn"></i>${s.total} 项预警`;
    } else {
      el.className = 'pill alarm';
      el.innerHTML = `<i class="dot alarm"></i>${s.alarm && s.warn ? `${s.total} 项异常` : `${s.total} 项报警`}`;
    }
  }

  function renderTopoChip(el, s) {
    if (!el) return;
    el.classList.remove('warn', 'alarm');
    if (s.level !== 'ok') el.classList.add(s.level);
    const dot = el.querySelector('.dot');
    if (dot) dot.className = `dot ${s.level === 'ok' ? 'ok' : s.level === 'alarm' ? 'alarm' : 'warn'}`;
    const em = el.querySelector('em');
    if (em) em.textContent = s.level === 'ok' ? '正常' : s.level === 'alarm' ? `${s.total} 报警` : `${s.warn} 预警`;
  }

  function renderStatus() {
    SENSOR_ORDER.forEach(key => {
      const info = statusInfo(key, state.values[key]);
      const word = statusWord(key, info);
      const containers = $$(`[data-metric="${key}"], [data-tile="${key}"]`);
      containers.forEach(el => {
        el.classList.remove('status-ok', 'status-warn', 'status-alarm');
        el.classList.add(`status-${info.level}`);
        if (el.classList.contains('air-metric')) {
          const tag = el.querySelector('[data-status-tag]');
          if (tag) {
            tag.textContent = word;
            tag.className = `tag${info.level === 'ok' ? '' : ' ' + info.level}`;
          }
        }
        const st = el.querySelector('[data-tile-status]');
        if (st) st.innerHTML = `<i class="dot"></i>${word}`;
      });
    });

    const outS = summarize(OUTDOOR_KEYS);
    const inS = summarize(INDOOR_KEYS);

    renderPill($('#outdoorPill'), outS);
    renderPill($('#indoorPill'), inS);
    renderTopoChip($('#topoChipOutdoor'), outS);
    renderTopoChip($('#topoChipIndoor'), inS);

    const total = outS.total + inS.total;
    const badge = $('#navAlarmBadge');
    if (badge) {
      badge.textContent = String(total);
      badge.classList.toggle('zero', total === 0);
    }
  }

  /* ------------------------------------------------------------------------
     渲染：报警与事件
  ------------------------------------------------------------------------ */
  function sensorIcon(key) {
    switch (key) {
      case 'moisture':
      case 'outHum':
      case 'airHum':
        return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.7S5.5 9.2 5.5 14.5a6.5 6.5 0 0 0 13 0C18.5 9.2 12 2.7 12 2.7z"/></svg>';
      case 'outTemp':
      case 'airTemp':
      case 'grainTempTop':
      case 'grainTempBot':
        return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 14.8V4a2 2 0 0 0-4 0v10.8a4 4 0 1 0 4 0z"/><path d="M12 9v8"/></svg>';
      case 'water':
        return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 8c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2"/><path d="M2 14c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2"/><path d="M2 20c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2"/></svg>';
      case 'co2':
        return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.3 18a4.2 4.2 0 0 0 .5-8.37A5.8 5.8 0 0 0 6.5 9.1 4.4 4.4 0 0 0 7.2 18h10.1z"/><path d="M8 21h8"/></svg>';
      case 'o2':
        return '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="12" r="5.2"/><circle cx="15" cy="12" r="5.2"/></svg>';
      default:
        return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 2.4 17.5A2 2 0 0 0 4.1 20.5h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>';
    }
  }

  function durationHTML(since) {
    const mins = Math.max(0, Math.floor((Date.now() - since) / 60000));
    if (mins < 1) return '<1<small>分钟</small>';
    if (mins < 60) return `${mins}<small>分钟</small>`;
    const h = Math.floor(mins / 60), m = mins % 60;
    return `${h}<small>小时</small>${m ? ` ${m}<small>分</small>` : ''}`;
  }

  function alarmMetricsHTML(a) {
    const c = a.cfg;
    const warnT = a.dir === 'high' ? c.warnHigh : c.warnLow;
    const alarmT = a.dir === 'high' ? c.alarmHigh : c.alarmLow;
    const u = escHTML(c.unit);
    const cell = (label, val) => `<div><span>${label}</span><strong>${val == null ? '—' : `${fmtValue(a.key, val)}<small>${u}</small>`}</strong></div>`;
    return `<div class="ad-metrics">
      <div><span>当前读数</span><strong class="hot">${fmtValue(a.key, a.value)}<small>${u}</small></strong></div>
      ${cell('预警阈值', warnT)}
      ${cell('报警阈值', alarmT)}
      <div><span>已持续</span><strong>${durationHTML(a.since)}</strong></div>
    </div>`;
  }

  function overviewAlarmHTML(a) {
    const lvName = a.level === 'alarm' ? '报警' : '预警';
    const thr = thresholdValue(a.cfg, a.dir, a.level);
    return `<div class="alert-item ${a.level}${a.acked ? ' acked' : ''}">
      <span class="alert-icon">${sensorIcon(a.key)}</span>
      <div class="alert-main">
        <div class="alert-title-row">
          <strong>${escHTML(a.cfg.label)}${directionWord(a.key, a.dir)}</strong>
          <span class="alert-time">${fmtEventTime(a.since)}</span>
        </div>
        <p>${escHTML(a.cfg.groupLabel)} · 当前 ${fmtUnit(a.key, a.value)}，${a.dir === 'high' ? '高于' : '低于'}${lvName}阈值 ${fmtUnit(a.key, thr)}</p>
        <div class="alert-actions">
          <span class="alert-level">${a.acked ? '已确认 · 待恢复' : lvName}</span>
          ${a.acked
            ? `<span class="acked-tag">${CHECK_SVG}已确认</span>`
            : `<button class="ack-btn" type="button" data-ack="${a.key}">确认处置</button>`}
        </div>
      </div>
    </div>`;
  }

  function detailAlarmHTML(a) {
    const c = a.cfg;
    const nodeName = isOutdoorKey(a.key) ? '仓外环境检测节点' : '仓内环境检测节点';
    const advice = ADVICE[a.key] || '请检查对应传感器与现场环境，必要时安排人工复核。';
    return `<div class="alarm-detail ${a.level}${a.acked ? ' acked' : ''}">
      <div class="ad-top">
        <div class="ad-title">
          <span class="ad-ico">${sensorIcon(a.key)}</span>
          <div>
            <h3>${escHTML(c.label)}${directionWord(a.key, a.dir)}
              <span class="lvl ${a.acked ? 'acked' : a.level}">${a.acked ? '已确认 · 待恢复' : a.level === 'alarm' ? '报警' : '预警'}</span>
            </h3>
            <p>${nodeName} / ${escHTML(c.groupLabel)} / ${escHTML(PATH_NAMES[a.key])}</p>
          </div>
        </div>
        <span class="ad-time">${fmtEventTime(a.since)} 触发</span>
      </div>
      ${alarmMetricsHTML(a)}
      <div class="ad-advice"><b>处置建议</b><span>${escHTML(advice)}</span></div>
      <div class="ad-actions">
        <span class="ad-state${a.acked ? ' ok' : ''}"><i class="dot ${a.acked ? 'ok' : a.level === 'alarm' ? 'alarm' : 'warn'}"></i>${a.acked ? '已确认处置，报警解除前持续跟踪读数变化' : '等待值班人员确认处置'}</span>
        ${a.acked
          ? `<span class="acked-tag">${CHECK_SVG}已确认</span>`
          : `<button class="btn-primary" type="button" data-ack="${a.key}">确认处置</button>`}
      </div>
    </div>`;
  }

  function renderAlarms() {
    const alarms = getActiveAlarms();
    const pending = alarms.filter(a => !a.acked);

    const wrap = $('#overviewAlarms');
    if (wrap) {
      if (!alarms.length) {
        wrap.innerHTML = `<div class="alarm-empty">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.6-5"/></svg>
          <div><b>当前无报警</b>10 路采集通道运行正常，报警模块处于待命状态</div>
        </div>`;
      } else {
        wrap.innerHTML = alarms.slice(0, 2).map(overviewAlarmHTML).join('');
      }
    }

    const meta = $('#alarmMeta');
    if (meta) {
      meta.textContent = alarms.length
        ? (pending.length ? `报警模块实时联动 · ${pending.length} 项待处置` : `报警模块实时联动 · ${alarms.length} 项已确认，持续跟踪`)
        : '报警模块实时联动 · 当前无异常';
    }

    const recent = $('#recentList');
    if (recent) {
      const sorted = state.events.slice().sort((a, b) => b.time - a.time).slice(0, 3);
      recent.innerHTML = sorted.length
        ? sorted.map(e => `<li><span class="r-dot ${e.type}"></span><span class="r-text">${escHTML(e.title)}</span><span class="r-time">${fmtEventTime(e.time)}</span></li>`).join('')
        : '<li class="r-empty">暂无动态，数据正常上报中</li>';
      setText('#recentCount', `${state.events.length} 条`);
    }

    setText('#sumActive', alarms.length);
    setText('#sumPending', pending.length);
    setText('#sumAcked', state.events.filter(e => e.type === 'ack' && isToday(e.time)).length);

    const list = $('#alarmDetailList');
    if (list) {
      if (!alarms.length) {
        list.innerHTML = `<div class="alarm-empty big">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.6-5"/></svg>
          <b>当前无报警，所有采集通道运行正常</b>
          <p>仓外环境、仓内空气与粮堆内部的 10 路采集通道均处于安全区间。报警模块已就绪，达到阈值时会自动触发并联动执行机构。</p>
        </div>`;
      } else {
        list.innerHTML = alarms.map(detailAlarmHTML).join('');
      }
    }
    setText('#alarmDetailCount', `${alarms.length} 项`);
  }

  /* ------------------------------------------------------------------------
     阈值设置：读取 / 保存 / 恢复默认
     —— 后端 /api/thresholds 持久化，保存后立即参与报警判定与曲线参考线
  ------------------------------------------------------------------------ */
  const THR_KEYS = ['warnLow', 'warnHigh', 'alarmLow', 'alarmHigh'];
  const THR_LABEL = { warnLow: '预警下限', warnHigh: '预警上限', alarmLow: '报警下限', alarmHigh: '报警上限' };

  function currentThresholds() {
    const out = {};
    SENSOR_ORDER.forEach(k => {
      const c = SENSORS[k];
      out[k] = {};
      THR_KEYS.forEach(f => { out[k][f] = c[f] == null ? null : Number(c[f]); });
    });
    return out;
  }

  function syncRuleText(key) {
    const c = SENSORS[key];
    const d = c.decimals;
    const f = v => (v == null ? '—' : Number(v).toFixed(d));
    const hasLow = c.warnLow != null || c.alarmLow != null;
    const hasHigh = c.warnHigh != null || c.alarmHigh != null;

    if (hasLow && hasHigh) c.ruleShort = `${f(c.warnLow)} ~ ${f(c.warnHigh)} ${c.unit}`;
    else if (hasHigh) c.ruleShort = `≤ ${f(c.warnHigh)} ${c.unit}（≥ ${f(c.alarmHigh)} 报警）`;
    else if (hasLow) c.ruleShort = `≥ ${f(c.warnLow)} ${c.unit}（≤ ${f(c.alarmLow)} 报警）`;

    const wp = [];
    if (hasLow) wp.push(`<${f(c.warnLow)}`);
    if (hasHigh) wp.push(`>${f(c.warnHigh)}`);
    const ap = [];
    if (hasLow) ap.push(`<${f(c.alarmLow)}`);
    if (hasHigh) ap.push(`>${f(c.alarmHigh)}`);
    c.ruleText = `${c.ruleName}（${c.model}）预警 ${wp.join(' 或 ')}${c.unit}；报警 ${ap.join(' 或 ')}${c.unit}`;
  }

  function syncChartMeta() {
    const map = [
      ['moisture', 'moisture', '%', 1],
      ['co2', 'co2', ' ppm', 0],
      ['grainTempTop', 'grainTempTop', '°C', 1],
      ['grainTempBot', 'grainTempBot', '°C', 1],
      ['airHum', 'airHum', '%RH', 0]
    ];
    map.forEach(([ck, sk, unit, dec]) => {
      const meta = CHART_META[ck];
      const c = SENSORS[sk];
      if (!meta || !c) return;
      const v = c.warnHigh != null ? c.warnHigh : c.warnLow;
      if (v == null) return;
      meta.threshold = Number(v);
      meta.thresholdLabel = `预警线 ${Number(v).toFixed(dec)}${unit}`;
    });
  }

  /* 卡片底部的阈值小字跟随阈值设置同步 */
  function syncFootLabels() {
    $$('[data-foot]').forEach(el => {
      const k = el.dataset.foot;
      const c = SENSORS[k];
      if (!c) return;
      const d = c.decimals;
      const f = v => Number(v).toFixed(d);
      const prefix = el.dataset.footPrefix || '';
      const hasLow = c.warnLow != null;
      const hasHigh = c.warnHigh != null;
      if (hasLow && hasHigh) el.textContent = `${prefix}${f(c.warnLow)}–${f(c.warnHigh)}${c.unit}`;
      else if (hasHigh) el.textContent = `${prefix}≤ ${f(c.warnHigh)}${c.unit}`;
      else if (hasLow) el.textContent = `${prefix}≥ ${f(c.warnLow)}${c.unit}`;
    });
  }

  function applyThresholds(map, opts) {
    if (!map) return;
    Object.keys(map).forEach(k => {
      const c = SENSORS[k];
      const t = map[k];
      if (!c || !t) return;
      THR_KEYS.forEach(f => {
        const v = t[f];
        c[f] = (v == null || v === '') ? undefined : Number(v);
      });
      syncRuleText(k);
    });
    syncChartMeta();
    syncFootLabels();
    if (!opts || !opts.silent) {
      renderRules();
      renderAll();
    }
  }

  function renderThrDialog() {
    const body = $('#thrBody');
    if (!body) return;
    const thr = currentThresholds();

    body.innerHTML = RULE_GROUPS.map(g => {
      const rows = g.keys.map(key => {
        const c = SENSORS[key];
        const t = thr[key];
        const cell = f => {
          const off = t[f] == null;
          return `<td class="thr-cell">
            <input class="thr-input" type="number" step="any" inputmode="decimal"
              data-key="${key}" data-field="${f}"
              value="${off ? '' : t[f]}"${off ? ' disabled' : ''}
              aria-label="${escHTML(c.ruleName)}${THR_LABEL[f]}">
            <span class="thr-unit">${escHTML(c.unit)}</span>
          </td>`;
        };
        return `<tr>
          <td><div class="thr-name"><b>${escHTML(c.ruleName)}</b><small>${escHTML(c.model)}</small></div></td>
          ${cell('warnLow')}${cell('warnHigh')}${cell('alarmLow')}${cell('alarmHigh')}
        </tr>`;
      }).join('');

      return `<div class="thr-group-title">${escHTML(g.title)}</div>
        <table class="thr-table">
          <thead><tr>
            <th class="name-col">检测通道</th>
            <th>预警下限</th><th>预警上限</th><th>报警下限</th><th>报警上限</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>`;
    }).join('');
  }

  function setThrMsg(text, type) {
    const msg = $('#thrMsg');
    if (!msg) return;
    msg.textContent = text || '';
    msg.className = 'thr-msg' + (type ? ' ' + type : '');
  }

  function openThrDialog() {
    const modal = $('#thrModal');
    if (!modal) return;
    renderThrDialog();
    setThrMsg('');
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';

    // 打开时向服务端校准一次，避免多人改过后看到旧值
    fetch('/api/thresholds?_=' + Date.now(), { cache: 'no-store' })
      .then(r => r.json())
      .then(d => {
        if (d && d.ok && d.thresholds) {
          applyThresholds(d.thresholds, { silent: true });
          renderThrDialog();
        }
      })
      .catch(() => { /* 离线时沿用本地值 */ });
  }

  function closeThrDialog() {
    const modal = $('#thrModal');
    if (!modal) return;
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
  }

  function readThrTable() {
    const out = {};
    SENSOR_ORDER.forEach(k => {
      out[k] = { warnLow: null, warnHigh: null, alarmLow: null, alarmHigh: null };
    });
    $$('#thrBody .thr-input').forEach(inp => {
      if (inp.disabled) return;
      const k = inp.dataset.key;
      const f = inp.dataset.field;
      if (!out[k]) return;
      const raw = String(inp.value).trim();
      out[k][f] = raw === '' ? null : Number(raw);
    });
    return out;
  }

  async function saveThresholdSettings() {
    $$('#thrBody .thr-input').forEach(i => i.classList.remove('bad'));
    const markBad = (k, f) => {
      const el = document.querySelector(`#thrBody .thr-input[data-key="${k}"][data-field="${f}"]`);
      if (el) el.classList.add('bad');
    };

    const t = readThrTable();
    const errs = [];

    SENSOR_ORDER.forEach(k => {
      const c = SENSORS[k];
      const v = t[k];
      THR_KEYS.forEach(f => {
        if (v[f] != null && !Number.isFinite(v[f])) {
          errs.push(`${c.ruleName}「${THR_LABEL[f]}」不是有效数字`);
          markBad(k, f);
        }
      });
      if (v.warnLow != null && v.warnHigh != null && v.warnLow >= v.warnHigh) {
        errs.push(`${c.ruleName}：预警下限应小于预警上限`);
        markBad(k, 'warnLow'); markBad(k, 'warnHigh');
      }
      if (v.alarmLow != null && v.alarmHigh != null && v.alarmLow >= v.alarmHigh) {
        errs.push(`${c.ruleName}：报警下限应小于报警上限`);
        markBad(k, 'alarmLow'); markBad(k, 'alarmHigh');
      }
      if (v.warnLow != null && v.alarmLow != null && v.warnLow <= v.alarmLow) {
        errs.push(`${c.ruleName}：预警下限应高于报警下限（预警先于报警触发）`);
        markBad(k, 'warnLow'); markBad(k, 'alarmLow');
      }
      if (v.warnHigh != null && v.alarmHigh != null && v.warnHigh >= v.alarmHigh) {
        errs.push(`${c.ruleName}：预警上限应低于报警上限（预警先于报警触发）`);
        markBad(k, 'warnHigh'); markBad(k, 'alarmHigh');
      }
    });

    if (errs.length) {
      setThrMsg(errs.slice(0, 2).join('；'), 'err');
      return;
    }

    const btn = $('#thrSaveBtn');
    if (btn) { btn.disabled = true; btn.textContent = '保存中…'; }

    try {
      const res = await fetch('/api/thresholds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ thresholds: t })
      });
      const d = await res.json();
      if (!d.ok) throw new Error(d.msg || '保存失败');

      applyThresholds(d.thresholds);
      closeThrDialog();
      showToast('阈值已保存，报警判定已按新规则生效', 'ok');
    } catch (e) {
      setThrMsg('保存失败：' + (e.message || e), 'err');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '保存并生效'; }
    }
  }

  async function resetThresholdSettings() {
    try {
      const res = await fetch('/api/thresholds', { method: 'DELETE' });
      const d = await res.json();
      if (!d.ok) throw new Error(d.msg || '恢复失败');
      applyThresholds(d.thresholds, { silent: true });
      renderThrDialog();
      setThrMsg('已恢复默认阈值', 'ok');
      showToast('已恢复默认阈值', 'ok');
    } catch (e) {
      setThrMsg('恢复失败：' + (e.message || e), 'err');
    }
  }

  async function pullThresholds() {
    try {
      const res = await fetch('/api/thresholds?_=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) return;
      const d = await res.json();
      if (d && d.ok && d.thresholds) applyThresholds(d.thresholds);
    } catch (e) { /* 取不到就保持页面默认值 */ }
  }

  function bindThresholdUI() {
    const openBtn = $('#openThrBtn');
    if (openBtn) openBtn.addEventListener('click', openThrDialog);

    const closeBtn = $('#thrCloseBtn');
    if (closeBtn) closeBtn.addEventListener('click', closeThrDialog);

    const modal = $('#thrModal');
    if (modal) {
      modal.addEventListener('click', e => {
        if (e.target.classList.contains('thr-backdrop')) closeThrDialog();
      });
    }

    const saveBtn = $('#thrSaveBtn');
    if (saveBtn) saveBtn.addEventListener('click', saveThresholdSettings);

    const resetBtn = $('#thrResetBtn');
    if (resetBtn) resetBtn.addEventListener('click', resetThresholdSettings);

    const body = $('#thrBody');
    if (body) body.addEventListener('input', e => {
      if (e.target.classList && e.target.classList.contains('thr-input')) {
        e.target.classList.remove('bad');
        setThrMsg('');
      }
    });

    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      const m = $('#thrModal');
      if (m && m.classList.contains('open')) closeThrDialog();
    });
  }

  function renderRules() {
    const host = $('#rulesList');
    if (!host) return;
    host.innerHTML = RULE_GROUPS.map(g => {
      const title = `<div class="rule-group-title">${escHTML(g.title)}</div>`;
      const rows = g.keys.map(key => {
        const c = SENSORS[key];
        const info = statusInfo(key, state.values[key]);
        return `<div class="rule-row" title="${escHTML(c.ruleText)}">
          <span class="rule-name">${escHTML(c.ruleName)}</span>
          <span class="rule-text">${escHTML(c.ruleShort)}</span>
          <span class="rule-cur">${fmtCompact(key, state.values[key])}</span>
          <i class="dot ${info.level === 'ok' ? 'ok' : info.level === 'alarm' ? 'alarm' : 'warn'}"></i>
        </div>`;
      }).join('');
      return title + rows;
    }).join('');
  }

  function renderTimeline() {
    const host = $('#eventTimeline');
    if (!host) return;
    const icons = {
      ok: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.6-5"/>',
      warn: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 2.4 17.5A2 2 0 0 0 4.1 20.5h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
      alarm: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
      ack: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.6-5"/>'
    };
    const sorted = state.events.slice().sort((a, b) => b.time - a.time);
    if (!sorted.length) {
      host.innerHTML = '<div class="event-empty">暂无报警与处置记录。系统按当前阈值持续监测，触发预警或报警时会在此留下记录。</div>';
      return;
    }
    host.innerHTML = sorted.map(e => `<div class="event-item">
      <span class="event-ico ${e.type}"><svg viewBox="0 0 24 24" aria-hidden="true">${icons[e.type] || icons.ok}</svg></span>
      <div class="event-main"><strong>${escHTML(e.title)}</strong><span>${escHTML(e.detail || '')}</span></div>
      <span class="event-time">${fmtEventTime(e.time)}</span>
    </div>`).join('');
  }

  /* ------------------------------------------------------------------------
     渲染：数据接入
  ------------------------------------------------------------------------ */
  function highlightJSON(json) {
    const escaped = json.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return escaped.replace(/("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+\-]?\d+)?)/g, match => {
      let cls = 'j-num';
      if (match.startsWith('"')) cls = /:\s*$/.test(match) ? 'j-key' : 'j-str';
      else if (match === 'true' || match === 'false' || match === 'null') cls = 'j-bool';
      return `<span class="${cls}">${match}</span>`;
    });
  }

  function calcRate() {
    if (!state.running) return 0;
    // 模拟源固定 2 秒 / 帧，避免暂停后恢复时被统计窗口短暂拉低
    if (state.source === 'sim') return 0.5;
    const now = Date.now();
    const times = state.frameTimes.filter(t => t >= now - 8000);
    if (times.length < 2) return 0;
    let sum = 0, n = 0;
    for (let i = 1; i < times.length; i++) {
      const delta = (times[i] - times[i - 1]) / 1000;
      if (delta > 0.02 && delta <= 5) { sum += delta; n += 1; }
    }
    if (n > 0) return 1 / (sum / n);
    const span = Math.max((now - times[0]) / 1000, 1);
    return (times.length - 1) / span;
  }

  function renderAccessSummary() {
    setText('#sumFrames', nf0.format(state.totalFrames));
    setText('#sumLastFrame', fmtTimeSec(state.lastFrameAt));
    setText('#sumLatency', state.latency);
    setText('#sideLatency', state.latency);
    setText('#topoLatency', state.latency);

    const rate = calcRate();
    const rateEl = $('#sumRate'), rateUnit = $('#sumRateUnit');
    if (rateEl) rateEl.textContent = state.running ? (rate >= 10 ? rate.toFixed(0) : rate.toFixed(1)) : '0';
    if (rateUnit) rateUnit.textContent = state.running ? '帧 / 秒' : '已暂停';
  }

  function renderTerminal() {
    const body = $('#terminalBody');
    if (!body) return;
    const srcLabel = state.source === 'sim' ? 'source: simulator' : 'source: websocket';
    setText('#termSource', srcLabel);
    if (!state.packets.length) {
      body.innerHTML = '<div class="terminal-empty">数据流已清空<br>等待下一帧下行数据…</div>';
      return;
    }
    const entries = state.packets.slice(0, 8);
    body.innerHTML = entries.map(p => `<div class="term-entry">
      <div class="te-head">
        <span class="te-time">${fmtTimeMs(p.time)}</span>
        <span class="te-tag">下行帧 #${p.seq}</span>
        <span class="te-size">${p.size} B</span>
        <span class="te-ok">报文校验通过</span>
      </div>
      <pre class="te-json">${highlightJSON(formatPayloadCompact(p.payload))}</pre>
    </div>`).join('');
  }

  /* ------------------------------------------------------------------------
     渲染：趋势图
  ------------------------------------------------------------------------ */
  function getChartData() {
    const hist = state.history[chart.metric] || [];
    const cutoff = Date.now() - chart.range * 3600e3;
    let data = hist.filter(p => p.t >= cutoff);
    if (data.length < 2) data = hist.slice(-2);
    return data;
  }

  function niceAxis(min, max, target) {
    const rough = Math.max(max - min, 1e-9) / target;
    const mag = Math.pow(10, Math.floor(Math.log10(rough)));
    const norm = rough / mag;
    const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
    return { step, min: Math.floor(min / step) * step, max: Math.ceil(max / step) * step };
  }

  function computeAxis(data, meta) {
    const vals = data.map(d => d.v);
    let min = Math.min(...vals), max = Math.max(...vals);
    if (max - min < 1e-9) { max += 1; min -= 1; }
    const span0 = Math.max(max - min, meta.minSpan);
    let includeTh = false;
    if (meta.threshold != null && meta.threshold <= max + span0 * 0.45 && meta.threshold >= min - span0 * 0.45) {
      includeTh = true;
      min = Math.min(min, meta.threshold);
      max = Math.max(max, meta.threshold);
    }
    if (max - min < meta.minSpan) {
      const c = (min + max) / 2;
      min = c - meta.minSpan / 2;
      max = c + meta.minSpan / 2;
    }
    const span = max - min;
    min -= span * 0.14;
    max += span * 0.12;
    const ax = niceAxis(min, max, 4);
    const thresholdVisible = includeTh && meta.threshold >= ax.min - 1e-9 && meta.threshold <= ax.max + 1e-9;
    return { min: ax.min, max: ax.max, step: ax.step, thresholdVisible };
  }

  const axisDigits = step => step < 0.1 ? 2 : step < 1 ? 1 : 0;

  function renderTrend() {
    if (state.view !== 'overview') return;
    const data = getChartData();
    chart.data = data;
    const meta = CHART_META[chart.metric];
    const cfg = SENSORS[chart.metric];

    const stats = $('#trendStats');
    if (stats) {
      if (!data.length) {
        stats.innerHTML = '';
      } else {
        const vals = data.map(d => d.v);
        const latest = vals[vals.length - 1];
        const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
        const max = Math.max(...vals);
        const min = Math.min(...vals);
        const unit = `<small>${escHTML(cfg.unit)}</small>`;
        stats.style.setProperty('--metric-color', meta.color);
        stats.innerHTML = `
          <div class="tstat latest"><span>最新值</span><strong style="color:${meta.color}">${fmtValue(chart.metric, latest)}${unit}</strong></div>
          <div class="tstat"><span>区间均值</span><strong>${fmtValue(chart.metric, avg)}${unit}</strong></div>
          <div class="tstat"><span>区间最高</span><strong>${fmtValue(chart.metric, max)}${unit}</strong></div>
          <div class="tstat"><span>区间最低</span><strong>${fmtValue(chart.metric, min)}${unit}</strong></div>`;
      }
    }

    setText('#trendSub', `最近 ${chart.range} 小时 · 实时数据每 5 秒刷新`);

    const empty = $('#chartEmpty');
    if (empty) empty.hidden = data.length >= 2;

    if (chart.hoverIndex != null && chart.hoverIndex >= data.length) chart.hoverIndex = null;
    drawChart();
    if (chart.hoverIndex != null) positionChartTip();
  }

  function drawChart() {
    if (state.view !== 'overview') return;
    const wrap = $('#chartWrap');
    const cv = $('#trendChart');
    if (!wrap || !cv) return;
    const W = wrap.clientWidth, H = wrap.clientHeight;
    if (W < 20 || H < 20) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const bw = Math.round(W * dpr), bh = Math.round(H * dpr);
    if (cv.width !== bw || cv.height !== bh) { cv.width = bw; cv.height = bh; }

    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const data = chart.data;
    if (!data || data.length < 2) { chart.geom = null; return; }

    const meta = CHART_META[chart.metric];
    const pad = { l: 44, r: 14, t: 16, b: 25 };
    const pw = W - pad.l - pad.r;
    const ph = H - pad.t - pad.b;
    const axis = computeAxis(data, meta);
    const now = Date.now();
    const rangeMs = chart.range * 3600e3;
    const t0 = now - rangeMs, t1 = now;
    const yMin = axis.min, yMax = axis.max;
    const yOf = v => pad.t + (1 - (v - yMin) / (yMax - yMin)) * ph;
    const xOf = t => pad.l + clamp((t - t0) / (t1 - t0), 0, 1) * pw;
    chart.geom = { pad, pw, ph, axis, t0, t1, W, H };

    // 横向网格与纵轴刻度
    ctx.font = '10.5px "Bahnschrift", "Segoe UI", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 1;
    const tickCount = Math.round((yMax - yMin) / axis.step);
    for (let i = 0; i <= tickCount; i++) {
      const v = yMin + i * axis.step;
      const y = Math.round(yOf(v)) + 0.5;
      ctx.strokeStyle = i === 0 ? '#DED8CA' : '#ECE7DC';
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(W - pad.r, y);
      ctx.stroke();
      ctx.fillStyle = '#8E958D';
      ctx.textAlign = 'right';
      ctx.fillText(v.toFixed(axisDigits(axis.step)), pad.l - 8, y);
    }

    // 横轴时间刻度
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#979D95';
    const xCount = W < 480 ? 4 : 5;
    for (let i = 0; i <= xCount; i++) {
      const t = t0 + rangeMs * i / xCount;
      let label = fmtClock(t);
      if (chart.range >= 24 && i === 0) label = `昨日 ${label}`;
      if (chart.range >= 24 && i === xCount) label = '现在';
      const x = pad.l + pw * i / xCount;
      if (i === 0) { ctx.textAlign = 'left'; ctx.fillText(label, pad.l, H - pad.b + 8); }
      else if (i === xCount) { ctx.textAlign = 'right'; ctx.fillText(label, W - pad.r, H - pad.b + 8); }
      else { ctx.textAlign = 'center'; ctx.fillText(label, x, H - pad.b + 8); }
    }

    // 预警线
    if (axis.thresholdVisible) {
      const ty = yOf(meta.threshold);
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = 'rgba(196, 131, 30, .62)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(pad.l, ty);
      ctx.lineTo(W - pad.r, ty);
      ctx.stroke();
      ctx.restore();
      ctx.font = '10px "Microsoft YaHei UI", "PingFang SC", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = '#B17A29';
      ctx.fillText(meta.thresholdLabel, pad.l + 7, Math.max(ty - 3, 12));
    }

    const pts = data.map(d => ({ x: xOf(d.t), y: yOf(d.v) }));

    // 面积与折线
    ctx.save();
    ctx.beginPath();
    ctx.rect(pad.l, pad.t - 2, pw, ph + 4);
    ctx.clip();
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pad.t + ph);
    for (const p of pts) ctx.lineTo(p.x, p.y);
    ctx.lineTo(pts[pts.length - 1].x, pad.t + ph);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, pad.t, 0, pad.t + ph);
    grad.addColorStop(0, hexA(meta.color, .25));
    grad.addColorStop(.72, hexA(meta.color, .06));
    grad.addColorStop(1, hexA(meta.color, 0));
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    pts.forEach((p, i) => { if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); });
    ctx.strokeStyle = meta.color;
    ctx.lineWidth = 2.1;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();

    // 最新点
    const last = pts[pts.length - 1];
    if (!reduceMotion) {
      ctx.beginPath();
      ctx.arc(last.x, last.y, 7.5, 0, Math.PI * 2);
      ctx.fillStyle = hexA(meta.color, .16);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(last.x, last.y, 3.6, 0, Math.PI * 2);
    ctx.fillStyle = meta.color;
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = '#FFFEFB';
    ctx.stroke();

    // 悬停十字线
    if (chart.hoverIndex != null && chart.hoverIndex >= 0 && chart.hoverIndex < pts.length) {
      const hp = pts[chart.hoverIndex];
      ctx.save();
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = 'rgba(38, 58, 48, .3)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hp.x, pad.t);
      ctx.lineTo(hp.x, pad.t + ph);
      ctx.stroke();
      ctx.restore();
      ctx.beginPath();
      ctx.arc(hp.x, hp.y, 5.2, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFEFB';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = meta.color;
      ctx.stroke();
    }
  }

  function positionChartTip() {
    const tip = $('#chartTip');
    if (!tip) return;
    const g = chart.geom, data = chart.data;
    if (!g || chart.hoverIndex == null || !data[chart.hoverIndex]) { tip.hidden = true; return; }
    const d = data[chart.hoverIndex];
    const meta = CHART_META[chart.metric];
    const cfg = SENSORS[chart.metric];
    const x = g.pad.l + clamp((d.t - g.t0) / (g.t1 - g.t0), 0, 1) * g.pw;
    const y = g.pad.t + (1 - (d.v - g.axis.min) / (g.axis.max - g.axis.min)) * g.ph;
    tip.innerHTML = `<span>${fmtTipTime(d.t)}</span><strong><i style="background:${meta.color}"></i>${escHTML(cfg.label)} ${fmtUnit(chart.metric, d.v)}</strong>`;
    tip.hidden = false;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let left = x + 14;
    if (left + tw > g.W - 4) left = x - tw - 14;
    left = clamp(left, 4, Math.max(4, g.W - tw - 4));
    let top = y - th - 12;
    if (top < 4) top = y + 14;
    top = clamp(top, 4, Math.max(4, g.H - th - 4));
    tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }

  function onChartMove(evt) {
    const g = chart.geom, data = chart.data, cv = $('#trendChart');
    if (!g || !data || data.length < 2 || !cv) return;
    const rect = cv.getBoundingClientRect();
    const x = evt.clientX - rect.left;
    if (x < g.pad.l - 10 || x > g.W - g.pad.r + 10) {
      if (chart.hoverIndex != null) {
        chart.hoverIndex = null;
        const tip = $('#chartTip');
        if (tip) tip.hidden = true;
        drawChart();
      }
      return;
    }
    const frac = clamp((x - g.pad.l) / g.pw, 0, 1);
    const targetT = g.t0 + frac * (g.t1 - g.t0);
    let best = 0, bestD = Infinity;
    for (let i = 0; i < data.length; i++) {
      const d = Math.abs(data[i].t - targetT);
      if (d < bestD) { bestD = d; best = i; }
    }
    chart.hoverIndex = best;
    drawChart();
    positionChartTip();
  }

  /* ------------------------------------------------------------------------
     Toast
  ------------------------------------------------------------------------ */
  function showToast(message, type = 'ok') {
    const stack = $('#toastStack');
    if (!stack) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    const icon = type === 'error'
      ? '<circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/>'
      : type === 'warn'
        ? '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 2.4 17.5A2 2 0 0 0 4.1 20.5h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>'
        : '<path d="M20 6 9 17l-5-5"/>';
    el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg><span>${escHTML(message)}</span>`;
    stack.appendChild(el);
    while (stack.children.length > 4) stack.firstElementChild.remove();
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 260);
    }, 3200);
  }

  /* ------------------------------------------------------------------------
     数据源切换与 WebSocket 接入
  ------------------------------------------------------------------------ */
  let ws = null;

  function updateWsButton() {
    const btn = $('#wsConnectBtn');
    if (!btn) return;
    const connecting = !!(ws && ws.readyState === WebSocket.CONNECTING);
    if (connecting) {
      btn.disabled = true;
      btn.textContent = '正在连接…';
      btn.classList.remove('disconnect');
      return;
    }
    btn.disabled = false;
    const connected = state.source === 'ws' && !!(ws && ws.readyState === WebSocket.OPEN);
    btn.textContent = connected ? '断开连接' : '连接并接收';
    btn.classList.toggle('disconnect', connected);
  }

  function updateStreamUI() {
    const paused = !state.running;
    document.body.classList.toggle('is-paused', paused);
    const key = `${state.source}|${paused ? 'paused' : 'running'}`;
    if (state._streamUiKey === key) { updateWsButton(); return; }
    state._streamUiKey = key;

    const chip = $('#streamChip');
    if (chip) {
      if (paused) chip.innerHTML = '<i class="dot idle"></i><span id="streamChipText">接收已暂停</span>';
      else {
        const label = state.source === 'sim' ? '模拟源' : state.source === 'cloud' ? '云平台' : 'WebSocket';
        chip.innerHTML = `<i class="dot ok pulse"></i><span id="streamChipText">${label} · 接收中</span>`;
      }
    }
    setText('#toggleStreamText', paused ? '继续' : '暂停');
    const toggle = $('#toggleStreamBtn');
    if (toggle) toggle.setAttribute('aria-label', paused ? '继续数据接收' : '暂停数据接收');

    const flag = $('#liveFlag');
    if (flag) flag.innerHTML = paused ? '<i class="dot idle"></i>PAUSED' : '<i class="dot ok pulse"></i>LIVE';

    setText('#termSource', state.source === 'sim' ? 'source: simulator' : state.source === 'cloud' ? 'source: mqtt-cloud' : 'source: websocket');
    updateWsButton();
  }

  function setSourceTabUI(target) {
    $$('.source-tabs button').forEach(b => {
      const on = b.dataset.source === target;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const simPane = $('#sourcePaneSim'), wsPane = $('#sourcePaneWs');
    if (simPane) simPane.hidden = target !== 'sim';
    if (wsPane) wsPane.hidden = target !== 'ws';
  }

  function closeWsSilently() {
    const sock = ws;
    ws = null;
    if (sock) {
      sock.onopen = null; sock.onmessage = null; sock.onerror = null; sock.onclose = null;
      try { sock.close(); } catch (e) { /* ignore */ }
    }
  }

  function onSourceTabClick(target) {
    if (target === 'ws') {
      setSourceTabUI('ws');
      const input = $('#wsUrl');
      if (input && state.source !== 'ws' && !ws) {
        setTimeout(() => { try { input.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }, 30);
      }
      return;
    }
    const wasWs = state.source === 'ws' || !!ws;
    closeWsSilently();
    if (state.source === 'ws') {
      state.source = 'sim';
      state.running = true;
    }
    state._streamUiKey = null;
    setSourceTabUI('sim');
    updateWsButton();
    updateStreamUI();
    renderAll();
    renderTerminal();
    if (wasWs) showToast('已切回内置模拟源', 'ok');
  }

  function connectWS(url) {
    const raw = String(url || '').trim();
    if (!/^wss?:\/\/[^\s]+$/i.test(raw)) {
      showToast('请输入合法的 WebSocket 地址（以 ws:// 或 wss:// 开头）', 'error');
      return;
    }
    setSourceTabUI('ws');
    closeWsSilently();

    let sock;
    try {
      sock = new WebSocket(raw);
    } catch (err) {
      showToast('无法创建 WebSocket 连接，请检查地址格式', 'error');
      return;
    }
    ws = sock;
    updateWsButton();

    let opened = false;
    const timer = setTimeout(() => {
      if (ws === sock && !opened) {
        closeWsSilently();
        updateWsButton();
        showToast('连接超时：请确认云端 WebSocket 服务已启动且地址可达', 'error');
      }
    }, 6000);

    sock.onopen = () => {
      if (ws !== sock) return;
      clearTimeout(timer);
      opened = true;
      state.source = 'ws';
      state.running = true;
      state._streamUiKey = null;
      setSourceTabUI('ws');
      updateStreamUI();
      updateWsButton();
      renderAll();
      renderTerminal();
      showToast('WebSocket 已连接，开始接收云端数据', 'ok');
    };

    sock.onmessage = ev => {
      if (ws !== sock) return;
      let data;
      try {
        data = JSON.parse(typeof ev.data === 'string' ? ev.data : '');
      } catch (err) {
        notifyBadFrame();
        return;
      }
      if (!state.running) return;
      const res = applyFrame(data, 'ws');
      if (res.ok) {
        renderAll();
        if (state.view === 'access') renderTerminal();
      } else {
        notifyBadFrame();
      }
    };

    sock.onerror = () => { /* onclose 统一收尾 */ };

    sock.onclose = () => {
      if (ws !== sock) return;
      clearTimeout(timer);
      ws = null;
      if (state.source === 'ws') {
        state.source = 'sim';
        state._streamUiKey = null;
        updateStreamUI();
        setSourceTabUI('ws');
        renderAll();
        renderTerminal();
        showToast('WebSocket 连接已断开，已切回内置模拟源', 'warn');
      } else {
        updateWsButton();
        if (!opened) showToast('连接失败：未找到可用的 WebSocket 服务，已保持模拟数据源', 'error');
      }
    };
  }

  function disconnectWS() {
    closeWsSilently();
    const wasWs = state.source === 'ws';
    if (wasWs) {
      state.source = 'sim';
      state.running = true;
      state._streamUiKey = null;
    }
    updateWsButton();
    updateStreamUI();
    setSourceTabUI('ws');
    renderAll();
    renderTerminal();
    if (wasWs) showToast('已断开 WebSocket，恢复内置模拟源', 'ok');
  }

  let lastBadAt = 0;
  function notifyBadFrame() {
    const now = Date.now();
    if (now - lastBadAt < 4000) return;
    lastBadAt = now;
    showToast('收到不符合报文结构的帧，已忽略', 'warn');
  }

  /* ------------------------------------------------------------------------
     总渲染与视图切换
  ------------------------------------------------------------------------ */
  function renderAll() {
    renderValues();
    renderStatus();
    renderAccessSummary();
    renderAlarms();
    renderRules();
    renderTimeline();
    if (state.view === 'overview') renderTrend();
    updateStreamUI();
  }

  function switchView(name) {
    if (!VIEW_META[name]) name = 'overview';
    state.view = name;
    $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${name}`));
    $$('.nav-item').forEach(btn => {
      const on = btn.dataset.view === name;
      btn.classList.toggle('active', on);
      if (on) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    setText('#pageTitle', VIEW_META[name].title);
    setText('#pageSub', VIEW_META[name].sub);
    document.title = `${VIEW_META[name].title} · 禾仓智控`;
    try {
      if (name === 'overview') history.replaceState(null, '', location.pathname + location.search);
      else history.replaceState(null, '', `#${name}`);
    } catch (e) { /* file:// 环境下忽略 */ }

    if (name === 'alarms') {
      renderAlarms();
      renderRules();
      renderTimeline();
    } else if (name === 'history') {
      if (HSTATE.data) renderHistory(); else loadHistory(HSTATE.days);
    } else if (name === 'overview') {
      requestAnimationFrame(() => renderTrend());
    }
    window.scrollTo(0, 0);
  }

  function toggleStream() {
    state.running = !state.running;
    state._streamUiKey = null;
    updateStreamUI();
    renderAll();
    if (state.running) {
      showToast(state.source === 'sim' ? '已恢复数据接收' : '已恢复接收，等待云端下一帧推送', 'ok');
      if (state.source === 'sim') tickSim();
    } else {
      showToast('已暂停数据接收，当前读数已冻结', 'warn');
    }
  }

  async function copySchema() {
    const text = SCHEMA_EXAMPLE;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        if (!ok) throw new Error('copy failed');
      }
      showToast('标准报文 JSON 已复制到剪贴板', 'ok');
    } catch (e) {
      showToast('复制失败，请手动选择报文内容', 'warn');
    }
  }

  /* ------------------------------------------------------------------------
     历史记录（一周监测数值）
     数据源：GET /api/history?days=N —— 服务端按小时 / 按天聚合 avg·min·max
  ------------------------------------------------------------------------ */
  const HIST_CHANNELS = [
    { key: 'outTemp',      node: 'outdoor', field: 'air_temp',          label: '仓外温度', unit: '°C',  dec: 1, color: '#C4663A' },
    { key: 'outHum',       node: 'outdoor', field: 'air_humidity',      label: '仓外湿度', unit: '%RH', dec: 0, color: '#3D79A6' },
    { key: 'water',        node: 'outdoor', field: 'water_depth',       label: '积水深度', unit: 'cm',  dec: 1, color: '#4C8FA8' },
    { key: 'airTemp',      node: 'indoor',  field: 'air_temp',          label: '空气温度', unit: '°C',  dec: 1, color: '#B4623C' },
    { key: 'airHum',       node: 'indoor',  field: 'air_humidity',      label: '空气湿度', unit: '%RH', dec: 0, color: '#3D79A6' },
    { key: 'moisture',     node: 'indoor',  field: 'grain_moisture',    label: '粮食水分', unit: '%',   dec: 2, color: '#C7871F' },
    { key: 'o2',           node: 'indoor',  field: 'o2',                label: 'O₂ 浓度', unit: '%',   dec: 1, color: '#5C8F6B' },
    { key: 'co2',          node: 'indoor',  field: 'co2',               label: 'CO₂ 浓度', unit: 'ppm', dec: 0, color: '#2E7D64' },
    { key: 'grainTempTop', node: 'indoor',  field: 'grain_temp_top',    label: '上层粮温', unit: '°C',  dec: 1, color: '#C4663A' },
    { key: 'grainTempBot', node: 'indoor',  field: 'grain_temp_bottom', label: '下层粮温', unit: '°C',  dec: 1, color: '#8A6A3F' }
  ];

  const HSTATE = { days: 7, metric: 'airTemp', data: null, loading: false, reqId: 0 };

  const fmtNum = (v, dec) => {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return dec === 0 ? String(Math.round(Number(v))) : Number(v).toFixed(dec);
  };

  const chOf = key => HIST_CHANNELS.find(c => c.key === key) || HIST_CHANNELS[0];

  async function loadHistory(days, force) {
    const want = days || HSTATE.days;
    if (HSTATE.loading) return;
    if (HSTATE.data && HSTATE.data.days === want && !force) { renderHistory(); return; }

    HSTATE.loading = true;
    const rid = ++HSTATE.reqId;
    try {
      const res = await fetch('/api/history?days=' + want + '&_=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const d = await res.json();
      if (rid !== HSTATE.reqId) return;
      HSTATE.days = d.days || want;
      HSTATE.data = d;
      renderHistory();
    } catch (e) {
      if (rid !== HSTATE.reqId) return;
      HSTATE.data = null;
      setText('#histSamples', '—');
      setText('#histLatest', '—');
      setText('#histWindow', want);
      const tabs = $('#histTabs'); if (tabs) tabs.innerHTML = '';
      const wrap = $('#histChart');
      if (wrap) wrap.innerHTML = '<div class="hc-empty">历史数据加载失败，请确认服务端已提供 /api/history 接口</div>';
      const tbl = $('#histTable'); if (tbl) tbl.innerHTML = '';
    } finally {
      HSTATE.loading = false;
    }
  }

  function renderHistory() {
    const d = HSTATE.data;
    if (!d) return;
    setText('#histWindow', d.days);
    setText('#histSamples', nf0.format((d.counts.indoor || 0) + (d.counts.outdoor || 0)));
    setText('#histChannels', HIST_CHANNELS.length);
    setText('#histLatest', d.last ? String(d.last).slice(5, 16) : '—');
    renderHistTabs();
    renderHistChart();
    renderHistTable();
  }

  function renderHistTabs() {
    const box = $('#histTabs');
    if (!box) return;
    box.innerHTML = HIST_CHANNELS.map(c => {
      const on = c.key === HSTATE.metric;
      return `<button class="hist-tab${on ? ' active' : ''}" type="button" role="tab" aria-selected="${on}" data-hist-key="${c.key}">${c.label}<i>${c.unit}</i></button>`;
    }).join('');
  }

  function renderHistChart() {
    const wrap = $('#histChart');
    if (!wrap) return;
    const ch = chOf(HSTATE.metric);
    const d = HSTATE.data;
    const pts = (d && d.series && d.series[ch.node] && d.series[ch.node][ch.field]) || [];
    const title = $('#histChartTitle');
    if (title) title.textContent = ch.label + ' · 小时均值（' + ch.unit + '）';

    const legend = document.querySelector('.hc-legend');
    if (legend) {
      const band = legend.querySelector('.hl-band');
      const lineKey = legend.querySelector('.hl-line');
      if (band) band.style.background = ch.color + '2E';
      if (lineKey) lineKey.style.background = ch.color;
    }

    if (!pts.length) {
      wrap.innerHTML = '<div class="hc-empty">所选时间段内暂无该监测项记录</div>';
      return;
    }

    const W = Math.max(620, wrap.clientWidth || 960);
    const H = 272;
    const padL = 56, padR = 20, padT = 16, padB = 32;
    const iw = W - padL - padR, ih = H - padT - padB;

    const toTs = t => Date.parse(String(t).replace(' ', 'T'));
    const times = pts.map(p => toTs(p.t));
    const t0 = times[0], t1 = times[times.length - 1];

    let lo = Infinity, hi = -Infinity;
    pts.forEach(p => {
      const a = p.min == null ? p.avg : p.min;
      const b = p.max == null ? p.avg : p.max;
      if (a < lo) lo = a;
      if (b > hi) hi = b;
    });
    if (!isFinite(lo) || !isFinite(hi)) { lo = 0; hi = 1; }
    if (hi - lo < 1e-9) { const c0 = (hi + lo) / 2; const span0 = Math.abs(c0) * 0.02 || 0.5; lo = c0 - span0; hi = c0 + span0; }
    const padY = (hi - lo) * 0.14;
    lo -= padY; hi += padY;

    const X = t => (t1 === t0 ? padL + iw / 2 : padL + ((t - t0) / (t1 - t0)) * iw);
    const Y = v => padT + (1 - (v - lo) / (hi - lo)) * ih;

    let grid = '';
    for (let i = 0; i <= 4; i++) {
      const v = lo + (hi - lo) * i / 4;
      const y = Y(v);
      grid += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${(W - padR).toFixed(1)}" y2="${y.toFixed(1)}" stroke="#EDE8DB" stroke-width="1"/>`
            + `<text x="${padL - 10}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="#9A9484">${fmtNum(v, ch.dec)}</text>`;
    }

    const spanDays = (t1 - t0) / 86400000;
    const segs = 6;
    let xAxis = '';
    for (let i = 0; i <= segs; i++) {
      const t = t0 + (t1 - t0) * i / segs;
      const x = X(t);
      const dt = new Date(t);
      const lab = spanDays > 1.2
        ? `${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`
        : `${pad2(dt.getHours())}:00`;
      xAxis += `<line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${(padT + ih).toFixed(1)}" stroke="#F5F1E6" stroke-width="1"/>`
             + `<text x="${x.toFixed(1)}" y="${H - 9}" text-anchor="middle" font-size="10" fill="#9A9484">${lab}</text>`;
    }

    const up = pts.map(p => `${X(toTs(p.t)).toFixed(1)},${Y(p.max == null ? p.avg : p.max).toFixed(1)}`);
    const down = pts.slice().reverse().map(p => `${X(toTs(p.t)).toFixed(1)},${Y(p.min == null ? p.avg : p.min).toFixed(1)}`);
    const band = 'M' + up.join(' L') + ' L' + down.join(' L') + ' Z';
    const line = 'M' + pts.map(p => `${X(toTs(p.t)).toFixed(1)},${Y(p.avg).toFixed(1)}`).join(' L');

    wrap.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${escHTML(ch.label)}历史曲线">
      ${grid}${xAxis}
      <path d="${band}" fill="${ch.color}" opacity="0.14"/>
      <path d="${line}" fill="none" stroke="${ch.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${X(toTs(pts[pts.length - 1].t)).toFixed(1)}" cy="${Y(pts[pts.length - 1].avg).toFixed(1)}" r="3" fill="${ch.color}" stroke="#fff" stroke-width="1.5"/>
    </svg>`;
  }

  function histDateList() {
    const d = HSTATE.data;
    if (!d || !d.first || !d.last) return [];
    const a = new Date(String(d.first).replace(' ', 'T'));
    const b = new Date(String(d.last).replace(' ', 'T'));
    if (!isFinite(a.getTime()) || !isFinite(b.getTime())) return [];
    const out = [];
    const cur = new Date(a.getFullYear(), a.getMonth(), a.getDate());
    const end = new Date(b.getFullYear(), b.getMonth(), b.getDate());
    let guard = 0;
    while (cur <= end && guard++ < 40) {
      out.push(`${cur.getFullYear()}-${pad2(cur.getMonth() + 1)}-${pad2(cur.getDate())}`);
      cur.setDate(cur.getDate() + 1);
    }
    return out;
  }

  function renderHistTable() {
    const tbl = $('#histTable');
    if (!tbl || !HSTATE.data) return;
    const d = HSTATE.data;
    const dates = histDateList();

    if (!dates.length) {
      tbl.innerHTML = '<tbody><tr><td class="na" style="text-align:center;padding:28px">所选时间段内没有记录</td></tr></tbody>';
      return;
    }

    const showWeek = dates.length <= 12;
    let head = '<thead><tr><th>监测项</th>';
    dates.forEach(ds => {
      const dt = new Date(ds + 'T00:00:00');
      head += `<th>${ds.slice(5)}${showWeek ? `<em>${WEEK[dt.getDay()]}</em>` : ''}</th>`;
    });
    head += '<th>区间均值</th></tr></thead>';

    let body = '<tbody>';
    HIST_CHANNELS.forEach(c => {
      const arr = (d.daily && d.daily[c.node] && d.daily[c.node][c.field]) || [];
      const map = {};
      arr.forEach(p => { map[String(p.t)] = p; });

      let sum = 0, cnt = 0, cells = '';
      dates.forEach(ds => {
        const p = map[ds];
        if (!p) { cells += '<td class="na">—</td>'; return; }
        sum += p.avg; cnt++;
        const tip = `均值 ${fmtNum(p.avg, c.dec)}${c.unit} · 最低 ${fmtNum(p.min, c.dec)} · 最高 ${fmtNum(p.max, c.dec)} · ${p.n} 条样本`;
        cells += `<td title="${tip}">${fmtNum(p.avg, c.dec)}</td>`;
      });
      const rowAvg = cnt ? sum / cnt : null;
      body += `<tr data-hist-key="${c.key}" class="${c.key === HSTATE.metric ? 'active' : ''}">`
            + `<td class="name">${c.label}<small>${c.unit}</small></td>${cells}`
            + `<td class="avg">${fmtNum(rowAvg, c.dec)}</td></tr>`;
    });
    body += '</tbody>';

    tbl.innerHTML = head + body;
  }

  function pickHistMetric(key) {
    if (!chOf(key)) return;
    HSTATE.metric = key;
    $$('#histTabs .hist-tab').forEach(b => {
      const on = b.dataset.histKey === key;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    $$('#histTable tbody tr').forEach(tr => tr.classList.toggle('active', tr.dataset.histKey === key));
    renderHistChart();
  }

  /* ------------------------------------------------------------------------
     通风风机远程控制
     POST /api/control {device_id, action} -> 服务器 publish granary/esp32_001/cmd
     设备端无状态回传，因此界面只显示「最近一次成功下发的指令」，不虚构运行状态
  ------------------------------------------------------------------------ */
  const FAN = { last: null, at: 0, busy: false };

  function setFanUI(kind, chipText, footText, footKind) {
    const chip = $('#fanStateChip');
    if (chip) chip.className = 'fp-state' + (kind ? ' ' + kind : '');
    const ct = $('#fanStateText');
    if (ct) ct.textContent = chipText;

    const foot = $('#fanFoot');
    if (foot) {
      foot.textContent = footText;
      foot.className = 'fp-foot' + (footKind ? ' ' + footKind : '');
    }
  }

  async function controlFan(action) {
    if (FAN.busy) return;
    const onBtn = $('#fanOnBtn'), offBtn = $('#fanOffBtn'), autoBtn = $('#fanAutoBtn');
    if (!onBtn || !offBtn) return;

    FAN.busy = true;
    onBtn.disabled = true; offBtn.disabled = true;
    if (autoBtn) autoBtn.disabled = true;
    setFanUI('', '下发中…', '正在向 esp32_001 下发指令…');

    try {
      const res = await fetch('/api/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device_id: 'esp32_001', action: action })
      });
      const d = await res.json();
      const now = new Date();
      const hms = [now.getHours(), now.getMinutes(), now.getSeconds()].map(pad2).join(':');

      if (d && d.ok) {
        FAN.last = action;
        FAN.at = now.getTime();
        if (action === 'fan_on') {
          setFanUI('on', '已下发 · 开启', `最近下发：${hms} · 开启风机（设备手动保持 10 分钟）`, 'ok');
        } else if (action === 'fan_off') {
          setFanUI('off', '已下发 · 关闭', `最近下发：${hms} · 关闭风机（设备手动保持 10 分钟）`, 'ok');
        } else {
          setFanUI('auto', '已下发 · 自动', `最近下发：${hms} · 恢复按阈值自动通风`, 'ok');
        }
        showToast(d.msg || '指令已下发', 'ok');
      } else {
        setFanUI(FAN.last === 'fan_on' ? 'on' : FAN.last === 'fan_off' ? 'off' : '',
                  FAN.last === 'fan_on' ? '已下发 · 开启' : FAN.last === 'fan_off' ? '已下发 · 关闭' : '待机 · 未下发',
                  `下发失败：${(d && d.msg) || '未知错误'}`, 'err');
        showToast((d && d.msg) || '指令下发失败', 'error');
      }
    } catch (e) {
      setFanUI('', '待机 · 未下发', '下发失败：无法连接服务器或接口不可用', 'err');
      showToast('指令下发失败：无法连接服务器', 'error');
    } finally {
      setTimeout(() => {
        FAN.busy = false;
        onBtn.disabled = false; offBtn.disabled = false;
        if (autoBtn) autoBtn.disabled = false;
      }, 1500);
    }
  }

  /* ------------------------------------------------------------------------
     事件绑定
  ------------------------------------------------------------------------ */
  function bindEvents() {
    $$('.nav-item').forEach(btn => btn.addEventListener('click', () => switchView(btn.dataset.view)));
    $$('[data-goto]').forEach(btn => btn.addEventListener('click', () => switchView(btn.dataset.goto)));
    const toggle = $('#toggleStreamBtn');
    if (toggle) toggle.addEventListener('click', toggleStream);

    const fanOn = $('#fanOnBtn'), fanOff = $('#fanOffBtn'), fanAuto = $('#fanAutoBtn');
    if (fanOn) fanOn.addEventListener('click', () => controlFan('fan_on'));
    if (fanOff) fanOff.addEventListener('click', () => controlFan('fan_off'));
    if (fanAuto) fanAuto.addEventListener('click', () => controlFan('fan_auto'));

    const histDays = $('#histDays');
    if (histDays) {
      histDays.addEventListener('click', e => {
        const btn = e.target.closest ? e.target.closest('button[data-days]') : null;
        if (!btn) return;
        const want = Number(btn.dataset.days) || 7;
        if (want === HSTATE.days && HSTATE.data) return;
        $$('#histDays button').forEach(b => b.classList.toggle('active', b === btn));
        loadHistory(want, true);
      });
    }

    const histTabs = $('#histTabs');
    if (histTabs) {
      histTabs.addEventListener('click', e => {
        const btn = e.target.closest ? e.target.closest('[data-hist-key]') : null;
        if (btn) pickHistMetric(btn.dataset.histKey);
      });
    }

    const histTable = $('#histTable');
    if (histTable) {
      histTable.addEventListener('click', e => {
        const tr = e.target.closest ? e.target.closest('tr[data-hist-key]') : null;
        if (tr) pickHistMetric(tr.dataset.histKey);
      });
    }

    const histExport = $('#histExport');
    if (histExport) {
      histExport.addEventListener('click', () => {
        window.location.href = '/api/export?days=' + HSTATE.days;
      });
    }

    document.addEventListener('click', e => {
      const ackBtn = e.target.closest ? e.target.closest('[data-ack]') : null;
      if (ackBtn) acknowledge(ackBtn.dataset.ack);
    });

    const metricSeg = $('#metricSeg');
    if (metricSeg) {
      metricSeg.addEventListener('click', e => {
        const btn = e.target.closest ? e.target.closest('button[data-metric-key]') : null;
        if (!btn || !CHART_META[btn.dataset.metricKey]) return;
        chart.metric = btn.dataset.metricKey;
        chart.hoverIndex = null;
        const tip = $('#chartTip');
        if (tip) tip.hidden = true;
        $$('#metricSeg button').forEach(x => {
          const on = x === btn;
          x.classList.toggle('active', on);
          x.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        renderTrend();
      });
    }

    const rangeSeg = $('#rangeSeg');
    if (rangeSeg) {
      rangeSeg.addEventListener('click', e => {
        const btn = e.target.closest ? e.target.closest('button[data-range]') : null;
        if (!btn) return;
        chart.range = Number(btn.dataset.range) || 24;
        chart.hoverIndex = null;
        const tip = $('#chartTip');
        if (tip) tip.hidden = true;
        $$('#rangeSeg button').forEach(x => {
          const on = x === btn;
          x.classList.toggle('active', on);
          x.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        renderTrend();
      });
    }

    const cv = $('#trendChart');
    if (cv) {
      cv.addEventListener('mousemove', onChartMove);
      cv.addEventListener('mouseleave', () => {
        chart.hoverIndex = null;
        const tip = $('#chartTip');
        if (tip) tip.hidden = true;
        drawChart();
      });
    }

    $$('.source-tabs button').forEach(btn => btn.addEventListener('click', () => onSourceTabClick(btn.dataset.source)));

    const wsBtn = $('#wsConnectBtn');
    if (wsBtn) wsBtn.addEventListener('click', () => {
      if (state.source === 'ws' && ws) disconnectWS();
      else connectWS($('#wsUrl') ? $('#wsUrl').value : '');
    });
    const wsInput = $('#wsUrl');
    if (wsInput) wsInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (state.source === 'ws' && ws) disconnectWS();
        else connectWS(wsInput.value);
      }
    });

    const clearBtn = $('#clearStreamBtn');
    if (clearBtn) clearBtn.addEventListener('click', () => {
      state.packets = [];
      renderTerminal();
      showToast('数据流已清空，等待下一帧下行数据', 'ok');
    });

    const copyBtn = $('#copySchemaBtn');
    if (copyBtn) copyBtn.addEventListener('click', copySchema);
  }

  /* ------------------------------------------------------------------------
     初始化
  ------------------------------------------------------------------------ */
  function init() {
    const now = Date.now();

    SENSOR_ORDER.forEach(key => {
      const c = SENSORS[key];
      state.values[key] = round(c.base, c.storage);
      state.history[key] = seedHistory(key, c, now);
    });

    SENSOR_ORDER.forEach(key => {
      if (statusInfo(key, state.values[key]).level !== 'ok') {
        state.alarmSince[key] = computeAlarmSince(key, now);
      }
    });

    state.eventSeq = 0;
    state.events = [];

    state.seq = 28426;
    state.totalFrames = 28426;
    state.latency = 38;
    state.packets = [];
    state.frameTimes = [];
    recordFrame(buildPayload(state.values, now - 2000), now - 2000, 'sim');
    recordFrame(buildPayload(state.values, now), now, 'sim');
    state.lastFrameAt = now;

    const codeEl = $('#schemaCode');
    if (codeEl) codeEl.innerHTML = highlightJSON(SCHEMA_EXAMPLE);

    bindEvents();
    bindThresholdUI();
    syncFootLabels();
    pullThresholds();
    updateClock();
    setInterval(updateClock, 1000);

    setSourceTabUI('sim');
    state._streamUiKey = null;
    renderAll();
    updateStreamUI();
    renderTerminal();

    const initial = (location.hash || '').replace('#', '');
    if (VIEW_META[initial]) switchView(initial);

    if (window.ResizeObserver) {
      let raf = null;
      const ro = new ResizeObserver(() => {
        if (state.view !== 'overview') return;
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => { renderTrend(); });
      });
      const wrap = $('#chartWrap');
      if (wrap) ro.observe(wrap);
    } else {
      window.addEventListener('resize', () => { if (state.view === 'overview') renderTrend(); });
    }
    window.addEventListener('resize', () => { if (state.view === 'history') renderHistChart(); });

    pullReal();
    setInterval(pullReal, 5000);
  }

  /* ------------------------------------------------------------------------
     对外接口：供控制台 / 外部脚本注入数据或连接云端
  ------------------------------------------------------------------------ */
  window.GrainReceiver = {
    ingest(payload) {
      if (!state.running) return { ok: false, reason: 'paused' };
      const res = applyFrame(payload, state.source);
      if (res.ok) {
        renderAll();
        renderTerminal();
      }
      return res;
    },
    connect(url) {
      if (url && $('#wsUrl')) $('#wsUrl').value = url;
      connectWS(url || ($('#wsUrl') ? $('#wsUrl').value : ''));
    },
    disconnect() { disconnectWS(); },
    getSnapshot() {
      const status = {};
      SENSOR_ORDER.forEach(k => { status[k] = statusInfo(k, state.values[k]).level; });
      return {
        timestamp: state.lastFrameAt,
        source: state.source,
        running: state.running,
        values: { ...state.values },
        status,
        frames: state.totalFrames
      };
    },
    sensors: SENSOR_ORDER.slice()
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
