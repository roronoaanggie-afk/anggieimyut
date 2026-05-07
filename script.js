// =============================================
// IoT MONITORING SYSTEM - script.js
// ESP32 + DHT11 + LDR + 4 Relay via MQTT
// =============================================

// ===== MQTT CONFIG (dari arduino.ino) =====
const MQTT_BROKER = 'wss://f8ac9a37c3014708b1bc7aebe16122c4.s1.eu.hivemq.cloud:8884/mqtt';
const MQTT_OPTIONS = {
  clientId: 'web_' + Math.random().toString(16).substr(2, 8),
  username: 'Anggie',
  password: 'Anggie123',
  clean: true,
  reconnectPeriod: 5000,
  connectTimeout: 10000,
};

// ===== MQTT TOPICS (sesuai arduino.ino) =====
const TOPIC = {
  suhu: 'iot/suhu',
  kelembaban: 'iot/kelembaban',
  ldr: 'iot/ldr',
  relay: ['iot/relay1', 'iot/relay2', 'iot/relay3', 'iot/relay4'],
  relaySet: ['iot/relay1/set', 'iot/relay2/set', 'iot/relay3/set', 'iot/relay4/set'],
  allRelay: 'iot/allrelay/set',
  mode: 'iot/mode',
  modeSet: 'iot/mode/set',
};

// ===== STATE =====
let mqttClient = null;
let currentMode = 'manual';          // 'manual' | 'auto'
let relayStates = [false, false, false, false];
let sensorData = { suhu: null, kelembaban: null, ldr: null };
let prevLdrState = null;              // untuk deteksi perubahan cahaya
let prevTempHot = false;             // untuk deteksi suhu > 30
let historyData = [];
const MAX_HISTORY = 50;
const MAX_CHART_POINTS = 20;

// Chart data
let chartLabels = [];
let chartDataTemp = [];
let chartDataHum = [];
let tempChart = null;
let humChart = null;

// Alert queue
let alertQueue = [];
let alertShowing = false;

// =============================================
// INIT
// =============================================
document.addEventListener('DOMContentLoaded', () => {
  initChart();
  updateClock();
  setInterval(updateClock, 1000);
  connectMQTT();
});

// =============================================
// CLOCK
// =============================================
function updateClock() {
  const now = new Date();
  document.getElementById('headerTime').textContent =
    now.toLocaleTimeString('id-ID', { hour12: false });
}

// =============================================
// MQTT CONNECTION
// =============================================
function connectMQTT() {
  setConnStatus('connecting');

  try {
    mqttClient = mqtt.connect(MQTT_BROKER, MQTT_OPTIONS);
  } catch (e) {
    setConnStatus('disconnected');
    showToast('❌ Gagal inisialisasi MQTT', 'error');
    return;
  }

  mqttClient.on('connect', () => {
    setConnStatus('connected');
    showToast('✅ Terhubung ke MQTT Broker', 'success');

    // Subscribe semua topik
    const allTopics = [
      TOPIC.suhu, TOPIC.kelembaban, TOPIC.ldr, TOPIC.mode,
      ...TOPIC.relay
    ];
    allTopics.forEach(t => mqttClient.subscribe(t));
  });

  mqttClient.on('message', (topic, payload) => {
    handleMessage(topic, payload.toString());
  });

  mqttClient.on('reconnect', () => setConnStatus('connecting'));
  mqttClient.on('disconnect', () => { setConnStatus('disconnected'); showToast('⚠️ Koneksi terputus, mencoba ulang...', 'warning'); });
  mqttClient.on('error', () => setConnStatus('disconnected'));
}

function setConnStatus(state) {
  const dot = document.getElementById('connDot');
  const label = document.getElementById('connLabel');
  dot.className = 'conn-dot';
  if (state === 'connected') { dot.classList.add('connected'); label.textContent = 'Terhubung'; }
  else if (state === 'disconnected') { dot.classList.add('disconnected'); label.textContent = 'Terputus'; }
  else { label.textContent = 'Menghubungkan...'; }
}

