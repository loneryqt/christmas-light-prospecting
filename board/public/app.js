/* 分数看板前端：服务端筛选 + 详情核查 + 四维打分回传（只读主表，改动只写 overrides） */
(function () {
  'use strict';

  var API = '';
  var LS_KEY = 'scoreboard-state-v1';
  var DIMS = [
    { key: 'purchase', label: '采购信号', hint: '分级基础 / B2B 入口 / 采购字段' },
    { key: 'contact', label: '联系可用性', hint: '邮箱 / 联系人 / 职位 / 电话 / 官网' },
    { key: 'product', label: '商品匹配', hint: 'SKU 证据 / 品类 / 来源 / 背调分' },
    { key: 'risk', label: '风险可控', hint: '25 起扣：风险 / 竞争批发 / 受限' }
  ];

  var SF_KEYS = [
    { key: 'total', label: '总分', max: 100 },
    { key: 'purchase', label: '采购信号', max: 25 },
    { key: 'contact', label: '联系可用性', max: 25 },
    { key: 'product', label: '商品匹配', max: 25 },
    { key: 'risk', label: '风险可控', max: 25 }
  ];

  var state = {
    market: 'na', page: 1, size: 50, q: '', qual: '', grade: '',
    risk: false, missing: false, state: '', sort: 'total', dir: 'desc', sf: {}
  };
  var meta = null;
  var lastList = [];
  var current = null;       // 当前详情记录
  var editing = null;       // 当前编辑中的四维分值
  var kbIndex = -1;

  /* ---------- 基础工具 ---------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function toast(msg, err) {
    var el = $('toast');
    el.textContent = msg;
    el.className = 'toast' + (err ? ' err' : '');
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.hidden = true; }, 2400);
  }
  function saveState() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }
  function restoreState() {
    try {
      var s = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
      Object.keys(state).forEach(function (k) { if (s[k] !== undefined) state[k] = s[k]; });
    } catch (e) { /* ignore */ }
    SF_KEYS.forEach(function (f) {
      var cur = state.sf && state.sf[f.key] || {};
      state.sf[f.key] = { min: cur.min || '', max: cur.max || '' };
    });
    if (!state.dir) state.dir = 'desc';
  }
  function sfActiveCount() {
    var n = 0;
    SF_KEYS.forEach(function (f) {
      var v = state.sf[f.key] || {};
      if (v.min !== '' || v.max !== '') n++;
    });
    return n;
  }
  function api(path, opts) {
    return fetch(API + path, opts).then(function (r) {
      if (!r.ok) return r.json().then(function (j) { throw new Error(j.error || ('HTTP ' + r.status)); });
      return r.json();
    });
  }
  function debounce(fn, ms) {
    var t;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  }

  /* ---------- 顶栏与页签 ---------- */
  function renderHeader() {
    if (!meta) return;
    var c = meta.counts;
    var src = meta.sources.map(function (s) { return s.label + ' ' + s.ver; }).join(' · ');
    $('meta').innerHTML = src + ' · 合计 <b>' + c.total + '</b> 家 · 断点 ' +
      esc(meta.lead.lead) + ' 第 <b>' + meta.lead.revision + '</b> 版';
  }

  function renderTabs(stats) {
    var c = meta.counts;
    var bym = (stats && stats.byMarket) || {};
    var tabs = $('tabs');
    tabs.innerHTML = '';
    [['na', '北美', c.na], ['eu', '欧洲', c.eu]].forEach(function (t) {
      var st = bym[t[0]] || { scored: 0, dropped: 0 };
      var b = document.createElement('button');
      b.className = 'tab';
      b.setAttribute('aria-selected', state.market === t[0] ? 'true' : 'false');
      b.innerHTML = t[1] + '<span class="n">' + t[2].total + ' 家 · 已评 ' + st.scored + '</span>';
      b.onclick = function () {
        if (state.market === t[0]) return;
        state.market = t[0]; state.page = 1; kbIndex = -1;
        saveState(); loadList();
      };
      tabs.appendChild(b);
    });
    var total = (stats && stats.total) || 0;
    $('ov-stat').innerHTML = '已回传 <b>' + total + '</b> 条';
  }

  /* ---------- 工具栏 ---------- */
  function chipGroup(el, label, items, getVal, setVal) {
    el.innerHTML = '';
    var gl = document.createElement('span');
    gl.className = 'gl'; gl.textContent = label;
    el.appendChild(gl);
    items.forEach(function (it) {
      var b = document.createElement('button');
      b.className = 'chip';
      b.textContent = it.text;
      b.setAttribute('aria-pressed', getVal() === it.val ? 'true' : 'false');
      b.onclick = function () {
        setVal(it.val); state.page = 1; kbIndex = -1; saveState(); loadList();
      };
      el.appendChild(b);
    });
  }

  function renderToolbar() {
    chipGroup($('qual-chips'), '资格', [
      { text: '全部', val: '' }, { text: 'Q', val: 'Q' }, { text: 'C', val: 'C' }, { text: 'S', val: 'S' }
    ], function () { return state.qual; }, function (v) { state.qual = v; });

    chipGroup($('grade-chips'), '分级', [
      { text: '全部', val: '' }, { text: 'A', val: 'A' }, { text: 'B', val: 'B' },
      { text: 'C', val: 'C' }, { text: '候选', val: '候选' }, { text: '剔除', val: '剔除' },
      { text: '未入库', val: 'none' }
    ], function () { return state.grade; }, function (v) { state.grade = v; });

    $('f-risk').checked = state.risk;
    $('f-missing').checked = state.missing;
    $('f-state').value = state.state;
    $('sort').value = state.sort;
    $('dir').textContent = state.dir === 'asc' ? '↑' : '↓';
    $('size').value = String(state.size);
    $('search').value = state.q;
    $('sf-count').textContent = sfActiveCount() ? sfActiveCount() : '';
    renderScoreFilter();
    renderSortMarks();
  }

  /* ---------- 分数筛选面板 ---------- */
  function renderScoreFilter() {
    var grid = $('sf-grid');
    if (!grid.children.length) {
      SF_KEYS.forEach(function (f) {
        var row = document.createElement('div');
        row.className = 'sf-row';
        row.innerHTML = '<span class="sf-lb">' + f.label + '</span>' +
          '<input class="sf-in" type="number" data-k="' + f.key + '" data-b="min" min="0" max="' + f.max + '" placeholder="最低">' +
          '<span class="sf-sep">–</span>' +
          '<input class="sf-in" type="number" data-k="' + f.key + '" data-b="max" min="0" max="' + f.max + '" placeholder="最高">' +
          '<span class="sf-unit">/ ' + f.max + '</span>';
        grid.appendChild(row);
      });
      grid.querySelectorAll('input').forEach(function (inp) {
        inp.oninput = function () {
          var k = inp.getAttribute('data-k'), b = inp.getAttribute('data-b');
          state.sf[k][b] = inp.value === '' ? '' : String(Math.max(0, parseInt(inp.value, 10) || 0));
          state.page = 1;
          saveState();
          $('sf-count').textContent = sfActiveCount() ? sfActiveCount() : '';
          loadListDebounced();
        };
      });
    }
    $('sf-grid').querySelectorAll('input').forEach(function (inp) {
      var k = inp.getAttribute('data-k'), b = inp.getAttribute('data-b');
      inp.value = state.sf[k][b];
    });
    $('sf-count').textContent = sfActiveCount() ? sfActiveCount() : '';
  }

  var loadListDebounced = debounce(function () { loadList(); }, 320);

  function renderSortMarks() {
    Array.prototype.forEach.call($('tbl').querySelectorAll('th.sortable'), function (th) {
      var field = th.getAttribute('data-sort');
      var base = th.getAttribute('data-label') || th.textContent.replace(/[↑↓]/g, '').trim();
      th.setAttribute('data-label', base);
      var active = state.sort === field ||
        (field === 'manual' && state.sort === 'manual');
      th.classList.toggle('on', !!active);
      th.innerHTML = base + (active ? '<span class="dir">' + (state.dir === 'asc' ? '↑' : '↓') + '</span>' : '');
    });
  }

  function setSort(field) {
    if (state.sort === field) state.dir = state.dir === 'asc' ? 'desc' : 'asc';
    else { state.sort = field; state.dir = 'desc'; }
    state.page = 1; kbIndex = -1;
    saveState(); renderToolbar(); loadList();
  }

  /* ---------- 列表 ---------- */
  function loadList() {
    var p = new URLSearchParams({
      market: state.market, page: String(state.page), size: String(state.size),
      q: state.q, qual: state.qual, grade: state.grade, sort: state.sort, dir: state.dir,
      state: state.state, risk: state.risk ? '1' : '', missing: state.missing ? '缺邮箱' : ''
    });
    SF_KEYS.forEach(function (f) {
      var v = state.sf[f.key] || {};
      if (v.min !== '') p.set(f.key + '_min', String(v.min));
      if (v.max !== '') p.set(f.key + '_max', String(v.max));
    });
    api('/api/customers?' + p.toString()).then(function (data) {
      lastList = data.items;
      if (state.page > data.pages) { state.page = data.pages; return loadList(); }
      renderTable(data);
      renderPager(data);
      loadStats();
    }).catch(function (e) { toast('列表加载失败：' + e.message, true); });
  }

  function dimCell(c, key) {
    var s = c.ov ? c.ov.scores : c.suggest;
    var v = s ? s[key] : null;
    if (v == null) return '<td class="dcell"><span class="dv none">—</span></td>';
    var hot = key === 'risk' && v <= 5 ? ' low' : '';
    return '<td class="dcell"><span class="dv' + hot + '">' + v + '</span>' +
      '<i class="dbar' + (key === 'risk' ? ' risk' : '') + '"><b style="width:' + (v / 25 * 100) + '%"></b></i></td>';
  }

  function statusTag(c) {
    if (!c.ov) return '<span class="state-tag">建议</span>';
    if (c.ov.status === 'dropped') return '<span class="state-tag dropped">已弃用</span>';
    if (c.ov.grade && c.ov.grade !== c.priority) {
      return '<span class="state-tag graded">改 ' + esc(c.ov.grade) + '</span>';
    }
    return '<span class="state-tag">已打分</span>';
  }

  function gradeBadge(g) {
    var map = { A: ['g-A', 'A'], B: ['g-B', 'B'], C: ['g-C', 'C'], '候选': ['g-cand', '候选'], '剔除': ['g-x', '剔除'] };
    if (!g) return '<span class="badge g-x">未入库</span>';
    var m = map[g] || ['g-x', g];
    return '<span class="badge ' + m[0] + '">' + m[1] + '</span>';
  }

  function renderTable(data) {
    var tb = $('tbody');
    if (!data.total) {
      tb.innerHTML = '<tr><td colspan="13"><div class="empty">当前筛选下没有客户，调整条件试试。</div></td></tr>';
      return;
    }
    var rows = data.items.map(function (c, i) {
      var cls = (c.ov && c.ov.status === 'dropped') ? ' class="dropped"' : '';
      var miss = c.missing && c.missing.length
        ? '<span class="miss">' + esc(c.missing.join(' / ')) + '</span>' : '';
      var relay = c.relay ? '<span class="relay" title="接力状态：' + esc(c.relay.state) + '">' + esc(c.relay.cid) + '</span>' : '—';
      return '<tr data-id="' + c.id + '" data-i="' + i + '"' + cls + '>' +
        '<td class="rowno">' + c.row + '</td>' +
        '<td><div class="co">' + esc(c.company) + '</div><div class="sub2">' + esc(c.city || '') + ' ' + miss + '</div></td>' +
        '<td>' + esc(c.country || '—') + '</td>' +
        '<td>' + gradeBadge(c.ov && c.ov.grade ? c.ov.grade : c.priority) + '</td>' +
        '<td><span class="qual ' + c.qual + '">' + c.qual + '</span></td>' +
        '<td><span class="score sugg">' + c.suggest_total + '</span></td>' +
        '<td><span class="score ' + (c.manual_total != null ? 'manual' : 'sugg') + '">' + (c.manual_total != null ? c.manual_total : '—') + '</span></td>' +
        dimCell(c, 'purchase') + dimCell(c, 'contact') + dimCell(c, 'product') + dimCell(c, 'risk') +
        '<td>' + statusTag(c) + '</td>' +
        '<td>' + relay + '</td>' +
        '</tr>';
    }).join('');
    tb.innerHTML = rows;
    Array.prototype.forEach.call(tb.querySelectorAll('tr[data-id]'), function (tr) {
      tr.onclick = function () { openDetail(tr.getAttribute('data-id')); };
    });
  }

  function renderPager(data) {
    var el = $('pager');
    el.innerHTML = '<button id="pg-prev"' + (data.page <= 1 ? ' disabled' : '') + '>上一页</button>' +
      '<span class="info">第 ' + data.page + ' / ' + data.pages + ' 页 · 共 ' + data.total + ' 条</span>' +
      '<button id="pg-next"' + (data.page >= data.pages ? ' disabled' : '') + '>下一页</button>' +
      '<span class="jump">跳至 <input id="pg-jump" type="number" min="1" max="' + data.pages + '" value="' + data.page + '"> 页</span>';
    $('pg-prev').onclick = function () { if (state.page > 1) { state.page--; kbIndex = -1; saveState(); loadList(); } };
    $('pg-next').onclick = function () { if (state.page < data.pages) { state.page++; kbIndex = -1; saveState(); loadList(); } };
    $('pg-jump').onkeydown = function (e) {
      if (e.key !== 'Enter') return;
      var v = parseInt(this.value, 10);
      if (v >= 1 && v <= data.pages) { state.page = v; kbIndex = -1; saveState(); loadList(); }
    };
  }

  function loadStats() {
    return api('/api/stats').then(function (s) { renderTabs(s); }).catch(function () { /* ignore */ });
  }

  /* ---------- 详情与打分 ---------- */
  function kv(k, v) {
    var empty = !v;
    return '<div class="k">' + esc(k) + '</div><div class="v' + (empty ? ' empty' : '') + '">' +
      (empty ? '—' : esc(v)) + '</div>';
  }

  function factsBlock(title, pairs) {
    return '<h3>' + esc(title) + '</h3><div class="grid">' +
      pairs.map(function (p) { return kv(p[0], p[1]); }).join('') + '</div>';
  }

  var requestedId='';
  function openDetail(id) {
    requestedId=id;
    api('/api/customer/' + id.replace(':', '/')).then(function (c) {
      if(requestedId!==id)return;
      current = c;
      editing = c.override ? Object.assign({}, c.override.scores)
        : Object.assign({}, c.suggest);
      renderDetail(c);
      $('drawer').hidden = false;
      document.body.classList.add('drawer-open');
      setKbFocusById(id);
    }).catch(function (e) { toast('详情加载失败：' + e.message, true); });
  }

  function renderDetail(c) {
    $('d-company').textContent = c.company;
    var bits = [
      c.market === 'eu' ? '欧洲' : '北美',
      '第 ' + c.row + ' 行',
      c.country,
      '原分级 ' + (c.priority || '未入库'),
      '资格 ' + c.qual,
      '建议分 ' + c.suggest_total
    ];
    if (c.relay) bits.push('接力 ' + c.relay.cid + '（' + c.relay.state + '）');
    $('d-sub').textContent = bits.join(' · ');

    var site = c.website || '';
    $('d-site').textContent = site ? '打开官网核查' : '无官网记录';
    if (site) { $('d-site').href = site; $('d-site').style.display = ''; }
    else { $('d-site').removeAttribute('href'); $('d-site').style.display = 'none'; }
    $('d-copy').disabled = !(c.email || c.dd_email);

    $('d-suggest').textContent = c.suggest_total +
      '（' + ['purchase', 'contact', 'product', 'risk'].map(function (k) { return c.suggest[k]; }).join(' / ') + '）';

    // 滑块
    var sl = $('d-sliders');
    sl.innerHTML = '';
    DIMS.forEach(function (d) {
      var row = document.createElement('div');
      row.className = 'sl';
      row.innerHTML = '<div class="name">' + d.label + '<em>' + d.hint + '</em></div>' +
        '<input type="range" min="0" max="25" step="1" data-k="' + d.key + '">' +
        '<div class="val" data-v="' + d.key + '"></div>';
      sl.appendChild(row);
    });
    sl.querySelectorAll('input[type=range]').forEach(function (r) {
      r.value = editing[r.getAttribute('data-k')] || 0;
      r.oninput = function () {
        editing[r.getAttribute('data-k')] = parseInt(r.value, 10);
        syncScoreUi();
      };
    });
    $('d-grade').value = (c.override && c.override.grade) || '';
    $('d-status').value = (c.override && c.override.status) || 'normal';
    $('d-note').value = (c.override && c.override.note) || '';
    $('d-feedback').textContent = c.override ? ('已回传 ' + c.override.updatedAt.replace('T', ' ').slice(0, 19)) : '尚未回传';
    syncScoreUi();

    // 事实
    var missTags = c.missing && c.missing.length
      ? '<div class="tags">' + c.missing.map(function (m) { return '<span class="tagx">' + esc(m) + '</span>'; }).join('') + '</div>'
      : '<div class="tags"><span class="tagx ok">证据项齐全</span></div>';

    $('d-facts').innerHTML =
      factsBlock('主表', [
        ['国家 / 城市', (c.country || '') + ' ' + (c.city || '')],
        ['类型与规模', c.type_size],
        ['联系人', c.contact],
        ['职位', c.title],
        ['公开邮箱', c.email],
        ['邮箱标签', c.email_tag],
        ['自有品牌 / 代工', c.own_brand],
        ['跟进状态', c.followup],
        ['导入版本', c.import_ver],
        ['B2B 供货入口', c.b2b],
        ['采购信号', c.purchase_signal],
        ['开发切入点', c.angle],
        ['核验日期', c.verify_date],
        ['批次备注', c.batch_note],
        ['来源核验备注', c.src_note]
      ]) + missTags +
      factsBlock('背调', [
        ['唯一编号', c.dd_id],
        ['原表 → 建议', (c.dd_priority || '—') + ' → ' + (c.dd_suggest || '—')],
        ['背调评分', c.dd_score ? String(c.dd_score) : ''],
        ['背调结论', c.dd_conclusion],
        ['决策人 / 职位', [c.dd_person, c.dd_title].filter(Boolean).join(' / ')],
        ['公开邮箱', c.dd_email],
        ['公开电话', c.dd_phone],
        ['主体与规模', c.dd_identity],
        ['产品与SKU证据', c.dd_product],
        ['贸易与直采信号', c.dd_trade],
        ['风险提示', c.dd_risk],
        ['首聊切入点', c.dd_talk],
        ['下一步动作', c.dd_next],
        ['核验日期', c.dd_date]
      ]);

    // 证据链接
    var links = [];
    if (site) links.push(['官网', site]);
    if (c.dd_source) links.push(['背调来源', c.dd_source]);
    if (c.email_source) links.push(['邮箱来源', c.email_source]);
    if (c.product_source) links.push(['商品来源', c.product_source]);
    if (c.person_source) links.push(['人物来源', c.person_source]);
    $('d-evidence').innerHTML = links.length
      ? '<h3>证据链接（点击新窗口核查）</h3><ul>' + links.map(function (l) {
        return '<li><span>' + esc(l[0]) + '</span><a href="' + esc(l[1]) + '" target="_blank" rel="noopener">' + esc(l[1]) + '</a></li>';
      }).join('') + '</ul>'
      : '<h3>证据链接</h3><div class="empty">暂无证据 URL，建议先在主表补来源。</div>';
  }

  function editTotal() {
    return DIMS.reduce(function (a, d) { return a + (editing[d.key] || 0); }, 0);
  }

  function syncScoreUi() {
    DIMS.forEach(function (d) {
      var v = $('d-sliders').querySelector('[data-v="' + d.key + '"]');
      if (v) v.textContent = (editing[d.key] || 0) + ' / 25';
    });
    $('d-total').textContent = editTotal();
  }

  function saveOverride() {
    if (!current) return;
    var body = {
      scores: {
        purchase: editing.purchase, contact: editing.contact,
        product: editing.product, risk: editing.risk
      },
      grade: $('d-grade').value,
      status: $('d-status').value,
      note: $('d-note').value
    };
    $('d-save').disabled = true;
    api('/api/override/' + current.id.replace(':', '/'), {
      method: 'POST', headers: {'X-Board':'local','X-DD-ID':current.dd_id,'X-Edited':current.override?.updatedAt||'none','Content-Type':'application/json'}, body: JSON.stringify(body)
    }).then(function (r) {
      $('d-save').disabled=false;
      if(!current||current.id!==r.id){loadList();return}
      current.override = r.override;
      $('d-feedback').textContent = '已回传 ' + r.override.updatedAt.replace('T', ' ').slice(0, 19);
      $('d-save').disabled = false;
      toast('已回传：' + current.company + ' 总分 ' + r.override.total);
      loadList();
    }).catch(function (e) {
      $('d-save').disabled = false;
      $('d-feedback').textContent = '回传失败：' + e.message;
      toast('回传失败：' + e.message, true);
    });
  }

  function clearOverride() {
    if (!current) return;
    const target=current;
    api('/api/override/' + current.id.replace(':', '/'), { method: 'DELETE', headers: {'X-Board':'local','X-DD-ID':current.dd_id,'X-Edited':current.override?.updatedAt||'none','Content-Type':'application/json'} }).then(function () {
      if(current!==target){loadList();return}
      current.override = null;
      editing = Object.assign({}, current.suggest);
      renderDetail(current);
      toast('已撤销改动：' + current.company);
      loadList();
    }).catch(function (e) { toast('撤销失败：' + e.message, true); });
  }

  /* ---------- 键盘 ---------- */
  function setKbFocusById(id) {
    var tr = document.querySelector('tr[data-id="' + id + '"]');
    if (tr) tr.classList.add('kb-focus');
  }

  function focusRow(i) {
    if (!lastList.length) return;
    i = Math.max(0, Math.min(lastList.length - 1, i));
    kbIndex = i;
    Array.prototype.forEach.call($('tbody').querySelectorAll('tr'), function (tr) { tr.classList.remove('kb-focus'); });
    var tr = $('tbody').querySelector('tr[data-i="' + i + '"]');
    if (tr) {
      tr.classList.add('kb-focus');
      tr.scrollIntoView({ block: 'nearest' });
    }
  }

  function isTyping(e) {
    var t = e.target;
    return t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === '/' && !isTyping(e)) {
      e.preventDefault(); $('search').focus(); return;
    }
    if (e.key === 'Escape') {
      if (!$('drawer').hidden) { closeDrawer(); return; }
      if (isTyping(e)) { $('search').blur(); return; }
      Array.prototype.forEach.call($('tbody').querySelectorAll('tr'), function (tr) { tr.classList.remove('kb-focus'); });
      kbIndex = -1;
      if (state.q) { state.q = ''; $('search').value = ''; state.page = 1; saveState(); loadList(); }
      return;
    }
    if (isTyping(e)) return;
    if (e.key === 'j' || e.key === 'k') {
      e.preventDefault();
      focusRow(kbIndex < 0 ? 0 : kbIndex + (e.key === 'j' ? 1 : -1));
      return;
    }
    if (e.key === 'Enter' && kbIndex >= 0) {
      var item = lastList[kbIndex];
      if (item) openDetail(item.id);
    }
  });

  function closeDrawer() {
    requestedId='';
    $('drawer').hidden = true;
    document.body.classList.remove('drawer-open');
    current = null;
  }

  function focusUrl() {
    var p = new URLSearchParams();
    p.set('market', state.market);
    p.set('sort', state.sort);
    p.set('dir', state.dir);
    if (current) {p.set('id', current.id);p.set('dd',current.dd_id)}
    if (state.q) p.set('q', state.q);
    if (state.qual) p.set('qual', state.qual);
    if (state.grade) p.set('grade', state.grade);
    if (state.risk) p.set('risk', '1');
    if (state.missing) p.set('missing', '缺邮箱');
    if (state.state) p.set('state', state.state);
    SF_KEYS.forEach(function (f) {
      var v = state.sf[f.key] || {};
      if (v.min !== '') p.set(f.key + '_min', String(v.min));
      if (v.max !== '') p.set(f.key + '_max', String(v.max));
    });
    return '/focus.html?' + p.toString();
  }

  /* ---------- 绑定 ---------- */
  function bind() {
    $('search').oninput = debounce(function () {
      state.q = this.value.trim(); state.page = 1; kbIndex = -1; saveState(); loadList();
    }, 280);
    $('f-risk').onchange = function () { state.risk = this.checked; state.page = 1; saveState(); loadList(); };
    $('f-missing').onchange = function () { state.missing = this.checked; state.page = 1; saveState(); loadList(); };
    $('f-state').onchange = function () { state.state = this.value; state.page = 1; saveState(); loadList(); };
    $('sort').onchange = function () {
      state.sort = this.value; state.page = 1; saveState(); renderToolbar(); loadList();
    };
    $('dir').onclick = function () {
      state.dir = state.dir === 'asc' ? 'desc' : 'asc'; state.page = 1; saveState(); renderToolbar(); loadList();
    };
    $('btn-score-filter').onclick = function () {
      $('score-filter').hidden = !$('score-filter').hidden;
    };
    $('sf-reset').onclick = function () {
      SF_KEYS.forEach(function (f) { state.sf[f.key] = { min: '', max: '' }; });
      state.page = 1; saveState(); renderScoreFilter(); loadList();
    };
    $('size').onchange = function () { state.size = parseInt(this.value, 10); state.page = 1; saveState(); loadList(); };
    $('btn-reset').onclick = function () {
      state.q = ''; state.qual = ''; state.grade = ''; state.risk = false; state.missing = false;
      state.state = ''; state.sort = 'total'; state.dir = 'desc'; state.page = 1; kbIndex = -1;
      SF_KEYS.forEach(function (f) { state.sf[f.key] = { min: '', max: '' }; });
      saveState(); renderToolbar(); loadList();
    };
    Array.prototype.forEach.call($('tbl').querySelectorAll('th.sortable'), function (th) {
      th.onclick = function () { setSort(th.getAttribute('data-sort')); };
    });
    $('btn-export').onclick = function () {
      window.location.href = API + '/api/export/overrides.csv';
    };
    $('d-close').onclick = closeDrawer;
    $('d-focus').onclick = function () { if (current) location.href = focusUrl(); };
    $('drawer').onclick = function (e) { if (e.target === $('drawer')) closeDrawer(); };
    $('d-save').onclick = saveOverride;
    $('d-clear').onclick = clearOverride;
    $('d-copy').onclick = function () {
      var addr = current && (current.dd_email || current.email);
      if (!addr) return;
      if (navigator.clipboard) {
        navigator.clipboard.writeText(addr).then(function () { toast('已复制：' + addr); });
      } else {
        var t = document.createElement('textarea');
        t.value = addr; document.body.appendChild(t); t.select(); document.execCommand('copy');
        document.body.removeChild(t); toast('已复制：' + addr);
      }
    };
    ['d-grade', 'd-status', 'd-note'].forEach(function (id) {
      $(id).onchange = function () { /* 改动在点击保存时统一回传 */ };
    });
  }

  /* ---------- 启动 ---------- */
  restoreState();
  const initial = new URLSearchParams(location.search);
  if(initial.has('market')) Object.assign(state,{market:initial.get('market')==='eu'?'eu':'na',page:1,q:initial.get('q')||'',grade:'',qual:initial.get('qual')||'',state:'',sf:{},missing:false,risk:false});
  if (state.size !== 50 && state.size !== 100 && state.size !== 200) state.size = 50;
  api('/api/meta').then(function (m) {
    meta = m;
    if(m.errors?.length){document.body.classList.add('locked');$('warning').textContent='整批暂停评分 · '+m.errors.join(' ')}
    renderHeader();
    renderToolbar();
    bind();
    loadList();
  }).catch(function (e) {
    $('meta').textContent = '数据加载失败：' + e.message;
    toast('无法连接服务：请先运行 node server.js', true);
  });
})();
