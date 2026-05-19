/**
 * dashboard.js – FarmGuard-AIoT UI Logic
 * Handles: Auth · WebSocket live feed · Sensor cards
 *          History chart · Irrigation control · Alerts
 */

'use strict';

// ── State ────────────────────────────────────────────────────────
let ws            = null;
let historyChart  = null;
let alertCount    = 0;
let knownNodes    = new Set();

// Sensor display config
const SENSOR_META = {
  soil_moisture: { label: 'Soil Moisture', unit: '%',   icon: '🌱', barMax: 100 },
  temperature  : { label: 'Temperature',   unit: '°C',  icon: '🌡️', barMax: 50  },
  humidity     : { label: 'Humidity',      unit: '%',   icon: '💧', barMax: 100 },
  light        : { label: 'Light',         unit: 'lux', icon: '☀️', barMax: 100000 },
  rain         : { label: 'Rain',          unit: 'mm',  icon: '🌧️', barMax: 50  },
  co2          : { label: 'CO₂',           unit: 'ppm', icon: '🌫️', barMax: 2000 },
  generic      : { label: 'Sensor',        unit: '',    icon: '📡', barMax: 100 },
};

const CHART_COLORS = {
  soil_moisture: '#a78030',
  temperature  : '#f85149',
  humidity     : '#39c5cf',
  light        : '#d29922',
  co2          : '#8b949e',
  generic      : '#58a6ff',
};

// ── Auth ─────────────────────────────────────────────────────────
document.getElementById('loginBtn').addEventListener('click', doLogin);
document.getElementById('loginPassword').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') doLogin();
});

async function doLogin() {
  const email = document.getElementById('loginEmail').value.trim();
  const pw    = document.getElementById('loginPassword').value;
  const err   = document.getElementById('loginError');
  err.classList.add('hidden');

  try {
    const res = await API.auth.login(email, pw);
    localStorage.setItem('fg_token', res.token);
    localStorage.setItem('fg_user',  JSON.stringify(res.user));
    showApp();
  } catch (e) {
    err.textContent = e.message;
    err.classList.remove('hidden');
  }
}

document.getElementById('logoutBtn').addEventListener('click', () => {
  localStorage.removeItem('fg_token');
  localStorage.removeItem('fg_user');
  if (ws) ws.close();
  document.getElementById('app').classList.add('hidden');
  document.getElementById('loginScreen').classList.remove('hidden');
});

// ── App Init ─────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', () => {
  if (localStorage.getItem('fg_token')) showApp();
});

async function showApp() {
  document.getElementById('loginScreen').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');

  await Promise.all([loadSensors(), loadAlerts(), loadIrrigationLog()]);
  connectWS();
}

// ── Navigation ────────────────────────────────────────────────────
document.querySelectorAll('.nav-link').forEach((link) => {
  link.addEventListener('click', (e) => {
    e.preventDefault();
    const target = link.dataset.section;
    document.querySelectorAll('.nav-link').forEach((l) => l.classList.remove('active'));
    link.classList.add('active');
    document.querySelectorAll('.section').forEach((s) => {
      s.classList.toggle('hidden', !s.id.endsWith(target));
      s.classList.toggle('active',  s.id.endsWith(target));
    });
    document.getElementById('pageTitle').textContent =
      target.charAt(0).toUpperCase() + target.slice(1);
  });
});

// ── Node filter ───────────────────────────────────────────────────
document.getElementById('nodeFilter').addEventListener('change', (e) => {
  filterCardsByNode(e.target.value);
});

function filterCardsByNode(nodeId) {
  document.querySelectorAll('.sensor-card').forEach((card) => {
    card.style.display = (!nodeId || card.dataset.nodeId === nodeId) ? '' : 'none';
  });
}

// ── Sensor Cards ──────────────────────────────────────────────────
async function loadSensors() {
  try {
    const { data } = await API.sensors.latest();
    renderSensorGrid(data);
    populateNodeSelects(data.map((r) => r.nodeId));
  } catch (err) {
    console.error('Sensor load error:', err.message);
  }
}

function renderSensorGrid(readings) {
  const grid = document.getElementById('sensorGrid');
  if (!readings.length) {
    grid.innerHTML = '<p class="loading-msg">No sensor data yet. Waiting for MQTT messages…</p>';
    return;
  }
  grid.innerHTML = '';
  readings.forEach((r) => grid.appendChild(makeSensorCard(r)));
}