// =============================================
// MESSAGE HANDLER
// =============================================
function handleMessage(topic, msg) {
  if (topic === TOPIC.suhu) {
    const val = parseFloat(msg);
    if (!isNaN(val)) { sensorData.suhu = val; updateTempUI(val); checkTempAlert(val); tryAddHistory(); }
  }
  else if (topic === TOPIC.kelembaban) {
    const val = parseFloat(msg);
    if (!isNaN(val)) { sensorData.kelembaban = val; updateHumUI(val); tryAddHistory(); }
  }
  else if (topic === TOPIC.ldr) {
    const val = msg.trim().toUpperCase(); // 'GELAP' | 'TERANG'
    sensorData.ldr = val;
    updateLdrUI(val);
    checkLdrAlert(val);
    tryAddHistory();
  }
  else if (topic === TOPIC.mode) {
    const webMode = msg.trim().toLowerCase(); // 'auto' atau 'manual'
    if (webMode !== currentMode) {
      updateModeUI(webMode);
    }
  }
  else {
    // Relay state topics
    for (let i = 0; i < 4; i++) {
      if (topic === TOPIC.relay[i]) {
        relayStates[i] = (msg === 'ON');
        updateRelayUI(i);
        break;
      }
    }
  }
}

// =============================================
// SENSOR UI UPDATES
// =============================================
function updateTempUI(val) {
  const el = document.getElementById('tempVal');
  animateValue(el, val + '°', true);

  // Progress bar (0-50°C)
  const pct = Math.min(100, Math.max(0, (val / 50) * 100));
  document.getElementById('tempFill').style.width = pct + '%';

  // Activate live dot
  activateLiveDot('tempLiveDot');

  // Determine condition
  const card = document.getElementById('cardTemp');
  card.classList.remove('temp-normal', 'temp-warm', 'temp-hot');
  let cond = '--';
  if (val >= 20 && val <= 25) {
    cond = 'Normal (20-25°C)';
    card.classList.add('temp-normal');
  } else if (val >= 26 && val <= 30) {
    cond = 'Hangat (26-30°C)';
    card.classList.add('temp-warm');
  } else if (val > 30) {
    cond = 'Panas! (>30°C)';
    card.classList.add('temp-hot');
  } else {
    cond = 'Dingin (<20°C)';
    card.classList.add('temp-normal');
  }
  document.getElementById('tempCondition').textContent = cond;

  // Chart data
  updateChartData(val, sensorData.kelembaban);
}

function updateHumUI(val) {
  const el = document.getElementById('humVal');
  animateValue(el, val + '%', true);

  const pct = Math.min(100, val);
  document.getElementById('humFill').style.width = pct + '%';
  activateLiveDot('humLiveDot');

  let cond = '--';
  if (val < 30) cond = 'Sangat Kering';
  else if (val <= 50) cond = 'Normal';
  else if (val <= 70) cond = 'Lembab';
  else cond = 'Sangat Lembab';
  document.getElementById('humCondition').textContent = cond;
}

function updateLdrUI(val) {
  const isGelap = (val === 'GELAP');
  const display = document.getElementById('ldrVal');
  display.textContent = isGelap ? '🌙 GELAP' : '☀️ TERANG';

  activateLiveDot('ldrLiveDot');

  const iconBox = document.getElementById('ldrIconBox');
  iconBox.textContent = isGelap ? '🌙' : '☀️';
  iconBox.classList.toggle('dark-mode', isGelap);

  // Animate bars
  const bars = ['ldrB1', 'ldrB2', 'ldrB3', 'ldrB4', 'ldrB5'];
  const activeBars = isGelap ? 2 : 5;
  bars.forEach((id, i) => {
    const el = document.getElementById(id);
    el.classList.remove('active-dark', 'active-light');
    if (i < activeBars) el.classList.add(isGelap ? 'active-dark' : 'active-light');
  });

  document.getElementById('ldrCondition').textContent = isGelap ? 'Gelap' : 'Terang';
}

