/* 分数看板服务（零依赖，Node 内置模块）
 * 只读加载 local.json 或 demo.json，回传与任务分别保存到 private/。
 * 启动：node server.js   （默认 http://127.0.0.1:8791）
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const BASE = __dirname;
const {customers,meta,dir:OV_DIR}=require('./load');
const OV_FILE = path.join(OV_DIR, 'overrides.json');
const OV_LOG = path.join(OV_DIR, 'change-log.jsonl');
const PUBLIC_DIR = path.join(BASE, 'public');
const PORT = Number(process.env.PORT || 8791);
const HOST = '127.0.0.1';

const GRADE_ORDER = { A: 0, B: 1, C: 2, '候选': 3, '': 4 };
const GRADES = ['A', 'B', 'C', '候选', '剔除'];
const STATUSES = ['normal', 'dropped'];

/* ---------- 数据加载 ---------- */
function loadJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return fallback; }
}

const byId = new Map(customers.map(c => [c.id, c]));

/* ---------- overrides 持久化 ---------- */
function ensureOvDir() {
  if (!fs.existsSync(OV_DIR)) fs.mkdirSync(OV_DIR, { recursive: true });
}

function loadOverrides() {
  const raw = loadJson(OV_FILE, { version: 1, updatedAt: '', items: {} });
  if (!raw.items || typeof raw.items !== 'object') raw.items = {};
  return raw;
}

let overrides = loadOverrides();
const hub = require('./hub').hub(BASE,customers,meta,byId);
function guard(req, c) {
  const errors=hub.state(overrides).errors;
  if(errors.length) return '整批暂停评分，请主控核对。'+errors.join(' ');
  if(c && (req.headers['x-dd-id']!==c.dd_id || req.headers['x-edited']!==(overrides.items[c.id]?.updatedAt||'none'))) return '客户编号或评分已变化，请刷新后核查';
}
async function confirmReview(req,res){
  try {
    const body=await readBody(req),error=guard(req);
    if(error)throw Error(error);
    sendJson(res,200,hub.confirm(body,overrides));
  }catch(e){sendJson(res,409,{error:e.message})}
}
hub.state(overrides);

function saveOverrides() {
  ensureOvDir();
  overrides.updatedAt = new Date().toISOString();
  const tmp = OV_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(overrides, null, 2), 'utf8');
  fs.renameSync(tmp, OV_FILE);
}

function appendLog(entry) {
  ensureOvDir();
  fs.appendFileSync(OV_LOG, JSON.stringify(entry) + '\n', 'utf8');
}

function total4(scores) {
  return (scores.purchase || 0) + (scores.contact || 0) + (scores.product || 0) + (scores.risk || 0);
}

/* ---------- 工具 ---------- */
function send(res, code, body, type) {
  res.writeHead(code, {
    'Content-Type': type || 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Cross-Origin-Resource-Policy': 'same-origin'
  });
  res.end(body);
}