function makeSensorCard(r) {
  const meta  = SENSOR_META[r.sensorType] || SENSOR_META.generic;
  const pct   = Math.min(100, Math.max(0, (r.value / meta.barMax) * 100)).toFixed(1);
  const time  = new Date(r.timestamp).toLocaleString();

  const card  = document.createElement('div');
  card.className       = 'sensor-card ok';
  card.dataset.nodeId  = r.nodeId;
  card.dataset.type    = r.sensorType;
  card.dataset.key     = `${r.nodeId}_${r.sensorType}`;

  card.innerHTML = `
    <div class="card-type">${meta.icon} ${meta.label}</div>
    <div class="card-node">${r.nodeId}</div>
    <div class="card-value">${Number(r.value).toFixed(1)}<span class="card-unit"> ${r.unit || meta.unit}</span></div>
    <div class="card-bar"><div class="card-bar-fill" style="width:${pct}%"></div></div>
    <div class="card-time">${time}</div>
  `;
  return card;
}

function updateSensorCard(r) {
  const key  = `${r.nodeId}_${r.sensorType}`;
  const card = document.querySelector(`.sensor-card[data-key="${key}"]`);

  if (!card) {
    const grid = document.getElementById('sensorGrid');
    const placeholder = grid.querySelector('.loading-msg');
    if (placeholder) placeholder.remove();
    const newCard = makeSensorCard(r);
    grid.appendChild(newCard);
    addNodeToSelects(r.nodeId);
    return;
  }

  const meta = SENSOR_META[r.sensorType] || SENSOR_META.generic;
  const pct  = Math.min(100, Math.max(0, (r.value / meta.barMax) * 100)).toFixed(1);

  card.querySelector('.card-value').innerHTML =
    `${Number(r.value).toFixed(1)}<span class="card-unit"> ${r.unit || meta.unit}</span>`;
  card.querySelector('.card-bar-fill').style.width = `${pct}%`;
  card.querySelector('.card-time').textContent = new Date(r.timestamp).toLocaleString();

  // Update last-update timestamp in topbar
  document.getElementById('lastUpdate').textContent = `Updated ${new Date().toLocaleTimeString()}`;
}

// ── Node selects ──────────────────────────────────────────────────
function populateNodeSelects(nodeIds) {
  nodeIds.forEach(addNodeToSelects);
}

function addNodeToSelects(nodeId) {
  if (knownNodes.has(nodeId)) return;
  knownNodes.add(nodeId);

  ['nodeFilter', 'histNode', 'irrNode'].forEach((id) => {
    const sel = document.getElementById(id);
    const opt = document.createElement('option');
    opt.value = nodeId; opt.textContent = nodeId;
    sel.appendChild(opt);
  });
}