function activateLiveDot(id) {
  const dot = document.getElementById(id);
  dot.classList.add('active');
  clearTimeout(dot._timer);
  dot._timer = setTimeout(() => dot.classList.remove('active'), 3000);
}

function animateValue(el, val, flash = false) {
  el.textContent = val;
  if (flash) { el.classList.remove('val-updated'); void el.offsetWidth; el.classList.add('val-updated'); }
}

// =============================================
// RELAY UI
// =============================================
function updateRelayUI(idx) {
  const on = relayStates[idx];
  const n = idx + 1;

  const card = document.getElementById('rCard' + n);
  const led = document.getElementById('led' + n);
  const state = document.getElementById('rState' + n);
  const btn = document.getElementById('rBtn' + n);
  const ico = document.getElementById('rBtnIco' + n);

  card.classList.toggle('relay-on', on);
  led.classList.toggle('led-on', on);
  state.textContent = on ? 'ON' : 'OFF';
  state.classList.toggle('state-on', on);
  ico.textContent = on ? '🟢' : '⭕';
}

function updateAllRelayUI() {
  for (let i = 0; i < 4; i++) updateRelayUI(i);
}

// =============================================
// MODE MANAGEMENT
// =============================================
function setMode(mode) {
  if (mqttClient && mqttClient.connected) {
    mqttClient.publish(TOPIC.modeSet, mode.toUpperCase());
  }
  updateModeUI(mode);
}

function updateModeUI(mode) {
  currentMode = mode;

  const btnManual = document.getElementById('btnManual');
  const btnAuto = document.getElementById('btnAuto');
  const infoText = document.getElementById('modeInfoText');

  btnManual.classList.toggle('mode-active', mode === 'manual');
  btnAuto.classList.toggle('mode-active', mode === 'auto');

  // Enable/disable relay buttons
  for (let i = 1; i <= 4; i++) {
    document.getElementById('rBtn' + i).disabled = (mode === 'auto');
  }
  document.getElementById('resetBtn').disabled = (mode === 'auto');

  if (mode === 'manual') {
    infoText.textContent = 'Mode Manual: Gunakan tombol di bawah untuk mengontrol setiap relay';
    showToast('Mode Manual diaktifkan', 'success');
  } else {
    infoText.textContent = 'Mode Otomatis: Relay dikontrol otomatis berdasarkan data sensor';
    showToast('Mode Otomatis diaktifkan', 'success');
  }
}

// =============================================
// RELAY CONTROL
// =============================================
function toggleRelay(idx) {
  if (currentMode === 'auto') return;
  publishRelay(idx, !relayStates[idx]);
}

function resetAllRelays() {
  if (currentMode === 'auto') return;
  for (let i = 0; i < 4; i++) publishRelay(i, false);
  showToast('Semua relay direset (BTN 5)', 'warning');
}

function publishRelay(idx, on) {
  if (mqttClient && mqttClient.connected) {
    mqttClient.publish(TOPIC.relaySet[idx], on ? 'ON' : 'OFF');
  }
  // Update local state immediately for responsiveness
  relayStates[idx] = on;
  updateRelayUI(idx);
}

// =============================================
// ALERT SYSTEM
// =============================================
function checkTempAlert(suhu) {
  const isHot = suhu > 30;
  if (isHot && !prevTempHot) {
    // Transisi ke panas
    let detailMsg = `Suhu saat ini: ${suhu.toFixed(1)}°C`;
    if (currentMode === 'auto') {
      detailMsg += ' | Relay 3 aktif otomatis';
    } else {
      detailMsg += ' | (Mode Manual: Relay 3 tidak berubah otomatis)';
    }

    queueAlert({
      type: 'danger',
      icon: '🔥',
      title: '⚠️ Suhu Terlalu Tinggi!',
      message: 'Suhu lingkungan telah melebihi batas aman 30°C. Segera ambil tindakan!',
      detail: detailMsg,
    });
  }
  prevTempHot = isHot;
}