function sendJson(res, code, obj) {
  send(res, code, JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let buf = '';
    req.on('data', d => { buf += d; if (buf.length > 1e6) req.destroy(); });
    req.on('end', () => {
      try { resolve(buf ? JSON.parse(buf) : {}); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function light(c) {
  const ov = overrides.items[c.id] || null;
  return {
    id: c.id, dd_id:c.dd_id, row: c.row, company: c.company, country: c.country, city: c.city,
    priority: c.priority, qual: c.qual, followup: c.followup, email: c.email || c.dd_email,
    website: c.website, missing: c.missing, risk_present: c.risk_present,
    relay: c.relay ? { cid: c.relay.cid, state: c.relay.state } : null,
    suggest: c.suggest, suggest_total: c.suggest_total,
    manual_total: ov ? ov.total : null,
    ov: ov ? { grade: ov.grade, status: ov.status, total: ov.total, scores: ov.scores, updatedAt: ov.updatedAt } : null
  };
}

function effGrade(c) {
  const ov = overrides.items[c.id];
  return (ov && ov.grade) || c.priority;
}

function effScores(c) {
  const ov = overrides.items[c.id];
  if (ov && ov.scores) return ov.scores;
  return c.suggest || { purchase: 0, contact: 0, product: 0, risk: 0 };
}

function effTotal(c) {
  const ov = overrides.items[c.id];
  return ov ? ov.total : c.suggest_total;
}

function matches(c, f) {
  if (c.market !== f.market) return false;
  if (f.qual && c.qual !== f.qual) return false;
  if (f.grade === 'none') {
    if (effGrade(c) !== '') return false;
  } else if (f.grade) {
    if (effGrade(c) !== f.grade) return false;
  }
  for (const r of f.scores) {
    const v = r.k === 'total' ? effTotal(c) : (effScores(c)[r.k] || 0);
    if (v < r.lo || v > r.hi) return false;
  }
  if (f.risk && !c.risk_present) return false;
  if (f.missing && !c.missing.includes(f.missing)) return false;
  if (f.state) {
    const ov = overrides.items[c.id];
    if (f.state === 'scored' && !ov) return false;
    if (f.state === 'unscored' && ov) return false;
    if (f.state === 'dropped' && (!ov || ov.status !== 'dropped')) return false;
    if (f.state === 'graded' && (!ov || !ov.grade || ov.grade === c.priority)) return false;
  }
  if (f.q) {
    const q = f.q.toLowerCase();
    const hay = [c.company, c.country, c.city, c.email, c.dd_email, c.website, c.contact,
      c.dd_id, c.dd_person, c.dd_product, c.dd_conclusion, c.priority, c.qual, c.relay ? c.relay.cid : '']
      .join('\n').toLowerCase();
    if (hay.indexOf(q) < 0) return false;
  }
  return true;
}

function sortItems(list, sort, dir) {
  const SCORE_SORTS = ['suggest', 'total', 'manual', 'purchase', 'contact', 'product', 'risk'];
  const asc = dir === 'asc' ? 1 : -1;
  const scored = c => (overrides.items[c.id] ? 1 : 0);
  const dimVal = k => (k === 'total' ? effTotal : c => effScores(c)[k] || 0);
  const arr = list.slice();
  if (sort === 'manual') {
    arr.sort((a, b) => scored(b) - scored(a) || (effTotal(a) - effTotal(b)) * asc || a.row - b.row);
  } else if (SCORE_SORTS.indexOf(sort) >= 0) {
    const val = sort === 'suggest' ? c => c.suggest_total : dimVal(sort === 'manual' ? 'total' : sort);
    arr.sort((a, b) => (val(a) - val(b)) * asc || effTotal(b) - effTotal(a) || a.row - b.row);
  } else if (sort === 'grade') arr.sort((a, b) =>
    (GRADE_ORDER[effGrade(a)] ?? 9) - (GRADE_ORDER[effGrade(b)] ?? 9) || effTotal(b) - effTotal(a));
  else if (sort === 'country') arr.sort((a, b) => a.country.localeCompare(b.country) || effTotal(b) - effTotal(a));
  else if (sort === 'row') arr.sort((a, b) => a.row - b.row);
  else arr.sort((a, b) => effTotal(b) - effTotal(a) || a.row - b.row);
  return arr;
}

function facets(list) {
  const f = {
    qual: { Q: 0, C: 0, S: 0, '?': 0 },
    grade: { A: 0, B: 0, C: 0, '候选': 0, '剔除': 0, '': 0 },
    risk: 0, scored: 0, dropped: 0, graded: 0, missingEmail: 0
  };
  list.forEach(c => {
    if (c.qual in f.qual) f.qual[c.qual]++;
    const g = effGrade(c) || '';
    if (g in f.grade) f.grade[g]++;
    if (c.risk_present) f.risk++;
    if (c.missing.includes('缺邮箱')) f.missingEmail++;
    const ov = overrides.items[c.id];
    if (ov) f.scored++;
    if (ov && ov.status === 'dropped') f.dropped++;
    if (ov && ov.grade && ov.grade !== c.priority) f.graded++;
  });
  return f;
}

/* ---------- 路由 ---------- */
function parseFilter(qs) {
  const market = qs.market === 'eu' ? 'eu' : 'na';
  const f = {
    market, q: qs.q || '', qual: qs.qual || '', grade: qs.grade, risk: qs.risk === '1',
    missing: qs.missing || '', state: qs.state || '', scores: []
  };
  ['total', 'purchase', 'contact', 'product', 'risk'].forEach(k => {
    const lo = qs[k + '_min'], hi = qs[k + '_max'];
    if ((lo !== undefined && lo !== '') || (hi !== undefined && hi !== '')) {
      const a = lo === undefined || lo === '' ? 0 : Number(lo);
      const b = hi === undefined || hi === '' ? 1e6 : Number(hi);
      if (Number.isFinite(a) && Number.isFinite(b)) f.scores.push({ k, lo: a, hi: b });
    }
  });
  return f;
}

function apiCustomers(qs, res) {
  const f = parseFilter(qs);
  const page = Math.max(1, parseInt(qs.page, 10) || 1);
  const size = Math.min(200, Math.max(10, parseInt(qs.size, 10) || 50));
  let list = customers.filter(c => matches(c, f));
  const total = list.length;
  list = sortItems(list, qs.sort || 'total', qs.dir);
  const start = (page - 1) * size;
  sendJson(res, 200, {
    market: f.market, page, size, total,
    pages: Math.max(1, Math.ceil(total / size)),
    facets: facets(list),
    items: list.slice(start, start + size).map(light)
  });
}

/* 全量队列（不分页），供沉浸核查页锁定快照 */
function apiQueue(qs, res) {
  const f = parseFilter(qs);
  let list = customers.filter(c => matches(c, f));
  list = sortItems(list, qs.sort || 'total', qs.dir);
  sendJson(res, 200, {
    errors:meta.errors, market: f.market, total: list.length,
    items: list.map(c => {
      const ov = overrides.items[c.id] || null;
      return {
        id: c.id, dd_id:c.dd_id, row: c.row, company: c.company, country: c.country,
        priority: c.priority, grade: effGrade(c), qual: c.qual, total: effTotal(c),
        gaps:require('./hub').gaps(c),scored: !!ov, dropped: !!(ov && ov.status === 'dropped'),
        risk: c.risk_present, relay: c.relay ? c.relay.cid : ''
      };
    })
  });
}

/* 单客户改动历史（最近 20 条） */
function apiHistory(parts, res) {
  const id = parts[0] + ':' + parts[1];
  let lines = [];
  try {
    lines = fs.readFileSync(OV_LOG, 'utf8').split('\n').filter(l => l.trim());
  } catch (e) { /* 日志尚不存在 */ }
  const rows = [];
  lines.forEach(l => {
    try {
      const o = JSON.parse(l);
      if (o.id === id) rows.push(o);
    } catch (e) { /* 跳过坏行 */ }
  });
  rows.sort((a, b) => (a.ts < b.ts ? 1 : -1));
  sendJson(res, 200, { id, total: rows.length, items: rows.slice(0, 20) });
}

function apiCustomer(parts, res) {
  const id = parts[0] + ':' + parts[1];
  const c = byId.get(id);
  if (!c) return sendJson(res, 404, { error: 'not found', id });
  const ov = overrides.items[c.id] || null;
  sendJson(res, 200, Object.assign({}, c, { override: ov }));
}

function validate(body, c) {
  const out = {};
  const sc = body.scores || {};
  ['purchase', 'contact', 'product', 'risk'].forEach(k => {
    const v = Number(sc[k]);
    if (!Number.isFinite(v) || v < 0 || v > 25) throw new Error('维度分需为 0-25 的整数：' + k);
    out[k] = Math.round(v);
  });
  const total = total4(out);
  const grade = body.grade == null || body.grade === '' ? '' : String(body.grade);
  if (grade && GRADES.indexOf(grade) < 0) throw new Error('分级只能是 A/B/C/候选/剔除 或留空');
  const status = body.status === 'dropped' ? 'dropped' : 'normal';
  const note = String(body.note || '').slice(0, 1000);
  return {
    dd_id:c.dd_id, scores: out, total, grade, status, note,
    original: { grade: c.priority, qual: c.qual, suggest_total: c.suggest_total },
    updatedAt: new Date().toISOString()
  };
}

async function apiSave(req, res, parts) {
  const id = parts[0] + ':' + parts[1];
  const c = byId.get(id);
  if (!c) return sendJson(res, 404, { error: 'not found', id });
  let body;
  try { body = await readBody(req); } catch (e) { return sendJson(res, 400, { error: 'JSON 解析失败' }); }
  const conflict=guard(req,c);
  if(conflict)return sendJson(res,409,{error:conflict});
  let rec;
  try { rec = validate(body, c); } catch (e) { return sendJson(res, 400, { error: e.message }); }
  const before = overrides.items[id] || null;
  overrides.items[id] = rec;
  saveOverrides();
  appendLog({
    ts: rec.updatedAt, id, company: c.company, action: 'save',
    before, after: { total: rec.total, grade: rec.grade, status: rec.status, note: rec.note }
  });
  sendJson(res, 200, { ok: true, id, override: rec });
}

function apiDelete(req,res, parts) {
  const conflict=guard(req,byId.get(parts.join(':')));
  if(conflict)return sendJson(res,409,{error:conflict});
  const id = parts[0] + ':' + parts[1];
  const c = byId.get(id);
  if (!c) return sendJson(res, 404, { error: 'not found', id });
  const before = overrides.items[id] || null;
  if (!before) return sendJson(res, 200, { ok: true, id, override: null, note: '无人工改动' });
  delete overrides.items[id];
  saveOverrides();
  appendLog({ ts: new Date().toISOString(), id, company: c.company, action: 'clear', before, after: null });
  sendJson(res, 200, { ok: true, id, override: null });
}

function apiStats(res) {
  const out = { total: 0, byMarket: {}, dims: { purchase: 0, contact: 0, product: 0, risk: 0 } };
  Object.keys(overrides.items).forEach(id => {
    const c = byId.get(id);
    const ov = overrides.items[id];
    if (!c) return;
    out.total++;
    const m = (out.byMarket[c.market] = out.byMarket[c.market] || { scored: 0, dropped: 0, graded: 0 });
    m.scored++;
    if (ov.status === 'dropped') m.dropped++;
    if (ov.grade && ov.grade !== c.priority) m.graded++;
    Object.keys(out.dims).forEach(k => { out.dims[k] += ov.scores[k] || 0; });
  });
  out.updatedAt = overrides.updatedAt;
  sendJson(res, 200, out);
}

function csvEscape(v) {
  const s = v == null ? '' : String(v).replace(/^(?=\s*[=+@-])/,"'");
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function apiCsv(res) {
  const head = ['id', 'market', 'row', 'company', 'country', 'original_grade', 'original_qual',
    'suggest_total', 'manual_total', 'purchase', 'contact', 'product', 'risk',
    'grade_override', 'status', 'note', 'updated_at'];
  const lines = [head.join(',')];
  Object.keys(overrides.items).sort().forEach(id => {
    const c = byId.get(id);
    const ov = overrides.items[id];
    if (!c) return;
    lines.push([
      id, c.market, c.row, c.company, c.country, ov.original.grade, ov.original.qual,
      ov.original.suggest_total, ov.total, ov.scores.purchase, ov.scores.contact,
      ov.scores.product, ov.scores.risk, ov.grade, ov.status, ov.note, ov.updatedAt
    ].map(csvEscape).join(','));
  });
  send(res, 200, '\ufeff' + lines.join('\n'), 'text/csv; charset=utf-8');
}

const MIME = {
    '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
    '.ttf': 'font/ttf', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};

function serveStatic(pathname, res) {
  const rel = pathname === '/' ? 'home.html' : pathname.replace(/^\//, '');
  const file = path.join(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR)) return send(res, 403, 'forbidden', 'text/plain; charset=utf-8');
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'not found: ' + pathname, 'text/plain; charset=utf-8');
    send(res, 200, buf, MIME[path.extname(file)] || 'application/octet-stream');
  });
}

const aiInbox=require('./ai-inbox').inbox();
const server = http.createServer(async (req, res) => {
  if(req.headers.host!==HOST+':'+PORT)return sendJson(res,403,{error:'Use 127.0.0.1'});
  const reqUrl = new URL(req.url, 'http://' + (req.headers.host || HOST));
  const p = reqUrl.pathname;
  const query = Object.fromEntries(reqUrl.searchParams.entries());
  try {
    if (req.method!=='GET' && (req.headers['x-board']!=='local' || (req.headers.origin && req.headers.origin!=='http://'+req.headers.host))) return sendJson(res,403,{error:'请从本地工作台提交'});
    if(p==='/api/ai-task'){
      if(!['127.0.0.1:'+PORT,'localhost:'+PORT].includes(req.headers.host) ||
        req.headers['x-board']!=='local' || (req.headers.origin && req.headers.origin!=='http://'+req.headers.host))
        return sendJson(res,403,{error:'请在本机工作台操作'});
      res.setHeader('Vary','Origin');
      if(req.method==='GET')return sendJson(res,200,aiInbox.state());
      if(req.method!=='POST')return sendJson(res,405,{error:'不支持的操作'});
      try{
        req.setEncoding('utf8');
        const b=await readBody(req);
        if(b.action==='submit')aiInbox.submit(b);
        else aiInbox.update(b.id,b.version,b.action,null,true);
        return sendJson(res,200,aiInbox.state());
      }catch(err){return sendJson(res,409,{error:err.message})}
    }
    if(p==='/api/hub' && req.method==='GET') return sendJson(res,200,{...hub.summary(overrides),edited:overrides.updatedAt});
    if(p==='/api/confirm' && req.method==='POST') return confirmReview(req,res);
    if(p==='/api/meta'||p==='/api/queue'||p.startsWith('/api/customer/'))meta.errors=hub.state(overrides).errors;
    if (p === '/api/meta') return sendJson(res, 200, {...meta,edited:overrides.updatedAt});
    if (p === '/api/customers') return apiCustomers(query, res);
    if (p === '/api/queue') return apiQueue(query, res);
    if (p === '/api/overrides') return sendJson(res, 200, { items: overrides.items, updatedAt: overrides.updatedAt });
    if (p === '/api/stats') return apiStats(res);
    if (p === '/api/export/overrides.json') {
      return send(res, 200, JSON.stringify(overrides, null, 2), 'application/json; charset=utf-8');
    }
    if (p === '/api/export/overrides.csv') return apiCsv(res);
    const m = p.match(/^\/api\/customer\/([a-z]{2})\/(\d+)$/);
    if (m && req.method === 'GET') return apiCustomer([m[1], m[2]], res);
    const h = p.match(/^\/api\/history\/([a-z]{2})\/(\d+)$/);
    if (h && req.method === 'GET') return apiHistory([h[1], h[2]], res);
    const o = p.match(/^\/api\/override\/([a-z]{2})\/(\d+)$/);
    if (o && req.method === 'POST') return apiSave(req, res, [o[1], o[2]]);
    if (o && req.method === 'DELETE') return apiDelete(req,res, [o[1], o[2]]);
    if (p.indexOf('/api/') === 0) return sendJson(res, 404, { error: 'unknown api', path: p });
    if (req.method === 'GET') return serveStatic(p, res);
    send(res, 405, 'method not allowed', 'text/plain; charset=utf-8');
  } catch (e) {
    console.error(e);
    sendJson(res, 500, { error: String(e && e.message || e) });
  }
});

server.listen(PORT, HOST, () => {
  console.log('score board  http://' + HOST + ':' + PORT + '/');
  console.log('customers=%d  overrides=%d  file=%s', customers.length, Object.keys(overrides.items).length, OV_FILE);
});
