/* 外贸获客接力看板 — 六张 ECharts 图表
   数据来自 window.KANBAN_DATA（/api/hub），本地 echarts.min.js，无网络依赖。 */
(function () {
  'use strict';

  var D = window.KANBAN_DATA;
  if (!D || typeof echarts === 'undefined') return;

  var C = {
    ink: '#142947', muted: '#526780', rule: '#d9e3f0', bg: '#ffffff',
    blue: '#1859cf', sky: '#397eac', amber: '#b3701a', gray: '#6c809c', soft: '#e2eaf7'
  };
  var FONT = "'WorkSans', 'Microsoft YaHei', 'PingFang SC', sans-serif";
  var instances = [];

  function make(id, option) {
    var el = document.getElementById(id);
    if (!el) return;
    var chart = echarts.init(el, null, { renderer: 'canvas' });
    chart.setOption(option);
    instances.push(chart);
  }

  function base() {
    return {
      textStyle: { fontFamily: FONT, color: C.ink, fontSize: 11 },
      tooltip: {
        backgroundColor: '#fff', borderColor: C.rule, borderWidth: 1,
        textStyle: { color: C.ink, fontFamily: FONT, fontSize: 11 },
        extraCssText: 'box-shadow:0 2px 8px rgba(20,41,71,.08);border-radius:8px;'
      },
      legend: { bottom: 0, itemWidth: 9, itemHeight: 9, icon: 'circle', textStyle: { color: C.muted, fontSize: 10.5 } },
      grid: { left: 8, right: 14, top: 14, bottom: 30, containLabel: true }
    };
  }

  /* 1. 两区资格分布（堆叠柱） */
  function chartRegion() {
    var s = D.stats;
    make('chart-region', Object.assign(base(), {
      legend: { bottom: 0, itemWidth: 9, itemHeight: 9, icon: 'circle', textStyle: { color: C.muted, fontSize: 11 } },
      grid: { left: 8, right: 18, top: 18, bottom: 34, containLabel: true },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      xAxis: { type: 'category', data: ['北美', '欧洲'], axisLine: { lineStyle: { color: C.rule } }, axisTick: { show: false }, axisLabel: { color: C.ink } },
      yAxis: { type: 'value', splitLine: { lineStyle: { color: C.rule } }, axisLabel: { color: C.muted } },
      series: [
        { name: 'Qualified', type: 'bar', stack: 'q', barWidth: 46, data: [s.na.q, s.eu.q], itemStyle: { color: C.blue }, label: { show: true, color: '#fff', fontSize: 10.5 } },
        { name: 'Candidate', type: 'bar', stack: 'q', data: [s.na.c, s.eu.c], itemStyle: { color: C.amber }, label: { show: true, color: '#fff', fontSize: 10.5 } },
        { name: 'Skip', type: 'bar', stack: 'q', data: [s.na.s, s.eu.s], itemStyle: { color: C.gray }, label: { show: true, color: '#fff', fontSize: 10.5 } }
      ]
    }));
  }

  /* 2. 接力状态环形 */
  function chartRelay() {
    var st = D.relay.byState;
    make('chart-relay', Object.assign(base(), {
      tooltip: { trigger: 'item', formatter: '{b}：{c} 项（{d}%）' },
      legend: { bottom: 0, itemWidth: 9, itemHeight: 9, icon: 'circle', textStyle: { color: C.muted, fontSize: 11 } },
      series: [{
        type: 'pie', radius: ['52%', '74%'], center: ['50%', '46%'], avoidLabelOverlap: true,
        itemStyle: { borderColor: '#fff', borderWidth: 2 },
        label: { show: true, formatter: '{c}', color: C.ink, fontSize: 11 },
        data: [
          { name: '待办', value: st.todo, itemStyle: { color: C.amber } },
          { name: '暂缓', value: st.hold, itemStyle: { color: C.gray } },
          { name: '完成', value: st.done, itemStyle: { color: C.blue } }
        ]
      }]
    }));
  }

  /* 3. 国别分布（Top 12 横向堆叠） */
  function chartCountry() {
    var top = D.analysis.countries.slice(0, 12).slice().reverse();
    make('chart-country', Object.assign(base(), {
      legend: { bottom: 0, itemWidth: 9, itemHeight: 9, icon: 'circle', textStyle: { color: C.muted, fontSize: 10.5 } },
      grid: { left: 8, right: 26, top: 10, bottom: 32, containLabel: true },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      xAxis: { type: 'value', splitLine: { lineStyle: { color: C.rule } }, axisLabel: { color: C.muted } },
      yAxis: { type: 'category', data: top.map(function (x) { return x.name; }), axisLine: { lineStyle: { color: C.rule } }, axisTick: { show: false }, axisLabel: { color: C.ink } },
      series: [
        { name: '北美', type: 'bar', stack: 'c', barWidth: 14, data: top.map(function (x) { return x.na; }), itemStyle: { color: C.blue }, label: { show: true, position: 'right', color: C.ink, fontSize: 10, formatter:p=>p.value?p.value:'' } },
        { name: '欧洲', type: 'bar', stack: 'c', data: top.map(function (x) { return x.eu; }), itemStyle: { color: C.sky }, label: { show: true, position: 'right', color: C.ink, fontSize: 10, formatter:p=>p.value?p.value:'' } }
      ]
    }));
  }

  /* 4. 分级 × 资格热力图（两区合计） */
  function chartMatrix() {
    var m = D.analysis.matrix;
    var buckets = m.buckets, quals = m.quals, grid = m.combined;
    var data = [], max = 0;
    grid.forEach(function (row, y) {
      row.forEach(function (v, x) {
        data.push({value:[x,y,v],label:{color:v>Math.max(...grid.flat())*0.65 && v>0 ? "#fff":"#15396d"}});
        if (v > max) max = v;
      });
    });
    var qualName = { Q: 'Qualified', C: 'Candidate', S: 'Skip' };
    make('chart-matrix', Object.assign(base(), {
      tooltip: { formatter: function (p) { return buckets[p.value[1]] + ' 级 · ' + qualName[quals[p.value[0]]] + '：' + p.value[2] + ' 家'; } },
      legend: { show: false },
      grid: { left: 8, right: 18, top: 14, bottom: 44, containLabel: true },
      xAxis: { type: 'category', data: quals.map(function (q) { return qualName[q]; }), splitArea: { show: false }, axisLine: { lineStyle: { color: C.rule } }, axisTick: { show: false }, axisLabel: { color: C.ink } },
      yAxis: { type: 'category', data: buckets.map(function (b) { return b + ' 级'; }), splitArea: { show: false }, axisLine: { lineStyle: { color: C.rule } }, axisTick: { show: false }, axisLabel: { color: C.ink } },
      visualMap: {
        min: 0, max: max, calculable: false, orient: 'horizontal', left: 'center', bottom: 0,
        itemWidth: 10, itemHeight: 90, textStyle: { color: C.muted, fontSize: 10 },
        inRange: { color: ['#f1f6ff', '#a9caff', '#1859cf'] }
      },
      series: [{
        type: 'heatmap', data: data,
        label: { show: true, color: '#fff', fontSize: 11, fontWeight: 700 },
        itemStyle: { borderColor: '#fff', borderWidth: 2 },
        emphasis: { itemStyle: { shadowBlur: 6, shadowColor: 'rgba(20,41,71,.2)' } }
      }]
    }));
  }

  /* 5. 联系方式覆盖率（分组百分比柱） */
  function chartContact() {
    var ct = D.analysis.contact;
    var metrics = [
      { key: 'email', label: '公开邮箱' },
      { key: 'contact', label: '联系人' },
      { key: 'title', label: '职位' },
      { key: 'site', label: '官网' },
      { key: 'phone', label: '电话' }
    ];
    var naPct = [], euPct = [];
    metrics.forEach(function (m) {
      naPct.push(+(ct.na[m.key] / (ct.na.total||1) * 100).toFixed(1));
      euPct.push(+(ct.eu[m.key] / (ct.eu.total||1) * 100).toFixed(1));
    });
    make('chart-contact', Object.assign(base(), {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: function (p) {
        return p[0].axisValue + '<br>' + p.map(function (x) { return x.marker + x.seriesName + '：' + x.value + '%'; }).join('<br>');
      } },
      legend: { bottom: 0, itemWidth: 9, itemHeight: 9, icon: 'circle', textStyle: { color: C.muted, fontSize: 10.5 } },
      grid: { left: 8, right: 16, top: 20, bottom: 32, containLabel: true },
      xAxis: { type: 'category', data: metrics.map(function (m) { return m.label; }), axisLine: { lineStyle: { color: C.rule } }, axisTick: { show: false }, axisLabel: { color: C.ink } },
      yAxis: { type: 'value', max: 100, axisLabel: { color: C.muted, formatter: '{value}%' }, splitLine: { lineStyle: { color: C.rule } } },
      series: [
        { name: '北美', type: 'bar', barWidth: 18, data: naPct, itemStyle: { color: C.blue, borderRadius: [3, 3, 0, 0] }, label: { show: true, position: 'top', color: C.muted, fontSize: 9.5, formatter: '{c}%' } },
        { name: '欧洲', type: 'bar', data: euPct, itemStyle: { color: C.sky, borderRadius: [3, 3, 0, 0] }, label: { show: true, position: 'top', color: C.muted, fontSize: 9.5, formatter: '{c}%' } }
      ]
    }));
  }

  /* 6. 风险与排除原因（横向堆叠） */
  function chartRisk() {
    var reasons = D.analysis.risks.reasons.slice().reverse();
    make('chart-risk', Object.assign(base(), {
      legend: { bottom: 0, itemWidth: 9, itemHeight: 9, icon: 'circle', textStyle: { color: C.muted, fontSize: 10.5 } },
      grid: { left: 8, right: 30, top: 10, bottom: 32, containLabel: true },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      xAxis: { type: 'value', splitLine: { lineStyle: { color: C.rule } }, axisLabel: { color: C.muted } },
      yAxis: { type: 'category', data: reasons.map(function (x) { return x.name; }), axisLine: { lineStyle: { color: C.rule } }, axisTick: { show: false }, axisLabel: { color: C.ink } },
      series: [
        { name: '北美', type: 'bar', stack: 'r', barWidth: 16, data: reasons.map(function (x) { return x.na; }), itemStyle: { color: C.blue }, label: { show: true, position: 'inside', color: '#fff', fontSize: 10, formatter:p=>p.value?p.value:'' } },
        { name: '欧洲', type: 'bar', stack: 'r', data: reasons.map(function (x) { return x.eu; }), itemStyle: { color: C.sky }, label: { show: true, position: 'right', color: C.ink, fontSize: 10, formatter:p=>p.value?p.value:'' } }
      ]
    }));
  }

  chartRegion();
  chartRelay();
  chartCountry();
  chartMatrix();
  chartContact();
  chartRisk();

  var resizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      instances.forEach(function (c) { c.resize(); });
    }, 120);
  });
})();
