import { init, money, client } from '/js/core.js';

const number = value => Number(value || 0);
const countFormat = value => number(value).toLocaleString('id-ID');
const compactMoney = value => money(number(value));
const byId = id => document.getElementById(id);
const PERIOD_LABELS = {7:'7 hari terakhir',15:'15 hari terakhir',30:'1 bulan terakhir',90:'3 bulan terakhir',365:'12 bulan terakhir'};
const REPORT_PAGE_SIZE = 10;
let autoRows = [];
let paymentRows = [];
let autoMetric = 'views';
let paymentMetric = 'sales';
let periodDays = 7;
let reportPage = 0;
let latestMetrics = null;

function setText(id, value) {
  const node = byId(id);
  if (node) node.textContent = value;
}

function setTrend(id, current, previous, periodLabel) {
  const node = byId(id);
  if (!node) return;
  current = number(current);
  previous = number(previous);
  node.classList.remove('up', 'down', 'flat');
  let label;
  let direction;
  if (previous === 0 && current > 0) {
    label = '↑ Baru'; direction = 'up';
  } else if (previous === 0 && current === 0) {
    label = '— 0%'; direction = 'flat';
  } else {
    const change = ((current - previous) / Math.abs(previous)) * 100;
    const rounded = Math.abs(change) >= 100 ? Math.round(change) : Math.round(change * 10) / 10;
    direction = change > 0.05 ? 'up' : change < -0.05 ? 'down' : 'flat';
    label = `${change > 0.05 ? '↑' : change < -0.05 ? '↓' : '—'} ${Math.abs(rounded).toLocaleString('id-ID')}%`;
  }
  node.textContent = label;
  node.classList.add(direction);
  node.setAttribute('aria-label', `${direction === 'up' ? 'Naik' : direction === 'down' ? 'Turun' : 'Stabil'} dibanding ${periodLabel || 'periode sebelumnya'}`);
}

function chartValue(value, type) {
  return type === 'revenue' ? compactMoney(value) : countFormat(value);
}

function shortDay(day) {
  const date = new Date(`${day}T00:00:00`);
  return Number.isNaN(date.getTime()) ? String(day || '') : new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short' }).format(date);
}

function fullDay(day) {
  const date = new Date(`${day}T00:00:00`);
  return Number.isNaN(date.getTime()) ? String(day || '') : new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'long', year: 'numeric' }).format(date);
}

function showPointDetail(group, row) {
  if (!row) return;
  const auto = group === 'auto';
  const target = byId(auto ? 'autoChartPointDetail' : 'paymentChartPointDetail');
  if (!target) return;
  target.textContent = auto
    ? `${fullDay(row.day)} · ${countFormat(row.views)} view · ${countFormat(row.sales)} transaksi Direct Access · Penghasilan bersih ${compactMoney(row.revenue)}`
    : `${fullDay(row.day)} · ${countFormat(row.sales)} transaksi berhasil · Penghasilan bersih ${compactMoney(row.revenue)}`;
}

