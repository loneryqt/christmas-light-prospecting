/* 沉浸核查页：锁定进入时的筛选排序快照，逐家核查打分；改动仍只写 overrides 旁路。 */
(function () {
  'use strict';

  var API = '';
  var PREF = 'focus-prefs-v1';
  var DIMS = [
    { key: 'purchase', label: '采购信号', hint: '分级基础 / B2B / 采购字段' },
    { key: 'contact', label: '联系可用性', hint: '邮箱 / 联系人 / 官网' },
    { key: 'product', label: '商品匹配', hint: 'SKU / 品类 / 来源' },
    { key: 'risk', label: '风险可控', hint: '25 起扣：风险 / 竞争' }
  ];
  var SORT_LABELS = {
    suggest: '建议分', total: '总分', manual: '已评优先', purchase: '采购',
    contact: '联系', product: '商品', risk: '风险', grade: '分级', country: '国别', row: '行号'
  };
  var SF_LABELS = { total: '总分', purchase: '采购', contact: '联系', product: '商品', risk: '风险' };
  var params = new URLSearchParams(location.search);
  var market = params.get('market') === 'eu' ? 'eu' : 'na';

  var full = [];        // 进入页面时锁定的队列快照（不再随筛选变化）
  var curId = '';
  var cur = null;       // /api/customer 返回的完整记录
  var editing = null;   // {scores, grade, status, note}
  var baseline = null;  // 已回传基线（dirty 比较）
  var unscored = false; // 只看未评
  var saving = false;
  window.addEventListener('beforeunload',e=>{if(cur&&syncDirty()){e.preventDefault();e.returnValue=''}});

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function toast(msg, err) {
    var el = $('f-toast');
    el.textContent = msg;
    el.className = 'fx-toast' + (err ? ' err' : '');
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.hidden = true; }, 2600);
  }
  function api(path, opts) {
    return fetch(API + path, opts).then(function (r) {
      if (!r.ok) return r.json().then(function (j) { throw new Error(j.error || ('HTTP ' + r.status)); });
      return r.json();
    });
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  /* ---------- 快照参数与摘要 ---------- */
  function queueQuery() {
    var p = new URLSearchParams();
    params.forEach(function (v, k) { if (k !== 'id' && k !== 'page' && k !== 'size') p.append(k, v); });
    return p.toString();
  }

  function summaryText() {
    var bits = [market === 'eu' ? '欧洲' : '北美'];
    if (params.get('q')) bits.push('搜索「' + params.get('q') + '」');
    if (params.get('qual')) bits.push('资格 ' + params.get('qual'));
    var g = params.get('grade');
    if (g) bits.push('分级 ' + (g === 'none' ? '未入库' : g));
    var st = params.get('state');
    if (st) bits.push('状态 ' + ({ scored: '已评', unscored: '未评', dropped: '已弃用', graded: '改过分级' }[st] || st));
    if (params.get('risk') === '1') bits.push('有风险提示');
    if (params.get('missing')) bits.push('缺 ' + params.get('missing'));
    Object.keys(SF_LABELS).forEach(function (k) {
      var lo = params.get(k + '_min'), hi = params.get(k + '_max');
      if ((lo !== null && lo !== '') || (hi !== null && hi !== '')) {
        bits.push(SF_LABELS[k] + ' ' + (lo || 0) + '–' + (hi === null || hi === '' ? '∞' : hi));
      }
    });
    bits.push('排序 ' + (SORT_LABELS[params.get('sort')] || '总分') + (params.get('dir') === 'asc' ? ' ↑' : ' ↓'));
    return bits.join(' · ');
  }

  /* ---------- 队列 ---------- */
  function loadQueue() {
    return api('/api/queue?' + queueQuery()).then(function (data) {
      full = data.items || [];
      if(params.has('minGap')){
        const min=Number(params.get('minGap')),gap=params.get('gap'),term=(params.get('find')||'').trim().toLowerCase();
        full=full.filter(i=>i.qual==='Q'&&i.total>=min&&i.gaps.length&&(!gap||i.gaps.includes(gap))&&[i.dd_id,i.company,i.country].join(' ').toLowerCase().includes(term))
          .sort((a,b)=>b.total-a.total||b.gaps.length-a.gaps.length||a.dd_id.localeCompare(b.dd_id));
        $('f-filter-summary').textContent=(market==='eu'?'欧洲':'北美')+' · 合格 ≥ '+min+' 分 · '+(gap||'全部缺口');
      }
      if(data.errors?.length){$('f-filter-summary').textContent='整批暂停评分 · '+data.errors.join(' ');document.body.classList.add('locked')}
      var dd=params.get('dd');
      var want = params.get('id');
      if(dd){
        const match=full.filter(x=>x.dd_id===dd);
        if(match.length!==1||want&&match[0].id!==want)throw Error('编号不匹配，已停止跳转');
        want=match[0].id;
      }
      if(want&&!full.some(i=>i.id===want))throw Error('指定客户不在队列，已停止跳转');
      if (want && full.some(function (i) { return i.id === want; })) curId = want;
      else curId = full.length ? full[0].id : '';
      renderSidebar();
      renderIdx();
      return curId ? loadDetail() : null;
    }).catch(function (e) { $('f-company').textContent='暂停跳转';$('f-filter-summary').textContent=e.message;toast('队列加载失败：' + e.message, true); });
  }

  function viewList() {
    return unscored ? full.filter(function (i) { return !i.scored; }) : full;
  }

  function neighbor(delta) {
    var fi = -1;
    for (var i = 0; i < full.length; i++) if (full[i].id === curId) { fi = i; break; }
    if (fi < 0) return null;
    for (var j = fi + delta; j >= 0 && j < full.length; j += delta) {
      if (!unscored || !full[j].scored) return full[j];
    }
    return null;
  }

  function itemById(id) {
    for (var i = 0; i < full.length; i++) if (full[i].id === id) return full[i];
    return null;
  }

  function gradeBadge(g) {
    var map = { A: 'g-A', B: 'g-B', C: 'g-C', '候选': 'g-cand', '剔除': 'g-x' };
    if (!g) return '<span class="badge g-x">未入库</span>';
    return '<span class="badge ' + (map[g] || 'g-x') + '">' + esc(g) + '</span>';
  }

  function renderSidebar() {
    var term = ($('f-search').value || '').trim().toLowerCase();
    var list = viewList().filter(function (it) {
      if (!term) return true;
      return [it.company, it.country, it.id, it.dd_id, it.relay].join(' ').toLowerCase().indexOf(term) >= 0;
    });
    var box = $('f-list');
    if (!list.length) {
      box.innerHTML = '<div class="fx-side-foot">没有匹配的客户。</div>';
    } else {
      box.innerHTML = list.map(function (it) {
        var dot = 'dot' + (it.scored ? (it.dropped ? ' dropped' : ' scored') : '');
        return '<button class="fx-item' + (it.dropped ? ' dropped' : '') + (it.id === curId ? ' on' : '') +
          '" data-id="' + esc(it.id) + '">' +
          '<span class="' + dot + '"></span>' +
          '<span class="fx-item-nm">' + esc(it.company) + '</span>' +
          gradeBadge(it.grade) +
          '<span class="fx-item-mt">' + (it.scored ? it.total : '·') + '</span></button>';
      }).join('');
      Array.prototype.forEach.call(box.querySelectorAll('.fx-item'), function (b) {
        b.onclick = function () { goTo(b.getAttribute('data-id')); };
      });
    }
    var on = box.querySelector('.fx-item.on');
    if (on) on.scrollIntoView({ block: 'nearest' });
    renderCount();
  }

  function renderCount() {
    var un = full.filter(function (i) { return !i.scored; }).length;
    $('f-count').textContent = '快照 ' + full.length + ' 家 · 未评 ' + un + ' · 已评 ' + (full.length - un);
  }

  function renderIdx() {
    var view = viewList();
    var i = -1;
    for (var k = 0; k < view.length; k++) if (view[k].id === curId) { i = k; break; }
    if (i >= 0) $('f-idx').textContent = '第 ' + (i + 1) + ' / ' + (unscored ? '未评 ' : '') + view.length;
    else $('f-idx').textContent = '已评 · 未评 ' + view.length + ' 待处理';
    var prev = neighbor(-1), next = neighbor(1);
    $('f-prev').disabled = !prev;
    $('f-next').disabled = !next;
  }

  /* ---------- 详情 ---------- */
  function loadDetail() {
    var path = curId.replace(':', '/');
    return Promise.all([
      api('/api/customer/' + path),
      api('/api/history/' + path).catch(function () { return { items: [] }; })
    ]).then(function (r) {
      if(r[0].id!==curId)return;
      if(itemById(curId)?.dd_id!==r[0].dd_id)throw Error('身份已变化，请刷新');
      cur = r[0];
      try{localStorage.setItem('lastDD',cur.dd_id)}catch{}
      const u=new URL(location.href);u.searchParams.set('dd',cur.dd_id);u.searchParams.set('id',cur.id);history.replaceState(null,'',u);
      var ov = cur.override;
      editing = {
        scores: clone(ov && ov.scores ? ov.scores : cur.suggest),
        grade: ov ? (ov.grade || '') : '',
        status: ov ? (ov.status || 'normal') : 'normal',
        note: ov ? (ov.note || '') : ''
      };
      baseline = clone(editing);
      renderAll(r[1]);
      renderSidebar();
      renderIdx();
    }).catch(function (e) { toast('详情加载失败：' + e.message, true); });
  }

  function renderAll(history) {
    $('f-company').textContent = cur.company;
    var bits = [
      cur.market === 'eu' ? '欧洲' : '北美',
      '第 ' + cur.row + ' 行',
      cur.country,
      cur.city,
      '资格 ' + cur.qual,
      '原分级 ' + (cur.priority || '未入库')
    ];
    if (cur.relay) bits.push('接力 ' + cur.relay.cid);
    $('f-meta').textContent = bits.join(' · ');

    renderScore();
    renderFacts();
    renderLinks();
    renderHistory(history);
    $('f-unscored').checked = unscored;
    updateStateLine();
    syncDirty();
    $('fx-scroll').scrollTop = 0;
  }

  function renderScore() {
    var sl = $('f-sliders');
    sl.innerHTML = '';
    DIMS.forEach(function (d) {
      var row = document.createElement('div');
      row.className = 'fx-sl';
      row.innerHTML = '<div class="nm">' + d.label + '<em>' + d.hint + '</em></div>' +
        '<input type="range" min="0" max="25" step="1" data-k="' + d.key + '">' +
        '<div class="val' + (d.key === 'risk' ? ' low' : '') + '" data-v="' + d.key + '"></div>';
      sl.appendChild(row);
      var inp = row.querySelector('input');
      inp.value = editing.scores[d.key] || 0;
      inp.oninput = function () {
        editing.scores[d.key] = parseInt(inp.value, 10);
        syncScoreUi();
        syncDirty();
      };
    });
    $('f-suggest').textContent = cur.suggest_total + '（' + DIMS.map(function (d) { return cur.suggest[d.key]; }).join(' / ') + '）';
    $('f-grade').value = editing.grade;
    $('f-status').value = editing.status;
    $('f-note').value = editing.note;
    syncScoreUi();
  }

  function editTotal() {
    return DIMS.reduce(function (a, d) { return a + (editing.scores[d.key] || 0); }, 0);
  }

  function syncScoreUi() {
    DIMS.forEach(function (d) {
      var v = $('f-sliders').querySelector('[data-v="' + d.key + '"]');
      if (v) v.textContent = (editing.scores[d.key] || 0) + ' / 25';
    });
    $('f-total').textContent = editTotal();
  }

  function updateStateLine() {
    var el = $('f-state');
    if (!cur) { el.textContent = ''; return; }
    if (cur.override) el.innerHTML = '已回传 · ' + esc(cur.override.updatedAt.replace('T', ' ').slice(0, 16)) +
      '<br>总分 ' + cur.override.total + (cur.override.status === 'dropped' ? ' · 已弃用' : '');
    else el.innerHTML = '未回传<br>建议分 ' + cur.suggest_total;
  }

  function syncDirty() {
    var d = !!cur && JSON.stringify(editing) !== JSON.stringify(baseline);
    $('f-dirty').textContent = d ? '● 有未保存改动' : '';
    return d;
  }

  /* ---------- 事实与链接 ---------- */
  function kv(k, v) {
    var empty = v == null || v === '';
    return '<dt>' + esc(k) + '</dt><dd' + (empty ? ' class="empty"' : '') + '>' +
      (empty ? '—' : esc(v)) + '</dd>';
  }

  function renderFacts() {
    $('f-main-sub').textContent = cur.dd_matched === false ? '背调未匹配到同名主体' : '';
    var miss = cur.missing && cur.missing.length
      ? cur.missing.map(function (m) { return '<span class="tagx">' + esc(m) + '</span>'; }).join('')
      : '<span class="tagx ok">证据项齐全</span>';
    $('f-main-facts').innerHTML =
      kv('国家 / 城市', ((cur.country || '') + ' ' + (cur.city || '')).trim()) +
      kv('类型与规模', cur.type_size) +
      kv('联系人', cur.contact) +
      kv('职位', cur.title) +
      kv('公开邮箱', cur.email) +
      kv('邮箱标签', cur.email_tag) +
      kv('自有品牌 / 代工', cur.own_brand) +
      kv('品类证据', cur.category_evidence) +
      kv('跟进状态', cur.followup) +
      kv('B2B 供货入口', cur.b2b) +
      kv('采购信号', cur.purchase_signal) +
      kv('开发切入点', cur.angle) +
      kv('导入版本 / 批次', (cur.import_ver || '') + ' · ' + (cur.batch || '')) +
      kv('核验日期', cur.verify_date) +
      kv('批次备注', cur.batch_note) +
      kv('来源核验备注', cur.src_note) +
      kv('接力状态', cur.relay ? cur.relay.cid + ' · ' + cur.relay.state + ' · ' + (cur.relay.next || '') : '') +
      '<dt>缺项</dt><dd>' + miss + '</dd>';

    $('f-dd-sub').textContent = cur.dd_id ? cur.dd_id : '';
    $('f-dd-facts').innerHTML =
      kv('唯一编号', cur.dd_id) +
      kv('原表 → 建议', (cur.dd_priority || '—') + ' → ' + (cur.dd_suggest || '—')) +
      kv('背调评分', cur.dd_score == null ? '' : String(cur.dd_score)) +
      kv('背调结论', cur.dd_conclusion) +
      kv('决策人 / 职位', [cur.dd_person, cur.dd_title].filter(Boolean).join(' / ')) +
      kv('公开邮箱', cur.dd_email) +
      kv('公开电话', cur.dd_phone) +
      kv('主体与规模', cur.dd_identity) +
      kv('产品与 SKU 证据', cur.dd_product) +
      kv('贸易与直采信号', cur.dd_trade) +
      kv('风险提示', cur.dd_risk) +
      kv('首聊切入点', cur.dd_talk) +
      kv('下一步动作', cur.dd_next) +
      kv('核验日期', cur.dd_date);
  }

  function collectLinks() {
    var urls = [];
    function grab(label, text) {
      if (!text) return;
      String(text).split(/\s+/).forEach(function (t) {
        if (/^https?:\/\//i.test(t)) urls.push({ label: label, url: t.replace(/[),.;]+$/, '') });
      });
    }
    grab('官网', cur.website);
    grab('商品来源', cur.product_source);
    grab('人物来源', cur.person_source);
    grab('邮箱来源', cur.email_source);
    grab('背调来源', cur.dd_source);
    var seen = {};
    urls = urls.filter(function (u) {
      var k = u.url.toLowerCase();
      if (seen[k]) return false;
      seen[k] = 1;
      return true;
    });
    return urls;
  }

  function renderLinks() {
    var links = collectLinks();
    var h = '<h3>证据链接 <span class="fx-col-sub">点击新窗口核查，返回后位置不变</span></h3>';
    if (!links.length) {
      $('f-links').innerHTML = h + '<div class="empty">暂无可用 URL，建议先在主表补来源。</div>';
      return;
    }
    $('f-links').innerHTML = h + links.map(function (u) {
      return '<div class="fx-link-row"><span class="lb">' + esc(u.label) + '</span>' +
        '<a href="' + esc(u.url) + '" target="_blank" rel="noopener">' + esc(u.url) + '</a></div>';
    }).join('');
  }

  function renderHistory(h) {
    var items = (h && h.items) || [];
    var box = $('f-history');
    if (!items.length) {
      box.innerHTML = '<div class="empty">这家还没有人工改动记录。</div>';
      return;
    }
    box.innerHTML = items.map(function (o) {
      var act = o.action === 'clear' ? '撤销回传' : '保存';
      var body;
      if (o.action === 'clear') {
        body = '撤销人工改动' + (o.before ? '，原总分 ' + o.before.total : '');
      } else {
        var a = o.after || {};
        body = '总分 ' + (o.before ? o.before.total : '—') + ' → ' + a.total +
          ' <em>· 分级 ' + esc(a.grade || '不改') + ' · ' + (a.status === 'dropped' ? '弃用' : '正常') + '</em>' +
          (a.note ? ' <em>· 备注：' + esc(a.note) + '</em>' : '');
      }
      return '<div class="ev ' + (o.action === 'clear' ? 'clear' : 'save') + '">' +
        '<span class="ts">' + esc(String(o.ts || '').replace('T', ' ').slice(0, 19)) + '</span>' +
        '<span class="act">' + act + '</span>' +
        '<span class="body">' + body + '</span></div>';
    }).join('');
  }

  /* ---------- 导航 ---------- */
  function promptSave() {
    toast('有未保存改动，先按 S 保存（或 N 保存并下一家）', true);
    var b = $('f-save');
    b.classList.remove('pulse');
    void b.offsetWidth;
    b.classList.add('pulse');
    $('f-note').focus();
  }

  function goTo(id) {
    if (!id || id === curId) return;
    if (saving) return; if (cur && syncDirty()) return promptSave();
    curId = id;
    loadDetail();
  }

  function step(delta) {
    if (saving) return; if (cur && syncDirty()) return promptSave();
    var t = neighbor(delta);
    if (!t) { toast(delta > 0 ? '已经是最后一家' : '已经是第一家'); return; }
    curId = t.id;
    loadDetail();
  }

  /* ---------- 保存 ---------- */
  function save() {
    if (!cur || cur.id!==curId || saving) return Promise.resolve(false);
    saving = true;
    $('f-save').disabled = true;
    $('f-savenav').disabled = true;
    var body = {
      scores: editing.scores,
      grade: editing.grade,
      status: editing.status,
      note: $('f-note').value
    };
    return api('/api/override/' + curId.replace(':', '/'), {
      method: 'POST', headers: {'X-Board':'local','X-DD-ID':cur.dd_id,'X-Edited':cur.override?.updatedAt||'none','Content-Type':'application/json'}, body: JSON.stringify(body)
    }).then(function (r) {
      cur.override = r.override;
      editing.note = r.override.note;
      baseline = clone(editing);
      var it = itemById(curId);
      if (it) {
        it.scored = true;
        it.total = r.override.total;
        it.grade = r.override.grade || it.priority;
        it.dropped = r.override.status === 'dropped';
      }
      syncDirty();
      updateStateLine();
      renderSidebar();
      renderIdx();
      api('/api/history/' + curId.replace(':', '/')).then(function (h) { renderHistory(h); }).catch(function () {});
      toast('已保存：' + cur.company + ' · 总分 ' + r.override.total);
      return true;
    }).catch(function (e) {
      toast('保存失败：' + e.message, true);
      return false;
    }).then(function (ok) {
      saving = false;
      $('f-save').disabled = false;
      $('f-savenav').disabled = false;
      return ok;
    });
  }

  function saveAndNext() {
    if (!cur) return;
    if (!syncDirty()) { step(1); return; }
    save().then(function (ok) {
      if (!ok) return;
      var t = neighbor(1);
      if (!t) { toast('已保存，这已是最后一家'); return; }
      curId = t.id;
      loadDetail();
    });
  }

  function clearOverride() {
    if (!cur || cur.id!==curId || saving) return;
    api('/api/override/' + curId.replace(':', '/'), { method: 'DELETE', headers: {'X-Board':'local','X-DD-ID':cur.dd_id,'X-Edited':cur.override?.updatedAt||'none','Content-Type':'application/json'} }).then(function () {
      cur.override = null;
      var it = itemById(curId);
      if (it) { it.scored = false; it.dropped = false; it.total = cur.suggest_total; it.grade = it.priority; }
      loadDetail();
      toast('已撤销改动：' + cur.company);
    }).catch(function (e) { toast('撤销失败：' + e.message, true); });
  }

  /* ---------- 事件 ---------- */
  function isTyping(e) {
    var t = e.target;
    if (!t) return false;
    if (t.isContentEditable) return true;
    if (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true;
    if (t.tagName === 'INPUT') return t.type !== 'range';
    return false;
  }

  function bind() {
    if(params.has('from'))$('f-back').textContent='← 返回来源';
    $('f-back').onclick = function () {
      if (saving) return; if (cur && syncDirty()) return promptSave();
      location.href = ['relay','review','overview','data'].includes(params.get('from'))?'/#'+params.get('from'):'/index.html';
    };
    $('f-prev').onclick = function () { step(-1); };
    $('f-next').onclick = function () { step(1); };
    $('f-save').onclick = function () { save(); };
    $('f-savenav').onclick = saveAndNext;
    $('f-clear').onclick = clearOverride;

    $('f-grade').onchange = function () { editing.grade = this.value; syncDirty(); };
    $('f-status').onchange = function () { editing.status = this.value; syncDirty(); };
    $('f-note').oninput = function () { editing.note = this.value; syncDirty(); };

    $('f-search').oninput = renderSidebar;
    $('f-unscored').onchange = function () {
      unscored = this.checked;
      try { localStorage.setItem(PREF, JSON.stringify({ unscored: unscored })); } catch (e) { /* ignore */ }
      renderSidebar();
      renderIdx();
    };

    document.addEventListener('keydown', function (e) {
      if (e.key === '/' && !isTyping(e)) { e.preventDefault(); $('f-search').focus(); return; }
      if (e.key === 'Escape') {
        if (isTyping(e)) {
          if (cur && syncDirty()) { $('f-note').blur(); return; }
          $('f-search').blur(); return;
        }
        if (saving) return; if (cur && syncDirty()) return promptSave();
        location.href = ['relay','review','overview','data'].includes(params.get('from'))?'/#'+params.get('from'):'/index.html';
        return;
      }
      if (isTyping(e)) return;
      var k = e.key.toLowerCase();
      if (k === 'j') { e.preventDefault(); step(1); }
      else if (k === 'k') { e.preventDefault(); step(-1); }
      else if (k === 's') { e.preventDefault(); save(); }
      else if (k === 'n') { e.preventDefault(); saveAndNext(); }
    });
  }

  /* ---------- 启动 ---------- */
  try {
    var pref = JSON.parse(localStorage.getItem(PREF) || '{}');
    unscored = !!pref.unscored;
  } catch (e) { /* ignore */ }
  $('f-filter-summary').textContent = summaryText();
  $('f-unscored').checked = unscored;
  bind();
  loadQueue();
})();