function checkLdrAlert(ldr) {
  if (prevLdrState !== null && prevLdrState !== ldr) {
    const toGelap = ldr === 'GELAP';

    let msg = '';
    if (currentMode === 'auto') {
      msg = toGelap
        ? 'Sensor LDR mendeteksi kondisi gelap. Relay 4 & LED 4 otomatis menyala.'
        : 'Sensor LDR mendeteksi kondisi terang. Relay 4 & LED 4 otomatis mati.';
    } else {
      msg = toGelap
        ? 'Sensor LDR mendeteksi kondisi gelap. (Mode Manual: Relay 4 tidak otomatis menyala)'
        : 'Sensor LDR mendeteksi kondisi terang. (Mode Manual: Relay 4 tidak otomatis mati)';
    }

    queueAlert({
      type: 'info',
      icon: toGelap ? '🌙' : '☀️',
      title: toGelap ? '🌙 Cahaya Berubah: GELAP' : '☀️ Cahaya Berubah: TERANG',
      message: msg,
      detail: `Status sebelumnya: ${prevLdrState} → Sekarang: ${ldr}`,
    });
  }
  prevLdrState = ldr;
}

function queueAlert(opts) {
  alertQueue.push(opts);
  if (!alertShowing) showNextAlert();
}

function showNextAlert() {
  if (alertQueue.length === 0) { alertShowing = false; return; }
  alertShowing = true;
  const opts = alertQueue.shift();

  const overlay = document.getElementById('alertOverlay');
  const modal = document.getElementById('alertModal');
  document.getElementById('alertIcon').textContent = opts.icon;
  document.getElementById('alertTitle').textContent = opts.title;
  document.getElementById('alertMessage').textContent = opts.message;
  document.getElementById('alertDetail').textContent = opts.detail || '';

  modal.className = 'alert-modal ' + (opts.type || 'warning');
  overlay.classList.add('visible');
}

function closeAlert() {
  document.getElementById('alertOverlay').classList.remove('visible');
  setTimeout(() => showNextAlert(), 400);
}

// =============================================
// TOAST NOTIFICATIONS
// =============================================
function showToast(msg, type = 'success') {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  const icons = { success: '✅', warning: '⚠️', error: '❌', info: 'ℹ️' };
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `<span class="toast-ico">${icons[type] || 'ℹ️'}</span><span>${msg}</span>`;
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('toast-fade');
    setTimeout(() => toast.remove(), 400);
  }, 3000);
}

// =============================================
// HISTORY
// =============================================
let lastHistoryTime = 0;
const HISTORY_INTERVAL = 10000;

function tryAddHistory() {
  const nowMs = Date.now();
  if (sensorData.suhu === null || sensorData.kelembaban === null) return;
  if (lastHistoryTime !== 0 && nowMs - lastHistoryTime < HISTORY_INTERVAL) return;
  lastHistoryTime = nowMs;

  const now = new Date();
  const timeStr = now.toLocaleTimeString('id-ID', { hour12: false });

  const row = {
    time: timeStr,
    suhu: sensorData.suhu,
    hum: sensorData.kelembaban,
    ldr: sensorData.ldr,
    relays: [...relayStates],
  };

  historyData.unshift(row);
  if (historyData.length > MAX_HISTORY) historyData.pop();

  renderHistory();
}

function renderHistory() {
  const tbody = document.getElementById('historyBody');
  document.getElementById('historyCount').textContent = historyData.length;

  if (historyData.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-row">Belum ada data</td></tr>';
    return;
  }

  tbody.innerHTML = historyData.map(r => {
    const suhu = r.suhu !== null ? r.suhu.toFixed(1) + '°C' : '--';
    const hum = r.hum !== null ? r.hum.toFixed(1) + '%' : '--';
    const ldr = r.ldr || '--';
    const onCount = r.relays.filter(Boolean).length;

    let suhuClass = '';
    if (r.suhu > 30) suhuClass = 'badge-hot';
    else if (r.suhu >= 26) suhuClass = 'badge-warm';
    else if (r.suhu >= 20) suhuClass = 'badge-normal';

    let ldrClass = r.ldr === 'GELAP' ? 'badge-dark' : 'badge-light';

    return `<tr>
      <td>${r.time}</td>
      <td class="${suhuClass}">${suhu}</td>
      <td>${hum}</td>
      <td class="${ldrClass}">${ldr}</td>
      <td>${onCount}/4 ON</td>
    </tr>`;
  }).join('');
}