function drawChart(containerId, rows, key, type, color, group) {
  const host = byId(containerId);
  if (!host) return;
  const safeRows = Array.isArray(rows) ? rows : [];
  const values = safeRows.map(row => number(row?.[key]));
  const labels = safeRows.map(row => shortDay(row?.day));
  const total = values.reduce((sum, value) => sum + value, 0);
  const isAuto = group === 'auto';
  const totalNode = byId(isAuto ? 'autoChartTotal' : 'paymentChartTotal');
  const captionNode = byId(isAuto ? 'autoChartCaption' : 'paymentChartCaption');
  if (totalNode) totalNode.textContent = chartValue(total, type);
  if (captionNode) captionNode.textContent = type === 'revenue'
    ? `Total penghasilan bersih selama ${PERIOD_LABELS[periodDays]}`
    : type === 'views' ? `Total view valid selama ${PERIOD_LABELS[periodDays]}` : `Total transaksi sukses selama ${PERIOD_LABELS[periodDays]}`;

  if (!values.length) {
    host.innerHTML = '<div class="chart-empty">Belum ada data tren untuk ditampilkan.</div>';
    return;
  }

  const width = 900, height = 220, left = 68, right = 20, top = 16, bottom = 38;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const maxValue = Math.max(...values, 1);
  const step = values.length > 1 ? plotWidth / (values.length - 1) : 0;
  const x = index => values.length > 1 ? left + step * index : left + plotWidth / 2;
  const y = value => top + plotHeight - (value / maxValue) * plotHeight;
  const points = values.map((value, index) => [x(index), y(value)]);
  const linePath = points.map((point, index) => `${index ? 'L' : 'M'} ${point[0].toFixed(2)} ${point[1].toFixed(2)}`).join(' ');
  const areaPath = `${linePath} L ${points.at(-1)[0].toFixed(2)} ${top + plotHeight} L ${points[0][0].toFixed(2)} ${top + plotHeight} Z`;
  const grid = [0, 1, 2, 3].map(index => {
    const ratio = index / 3;
    const gy = top + plotHeight - plotHeight * ratio;
    const value = maxValue * ratio;
    const axis = type === 'revenue'
      ? (value >= 1000000 ? `Rp${(value / 1000000).toFixed(1)}jt` : value >= 1000 ? `Rp${Math.round(value / 1000)}k` : `Rp${Math.round(value)}`)
      : countFormat(Math.round(value));
    return `<line class="chart-grid-line" x1="${left}" y1="${gy}" x2="${width - right}" y2="${gy}"/><text class="chart-axis-label" x="${left - 9}" y="${gy + 3}" text-anchor="end">${axis}</text>`;
  }).join('');
  const labelStride = Math.max(1, Math.ceil(labels.length / 8));
  const xLabels = labels.map((label, index) => (index % labelStride === 0 || index === labels.length - 1)
    ? `<text class="chart-axis-label" x="${x(index)}" y="${height - 8}" text-anchor="middle">${label}</text>` : '').join('');
  const markers = points.map((point, index) => `<circle class="chart-point" data-point-index="${index}" tabindex="0" role="button" aria-label="${labels[index]}: ${chartValue(values[index], type)}" cx="${point[0]}" cy="${point[1]}" r="${values.length > 90 ? 2.5 : 4}"><title>${labels[index]}: ${chartValue(values[index], type)} · Klik untuk rincian</title></circle>`).join('');
  const gradientId = `${containerId}Fill`;
  host.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Grafik ${group} ${PERIOD_LABELS[periodDays]}"><defs><linearGradient id="${gradientId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity=".21"/><stop offset="100%" stop-color="${color}" stop-opacity=".015"/></linearGradient></defs>${grid}<path class="chart-area" d="${areaPath}" fill="url(#${gradientId})"/><path class="chart-line" d="${linePath}" style="--chart-color:${color}"/>${markers}${xLabels}</svg>`;
  const svg = host.querySelector('svg');
  const pickPoint = marker => {
    const row = safeRows[Number(marker.dataset.pointIndex)];
    showPointDetail(group, row);
  };
  svg?.querySelectorAll('[data-point-index]').forEach(marker => {
    marker.addEventListener('click', () => pickPoint(marker));
    marker.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pickPoint(marker); }
    });
  });
}

function updateCharts() {
  const autoType = autoMetric === 'revenue' ? 'revenue' : autoMetric === 'views' ? 'views' : 'sales';
  drawChart('autoTrendChart', autoRows, autoMetric, autoType, autoMetric === 'revenue' ? '#179a70' : autoMetric === 'sales' ? '#c58b2d' : '#5978e8', 'auto');
  const paymentType = paymentMetric === 'revenue' ? 'revenue' : 'sales';
  drawChart('paymentTrendChart', paymentRows, paymentMetric, paymentType, paymentMetric === 'revenue' ? '#15966b' : '#8061d8', 'payment');
}

function bindChartTabs() {
  document.querySelectorAll('[data-chart-group][data-chart-key]').forEach(button => {
    button.addEventListener('click', () => {
      const group = button.dataset.chartGroup;
      const key = button.dataset.chartKey;
      document.querySelectorAll(`[data-chart-group="${group}"]`).forEach(item => item.classList.toggle('is-active', item === button));
      if (group === 'auto') autoMetric = key;
      if (group === 'payment') paymentMetric = key;
      updateCharts();
    });
  });
}

function renderMetrics(data) {
  const autoRevenue = number(data.auto_link_total_revenue ?? (number(data.auto_link_revenue) + number(data.auto_link_view_revenue)));
  const paymentRevenue = number(data.payment_link_revenue);
  setText('totalNetRevenue', compactMoney(autoRevenue + paymentRevenue));
  setText('autoLinkCount', countFormat(data.auto_link_count));
  setText('autoLinkViewCount', countFormat(data.auto_link_view_count));
  setText('autoLinkPaidCount', countFormat(data.auto_link_paid_count));
  setText('autoLinkTotalRevenue', compactMoney(autoRevenue));
  setText('paymentLinkPaidCount', countFormat(data.payment_link_paid_count));
  setText('paymentLinkRevenue', compactMoney(paymentRevenue));
  setText('paymentLinkPlatformFee', compactMoney(data.payment_link_platform_fee));

  const periodLabel = PERIOD_LABELS[periodDays];
  setTrend('autoLinkCountTrend', data.auto_link_new_period, data.auto_link_new_prev_period, periodLabel);
  setTrend('autoLinkViewsTrend', data.auto_link_views_period, data.auto_link_views_prev_period, periodLabel);
  setTrend('autoLinkSalesTrend', data.auto_link_sales_period, data.auto_link_sales_prev_period, periodLabel);
  setTrend('autoLinkRevenueTrend', data.auto_link_revenue_period, data.auto_link_revenue_prev_period, periodLabel);
  setTrend('paymentLinkSalesTrend', data.payment_link_sales_period, data.payment_link_sales_prev_period, periodLabel);
  setTrend('paymentLinkRevenueTrend', data.payment_link_revenue_period, data.payment_link_revenue_prev_period, periodLabel);

  autoRows = Array.isArray(data.auto_link_daily) ? data.auto_link_daily : [];
  paymentRows = Array.isArray(data.payment_link_daily) ? data.payment_link_daily : [];
  const label = PERIOD_LABELS[periodDays];
  setText('autoTrendRange', label);
  setText('paymentTrendRange', label);
  updateCharts();
  renderReports();
  setText('lastUpdated', `Diperbarui ${new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit' }).format(new Date())}`);
}

function combinedDailyRows() {
  const autoMap = new Map(autoRows.map(row => [row.day, row]));
  const paymentMap = new Map(paymentRows.map(row => [row.day, row]));
  return [...new Set([...autoMap.keys(), ...paymentMap.keys()])].sort().reverse().map(day => {
    const auto = autoMap.get(day) || {};
    const payment = paymentMap.get(day) || {};
    const autoNet = number(auto.revenue);
    const paymentNet = number(payment.revenue);
    return {day, views:number(auto.views), autoSales:number(auto.sales), autoNet, paymentSales:number(payment.sales), paymentNet, totalNet:autoNet + paymentNet};
  });
}

function addCell(row, value, className = '') {
  const cell = document.createElement('td');
  if (className) cell.className = className;
  cell.textContent = value;
  row.append(cell);
}

function renderReports() {
  const rows = combinedDailyRows();
  const body = byId('dailyReportBody');
  if (body) {
    body.replaceChildren();
    const pages = Math.max(1, Math.ceil(rows.length / REPORT_PAGE_SIZE));
    reportPage = Math.min(reportPage, pages - 1);
    const start = reportPage * REPORT_PAGE_SIZE;
    const pageRows = rows.slice(start, start + REPORT_PAGE_SIZE);
    if (!pageRows.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td'); td.colSpan = 4; td.className = 'report-empty'; td.textContent = 'Belum ada aktivitas pada periode ini.'; tr.append(td); body.append(tr);
    } else pageRows.forEach(item => {
      const tr = document.createElement('tr');
      addCell(tr, fullDay(item.day));
      addCell(tr, `${countFormat(item.views)} view · ${countFormat(item.autoSales)} transaksi · ${compactMoney(item.autoNet)}`);
      addCell(tr, `${countFormat(item.paymentSales)} transaksi · ${compactMoney(item.paymentNet)}`);
      addCell(tr, compactMoney(item.totalNet), 'report-net');
      body.append(tr);
    });
    setText('dailyReportInfo', rows.length ? `Menampilkan ${start + 1}–${Math.min(start + REPORT_PAGE_SIZE, rows.length)} dari ${rows.length} hari` : 'Belum ada laporan');
    const prev = byId('dailyReportPrev'); const next = byId('dailyReportNext');
    if (prev) prev.disabled = reportPage <= 0;
    if (next) next.disabled = reportPage >= pages - 1;
  }

  const monthlyBody = byId('monthlyReportBody');
  if (monthlyBody) {
    monthlyBody.replaceChildren();
    const months = new Map();
    rows.forEach(item => {
      const key = item.day.slice(0, 7);
      const value = months.get(key) || {views:0,sales:0,revenue:0};
      value.views += item.views;
      value.sales += item.autoSales + item.paymentSales;
      value.revenue += item.totalNet;
      months.set(key, value);
    });
    const entries = [...months.entries()].sort((a,b) => b[0].localeCompare(a[0]));
    if (!entries.length) {
      const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 4; td.className = 'report-empty'; td.textContent = 'Belum ada ringkasan bulanan.'; tr.append(td); monthlyBody.append(tr);
    } else entries.forEach(([month, value]) => {
      const date = new Date(`${month}-01T00:00:00`);
      const monthLabel = new Intl.DateTimeFormat('id-ID', {month:'long',year:'numeric'}).format(date);
      const tr = document.createElement('tr');
      addCell(tr, monthLabel);
      addCell(tr, countFormat(value.views));
      addCell(tr, countFormat(value.sales));
      addCell(tr, compactMoney(value.revenue), 'report-net');
      monthlyBody.append(tr);
    });
  }
}

async function loadDashboardMetrics() {
  if (!client) {
    setText('lastUpdated', 'Database belum terhubung');
    showDashboardError('Koneksi database belum tersedia.');
    return;
  }
  setText('lastUpdated', 'Memuat statistik…');
  const {data, error} = await client.rpc('get_dashboard_metrics', {p_period_days:periodDays});
  if (error) {
    console.error('[BEARN dashboard]', error);
    setText('lastUpdated', 'Gagal memuat statistik');
    showDashboardError(`Data dashboard gagal dimuat (${error.code || 'RPC'}): ${error.message || 'Kesalahan tidak diketahui'}. Jalankan pembaruan SQL dashboard #11.`);
    return;
  }
  latestMetrics = data || {};
  renderMetrics(latestMetrics);
}

function showDashboardError(message) {
  ['autoTrendChart','paymentTrendChart'].forEach(id => {
    const host = byId(id);
    if (!host) return;
    host.innerHTML = '';
    const empty = document.createElement('div'); empty.className = 'chart-empty'; empty.textContent = message; host.append(empty);
  });
  setText('dailyReportBody', '');
  const body = byId('dailyReportBody');
  if (body) { const tr=document.createElement('tr'); const td=document.createElement('td'); td.colSpan=4; td.className='report-empty'; td.textContent=message; tr.append(td); body.replaceChildren(tr); }
  const monthly = byId('monthlyReportBody');
  if (monthly) { const tr=document.createElement('tr'); const td=document.createElement('td'); td.colSpan=4; td.className='report-empty'; td.textContent='Ringkasan bulanan belum tersedia.'; tr.append(td); monthly.replaceChildren(tr); }
}

document.addEventListener('DOMContentLoaded', async () => {
  bindChartTabs();
  byId('dashboardPeriod')?.addEventListener('change', async event => {
    const next = Number(event.target.value);
    if (!PERIOD_LABELS[next]) return;
    periodDays = next;
    reportPage = 0;
    await loadDashboardMetrics();
  });
  byId('dailyReportPrev')?.addEventListener('click', () => { reportPage = Math.max(0, reportPage - 1); renderReports(); });
  byId('dailyReportNext')?.addEventListener('click', () => { reportPage += 1; renderReports(); });
  await init();
  await loadDashboardMetrics();
});