// ── WebSocket ─────────────────────────────────────────────────────
function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}`);

  ws.onopen  = () => setWsStatus(true);
  ws.onclose = () => { setWsStatus(false); setTimeout(connectWS, 5000); };
  ws.onerror = () => setWsStatus(false);

  ws.onmessage = ({ data }) => {
    try {
      const msg = JSON.parse(data);
      if (msg.type === 'SENSOR_UPDATE')  updateSensorCard(msg.data);
      if (msg.type === 'ALERT')          onNewAlert(msg.data);
      if (msg.type === 'IRRIGATION_CMD') onIrrigationCmd(msg.data);
    } catch { /* ignore */ }
  };
}

function setWsStatus(connected) {
  document.getElementById('wsIndicator').className = `ws-dot ${connected ? 'connected' : 'disconnected'}`;
  document.getElementById('wsLabel').textContent   = connected ? 'Live' : 'Reconnecting…';
}

// ── History Chart ─────────────────────────────────────────────────
document.getElementById('histLoad').addEventListener('click', loadHistory);

async function loadHistory() {
  const nodeId     = document.getElementById('histNode').value;
  const sensorType = document.getElementById('histType').value;
  const hours      = document.getElementById('histHours').value;

  try {
    const { data } = await API.sensors.history(nodeId, sensorType, hours);
    renderHistoryChart(data, sensorType);

    if (data.length) {
      const vals  = data.map((r) => r.value);
      const avg   = (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2);
      const min   = Math.min(...vals).toFixed(2);
      const max   = Math.max(...vals).toFixed(2);
      const meta  = SENSOR_META[sensorType] || SENSOR_META.generic;
      document.getElementById('statMin').innerHTML   = `<strong>Min:</strong> ${min} ${meta.unit}`;
      document.getElementById('statAvg').innerHTML   = `<strong>Avg:</strong> ${avg} ${meta.unit}`;
      document.getElementById('statMax').innerHTML   = `<strong>Max:</strong> ${max} ${meta.unit}`;
      document.getElementById('statCount').innerHTML = `<strong>Readings:</strong> ${data.length}`;
      document.getElementById('statsBar').classList.remove('hidden');
    }
  } catch (err) {
    console.error('History error:', err.message);
  }
}

function renderHistoryChart(readings, sensorType) {
  const labels = readings.map((r) => new Date(r.timestamp).toLocaleTimeString());
  const values = readings.map((r) => r.value);
  const color  = CHART_COLORS[sensorType] || '#58a6ff';
  const meta   = SENSOR_META[sensorType] || SENSOR_META.generic;

  if (historyChart) historyChart.destroy();

  const ctx = document.getElementById('historyChart').getContext('2d');
  historyChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label          : `${meta.label} (${meta.unit})`,
        data           : values,
        borderColor    : color,
        backgroundColor: color + '18',
        pointRadius    : readings.length > 300 ? 0 : 2,
        tension        : 0.35,
        fill           : true,
      }],
    },
    options: {
      responsive   : true,
      animation    : false,
      plugins: {
        legend: { labels: { color: '#e6edf3' } },
      },
      scales: {
        x: {
          ticks: { color: '#8b949e', maxTicksLimit: 10 },
          grid : { color: '#21262d' },
        },
        y: {
          ticks: { color: '#8b949e' },
          grid : { color: '#21262d' },
        },
      },
    },
  });
}

// ── Irrigation ────────────────────────────────────────────────────
document.getElementById('irrOn').addEventListener('click',  () => sendIrrigationCmd('ON'));
document.getElementById('irrOff').addEventListener('click', () => sendIrrigationCmd('OFF'));

async function sendIrrigationCmd(action) {
  const nodeId = document.getElementById('irrNode').value;
  if (!nodeId) return showIrrStatus('Select a node first.', true);

  try {
    await API.irrigation.control(nodeId, action);
    showIrrStatus(`Relay ${action} sent to ${nodeId}.`, false);
    await loadIrrigationLog();
  } catch (err) {
    showIrrStatus(err.message, true);
  }
}

function showIrrStatus(msg, isError) {
  const el = document.getElementById('irrStatus');
  el.textContent = msg;
  el.className   = `irr-status${isError ? ' error' : ''}`;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 4000);
}

async function loadIrrigationLog() {
  try {
    const { data } = await API.irrigation.logs();
    renderIrrigationLog(data);
  } catch { /* silent */ }
}

function renderIrrigationLog(logs) {
  const list = document.getElementById('irrigationLog');
  if (!logs.length) {
    list.innerHTML = '<p class="empty-msg">No log entries yet.</p>';
    return;
  }
  list.innerHTML = logs.map((l) => `
    <div class="log-item">
      <div>
        <div>
          <span class="log-action ${l.action.toLowerCase()}">${l.action}</span>
          &nbsp;·&nbsp; ${l.nodeId}
          &nbsp;·&nbsp; <em>${l.trigger}</em>
          ${l.soilMoisture != null ? ` · 🌱 ${l.soilMoisture}%` : ''}
        </div>
        <div class="log-meta">
          ${new Date(l.createdAt).toLocaleString()}
          ${l.initiatedBy ? ` · by ${l.initiatedBy}` : ''}
        </div>
      </div>
    </div>
  `).join('');
}

function onIrrigationCmd(data) {
  showIrrStatus(`Auto: Relay ${data.relay} → ${data.nodeId}`, false);
  loadIrrigationLog();
}

// ── Alerts ────────────────────────────────────────────────────────
document.getElementById('refreshAlerts').addEventListener('click', loadAlerts);
document.getElementById('clearResolved').addEventListener('click', async () => {
  try { await API.alerts.clear(); await loadAlerts(); } catch { /* silent */ }
});

async function loadAlerts() {
  try {
    const { data } = await API.alerts.list();
    renderAlerts(data);
    setAlertBadge(data.length);
  } catch { /* silent */ }
}

function renderAlerts(alerts) {
  const list = document.getElementById('alertsList');
  if (!alerts.length) {
    list.innerHTML = '<p class="empty-msg">No active alerts.</p>';
    return;
  }
  list.innerHTML = alerts.map((a) => `
    <div class="alert-item ${a.severity}">
      <div class="alert-text">
        <div class="alert-msg">${a.message}</div>
        <div class="alert-meta">
          ${a.nodeId} · ${a.sensorType} · ${a.severity}
          · ${new Date(a.createdAt).toLocaleString()}
        </div>
      </div>
      <button class="resolve-btn" onclick="resolveAlert('${a._id}')">Resolve</button>
    </div>
  `).join('');
}

async function resolveAlert(id) {
  try { await API.alerts.resolve(id); await loadAlerts(); } catch { /* silent */ }
}

function onNewAlert(alert) {
  setAlertBadge(alertCount + 1);
  const section = document.getElementById('section-alerts');
  if (!section.classList.contains('hidden')) loadAlerts();
}

function setAlertBadge(count) {
  alertCount = count;
  const badge = document.getElementById('alertBadge');
  badge.textContent = count;
  badge.classList.toggle('hidden', count === 0);
}