function clearHistory() {
  historyData = [];
  renderHistory();
  showToast('🗑️ Riwayat dihapus', 'warning');
}

// =============================================
// CHART
// =============================================
function makeChartOptions(yLabel) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { intersect: false, mode: 'index' },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: 'rgba(255,245,252,0.97)',
        borderColor: 'rgba(255,110,180,0.3)',
        borderWidth: 2,
        titleColor: '#ff6eb4',
        bodyColor: '#9e7db5',
        padding: 12,
        cornerRadius: 12,
      }
    },
    scales: {
      x: {
        grid: { color: 'rgba(255,110,180,0.06)' },
        ticks: { font: { size: 10, family: 'Nunito' }, color: '#c8a8d8', maxRotation: 0 }
      },
      y: {
        grid: { color: 'rgba(255,110,180,0.06)' },
        ticks: { font: { size: 10, family: 'Nunito' }, color: '#c8a8d8' },
        title: { display: true, text: yLabel, color: '#c8a8d8', font: { size: 10, family: 'Nunito' } }
      }
    }
  };
}

function initChart() {
  Chart.defaults.color = '#9e7db5';
  Chart.defaults.borderColor = 'rgba(255,110,180,0.08)';

  const ctxTemp = document.getElementById('chartTemp').getContext('2d');
  tempChart = new Chart(ctxTemp, {
    type: 'line',
    data: {
      labels: chartLabels,
      datasets: [{
        label: 'Suhu (°C)',
        data: chartDataTemp,
        borderColor: '#ff6eb4',
        backgroundColor: 'rgba(255,110,180,0.08)',
        borderWidth: 2.5,
        pointBackgroundColor: '#ff6eb4',
        pointBorderColor: '#fff',
        pointBorderWidth: 1.5,
        pointRadius: 4,
        pointHoverRadius: 6,
        tension: 0.4,
        fill: true,
      }]
    },
    options: makeChartOptions('°C')
  });

  const ctxHum = document.getElementById('chartHum').getContext('2d');
  humChart = new Chart(ctxHum, {
    type: 'line',
    data: {
      labels: chartLabels,
      datasets: [{
        label: 'Kelembaban (%)',
        data: chartDataHum,
        borderColor: '#b39ddb',
        backgroundColor: 'rgba(179,157,219,0.08)',
        borderWidth: 2.5,
        pointBackgroundColor: '#b39ddb',
        pointBorderColor: '#fff',
        pointBorderWidth: 1.5,
        pointRadius: 4,
        pointHoverRadius: 6,
        tension: 0.4,
        fill: true,
      }]
    },
    options: makeChartOptions('%')
  });
}

function updateChartData(suhu, hum) {
  const now = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

  chartLabels.push(now);
  chartDataTemp.push(suhu !== null ? parseFloat(suhu.toFixed(1)) : null);
  chartDataHum.push(hum !== null ? parseFloat(hum.toFixed(1)) : null);

  if (chartLabels.length > MAX_CHART_POINTS) {
    chartLabels.shift();
    chartDataTemp.shift();
    chartDataHum.shift();
  }

  if (tempChart) {
    tempChart.data.labels = [...chartLabels];
    tempChart.data.datasets[0].data = [...chartDataTemp];
    tempChart.update('none');
  }
  if (humChart) {
    humChart.data.labels = [...chartLabels];
    humChart.data.datasets[0].data = [...chartDataHum];
    humChart.update('none');
  }
}
