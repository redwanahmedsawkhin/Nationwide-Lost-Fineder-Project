'use strict';

(function () {
  if (typeof window.Chart === 'undefined') return;

  var charts = [];

  function getThemeColors() {
    var isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    return {
      text: isDark ? '#CBD5E1' : '#334155',
      grid: isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(15, 23, 42, 0.08)',
      lostBar: isDark ? '#EF4444' : '#DC2626',
      foundBar: isDark ? '#14B8A6' : '#0D9488'
    };
  }

  function renderCharts() {
    charts.forEach(function (c) { c.destroy(); });
    charts = [];

    var colors = getThemeColors();

    var catCanvas = document.getElementById('lf-admin-category-chart');
    if (catCanvas && catCanvas.dataset.chart) {
      try {
        var rows = JSON.parse(catCanvas.dataset.chart);
        charts.push(new window.Chart(catCanvas, {
          type: 'bar',
          data: {
            labels: rows.map(function (r) { return r.name; }),
            datasets: [
              {
                label: 'Lost Reports',
                data: rows.map(function (r) { return Number(r.lost_cnt || 0); }),
                backgroundColor: colors.lostBar,
                borderRadius: 5
              },
              {
                label: 'Found Reports',
                data: rows.map(function (r) { return Number(r.found_cnt || 0); }),
                backgroundColor: colors.foundBar,
                borderRadius: 5
              }
            ]
          },
          options: {
            responsive: true,
            plugins: { legend: { position: 'top', labels: { color: colors.text } } },
            scales: {
              x: { ticks: { color: colors.text }, grid: { color: colors.grid } },
              y: { beginAtZero: true, ticks: { precision: 0, color: colors.text }, grid: { color: colors.grid } }
            }
          }
        }));
      } catch (_) {
        // ignore invalid JSON
      }
    }

    var divCanvas = document.getElementById('lf-admin-division-chart');
    if (divCanvas && divCanvas.dataset.chart) {
      try {
        var dRows = JSON.parse(divCanvas.dataset.chart);
        charts.push(new window.Chart(divCanvas, {
          type: 'doughnut',
          data: {
            labels: dRows.map(function (r) { return r.name; }),
            datasets: [
              {
                data: dRows.map(function (r) { return Number(r.total_reports || 0); }),
                backgroundColor: ['#2563EB', '#0D9488', '#F59E0B', '#DC2626', '#8B5CF6', '#EC4899', '#10B981', '#64748B'],
                borderWidth: 0
              }
            ]
          },
          options: {
            responsive: true,
            plugins: { legend: { position: 'bottom', labels: { color: colors.text } } }
          }
        }));
      } catch (_) {
        // ignore invalid JSON
      }
    }

    var distCanvas = document.getElementById('lf-admin-district-chart');
    if (distCanvas && distCanvas.dataset.chart) {
      try {
        var distRows = JSON.parse(distCanvas.dataset.chart);
        charts.push(new window.Chart(distCanvas, {
          type: 'bar',
          data: {
            labels: distRows.map(function (r) { return r.name; }),
            datasets: [
              {
                label: 'Reports',
                data: distRows.map(function (r) { return Number(r.total_reports || 0); }),
                backgroundColor: '#2563EB',
                borderRadius: 5
              }
            ]
          },
          options: {
            indexAxis: 'y',
            responsive: true,
            plugins: { legend: { display: false } },
            scales: {
              x: { beginAtZero: true, ticks: { precision: 0, color: colors.text }, grid: { color: colors.grid } },
              y: { ticks: { color: colors.text }, grid: { color: colors.grid } }
            }
          }
        }));
      } catch (_) { /* ignore */ }
    }

    var monCanvas = document.getElementById('lf-admin-monthly-chart');
    if (monCanvas && monCanvas.dataset.chart) {
      try {
        var monRows = JSON.parse(monCanvas.dataset.chart);
        charts.push(new window.Chart(monCanvas, {
          type: 'line',
          data: {
            labels: monRows.map(function (r) { return r.month; }),
            datasets: [
              { label: 'Lost', data: monRows.map(function (r) { return Number(r.lost || 0); }), borderColor: colors.lostBar, tension: 0.25 },
              { label: 'Found', data: monRows.map(function (r) { return Number(r.found || 0); }), borderColor: colors.foundBar, tension: 0.25 }
            ]
          },
          options: {
            responsive: true,
            plugins: { legend: { position: 'top', labels: { color: colors.text } } },
            scales: {
              x: { ticks: { color: colors.text }, grid: { color: colors.grid } },
              y: { beginAtZero: true, ticks: { precision: 0, color: colors.text }, grid: { color: colors.grid } }
            }
          }
        }));
      } catch (_) { /* ignore */ }
    }
  }

  renderCharts();
  window.addEventListener('lf:themechange', renderCharts);
})();
