/**
 * api.js – FarmGuard-AIoT REST API client
 */

const API = (() => {
  const BASE = '/api';

  const token = () => localStorage.getItem('fg_token');

  async function req(path, opts = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (token()) headers['Authorization'] = `Bearer ${token()}`;

    const res  = await fetch(`${BASE}${path}`, { ...opts, headers });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
    return data;
  }

  return {
    auth: {
      login   : (email, pw) => req('/auth/login',    { method: 'POST', body: JSON.stringify({ email, password: pw }) }),
      register: (name, email, pw, role) =>
        req('/auth/register', { method: 'POST', body: JSON.stringify({ name, email, password: pw, role }) }),
    },
    sensors: {
      latest : ()                              => req('/sensors'),
      nodes  : ()                              => req('/sensors/nodes'),
      history: (nodeId, sensorType, hours)     => req(`/sensors/history?nodeId=${nodeId}&sensorType=${sensorType}&hours=${hours}`),
      stats  : (nodeId, sensorType)            => req(`/sensors/stats?nodeId=${nodeId}&sensorType=${sensorType}`),
    },
    alerts: {
      list   : (resolved = false) => req(`/alerts?resolved=${resolved}`),
      resolve: (id)               => req(`/alerts/${id}/resolve`, { method: 'PATCH' }),
      clear  : ()                 => req('/alerts/resolved',      { method: 'DELETE' }),
    },
    irrigation: {
      logs   : (nodeId = '') => req(`/irrigation/logs${nodeId ? '?nodeId=' + nodeId : ''}`),
      control: (nodeId, action) =>
        req('/irrigation/control', { method: 'POST', body: JSON.stringify({ nodeId, action }) }),
    },
  };
})();
