'use strict';

// ─────────── 全局状态 ───────────
const S = {
  purchases: [], inventory: [], sales: [], trips: [], tripStats: null, stats: {}, config: {},
  view: 'dashboard', filter: 'all', search: '', tripFilter: '', sizeFilter: '', genderFilter: '',
  drawerType: null, editingId: null,   // 'purchase' | 'sale' | 'inventory' | 'trip'
  modalAction: null,
  formLines: [], formSaleLines: [], formExpenses: [],
  rateManual: false, rateSeq: 0, rateTimer: null,
  refundRateManual: false, refundRateSeq: 0, refundRateTimer: null,
  groupMode: true, expanded: new Set()
};

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const fmt = n => '¥' + (Number(n) || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt0 = n => '¥' + (Number(n) || 0).toLocaleString('zh-CN', { maximumFractionDigits: 0 });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => new Date().toISOString().slice(0, 10);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const STATUS = { available: { label: '在库', cls: 'stock' }, sold: { label: '已售', cls: 'sold' } };

// 常见采购国家/地区(含默认币种,可在表单中手动改币种)
const COUNTRIES = [
  ['日本','Japan','JP','JPY'],['韩国','South Korea','KR','KRW'],['美国','United States','US','USD'],
  ['加拿大','Canada','CA','CAD'],['英国','United Kingdom','GB','GBP'],['法国','France','FR','EUR'],
  ['德国','Germany','DE','EUR'],['意大利','Italy','IT','EUR'],['西班牙','Spain','ES','EUR'],
  ['荷兰','Netherlands','NL','EUR'],['瑞士','Switzerland','CH','CHF'],['奥地利','Austria','AT','EUR'],
  ['比利时','Belgium','BE','EUR'],['葡萄牙','Portugal','PT','EUR'],['爱尔兰','Ireland','IE','EUR'],
  ['芬兰','Finland','FI','EUR'],['希腊','Greece','GR','EUR'],['卢森堡','Luxembourg','LU','EUR'],
  ['澳大利亚','Australia','AU','AUD'],['新西兰','New Zealand','NZ','NZD'],['新加坡','Singapore','SG','SGD'],
  ['泰国','Thailand','TH','THB'],['马来西亚','Malaysia','MY','MYR'],['越南','Vietnam','VN','VND'],
  ['中国香港','Hong Kong, China','HK','HKD'],['中国澳门','Macao, China','MO','MOP'],['中国台湾','Taiwan, China','TW','TWD'],
  ['丹麦','Denmark','DK','DKK'],['瑞典','Sweden','SE','SEK'],['挪威','Norway','NO','NOK'],
  ['中国大陆','China','CN','CNY']
].map(([n,e,c,currency])=>({n,e,c,currency}));

const CUR_SYM = { CNY:'¥', JPY:'¥', USD:'$', EUR:'€', GBP:'£', HKD:'HK$', AUD:'A$', SGD:'S$',
  KRW:'₩', CHF:'CHF', CAD:'C$', THB:'฿', NZD:'NZ$', DKK:'DKK', SEK:'SEK', NOK:'NOK',
  MYR:'RM', VND:'₫', TWD:'NT$', MOP:'MOP$' };
// 外币金额统一带币种代码,避免 ¥ 同时代表人民币/日元造成歧义
function curFmt(n, code, dec = 0) {
  const c = String(code || 'CNY').toUpperCase();
  const v = (Number(n) || 0).toLocaleString('zh-CN', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  return c === 'CNY' ? '¥' + v : (CUR_SYM[c] || c + ' ') + v + ' ' + c;
}
const thumbSVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>';

function currencyRate(code) { const c = (S.config.currencies || []).find(x => x.code === code); return c ? c.rate : ''; }
function thumb(it, cls) { return it.image ? `<img class="${cls}" src="${esc(it.image)}" alt="">` : `<div class="${cls}">${thumbSVG}</div>`; }
function plateHTML(p) { return p >= 0 ? `<span class="profit-pos">${p >= 0 ? '+' : ''}${fmt(p)}</span>` : `<span class="profit-neg">${fmt(p)}</span>`; }

let toastTimer;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600); }

async function api(url, opts) {
  try {
    const res = await fetch(url, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts));
    const data = await res.json();
    if (!data.ok && data.error) throw new Error(data.error);
    return data;
  } catch (e) { toast('连接失败:' + e.message); throw e; }
}
async function loadData() {
  const [d, c] = await Promise.all([api('/api/state'), api('/api/config')]);
  S.purchases = d.purchases; S.inventory = d.inventory; S.sales = d.sales;
  S.trips = d.trips || []; S.tripStats = d.tripStats; S.stats = d.stats; S.config = c.config;
  $('#navBadge').textContent = S.stats.availableQty;
  render();
}

// ─────────── 导航 ───────────
const VIEWS = {
  dashboard: { title: '经营概览', sub: '你的跨境生意,一目了然', btn: '新增采购' },
  trips: { title: '出差管理', sub: '机票住宿交通计入成本,按行程核算真实收益', btn: '新增出差' },
  purchases: { title: '采购记录', sub: '一单多品类,统一结账与退税', btn: '新增采购' },
  inventory: { title: '库存', sub: '逐件追踪每一件商品的成本与状态', btn: '新增采购' },
  sales: { title: '销售订单', sub: '一单多件,每件独立定价', btn: '开销售单' },
  reports: { title: '利润报表', sub: '看清每一笔差价收益', btn: '新增采购' },
  settings: { title: '设置与备份', sub: '汇率、分类与数据管理', btn: '新增采购' }
};
function switchView(v) {
  S.view = v;
  $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  $('#viewTitle').textContent = VIEWS[v].title;
  $('#viewSub').textContent = VIEWS[v].sub;
  $('#addBtnLabel').textContent = VIEWS[v].btn;
  closeSidebar(); render();
}
function closeSidebar() { $('#sidebar').classList.remove('open'); $('#overlay').classList.remove('show'); }
function render() {
  const c = $('#content');
  const map = { dashboard: viewDashboard, trips: viewTrips, purchases: viewPurchases, inventory: viewInventory, sales: viewSales, reports: viewReports, settings: viewSettings };
  c.innerHTML = map[S.view]();
  bindViewEvents();
}
function emptyHTML(title, sub) {
  return `<div class="empty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg><h3>${title}</h3><p>${sub}</p></div>`;
}

// ─────────── 视图:概览 ───────────
function viewDashboard() {
  const s = S.stats;
  const recentP = S.purchases.slice(0, 4).map(p => `<div class="recent-item">${thumb({ image: p.items[0]?.image }, 'ri-thumb')}<div class="ri-main"><div class="ri-name">${esc(p.items[0]?.name || '采购单')}${p.items.length > 1 ? ` 等 ${p.items.length} 件` : ''}</div><div class="ri-meta">${esc(p.store || '未填渠道')} · ${esc(p.date || '')}</div></div><div class="ri-right"><div class="ri-profit">${fmt(p.items.reduce((a, l) => a + Number(l.unitPrice || 0) * Number(l.quantity || 0), 0) * ((Number(p.discount) || 100) / 100) * (Number(p.exchangeRate) || 0))}</div><div class="ri-meta">采购额</div></div></div>`).join('');
  return `
  <div class="grid-stats">
    <div class="stat"><div class="stat-top"><span>累计投入成本</span><div class="stat-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg></div></div><div class="stat-val">${fmt(s.totalInvest)}</div><div class="stat-foot"><b>${s.totalQty} 件</b>货 · <b>${s.purchaseCount} 单</b>采购</div></div>
    <div class="stat amber"><div class="stat-top"><span>在库货值</span><div class="stat-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg></div></div><div class="stat-val">${fmt(s.inventoryValue)}</div><div class="stat-foot"><b>${s.availableQty} 件</b>待售</div></div>
    <div class="stat blue"><div class="stat-top"><span>累计销售额</span><div class="stat-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 3v18h18"/><path d="M18 17V9M13 17V5M8 17v-3"/></svg></div></div><div class="stat-val">${fmt(s.totalSales)}</div><div class="stat-foot"><b>${s.soldQty} 件</b>已售 · <b>${s.saleCount} 单</b></div></div>
    <div class="stat green val-profit"><div class="stat-top"><span>累计净利润</span><div class="stat-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2l2.4 7.4H22l-6.2 4.5 2.4 7.4L12 16.8 5.8 21.3l2.4-7.4L2 9.4h7.6z"/></svg></div></div><div class="stat-val">${fmt(s.totalProfit)}</div><div class="stat-foot">利润率 <b>${s.avgProfitRate}%</b></div></div>
  </div>
  <div class="panel"><div class="panel-head"><div><h2>生意流转</h2><div class="sub">采购 → 库存 → 销售全链路</div></div></div><div class="panel-body"><div class="overview-flow">
    <div class="flow-step"><div class="flow-num">${s.totalQty}</div><div class="flow-label">采购总件数</div><div class="flow-val">${fmt(s.totalInvest)}</div></div>
    <div class="flow-step"><div class="flow-num">${s.availableQty}</div><div class="flow-label">在库待售</div><div class="flow-val">${fmt(s.inventoryValue)}</div></div>
    <div class="flow-step"><div class="flow-num">${s.soldQty}</div><div class="flow-label">已售件数</div><div class="flow-val">${fmt(s.totalSales)}</div></div>
  </div></div></div>
  <div class="two-col">
    <div class="panel" style="margin-bottom:0"><div class="panel-head"><div><h2>最近采购</h2><div class="sub">最新 4 单</div></div><button class="btn btn-ghost btn-sm" data-go="purchases">查看全部</button></div><div class="recent-list">${recentP || emptyHTML('还没有采购记录', '点击「新增采购」录入第一单')}</div></div>
    <div class="panel" style="margin-bottom:0"><div class="panel-head"><div><h2>快速操作</h2><div class="sub">常用功能入口</div></div></div><div class="panel-body" style="display:flex;flex-direction:column;gap:10px">
      <button class="btn btn-primary" style="justify-content:flex-start;padding:13px 16px" data-action="new-purchase">录入一单采购(多品类)</button>
      <button class="btn btn-ghost" style="justify-content:flex-start;padding:13px 16px" data-go="inventory">查看在库商品</button>
      <button class="btn btn-ghost" style="justify-content:flex-start;padding:13px 16px" data-action="new-sale">开一张销售单(多件)</button>
      <button class="btn btn-ghost" style="justify-content:flex-start;padding:13px 16px" data-go="reports">查看利润明细</button>
    </div></div>
  </div>`;
}

// ─────────── 视图:出差管理 ───────────
function viewTrips() {
  const ts = S.tripStats || { trips: [], unassigned: { purchaseCount: 0 } };
  const list = ts.trips;
  const totExpense = list.reduce((a, t) => a + t.expenseTotal, 0);
  const totProfit = list.reduce((a, t) => a + t.profit, 0);
  const totPurchases = list.reduce((a, t) => a + t.purchaseCount, 0);
  const totQty = list.reduce((a, t) => a + t.totalQty, 0);
  // 横向对比柱状图
  const maxP = Math.max(1, ...list.map(t => Math.abs(t.profit)));
  const bars = list.map(t => {
    const w = Math.max(3, Math.abs(t.profit) / maxP * 100);
    return `<div class="bar-row"><div class="bar-label" title="${esc(t.name)}">${esc(t.name.slice(0, 8))}</div><div class="bar-track"><div class="bar-fill ${t.profit < 0 ? 'alt' : ''}" style="width:${w}%"></div></div><div class="bar-val ${t.profit >= 0 ? 'profit-pos' : 'profit-neg'}">${t.profit >= 0 ? '+' : ''}${fmt(t.profit)}</div></div>`;
  }).join('');
  const cards = list.map(t => {
    const catTags = Object.entries(t.expenseByCat).map(([k, v]) => `<span class="tag">${esc(k)} ${fmt0(v)}</span>`).join('');
    const dateRange = t.startDate && t.endDate ? `${esc(t.startDate)} ~ ${esc(t.endDate)}` : esc(t.startDate || t.endDate || '未填日期');
    return `<div class="panel trip-card">
      <div class="trip-head"><div><div class="pcard-title">${esc(t.name)} ${t.destination ? `<span class="trip-dest">· ${esc(t.destination)}</span>` : ''}</div><div class="pcard-meta">${dateRange} · ${t.days} 天 · 日均 ${fmt0(t.perDay)}</div></div>
        <div class="trip-profit"><div class="pcard-cost-label">差旅后利润</div><div class="trip-profit-val ${t.profit >= 0 ? '' : 'neg'}">${t.profit >= 0 ? '+' : ''}${fmt(t.profit)}</div></div></div>
      <div class="trip-metrics">
        <div class="tm"><div class="tm-k">差旅总费用</div><div class="tm-v">${fmt(t.expenseTotal)}</div></div>
        <div class="tm"><div class="tm-k">每件分摊</div><div class="tm-v">${fmt(t.perUnitTrip)}</div></div>
        <div class="tm"><div class="tm-k">关联采购</div><div class="tm-v">${t.purchaseCount} 单 · ${t.totalQty} 件</div></div>
        <div class="tm"><div class="tm-k">已售 / 销售额</div><div class="tm-v">${t.soldQty} 件 · ${fmt0(t.sales)}</div></div>
        <div class="tm"><div class="tm-k">利润率</div><div class="tm-v ${t.profitRate >= 0 ? 'profit-pos' : 'profit-neg'}">${t.profitRate}%</div></div>
        <div class="tm"><div class="tm-k">在库货值</div><div class="tm-v">${fmt0(t.invValue)}</div></div>
      </div>
      <div class="pcard-foot"><div class="pcard-tags">${catTags || '<span class="tag">未填费用</span>'}</div><div class="row-actions">
        <button class="btn btn-ghost btn-sm" data-view-purchases-of-trip="${t.id}">查看采购</button>
        <button class="btn btn-ghost btn-sm" data-edit-trip="${t.id}">编辑</button>
        <button class="btn btn-ghost btn-sm" data-del-trip="${t.id}" style="color:var(--red)">删除</button>
      </div></div>
    </div>`;
  }).join('');

  const compareTable = list.length ? `<div class="table-wrap"><table><thead><tr><th>出差</th><th class="num">天数</th><th class="num">差旅费</th><th class="num">件数</th><th class="num">每件分摊</th><th class="num">销售额</th><th class="num">利润</th><th class="num">利润率</th></tr></thead><tbody>${list.map(t => `<tr><td><b>${esc(t.name)}</b></td><td class="num">${t.days}</td><td class="num">${fmt(t.expenseTotal)}</td><td class="num">${t.totalQty}</td><td class="num">${fmt(t.perUnitTrip)}</td><td class="num">${fmt(t.sales)}</td><td class="num">${plateHTML(t.profit)}</td><td class="num ${t.profitRate >= 0 ? 'profit-pos' : 'profit-neg'}">${t.profitRate}%</td></tr>`).join('')}</tbody></table></div>` : '';

  return `<div class="grid-stats">
    <div class="stat"><div class="stat-top"><span>出差次数</span></div><div class="stat-val">${list.length}</div><div class="stat-foot"><b>${totQty} 件</b>货归入行程</div></div>
    <div class="stat amber"><div class="stat-top"><span>差旅总费用</span></div><div class="stat-val">${fmt(totExpense)}</div><div class="stat-foot">含机票 · 住宿 · 交通</div></div>
    <div class="stat blue"><div class="stat-top"><span>关联采购</span></div><div class="stat-val">${totPurchases}</div><div class="stat-foot">张采购单归入行程</div></div>
    <div class="stat green val-profit"><div class="stat-top"><span>差旅后累计利润</span></div><div class="stat-val">${fmt(totProfit)}</div><div class="stat-foot">已扣除差旅分摊</div></div>
  </div>
  ${ts.unassigned && ts.unassigned.purchaseCount ? `<div class="notice-bar">还有 <b>${ts.unassigned.purchaseCount}</b> 张采购单未关联出差,其成本不含差旅分摊。编辑采购单即可归入某次出差。</div>` : ''}
  <div class="panel"><div class="panel-head"><div><h2>各出差利润对比</h2><div class="sub">横向比较每次行程的真实收益</div></div></div><div class="panel-body">${bars ? `<div class="bar-chart">${bars}</div>` : emptyHTML('还没有出差记录', '点击右上角「新增出差」录入第一次行程')}</div></div>
  ${compareTable ? `<div class="panel"><div class="panel-head"><div><h2>出差明细对比</h2><div class="sub">差旅费、分摊与收益一目了然</div></div></div>${compareTable}</div>` : ''}
  ${cards ? `<div class="section-label">出差记录 (${list.length})</div><div class="purchase-grid">${cards}</div>` : ''}`;
}

// ─────────── 视图:采购记录 ───────────
function viewPurchases() {
  const list = S.purchases.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const tripOpts = (S.trips||[]).map(t=>`<option value="${esc(t.id)}" ${S.tripFilter===t.id?'selected':''}>${esc(t.name)}</option>`).join('');
  const filtered = list.filter(p => (!S.tripFilter || p.tripId === S.tripFilter) && (!S.search || ((p.store||'')+(p.country||'')+(p.items||[]).map(l=>l.name).join('')).toLowerCase().includes(S.search.toLowerCase())));
  return `<div class="toolbar"><div class="search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4-4"/></svg><input id="searchInput" placeholder="搜索商品、渠道、国家..." value="${esc(S.search)}"></div>
    ${tripOpts?`<select id="tripFilter" class="trip-filter"><option value="">全部出差</option>${tripOpts}</select>`:''}</div>
  ${filtered.length ? `<div class="purchase-grid">${filtered.map(p => purchaseCard(p)).join('')}</div>` : emptyHTML(S.tripFilter?'该出差暂无采购单':'还没有采购记录', S.tripFilter?'可切换「全部出差」查看其他采购':'点击「新增采购」录入,可一次录入多个品类的多件商品')}`;
}
function purchaseCard(p) {
  const qty = p.items.reduce((s, l) => s + Number(l.quantity || 0), 0);
  const rCur = p.refundCurrency || p.currency;
  const soldCnt = S.inventory.filter(v => v.purchaseId === p.id && v.status === 'sold').length;
  const trip = (S.trips||[]).find(t => t.id === p.tripId);
  return `<div class="panel pcard">
    <div class="pcard-head"><div><div class="pcard-title">${esc(p.store || '未填渠道')} <span class="pcard-date">${esc(p.date || '')}</span></div><div class="pcard-meta">${trip ? `<span class="tag tag-trip">${esc(trip.name)}</span> · ` : ''}${esc(p.country || '未填国家')} · ${p.items.length} 个品类 · ${qty} 件 · ${esc(p.currency)} 汇率 ${p.exchangeRate}${rCur && rCur!==p.currency ? ` · 退税 ${esc(rCur)} 汇率 ${p.refundRate}` : ''}</div></div><div class="pcard-cost"><div class="pcard-cost-label">整单成本</div><div class="pcard-cost-val">${fmt(p.items.reduce((s, l) => { const v = S.inventory.find(x => x.purchaseId === p.id && x.lineId === l.id); return s + (v ? v.unitCost * Number(l.quantity || 0) : 0); }, 0))}</div></div></div>
    <div class="pcard-lines">${p.items.map(l => {
      const v = S.inventory.find(x => x.purchaseId === p.id && x.lineId === l.id);
      const share = v?.tripShare || 0;
      return `<div class="p-line">${thumb(l, 'p-line-thumb')}<div class="p-line-main"><div class="p-line-name">${esc(l.name)}</div><div class="p-line-sub">${esc(l.brand||'')} ${l.category?' · '+esc(l.category):''} · 单价 ${curFmt(l.unitPrice,p.currency,2)} × ${l.quantity}</div></div><div class="p-line-right"><div class="p-line-cost" ${share?'title="含差旅分摊 '+fmt(share)+'"':''}>${v ? fmt(v.unitCost)+'/件' : '—'}</div><div class="p-line-sub">${share?'含差旅 '+fmt0(share):'单件成本'}</div></div></div>`;
    }).join('')}</div>
    <div class="pcard-foot"><div class="pcard-tags"><span class="tag">折扣 ${p.discount || 100}%</span><span class="tag">退税 ${curFmt(p.taxRefund,rCur,2)}</span><span class="tag">运费 ${fmt0(p.shippingFee)}</span>${soldCnt ? `<span class="tag tag-sold">已售 ${soldCnt} 件</span>` : ''}</div><div class="row-actions">
      <button class="btn btn-ghost btn-sm" data-edit-purchase="${p.id}">编辑</button>
      <button class="btn btn-ghost btn-sm" data-del-purchase="${p.id}" style="color:var(--red)">删除</button>
    </div></div>
  </div>`;
}

// ─────────── 视图:库存 ───────────
function invGroupKey(v){ return v.purchaseId && v.lineId ? v.purchaseId+'|'+v.lineId : [v.name,v.brand,v.store,v.purchasedAt].join('|'); }
function groupInventory(list){
  const map=new Map();
  list.forEach(v=>{const k=invGroupKey(v);if(!map.has(k))map.set(k,[]);map.get(k).push(v);});
  return Array.from(map,([key,units])=>({key,units}));
}
function viewInventory() {
  const q = S.search.toLowerCase();
  let list = S.inventory.filter(v => {
    if (S.filter !== 'all' && v.status !== S.filter) return false;
    if (S.sizeFilter && (v.size||'') !== S.sizeFilter) return false;
    if (S.genderFilter && (v.gender||'') !== S.genderFilter) return false;
    if (q && !((v.name||'')+(v.brand||'')+(v.category||'')+(v.store||'')+(v.color||'')+(v.size||'')+(v.itemNo||'')).toLowerCase().includes(q)) return false;
    return true;
  });
  const counts = { all: S.inventory.length, available: S.stats.availableQty, sold: S.stats.soldQty };
  const tabs = [['all','全部'],['available','在库'],['sold','已售']].map(([k,v]) => `<button class="tab ${S.filter===k?'active':''}" data-filter="${k}">${v} ${counts[k]}</button>`).join('');
  const modeTabs = `<div class="tabs"><button class="tab ${S.groupMode?'active':''}" data-groupmode="merge">合并显示</button><button class="tab ${!S.groupMode?'active':''}" data-groupmode="unit">逐件显示</button></div>`;
  // 规格筛选(仅当存在带规格的库存件时显示)
  const sizes = [...new Set(S.inventory.map(v=>v.size).filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
  const genders = [...new Set(S.inventory.map(v=>v.gender).filter(Boolean))].sort();
  const specFilters = (sizes.length||genders.length) ? `<div class="spec-filters">
    <select id="genderFilter" title="按性别筛选"><option value="">全部性别</option>${genders.map(g=>`<option value="${esc(g)}" ${S.genderFilter===g?'selected':''}>${esc(g)}</option>`).join('')}</select>
    <select id="sizeFilter" title="按尺码筛选"><option value="">全部尺码</option>${sizes.map(s=>`<option value="${esc(s)}" ${S.sizeFilter===s?'selected':''}>${esc(s)}</option>`).join('')}</select>
    ${(S.sizeFilter||S.genderFilter)?'<button class="btn btn-ghost btn-sm" id="clearSpecFilter">清除规格筛选</button>':''}
  </div>` : '';
  const groups = groupInventory(list);
  const rowsHTML = S.groupMode ? groups.map(g=>invGroupRows(g)).join('') : list.map(v=>invRow(v)).join('');
  const cardsHTML = S.groupMode ? groups.map(g=>invGroupCard(g)).join('') : list.map(v=>invCard(v)).join('');
  return `<div class="toolbar"><div class="search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4-4"/></svg><input id="searchInput" placeholder="搜索商品、品牌、颜色、尺码..." value="${esc(S.search)}"></div><div class="tabs">${tabs}</div>${modeTabs}${specFilters}</div>
  <div class="panel">
    <div class="table-wrap"><table><thead><tr><th>商品</th><th>状态</th><th class="num">${S.groupMode?'平均单件成本':'单件成本'}</th><th>来源渠道</th><th>购买日期</th><th style="text-align:right">操作</th></tr></thead><tbody>
    ${list.length ? rowsHTML : `<tr><td colspan="6">${emptyHTML('没有匹配的库存','换个筛选条件试试')}</td></tr>`}
    </tbody></table></div>
    <div class="card-list">${list.length ? cardsHTML : emptyHTML('没有匹配的库存','换个筛选条件试试')}</div>
  </div>`;
}
function invGroupStats(g){
  const costs=g.units.map(v=>num(v.unitCost));
  return { avail:g.units.filter(v=>v.status==='available'), sold:g.units.filter(v=>v.status==='sold'),
    avg:costs.reduce((a,b)=>a+b,0)/(costs.length||1), mixed:Math.max(...costs)-Math.min(...costs)>0.01 };
}
function invGroupRows(g){
  const first=g.units[0], st=invGroupStats(g), open=S.expanded.has(g.key);
  const chevron=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="transform:rotate(${open?90:0}deg);transition:transform .2s"><path d="M9 18l6-6-6-6"/></svg>`;
  const arrow=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14M12 5l7 7-7 7"/></svg>`;
  return `<tr class="group-row"><td><div class="cell-item">${thumb(first,'cell-thumb')}<div><div class="cell-name">${esc(first.name)}${g.units.length>1?` <span class="group-count">共 ${g.units.length} 件</span>`:''}</div><div class="cell-sub">${esc(first.brand||'—')}${first.category?' · '+esc(first.category):''} · 第1-${g.units.length}件${st.mixed?' · 成本不一':''}</div>${groupSpecTags(g)}</div></div></td>
    <td>${st.avail.length?`<span class="badge stock">在库 ${st.avail.length}</span> `:''}${st.sold.length?`<span class="badge sold">已售 ${st.sold.length}</span>`:''}</td>
    <td class="num">${fmt(st.avg)}</td><td style="color:var(--muted);font-size:12px">${esc(first.store||'—')}</td><td style="color:var(--muted);font-size:12px">${esc(first.purchasedAt||'—')}</td>
    <td><div class="row-actions"><button class="mini-btn" data-toggle-group="${esc(g.key)}" title="${open?'收起':'展开逐件'}">${chevron}</button>${st.avail.length?`<button class="mini-btn" data-sale-one="${st.avail[0].id}" title="卖一件">${arrow}</button>`:''}</div></td></tr>
    ${open?`<tr class="sub-row"><td colspan="6"><div class="sub-units"><table class="sub-table"><tbody>${g.units.map(v=>invRow(v)).join('')}</tbody></table></div></td></tr>`:''}`;
}
function invGroupCard(g){
  const first=g.units[0], st=invGroupStats(g), open=S.expanded.has(g.key);
  return `<div class="gcard group-card"><div class="gcard-top">${thumb(first,'gcard-thumb')}<div style="flex:1;min-width:0"><div class="gcard-name">${esc(first.name)}${g.units.length>1?` <span class="group-count">共 ${g.units.length} 件</span>`:''}</div><div class="gcard-sub">${esc(first.brand||'')} · 第1-${g.units.length}件 · ${esc(first.store||'')}</div>${groupSpecTags(g)}<div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap">${st.avail.length?`<span class="badge stock">在库 ${st.avail.length}</span>`:''}${st.sold.length?`<span class="badge sold">已售 ${st.sold.length}</span>`:''}</div></div></div>
    <div class="gcard-grid"><div><div class="gcell-label">${st.mixed?'平均单件成本':'单件成本'}</div><div class="gcell-val">${fmt(st.avg)}</div></div><div><div class="gcell-label">在库</div><div class="gcell-val">${st.avail.length} 件</div></div><div><div class="gcell-label">已售</div><div class="gcell-val">${st.sold.length} 件</div></div></div>
    <div class="gcard-foot"><button class="btn btn-ghost btn-sm" data-toggle-group="${esc(g.key)}">${open?'收起逐件':'展开逐件'}</button>${st.avail.length?`<button class="btn btn-primary btn-sm" data-sale-one="${st.avail[0].id}">卖一件</button>`:''}</div>
    ${open?`<div class="sub-cards">${g.units.map(v=>invCard(v)).join('')}</div>`:''}</div>`;
}
/** 库存件的货号/性别/颜色/尺码规格标签 */
function specTags(v) {
  const parts = [];
  if (v.itemNo) parts.push(`<span class="spec-tag n" title="货号">货号 ${esc(v.itemNo)}</span>`);
  if (v.gender) parts.push(`<span class="spec-tag">${esc(v.gender)}</span>`);
  if (v.color) parts.push(`<span class="spec-tag c">${esc(v.color)}</span>`);
  if (v.size) parts.push(`<span class="spec-tag s">${esc(v.size)}</span>`);
  return parts.length ? `<div class="spec-tags">${parts.join('')}</div>` : '';
}
/** 合并组的规格汇总(去重) */
function groupSpecTags(g) {
  const uq = k => [...new Set(g.units.map(v=>v[k]).filter(Boolean))];
  const sizes = uq('size'), colors = uq('color'), genders = uq('gender'), itemNos = uq('itemNo');
  const parts = [];
  if (itemNos.length) parts.push(`<span class="spec-tag n" title="货号">货号 ${itemNos.length>2?itemNos.length+'个':itemNos.map(esc).join('/')}</span>`);
  if (genders.length) parts.push(`<span class="spec-tag">${genders.map(esc).join('/')}</span>`);
  if (colors.length) parts.push(`<span class="spec-tag c">${colors.length>2?colors.length+'色':colors.map(esc).join('/')}</span>`);
  if (sizes.length) parts.push(`<span class="spec-tag s">${sizes.length>3?sizes.length+'码':sizes.map(esc).join('/')}</span>`);
  return parts.length ? `<div class="spec-tags">${parts.join('')}</div>` : '';
}
function invRow(v) {
  const st = STATUS[v.status];
  const sale = S.sales.find(s => s.id === v.soldIn);
  const si = sale ? sale.items.find(x => x.inventoryId === v.id) : null;
  return `<tr><td><div class="cell-item">${thumb(v,'cell-thumb')}<div><div class="cell-name">${esc(v.name)}</div><div class="cell-sub">${esc(v.brand||'—')}${v.category?' · '+esc(v.category):''} · 第${v.unitIndex}件</div>${specTags(v)}</div></div></td>
  <td><span class="badge ${st.cls}">${st.label}</span></td><td class="num">${fmt(v.unitCost)}</td>
  <td style="color:var(--muted);font-size:12px">${esc(v.store||'—')}</td><td style="color:var(--muted);font-size:12px">${esc(v.purchasedAt||'—')}</td>
  <td><div class="row-actions">
    ${v.status === 'available'
      ? `<button class="mini-btn" data-sale-one="${v.id}" title="加入销售单"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14M12 5l7 7-7 7"/></svg></button>`
      : `<span style="font-size:11px;color:var(--muted)">${si?'售 '+fmt(si.salePrice):''}</span>`}
    <button class="mini-btn" data-edit-inv="${v.id}" title="编辑成本"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4z"/></svg></button>
    ${v.status === 'available' ? `<button class="mini-btn danger" data-del-inv="${v.id}" title="删除"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg></button>` : ''}
  </div></td></tr>`;
}
function invCard(v) {
  const st = STATUS[v.status];
  const sale = S.sales.find(s => s.id === v.soldIn);
  const si = sale ? sale.items.find(x => x.inventoryId === v.id) : null;
  return `<div class="gcard"><div class="gcard-top">${thumb(v,'gcard-thumb')}<div style="flex:1;min-width:0"><div class="gcard-name">${esc(v.name)}</div><div class="gcard-sub">${esc(v.brand||'')} · 第${v.unitIndex}件 · ${esc(v.store||'')}</div>${specTags(v)}<div style="margin-top:6px"><span class="badge ${st.cls}">${st.label}</span></div></div></div>
  <div class="gcard-grid"><div><div class="gcell-label">单件成本</div><div class="gcell-val">${fmt(v.unitCost)}</div></div><div><div class="gcell-label">售价</div><div class="gcell-val">${si?fmt(si.salePrice):'—'}</div></div><div><div class="gcell-label">利润</div><div class="gcell-val">${si?plateHTML(si.salePrice-(si.feeShare||0)-v.unitCost):'—'}</div></div></div>
  <div class="gcard-foot">${v.status==='available'?`<button class="btn btn-primary btn-sm" data-sale-one="${v.id}">加入销售单</button>`:''}<button class="btn btn-ghost btn-sm" data-edit-inv="${v.id}">编辑成本</button>${v.status==='available'?`<button class="btn btn-ghost btn-sm" data-del-inv="${v.id}" style="color:var(--red)">删除</button>`:''}</div></div>`;
}

// ─────────── 视图:销售订单 ───────────
function viewSales() {
  const list = S.sales.slice().sort((a,b)=>(b.date||'').localeCompare(a.date||''));
  return `<div class="panel-head" style="background:transparent;border:none;padding:0 0 14px"><div><h2 style="font-size:15px">销售订单</h2><div class="sub">一张订单可卖多件不同商品,各自定价</div></div><button class="btn btn-primary btn-sm" data-action="new-sale">开销售单</button></div>
  ${list.length ? list.map(s => {
    const calc = calcSaleLocal(s);
    return `<div class="panel sale-card"><div class="pcard-head"><div><div class="pcard-title">${esc(s.orderNo || '未填单号')} <span class="pcard-date">${esc(s.date||'')}</span></div><div class="pcard-meta">${esc(s.platform||'未填平台')} · ${s.items.length} 件${s.buyer?' · '+esc(s.buyer):''}</div></div><div class="pcard-cost"><div class="pcard-cost-label">本单利润</div><div class="pcard-cost-val ${calc.profit>=0?'profit-pos':'profit-neg'}">${plateHTML(calc.profit)}</div></div></div>
    <div class="pcard-lines">${calc.rows.map(r => `<div class="p-line"><div class="p-line-thumb">${thumbSVG}</div><div class="p-line-main"><div class="p-line-name">${esc(r.name)}</div><div class="p-line-sub">成本 ${fmt(r.unitCost)} · 分摊费 ${fmt(r.feeShare)}</div></div><div class="p-line-right"><div class="p-line-cost">${fmt(r.salePrice)}</div><div class="p-line-sub">售价 · <span class="${r.rowProfit>=0?'profit-pos':'profit-neg'}">${r.rowProfit>=0?'+':''}${fmt(r.rowProfit)}</span></div></div></div>`).join('')}</div>
    <div class="pcard-foot"><div class="pcard-tags"><span class="tag">销售额 ${fmt(calc.totalSale)}</span><span class="tag">成本 ${fmt(calc.totalCost)}</span><span class="tag">费用 ${fmt(calc.fee)}</span></div><div class="row-actions"><button class="btn btn-ghost btn-sm" data-edit-sale="${s.id}">编辑</button><button class="btn btn-ghost btn-sm" data-del-sale="${s.id}" style="color:var(--red)">删除</button></div></div></div>`;
  }).join('') : emptyHTML('还没有销售订单','点击「开销售单」把在库商品卖出去')}`;
}
function calcSaleLocal(s) {
  const rows = (s.items||[]).map(si => {
    const v = S.inventory.find(x=>x.id===si.inventoryId);
    const cost = v ? v.unitCost : Number(si.unitCost||0);
    return { inventoryId: si.inventoryId, name: si.name||(v?v.name:''),
      category: v?.category||si.category||'其他', store: v?.store||si.store||'其他',
      salePrice: Number(si.salePrice||0), unitCost: cost };
  });
  const totalSale = rows.reduce((a,b)=>a+b.salePrice,0);
  const totalCost = rows.reduce((a,b)=>a+b.unitCost,0);
  const fee = Number(s.shippingFee||0);
  rows.forEach(r => { r.feeShare = totalSale>0 ? Math.round(fee*(r.salePrice/totalSale)*100)/100 : 0; r.rowProfit = Math.round((r.salePrice-r.feeShare-r.unitCost)*100)/100; });
  return { rows, totalSale, totalCost, fee, profit: Math.round((totalSale-fee-totalCost)*100)/100 };
}

// 报表中的"按出差"利润汇总(差旅已计入成本)
function tripReportHTML() {
  const ts = S.tripStats;
  if (!ts || !ts.trips.length) return '';
  const rows = ts.trips.map(t => `<tr><td><b>${esc(t.name)}</b></td><td class="num">${fmt(t.expenseTotal)}</td><td class="num">${t.totalQty}</td><td class="num">${fmt(t.sales)}</td><td class="num">${plateHTML(t.profit)}</td><td class="num ${t.profitRate>=0?'profit-pos':'profit-neg'}">${t.profitRate}%</td></tr>`).join('');
  const cards = ts.trips.map(t => `<div class="gcard report-card"><div class="gcard-name">${esc(t.name)}</div><div class="gcard-grid"><div><div class="gcell-label">差旅费</div><div class="gcell-val">${fmt0(t.expenseTotal)}</div></div><div><div class="gcell-label">销售额</div><div class="gcell-val">${fmt0(t.sales)}</div></div><div><div class="gcell-label">利润</div><div class="gcell-val">${plateHTML(t.profit)}</div></div></div></div>`).join('');
  return `<div class="panel"><div class="panel-head"><div><h2>按出差</h2><div class="sub">差旅费用已计入成本,利润为真实收益</div></div><button class="btn btn-ghost btn-sm" data-go="trips">管理出差</button></div>
    <div class="table-wrap"><table><thead><tr><th>出差</th><th class="num">差旅费</th><th class="num">件数</th><th class="num">销售额</th><th class="num">利润</th><th class="num">利润率</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="card-list panel-body">${cards}</div>
  </div>`;
}

// ─────────── 视图:报表 ───────────
function viewReports() {
  const s = S.stats;
  const byCat = {}, byStore = {};
  S.sales.forEach(sale => {
    const c = calcSaleLocal(sale);
    c.rows.forEach(r => {
      const cat = r.category||'其他', store = r.store||'其他';
      if(!byCat[cat]) byCat[cat]={profit:0,sales:0,count:0};
      if(!byStore[store]) byStore[store]={profit:0,sales:0,count:0};
      byCat[cat].profit+=r.rowProfit; byCat[cat].sales+=r.salePrice; byCat[cat].count++;
      byStore[store].profit+=r.rowProfit; byStore[store].sales+=r.salePrice; byStore[store].count++;
    });
  });
  const sortedCat = Object.entries(byCat).sort((a,b)=>b[1].profit-a[1].profit);
  const sortedStore = Object.entries(byStore).sort((a,b)=>b[1].profit-a[1].profit);
  const reportRows = entries => entries.map(([k,v])=>`<tr><td><b>${esc(k)}</b></td><td class="num">${v.count}</td><td class="num">${fmt(v.sales)}</td><td class="num">${plateHTML(v.profit)}</td></tr>`).join('');
  // 手机端表格隐藏,这里输出同数据的卡片视图
  const reportCards = entries => entries.map(([k,v])=>`<div class="gcard report-card"><div class="gcard-name">${esc(k)}</div><div class="gcard-grid"><div><div class="gcell-label">件数</div><div class="gcell-val">${v.count}</div></div><div><div class="gcell-label">销售额</div><div class="gcell-val">${fmt(v.sales)}</div></div><div><div class="gcell-label">利润</div><div class="gcell-val">${plateHTML(v.profit)}</div></div></div></div>`).join('');
  const catRows = reportRows(sortedCat), storeRows = reportRows(sortedStore);
  const catCards = reportCards(sortedCat), storeCards = reportCards(sortedStore);
  const maxP = Math.max(1, ...S.sales.map(x=>Math.abs(calcSaleLocal(x).profit)));
  const bars = S.sales.slice(0,8).map(sale=>{const p=calcSaleLocal(sale).profit;const w=Math.max(3,Math.abs(p)/maxP*100);return `<div class="bar-row"><div class="bar-label" title="${esc(sale.orderNo||'订单')}">${esc((sale.orderNo||'订单').slice(0,7))}</div><div class="bar-track"><div class="bar-fill ${p<0?'alt':''}" style="width:${w}%"></div></div><div class="bar-val ${p>=0?'profit-pos':'profit-neg'}">${p>=0?'+':''}${fmt(p)}</div></div>`;}).join('');
  return `<div class="report-hero"><div class="rh-label">累计净利润</div><div class="rh-val">${fmt(s.totalProfit)}</div><div class="rh-row">
    <div class="rh-item"><div class="k">累计销售额</div><div class="v">${fmt(s.totalSales)}</div></div>
    <div class="rh-item"><div class="k">已售成本</div><div class="v">${fmt(s.soldCost)}</div></div>
    <div class="rh-item"><div class="k">平台费用</div><div class="v">${fmt(s.totalFees)}</div></div>
    <div class="rh-item"><div class="k">利润率</div><div class="v">${s.avgProfitRate}%</div></div>
  </div></div>
  <div class="panel"><div class="panel-head"><div><h2>各订单利润</h2><div class="sub">按销售订单对比(前8单)</div></div></div><div class="panel-body">${bars?`<div class="bar-chart">${bars}</div>`:emptyHTML('还没有销售订单','售出商品后自动显示利润对比')}</div></div>
  ${tripReportHTML()}
  <div class="two-col">
    <div class="panel"><div class="panel-head"><div><h2>按品类</h2></div></div><div class="table-wrap"><table><thead><tr><th>品类</th><th class="num">件数</th><th class="num">销售额</th><th class="num">利润</th></tr></thead><tbody>${catRows||`<tr><td colspan="4">${emptyHTML('暂无数据','售出后自动统计')}</td></tr>`}</tbody></table></div><div class="card-list panel-body">${catCards||emptyHTML('暂无数据','售出后自动统计')}</div></div>
    <div class="panel"><div class="panel-head"><div><h2>按采购渠道</h2></div></div><div class="table-wrap"><table><thead><tr><th>渠道</th><th class="num">件数</th><th class="num">销售额</th><th class="num">利润</th></tr></thead><tbody>${storeRows||`<tr><td colspan="4">${emptyHTML('暂无数据','售出后自动统计')}</td></tr>`}</tbody></table></div><div class="card-list panel-body">${storeCards||emptyHTML('暂无数据','售出后自动统计')}</div></div>
  </div>`;
}

// ─────────── 视图:设置 ───────────
function viewSettings() {
  const rates = (S.config.currencies||[]).map(c=>`<div class="rate-item"><span class="rate-code">${esc(c.code)}</span><input type="number" step="any" data-rate="${esc(c.code)}" value="${c.rate}" title="${esc(c.name)}"></div>`).join('');
  return `<div class="panel"><div class="panel-head"><div><h2>备用汇率</h2><div class="sub">联网获取失败时的备用值</div></div><button class="btn btn-primary btn-sm" data-action="save-rates">保存汇率</button></div><div class="panel-body"><div class="rate-grid">${rates}</div><p style="font-size:11px;color:var(--muted);margin-top:12px">录入采购单时会按「购买日期 + 币种」自动联网获取历史汇率;这里的数值仅作网络不可用时的备用。</p></div></div>
  <div class="panel"><div class="panel-head"><div><h2>数据备份与恢复</h2><div class="sub">数据保存在本机硬盘,建议定期备份</div></div></div><div class="panel-body">
    <div class="setting-row"><div class="setting-info"><h3>导出备份</h3><p>下载全部数据为 JSON 文件,建议存到网盘或 U 盘。</p></div><button class="btn btn-ghost btn-sm" data-action="export">下载备份</button></div>
    <div class="setting-row"><div class="setting-info"><h3>导入数据</h3><p>合并模式保留现有数据;覆盖模式替换全部数据。兼容旧版备份。</p></div><div style="display:flex;gap:8px"><button class="btn btn-ghost btn-sm" data-action="import" data-mode="merge">合并导入</button><button class="btn btn-ghost btn-sm" data-action="import" data-mode="replace">覆盖导入</button></div></div>
    <input type="file" id="importFile" accept="application/json,.json" style="display:none">
  </div></div>
  <div class="panel"><div class="panel-head"><div><h2>使用说明</h2></div></div><div class="panel-body" style="font-size:13px;color:var(--muted);line-height:1.9">
    <p><b style="color:var(--text)">出差:</b>每次出国采购建一条出差记录,录入机票、酒店、交通等差旅费用(支持外币+汇率,可一键按出发日期取汇率)。采购单关联出差后,差旅总费用按该次出差关联的所有件数平均分摊到每件商品,单件成本 = 货值成本 + 差旅分摊,销售利润自动扣除差旅。出差管理页可查看单次收益并横向比较多次行程。</p>
    <p><b style="color:var(--text)">采购:</b>一单可录多个品类、每个品类填单价和数量;折扣、退税、运费是整单级别,系统按金额比例分摊到每件商品,算出单件成本。可指定所属出差;国家可搜索选择,币种自动带入;退税币种默认与购买币种一致,不同时单独按日期联网取汇率。</p>
    <p><b style="color:var(--text)">库存:</b>每个采购明细展开成逐件库存;列表默认把「同一采购来源的同一种货品」合并成一条,点展开可查看并单独操作每一件。鞋服类可为每件记录货号、性别、颜色、尺码,库存页支持按性别/尺码筛选,搜索也覆盖货号、颜色和尺码;数据已从尺码表批量补齐,也可在编辑库存件或采购明细时手工修改。</p>
    <p><b style="color:var(--text)">销售:</b>一张订单可选多件库存(可跨品类),每件单独定价;订单级平台费用按售价比例分摊,利润按订单和单品双重统计。</p>
    <p><b style="color:var(--text)">成本公式:</b>(单价 × 数量 × 折扣 − 分摊退税折购买币种) × 购买汇率 + 分摊运费及其他费用,再除以数量。</p>
    <p><b style="color:var(--text)">跨平台:</b>Mac 与 iPhone 连同一 WiFi,用局域网地址访问(启动时终端会显示)。</p>
  </div></div>`;
}

// ─────────── 表单:采购单 ───────────
function purchaseFormHTML(p) {
  p = p || {};
  const defCur = p.currency || (S.config.currencies||[])[0]?.code || 'USD';
  const rCur = p.refundCurrency || defCur;
  const curOpts = (S.config.currencies||[]).map(c=>`<option value="${esc(c.code)}" ${defCur===c.code?'selected':''}>${esc(c.code)} ${esc(c.name)}</option>`).join('');
  const rCurOpts = (S.config.currencies||[]).map(c=>`<option value="${esc(c.code)}" ${rCur===c.code?'selected':''}>${esc(c.code)} ${esc(c.name)}</option>`).join('');
  const same = rCur === defCur;
  return `<div class="form-section"><div class="form-section-title"><span class="sec-num">1</span>采购信息</div><div class="field-grid">
    <div class="field"><label>购买日期</label><input type="date" id="p_date" value="${esc(p.date||today())}"></div>
    <div class="field"><label>所属出差</label><select id="p_trip"><option value="">— 不关联出差 —</option>${(S.trips||[]).map(t=>`<option value="${esc(t.id)}" ${p.tripId===t.id?'selected':''}>${esc(t.name)}${t.startDate?' ('+esc(t.startDate)+')':''}</option>`).join('')}</select><div class="hint">选中后该单商品会分摊此次出差的机票住宿交通费。没有出差先去「出差管理」创建。</div></div>
    <div class="field field-combo"><label>购买国家/地区</label><input id="p_country" value="${esc(p.country||'')}" placeholder="输入搜索,如:日本 / Japan" autocomplete="off"><div class="combo-list" id="countryList"></div><div class="hint">支持中文、英文或代码搜索,也可直接输入</div></div>
    <div class="field"><label>购买渠道/柜台 <span class="req">*</span></label><input id="p_store" value="${esc(p.store||'')}" placeholder="如:银座专柜 / 机场免税店"></div>
    <div class="field"><label>购买币种</label><select id="p_currency">${curOpts}</select><div class="hint">选择国家后自动带入,可手动调整</div></div>
    <div class="field"><label>购买币种汇率(→人民币) <button type="button" class="rate-refresh-btn" id="rateRefreshBtn">↻ 刷新</button></label><input type="number" step="any" id="p_exchangeRate" value="${p.exchangeRate??''}" placeholder="按日期自动获取"><div class="rate-status" id="rateStatus"></div></div>
    <div class="field"><label>退税币种</label><select id="p_refundCurrency">${rCurOpts}</select><div class="hint">默认与购买币种一致,可手动调整</div></div>
    <div class="field"><label>退税币种汇率(→人民币) <button type="button" class="rate-refresh-btn" id="refundRateRefreshBtn">↻ 刷新</button></label><input type="number" step="any" id="p_refundRate" value="${p.refundRate??''}" placeholder="${same?'与购买币种一致':''}" ${same?'disabled':''}><div class="rate-status" id="refundRateStatus"></div></div>
    <div class="field"><label>折扣(%)</label><input type="number" step="any" id="p_discount" value="${p.discount??100}" placeholder="100 原价,80 八折"><div class="hint">整单统一折扣</div></div>
    <div class="field"><label>退税总额(<span id="refundCurLabel">${esc(rCur)}</span>)</label><input type="number" step="any" id="p_taxRefund" value="${p.taxRefund??0}" placeholder="整单退税,按金额分摊"><div class="hint">以退税币种计,按金额比例分摊</div></div>
    <div class="field"><label>国际运费(¥)</label><input type="number" step="any" id="p_shippingFee" value="${p.shippingFee??0}" placeholder="整单运费"></div>
    <div class="field"><label>其他费用(¥)</label><input type="number" step="any" id="p_otherCost" value="${p.otherCost??0}" placeholder="关税、代购费等"></div>
  </div></div>
  <div class="form-section"><div class="form-section-title" style="justify-content:space-between"><span><span class="sec-num">2</span>商品明细(可多品类)</span><button type="button" class="btn btn-ghost btn-sm" id="addLineBtn">+ 添加一行</button></div>
    <div class="hint" style="margin:-4px 0 10px">鞋服类可填性别/颜色/尺码,方便库存按规格管理;非服饰可留空。</div>
    <div class="line-table-wrap"><div class="line-head spec"><span>商品名称</span><span>货号</span><span>品牌</span><span>分类</span><span>单价(<span id="unitCurLabel">${esc(defCur)}</span>)</span><span>数量</span><span>性别</span><span>颜色</span><span>尺码</span><span>单件成本(¥)</span><span></span></div><div id="lineRows"></div></div>
  </div>
  <div class="form-section" style="margin-bottom:0"><div class="form-section-title"><span class="sec-num">3</span>备注</div><div class="field"><textarea id="p_note" placeholder="采购细节等">${esc(p.note||'')}</textarea></div></div>`;
}
function renderPurchaseLines() {
  const box = $('#lineRows'); if(!box) return;
  const cats = S.config.categories||[];
  const cell = (label, inner) => `<div class="lf-cell"><span class="lf-label">${label}</span>${inner}</div>`;
  box.innerHTML = S.formLines.map((l,i)=>{
    const catList = l.category && !cats.includes(l.category) ? [l.category,...cats] : cats;
    const catOpts = catList.map(c=>`<option value="${esc(c)}" ${l.category===c?'selected':''}>${esc(c)}</option>`).join('');
    return `<div class="line-row spec" data-idx="${i}">
    ${cell('商品名称',`<input data-lf="name" value="${esc(l.name||'')}" placeholder="商品名称">`)}
    ${cell('货号',`<input data-lf="itemNo" value="${esc(l.itemNo||'')}" placeholder="货号">`)}
    ${cell('品牌',`<input data-lf="brand" value="${esc(l.brand||'')}" placeholder="品牌">`)}
    ${cell('分类',`<select data-lf="category"><option value="">分类</option>${catOpts}</select>`)}
    ${cell('单价',`<input type="number" step="any" data-lf="unitPrice" value="${l.unitPrice??''}" placeholder="单价">`)}
    ${cell('数量',`<input type="number" data-lf="quantity" value="${l.quantity??1}" placeholder="数量">`)}
    ${cell('性别',`<select data-lf="gender"><option value="">—</option><option value="男" ${l.gender==='男'?'selected':''}>男</option><option value="女" ${l.gender==='女'?'selected':''}>女</option><option value="m" ${l.gender==='m'?'selected':''}>m</option><option value="w" ${l.gender==='w'?'selected':''}>w</option><option value="中性" ${l.gender==='中性'?'selected':''}>中性</option>${l.gender&&!['男','女','m','w','M','W','中性'].includes(l.gender)?`<option value="${esc(l.gender)}" selected>${esc(l.gender)}</option>`:''}</select>`)}
    ${cell('颜色',`<input data-lf="color" value="${esc(l.color||'')}" placeholder="颜色">`)}
    ${cell('尺码',`<input data-lf="size" value="${esc(l.size||'')}" placeholder="尺码">`)}
    <div class="line-cost" id="lineCost${i}">—</div>
    <button type="button" class="mini-btn danger" data-delline="${i}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg></button>
  </div>`;
  }).join('');
  calcPurchasePreview();
}
function readPurchaseLines() {
  $$('#lineRows .line-row').forEach((row,i)=>{
    $$('[data-lf]',row).forEach(inp=>{ S.formLines[i][inp.dataset.lf] = inp.value; });
  });
}
function calcPurchasePreview() {
  readPurchaseLines();
  const pCur = $('#p_currency')?.value || 'CNY';
  const rCur = $('#p_refundCurrency')?.value || pCur;
  const discount = num($('#p_discount')?.value) > 0 ? num($('#p_discount').value)/100 : 1;
  const rate = num($('#p_exchangeRate')?.value);
  const refund = num($('#p_taxRefund')?.value);
  const refundRate = rCur === pCur ? rate : num($('#p_refundRate')?.value);
  const refundEquiv = rate > 0 ? refund * refundRate / rate : 0;
  const add = num($('#p_shippingFee')?.value) + num($('#p_otherCost')?.value);
  const lines = S.formLines.map(l=>({ unitPrice:num(l.unitPrice), quantity:Math.max(1,Math.floor(num(l.quantity)||1)) }));
  const foreignTotal = lines.reduce((s,l)=>s+l.unitPrice*l.quantity,0);
  const afterTotal = foreignTotal*discount;
  const perAfter = lines.map(l=>l.unitPrice*l.quantity*discount);
  const perRefund = perAfter.map(v=>afterTotal>0?refundEquiv*(v/afterTotal):refundEquiv/(lines.length||1));
  const perCNY = perAfter.map((v,i)=>Math.max(0,v-perRefund[i])*rate);
  const cnyTotal = perCNY.reduce((a,b)=>a+b,0);
  const perFee = perCNY.map(v=>cnyTotal>0?add*(v/cnyTotal):add/(lines.length||1));
  lines.forEach((l,i)=>{
    const unit = (perCNY[i]+perFee[i])/l.quantity;
    const el = $(`#lineCost${i}`); if(el) el.textContent = unit>0?fmt(unit):'—';
  });
  // 整单汇总条(外币按各自币种显示,人民币金额用 ¥)
  let sum = $('#purchaseSummary');
  const totalCost = cnyTotal+add;
  if(!sum){ sum=document.createElement('div'); sum.id='purchaseSummary'; sum.className='purchase-summary'; $('#lineRows').after(sum); }
  sum.innerHTML = `<div><span>外币合计</span><b>${curFmt(foreignTotal,pCur)}</b></div>
    <div><span>折后</span><b>${curFmt(afterTotal,pCur)}</b></div>
    <div><span>退税(${esc(rCur)})</span><b>${curFmt(refund,rCur,2)}</b></div>
    ${rCur!==pCur?`<div><span>退税折人民币</span><b>${fmt(refund*refundRate)}</b></div>`:''}
    <div><span>退税后人民币</span><b>${fmt(cnyTotal)}</b></div>
    <div><span>附加费用</span><b>${fmt(add)}</b></div>
    <div class="total"><span>整单总成本</span><b style="color:var(--teal);font-size:17px">${fmt(totalCost)}</b></div>
    <div><span>总件数</span><b>${lines.reduce((s,l)=>s+l.quantity,0)} 件</b></div>`;
}
function num(v){const n=Number(v);return isFinite(n)?n:0;}

// ─────────── 表单:出差 ───────────
const EXPENSE_CATS = ['机票', '酒店', '交通', '签证', '餐饮', '购物', '其他'];
function tripFormHTML(t) {
  t = t || {};
  const curOpts = (S.config.currencies||[]).map(c=>`<option value="${esc(c.code)}">${esc(c.code)} ${esc(c.name)}</option>`).join('');
  return `<div class="form-section"><div class="form-section-title"><span class="sec-num">1</span>行程信息</div><div class="field-grid">
    <div class="field full"><label>出差名称 <span class="req">*</span></label><input id="t_name" value="${esc(t.name||'')}" placeholder="如:12月日本扫货"></div>
    <div class="field"><label>目的地</label><input id="t_dest" value="${esc(t.destination||'')}" placeholder="如:日本 / 东京"></div>
    <div class="field"><label>出发日期</label><input type="date" id="t_start" value="${esc(t.startDate||today())}"></div>
    <div class="field"><label>返程日期</label><input type="date" id="t_end" value="${esc(t.endDate||'')}"></div>
    <div class="field"><label>行程天数</label><input type="number" id="t_days" value="${t.days??1}" min="1"><div class="hint">改日期后自动计算,可手动调整</div></div>
  </div></div>
  <div class="form-section"><div class="form-section-title" style="justify-content:space-between"><span><span class="sec-num">2</span>差旅费用(机票 / 酒店 / 交通等)</span><button type="button" class="btn btn-ghost btn-sm" id="addExpBtn">+ 添加一笔</button></div>
    <div class="line-table-wrap"><div class="line-head trip-line-head"><span>类别</span><span>金额</span><span>币种</span><span>汇率(→人民币)</span><span>备注</span><span>人民币</span><span></span></div><div id="expRows"></div></div>
    <div class="trip-summary" id="tripSummary"></div>
  </div>
  <div class="form-section" style="margin-bottom:0"><div class="form-section-title"><span class="sec-num">3</span>备注</div><div class="field"><textarea id="t_note" placeholder="行程备注等">${esc(t.note||'')}</textarea></div></div>`;
}
function renderExpenses() {
  const box = $('#expRows'); if (!box) return;
  const curOpts = (S.config.currencies||[]).map(c=>`<option value="${esc(c.code)}">${esc(c.code)}</option>`).join('');
  box.innerHTML = S.formExpenses.map((e, i) => `<div class="line-row exp-row" data-idx="${i}">
    <select data-ef="category">${EXPENSE_CATS.map(c=>`<option value="${c}" ${e.category===c?'selected':''}>${c}</option>`).join('')}</select>
    <input type="number" step="any" data-ef="amount" value="${e.amount??''}" placeholder="金额">
    <select data-ef="currency">${(S.config.currencies||[]).map(c=>`<option value="${esc(c.code)}" ${(e.currency||'CNY')===c.code?'selected':''}>${esc(c.code)}</option>`).join('')}</select>
    <div style="display:flex;gap:4px;align-items:center"><input type="number" step="any" data-ef="rate" value="${e.rate??''}" placeholder="汇率" style="min-width:0"><button type="button" class="rate-refresh-btn" data-ratefetch="${i}" title="按出发日期获取汇率">↻</button></div>
    <input data-ef="note" value="${esc(e.note||'')}" placeholder="备注">
    <div class="exp-cny" id="expCny${i}">—</div>
    <button type="button" class="mini-btn danger" data-delexp="${i}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg></button>
  </div>`).join('');
  calcTripPreview();
}
function readExpenses() {
  $$('#expRows .exp-row').forEach((row, i) => { $$('[data-ef]', row).forEach(inp => { S.formExpenses[i][inp.dataset.ef] = inp.value; }); });
}
function calcTripPreview() {
  readExpenses();
  let total = 0;
  S.formExpenses.forEach((e, i) => {
    const cny = num(e.amount) * (e.currency === 'CNY' ? 1 : num(e.rate || 1));
    total += cny;
    const el = $(`#expCny${i}`); if (el) el.textContent = cny > 0 ? fmt0(cny) : '—';
  });
  const days = Math.max(1, Math.floor(num($('#t_days')?.value) || 1));
  const sum = $('#tripSummary');
  if (sum) sum.innerHTML = `<div><span>费用笔数</span><b>${S.formExpenses.length}</b></div><div><span>行程天数</span><b>${days} 天</b></div><div><span>日均费用</span><b>${fmt0(total/days)}</b></div><div class="total"><span>差旅总费用(人民币)</span><b style="color:var(--teal);font-size:17px">${fmt(total)}</b></div>`;
}
function autoDays() {
  const a = $('#t_start')?.value, b = $('#t_end')?.value;
  if (!a || !b) return;
  const d = (new Date(b) - new Date(a)) / 86400000 + 1;
  if (d > 0) { const el = $('#t_days'); if (el) el.value = Math.floor(d); }
  calcTripPreview();
}
async function fetchExpRate(rowIdx) {
  const row = $(`#expRows .exp-row[data-idx="${rowIdx}"]`); if (!row) return;
  const cur = row.querySelector('[data-ef="currency"]').value;
  const date = $('#t_start')?.value || today();
  if (cur === 'CNY') { row.querySelector('[data-ef="rate"]').value = 1; calcTripPreview(); return; }
  try {
    const d = await api(`/api/rate?currency=${encodeURIComponent(cur)}&date=${encodeURIComponent(date)}`);
    if (d.ok && d.rate) { row.querySelector('[data-ef="rate"]').value = d.rate.rate; calcTripPreview(); toast(`已获取 ${cur} 汇率 ${d.rate.rate}`); }
  } catch (e) {}
}
function openTrip(t) {
  S.drawerType = 'trip'; S.editingId = t?.id || null;
  $('#drawerTitle').textContent = t ? '编辑出差' : '新增出差';
  $('#itemForm').innerHTML = tripFormHTML(t);
  S.formExpenses = t ? (t.expenses||[]).map(e => Object.assign({}, e)) : [{ id: uid(), category: '机票', amount: '', currency: 'CNY', rate: 1, note: '' }];
  renderExpenses();
  $('#addExpBtn').onclick = () => { readExpenses(); S.formExpenses.push({ id: uid(), category: '酒店', amount: '', currency: 'CNY', rate: 1, note: '' }); renderExpenses(); };
  $('#expRows').addEventListener('click', e => {
    const del = e.target.closest('[data-delexp]');
    if (del) { readExpenses(); S.formExpenses.splice(Number(del.dataset.delexp), 1); if (!S.formExpenses.length) S.formExpenses.push({ id: uid(), category: '交通', amount: '', currency: 'CNY', rate: 1, note: '' }); renderExpenses(); return; }
    const rf = e.target.closest('[data-ratefetch]');
    if (rf) { fetchExpRate(Number(rf.dataset.ratefetch)); }
  });
  $('#expRows').addEventListener('input', e => {
    if (e.target.dataset.ef === 'currency') {
      const i = Number(e.target.closest('.exp-row').dataset.idx);
      const fallback = currencyRate(e.target.value) || 1;
      S.formExpenses[i].rate = e.target.value === 'CNY' ? 1 : fallback;
      e.target.closest('.exp-row').querySelector('[data-ef="rate"]').value = S.formExpenses[i].rate;
      fetchExpRate(i);
    }
    if (e.target.dataset.ef) { readExpenses(); calcTripPreview(); }
  });
  $('#t_start').addEventListener('change', autoDays);
  $('#t_end').addEventListener('change', autoDays);
  $('#t_days').addEventListener('input', calcTripPreview);
  $('#drawer').classList.add('open'); $('#overlay').classList.add('show');
}
async function saveTrip() {
  readExpenses();
  const name = $('#t_name').value.trim();
  if (!name) { toast('请填写出差名称'); $('#t_name').focus(); return; }
  const expenses = S.formExpenses.filter(e => num(e.amount) > 0).map(e => ({ id: e.id || uid(), category: e.category || '其他', amount: e.amount, currency: e.currency || 'CNY', rate: e.currency === 'CNY' ? 1 : num(e.rate), note: (e.note||'').trim() }));
  const body = { name, destination: $('#t_dest').value.trim(), startDate: $('#t_start').value, endDate: $('#t_end').value,
    days: Math.max(1, Math.floor(num($('#t_days').value) || 1)), expenses, note: $('#t_note').value.trim() };
  try {
    if (S.editingId) await api('/api/trips/' + S.editingId, { method: 'PUT', body: JSON.stringify(body) });
    else await api('/api/trips', { method: 'POST', body: JSON.stringify(body) });
    toast(S.editingId ? '出差已更新,分摊已重算' : '出差已创建,差旅费可按件分摊');
    closeDrawer(); await loadData();
  } catch (e) {}
}

// ─────────── 表单:销售单 ───────────
function saleFormHTML(s) {
  const platOpts = (S.config.platforms||[]).map(c=>`<option value="${esc(c)}" ${s?.platform===c?'selected':''}>${esc(c)}</option>`).join('');
  return `<div class="form-section"><div class="form-section-title"><span class="sec-num">1</span>订单信息</div><div class="field-grid">
    <div class="field"><label>订单号</label><input id="s_orderNo" value="${esc(s?.orderNo||'')}" placeholder="如:闲鱼订单号"></div>
    <div class="field"><label>销售日期</label><input type="date" id="s_date" value="${esc(s?.date||today())}"></div>
    <div class="field"><label>销售平台</label><select id="s_platform"><option value="">未选择</option>${platOpts}</select></div>
    <div class="field"><label>买家备注</label><input id="s_buyer" value="${esc(s?.buyer||'')}" placeholder="选填"></div>
    <div class="field"><label>平台费用/运费(¥)</label><input type="number" step="any" id="s_shippingFee" value="${s?.shippingFee??0}" placeholder="整单费用,按售价分摊"></div>
  </div></div>
  <div class="form-section"><div class="form-section-title" style="justify-content:space-between"><span><span class="sec-num">2</span>销售明细(一单多件)</span><button type="button" class="btn btn-ghost btn-sm" id="addSaleLineBtn">+ 添加一件</button></div>
    <div class="line-table-wrap"><div class="line-head sale"><span>选择库存商品(输入搜索)</span><span>售价(¥)</span><span>成本</span><span>本件利润</span><span></span></div><div id="saleLineRows"></div></div>
    <div class="hint" style="margin-top:6px">输入商品名称、货号、品牌、颜色或尺码即可搜索匹配,从下拉结果中选择</div>
  </div>
  <div class="form-section" style="margin-bottom:0"><div class="form-section-title"><span class="sec-num">3</span>备注</div><div class="field"><textarea id="s_note" placeholder="订单备注">${esc(s?.note||'')}</textarea></div></div>`;
}
function saleAvailItems(){
  const inUse = new Set((S.formSaleLines||[]).map(l=>l.inventoryId).filter(Boolean));
  return S.inventory.filter(v=>v.status==='available' || inUse.has(v.id));
}
function invLabel(v){
  const parts=[v.name||'未命名商品'];
  if(v.itemNo) parts.push('货号'+v.itemNo);
  parts.push('第'+(v.unitIndex||1)+'件');
  if(v.color) parts.push(v.color);
  if(v.size) parts.push(v.size);
  parts.push('成本'+fmt(v.unitCost));
  return parts.join(' · ');
}
function invSearchText(v){
  return [v.name,v.itemNo,v.brand,v.category,v.color,v.size,v.gender].filter(Boolean).join(' ').toLowerCase();
}
function renderPickList(idx){
  const inp=$(`[data-pick="${idx}"]`), box=$(`[data-picklist="${idx}"]`);
  if(!inp||!box) return;
  const curId=$(`[data-idx="${idx}"] [data-sf="inventoryId"]`)?.value||'';
  const sel=S.inventory.find(x=>x.id===curId);
  let q=inp.value.trim().toLowerCase();
  if(sel && q===invLabel(sel).toLowerCase()) q='';
  const list=saleAvailItems().filter(v=>!q||invSearchText(v).includes(q)).slice(0,40);
  box.innerHTML=list.length
    ? list.map(v=>`<button type="button" class="combo-item pick-item" data-pickidx="${idx}" data-pickid="${esc(v.id)}"><span>${esc(v.name||'未命名商品')}</span><small>${esc([v.itemNo?('货号'+v.itemNo):null,v.color,v.size,'成本'+fmt(v.unitCost)].filter(Boolean).join(' · '))}</small></button>`).join('')
    : '<div class="combo-empty">无匹配商品,换个关键词试试</div>';
  box.classList.add('show');
}
function pickInv(idx,id){
  readSaleLines();
  S.formSaleLines[idx].inventoryId=id;
  const v=S.inventory.find(x=>x.id===id);
  const inp=$(`[data-pick="${idx}"]`); if(inp&&v) inp.value=invLabel(v);
  const hidden=$(`[data-idx="${idx}"] [data-sf="inventoryId"]`); if(hidden) hidden.value=id;
  const box=$(`[data-picklist="${idx}"]`); if(box) box.classList.remove('show');
  calcSalePreview();
}
function renderSaleLines() {
  const box = $('#saleLineRows'); if(!box) return;
  box.innerHTML = S.formSaleLines.map((l,i)=>{
    const v=S.inventory.find(x=>x.id===l.inventoryId);
    return `<div class="line-row sale" data-idx="${i}">
    <div class="pick-wrap">
      <input type="text" class="pick-input" data-pick="${i}" value="${v?esc(invLabel(v)):''}" placeholder="搜索商品/货号/品牌..." autocomplete="off">
      <input type="hidden" data-sf="inventoryId" value="${l.inventoryId||''}">
      <div class="combo-list pick-list" data-picklist="${i}"></div>
    </div>
    <input type="number" step="any" data-sf="salePrice" value="${l.salePrice??''}" placeholder="售价">
    <div class="line-cost" id="sCost${i}">—</div>
    <div class="line-profit" id="sProfit${i}">—</div>
    <button type="button" class="mini-btn danger" data-delsale="${i}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg></button>
  </div>`;}).join('');
  calcSalePreview();
}
function readSaleLines() {
  $$('#saleLineRows .line-row').forEach((row,i)=>{
    $$('[data-sf]',row).forEach(inp=>{ S.formSaleLines[i][inp.dataset.sf] = inp.value; });
  });
}
function calcSalePreview() {
  readSaleLines();
  const fee = num($('#s_shippingFee')?.value);
  const rows = S.formSaleLines.map(l=>{
    const v = S.inventory.find(x=>x.id===l.inventoryId);
    return { salePrice:num(l.salePrice), cost:v?v.unitCost:0, inventoryId:l.inventoryId };
  });
  const totalSale = rows.reduce((a,b)=>a+b.salePrice,0);
  rows.forEach((r,i)=>{
    const share = totalSale>0?fee*(r.salePrice/totalSale):0;
    const costEl=$(`#sCost${i}`), profitEl=$(`#sProfit${i}`);
    if(costEl) costEl.textContent=r.cost?fmt(r.cost):'—';
    if(profitEl){ const p=r.salePrice-share-r.cost; profitEl.textContent=(r.salePrice>0&&r.cost)?((p>=0?'+':'')+fmt(p)):'—'; profitEl.className='line-profit '+(p>=0?'profit-pos':'profit-neg'); }
  });
  let sum=$('#saleSummary');
  const totalCost=rows.reduce((a,b)=>a+b.cost,0);
  const profit=totalSale-fee-totalCost;
  if(!sum){sum=document.createElement('div');sum.id='saleSummary';sum.className='purchase-summary';$('#saleLineRows').after(sum);}
  sum.innerHTML=`<div><span>销售额</span><b>${fmt(totalSale)}</b></div><div><span>总成本</span><b>${fmt(totalCost)}</b></div><div><span>平台费用</span><b>${fmt(fee)}</b></div><div class="total"><span>预计利润</span><b style="font-size:17px" class="${profit>=0?'profit-pos':'profit-neg'}">${fmt(profit)}</b></div>`;
}

// ─────────── 国家搜索下拉 ───────────
function renderCountryList(){
  const inp=$('#p_country'), box=$('#countryList'); if(!inp||!box)return;
  const q=inp.value.trim().toLowerCase();
  const list=COUNTRIES.filter(c=>!q||c.n.includes(q)||c.e.toLowerCase().includes(q)||c.c.toLowerCase().includes(q)||c.currency.toLowerCase().includes(q)).slice(0,14);
  box.innerHTML=list.map(c=>`<button type="button" class="combo-item" data-country="${esc(c.n)}" data-currency="${c.currency}"><span>${esc(c.n)}</span><small>${esc(c.e)} · ${c.currency}</small></button>`).join('')||'<div class="combo-empty">无匹配项,可直接输入自定义名称</div>';
  box.classList.add('show');
}
function applyCountryCurrency(code){
  if(!code)return;
  const sel=$('#p_currency'); if(sel)sel.value=code;
  const rsel=$('#p_refundCurrency'); if(rsel)rsel.value=code;
  S.refundCurrencyManual=false; S.refundRateManual=false;
  toggleRefundRate(); scheduleRateFetch(); scheduleRefundFetch(); calcPurchasePreview();
}
function bindCountryCombo(){
  const inp=$('#p_country'), box=$('#countryList'); if(!inp||!box)return;
  inp.addEventListener('focus',renderCountryList);
  inp.addEventListener('input',renderCountryList);
  inp.addEventListener('blur',()=>setTimeout(()=>box.classList.remove('show'),250));
  const pick=e=>{
    const b=e.target.closest('[data-country]'); if(!b)return;
    e.preventDefault(); inp.value=b.dataset.country; box.classList.remove('show');
    applyCountryCurrency(b.dataset.currency);
  };
  box.addEventListener('mousedown',pick);
  box.addEventListener('click',pick);
}

// ─────────── 汇率自动获取(采购单) ───────────
function setRateStatus(text, cls){const el=$('#rateStatus');if(el){el.textContent=text;el.className='rate-status '+(cls||'');}}
function setRefundRateStatus(text, cls){const el=$('#refundRateStatus');if(el){el.textContent=text;el.className='rate-status '+(cls||'');}}
function toggleRefundRate(){
  const pCur=$('#p_currency')?.value, rCur=$('#p_refundCurrency')?.value, inp=$('#p_refundRate');
  const same=rCur===pCur;
  if(inp){
    inp.disabled=!!same;
    if(same){inp.value=$('#p_exchangeRate')?.value||'';setRefundRateStatus('与购买币种一致,自动沿用购买汇率','ok');}
    else if(!inp.value)setRefundRateStatus('按日期自动获取退税币种汇率','warn');
  }
  const lab=$('#refundCurLabel'); if(lab)lab.textContent=rCur||'';
  const ul=$('#unitCurLabel'); if(ul)ul.textContent=pCur||'';
}
async function fetchRateForForm(force){
  const currency=$('#p_currency')?.value, date=$('#p_date')?.value;
  if(!currency||!date)return;
  if(S.rateManual&&!force)return;
  const seq=++S.rateSeq;
  setRateStatus('正在获取 '+currency+' 汇率…','loading');
  try{
    const d=await api('/api/rate?currency='+encodeURIComponent(currency)+'&date='+encodeURIComponent(date));
    if(seq!==S.rateSeq)return;
    if(!d.ok||!d.rate?.rate){setRateStatus('获取失败,请手动填写 · '+(d.error||''),'err');return;}
    const r=d.rate;
    $('#p_exchangeRate').value=r.rate;
    if($('#p_refundCurrency')?.value===currency){const ri=$('#p_refundRate');if(ri){ri.value=r.rate;setRefundRateStatus('与购买币种一致,沿用购买汇率','ok');}}
    calcPurchasePreview();
    if(r.source==='fixed')setRateStatus('本币无需换算,汇率 = 1','ok');
    else if(r.isLatestFallback)setRateStatus('该日期无数据,用最新汇率('+r.actualDate+')·可改','warn');
    else setRateStatus('✓ '+r.actualDate+(r.source==='cache'?' 历史汇率(已缓存)':' 历史汇率(联网)')+' ·可改','ok');
  }catch(e){if(seq===S.rateSeq)setRateStatus('获取失败,请手动填写','err');}
}
function scheduleRateFetch(){S.rateManual=false;clearTimeout(S.rateTimer);S.rateTimer=setTimeout(()=>fetchRateForForm(false),350);}
async function fetchRefundRateForForm(force){
  const rCur=$('#p_refundCurrency')?.value, pCur=$('#p_currency')?.value, date=$('#p_date')?.value;
  const inp=$('#p_refundRate'); if(!rCur||!date||!inp)return;
  if(rCur===pCur){
    inp.value=$('#p_exchangeRate')?.value||'';
    setRefundRateStatus('与购买币种一致,自动沿用购买汇率','ok');calcPurchasePreview();return;
  }
  if(S.refundRateManual&&!force)return;
  const seq=++S.refundRateSeq;
  setRefundRateStatus('正在获取 '+rCur+' 汇率…','loading');
  try{
    const d=await api('/api/rate?currency='+encodeURIComponent(rCur)+'&date='+encodeURIComponent(date));
    if(seq!==S.refundRateSeq)return;
    if(!d.ok||!d.rate?.rate){setRefundRateStatus('获取失败,请手动填写 · '+(d.error||''),'err');return;}
    const r=d.rate; inp.value=r.rate; calcPurchasePreview();
    if(r.source==='fixed')setRefundRateStatus('本币无需换算,汇率 = 1','ok');
    else if(r.isLatestFallback)setRefundRateStatus('该日期无数据,用最新汇率('+r.actualDate+')·可改','warn');
    else setRefundRateStatus('✓ '+r.actualDate+(r.source==='cache'?' 退税汇率(已缓存)':' 退税汇率(联网)')+' ·可改','ok');
  }catch(e){if(seq===S.refundRateSeq)setRefundRateStatus('获取失败,请手动填写','err');}
}
function scheduleRefundFetch(){S.refundRateManual=false;clearTimeout(S.refundRateTimer);S.refundRateTimer=setTimeout(()=>fetchRefundRateForForm(false),350);}

// ─────────── 打开抽屉 ───────────
function openPurchase(p){
  S.drawerType='purchase';S.editingId=p?.id||null;
  S.rateManual=false;S.rateSeq++;clearTimeout(S.rateTimer);
  S.refundRateManual=false;S.refundRateSeq++;clearTimeout(S.refundRateTimer);
  $('#drawerTitle').textContent=p?'编辑采购单':'新增采购单';
  $('#itemForm').innerHTML=purchaseFormHTML(p);
  S.formLines=p?p.items.map(l=>Object.assign({},l)):[{id:uid(),name:'',brand:'',category:'',unitPrice:'',quantity:1}];
  renderPurchaseLines();
  bindCountryCombo();toggleRefundRate();
  // 事件
  $('#addLineBtn').onclick=()=>{readPurchaseLines();S.formLines.push({id:uid(),name:'',brand:'',category:'',unitPrice:'',quantity:1});renderPurchaseLines();};
  $('#lineRows').addEventListener('click',e=>{const b=e.target.closest('[data-delline]');if(!b)return;readPurchaseLines();S.formLines.splice(Number(b.dataset.delline),1);if(!S.formLines.length)S.formLines.push({id:uid(),name:'',brand:'',category:'',unitPrice:'',quantity:1});renderPurchaseLines();});
  $('#lineRows').addEventListener('input',e=>{if(e.target.dataset.lf){readPurchaseLines();calcPurchasePreview();}});
  $('#lineRows').addEventListener('change',e=>{if(e.target.dataset.lf){readPurchaseLines();calcPurchasePreview();}});
  ['p_discount','p_taxRefund','p_exchangeRate','p_shippingFee','p_otherCost'].forEach(id=>$('#'+id).addEventListener('input',calcPurchasePreview));
  $('#p_currency').addEventListener('change',()=>{
    if(!$('#p_refundCurrency'))return;
    if(!S.refundCurrencyManual){$('#p_refundCurrency').value=$('#p_currency').value;S.refundRateManual=false;}
    toggleRefundRate();scheduleRateFetch();scheduleRefundFetch();calcPurchasePreview();
  });
  $('#p_refundCurrency').addEventListener('change',()=>{
    S.refundCurrencyManual=true;S.refundRateManual=false;
    toggleRefundRate();scheduleRefundFetch();calcPurchasePreview();
  });
  $('#p_date').addEventListener('change',()=>{scheduleRateFetch();scheduleRefundFetch();});
  $('#p_exchangeRate').addEventListener('input',()=>{
    S.rateManual=true;S.rateSeq++;clearTimeout(S.rateTimer);setRateStatus('已手动设置汇率','manual');
    if($('#p_refundCurrency')?.value===$('#p_currency')?.value){const ri=$('#p_refundRate');if(ri)ri.value=$('#p_exchangeRate').value;}
  });
  $('#p_refundRate').addEventListener('input',()=>{
    if($('#p_refundCurrency')?.value===$('#p_currency')?.value)return;
    S.refundRateManual=true;S.refundRateSeq++;clearTimeout(S.refundRateTimer);setRefundRateStatus('已手动设置退税汇率','manual');
  });
  $('#rateRefreshBtn').onclick=()=>{S.rateManual=false;fetchRateForForm(true);};
  $('#refundRateRefreshBtn').onclick=()=>{S.refundRateManual=false;if($('#p_refundCurrency')?.value===$('#p_currency')?.value)toggleRefundRate();else fetchRefundRateForForm(true);};
  $('#drawer').classList.add('open');$('#overlay').classList.add('show');
  if(!(p&&p.rateManual))fetchRateForForm(false);
  else setRateStatus('该单使用手动汇率,点刷新可改为自动','manual');
  if(!(p&&p.refundRateManual))fetchRefundRateForForm(false);
  else if($('#p_refundCurrency')?.value!==$('#p_currency')?.value)setRefundRateStatus('该单使用手动退税汇率,点刷新可改为自动','manual');
}
async function savePurchase(){
  readPurchaseLines();
  if(!$('#p_store').value.trim()){toast('请填写购买渠道');$('#p_store').focus();return;}
  if(!S.formLines.some(l=>l.name?.trim())){toast('请至少填写一个商品名称');return;}
  if(!isFinite(Number($('#p_exchangeRate').value))||Number($('#p_exchangeRate').value)<=0){toast('请填写有效的购买币种汇率');$('#p_exchangeRate').focus();return;}
  if(!isFinite(Number($('#p_discount').value))||Number($('#p_discount').value)<=0||Number($('#p_discount').value)>100){toast('折扣需在 1-100 之间');$('#p_discount').focus();return;}
  const lines=S.formLines.filter(l=>l.name?.trim()).map(l=>({id:l.id,name:l.name.trim(),itemNo:(l.itemNo||'').trim(),brand:(l.brand||'').trim(),category:l.category||'',unitPrice:l.unitPrice,quantity:l.quantity,gender:(l.gender||'').trim(),color:(l.color||'').trim(),size:(l.size||'').trim()}));
  const body={date:$('#p_date').value,tripId:$('#p_trip')?.value||null,country:$('#p_country').value.trim(),store:$('#p_store').value.trim(),currency:$('#p_currency').value,
    exchangeRate:$('#p_exchangeRate').value,discount:$('#p_discount').value,
    refundCurrency:$('#p_refundCurrency')?.value||$('#p_currency').value,refundRate:$('#p_refundRate')?.value||$('#p_exchangeRate').value,
    refundRateManual:S.refundRateManual,taxRefund:$('#p_taxRefund').value,
    shippingFee:$('#p_shippingFee').value,otherCost:$('#p_otherCost').value,note:$('#p_note').value.trim(),rateManual:S.rateManual,items:lines};
  try{
    if(S.editingId)await api('/api/purchases/'+S.editingId,{method:'PUT',body:JSON.stringify(body)});
    else await api('/api/purchases',{method:'POST',body:JSON.stringify(body)});
    toast(S.editingId?'采购单已更新':'采购单已录入,库存已自动生成');
    closeDrawer();await loadData();
  }catch(e){}
}
function openSale(s,preselectId){
  S.drawerType='sale';S.editingId=s?.id||null;
  $('#drawerTitle').textContent=s?'编辑销售单':'开销售单';
  $('#itemForm').innerHTML=saleFormHTML(s);
  S.formSaleLines=s?s.items.map(i=>Object.assign({},i)):(preselectId?[{inventoryId:preselectId,salePrice:''}]:[{inventoryId:'',salePrice:''}]);
  renderSaleLines();
  $('#addSaleLineBtn').onclick=()=>{readSaleLines();S.formSaleLines.push({inventoryId:'',salePrice:''});renderSaleLines();};
  const rows=$('#saleLineRows');
  rows.addEventListener('click',e=>{
    const del=e.target.closest('[data-delsale]');
    if(del){readSaleLines();S.formSaleLines.splice(Number(del.dataset.delsale),1);if(!S.formSaleLines.length)S.formSaleLines.push({inventoryId:'',salePrice:''});renderSaleLines();return;}
    const it=e.target.closest('.pick-item');
    if(it){e.preventDefault();pickInv(Number(it.dataset.pickidx),it.dataset.pickid);}
  });
  rows.addEventListener('mousedown',e=>{const it=e.target.closest('.pick-item');if(it)e.preventDefault();});
  rows.addEventListener('focusin',e=>{const inp=e.target.closest('.pick-input');if(inp)renderPickList(Number(inp.dataset.pick));});
  rows.addEventListener('input',e=>{
    const inp=e.target.closest('.pick-input');
    if(inp){
      const idx=Number(inp.dataset.pick);
      const curId=$(`[data-idx="${idx}"] [data-sf="inventoryId"]`)?.value||'';
      if(curId){const sel=S.inventory.find(x=>x.id===curId);if(sel&&inp.value.trim().toLowerCase()!==invLabel(sel).toLowerCase()){S.formSaleLines[idx].inventoryId='';const h=$(`[data-idx="${idx}"] [data-sf="inventoryId"]`);if(h)h.value='';calcSalePreview();}}
      renderPickList(idx);return;
    }
    calcSalePreview();
  });
  rows.addEventListener('change',calcSalePreview);
  rows.addEventListener('focusout',e=>{const inp=e.target.closest('.pick-input');if(inp){const idx=Number(inp.dataset.pick);setTimeout(()=>{const box=$(`[data-picklist="${idx}"]`);if(box)box.classList.remove('show');},250);}});
  $('#s_shippingFee').addEventListener('input',calcSalePreview);
  $('#drawer').classList.add('open');$('#overlay').classList.add('show');
}
async function saveSale(){
  readSaleLines();
  const items=S.formSaleLines.filter(l=>l.inventoryId).map(l=>({inventoryId:l.inventoryId,salePrice:l.salePrice}));
  if(!items.length){toast('请选择至少一件商品');return;}
  if(items.some(i=>!i.salePrice||Number(i.salePrice)<=0)){toast('请为每件商品填写售价');return;}
  const body={orderNo:$('#s_orderNo').value.trim(),date:$('#s_date').value,platform:$('#s_platform').value,buyer:$('#s_buyer').value.trim(),shippingFee:$('#s_shippingFee').value,note:$('#s_note').value.trim(),items};
  try{
    if(S.editingId)await api('/api/sales/'+S.editingId,{method:'PUT',body:JSON.stringify(body)});
    else await api('/api/sales',{method:'POST',body:JSON.stringify(body)});
    toast(S.editingId?'销售单已更新':'销售单已创建,库存状态已更新');
    closeDrawer();await loadData();
  }catch(e){}
}
function openInventoryEdit(v){
  S.drawerType='inventory';S.editingId=v.id;
  $('#drawerTitle').textContent='编辑库存件';
  const cats=S.config.categories||[];
  const catList=v.category&&!cats.includes(v.category)?[v.category,...cats]:cats;
  const catOpts=catList.map(c=>`<option value="${esc(c)}" ${v.category===c?'selected':''}>${esc(c)}</option>`).join('');
  const gOpts=['男','女','m','w','M','W','中性'];
  const gSel=v.gender&&!gOpts.includes(v.gender)?[v.gender]:gOpts;
  // 表单里显示基础成本(不含差旅分摊),避免仅改名称时把差旅费重复写进基础成本
  const baseCost=v.baseCost!=null?v.baseCost:v.unitCost;
  const tripShare=num(v.tripShare||0);
  $('#itemForm').innerHTML=`<div class="form-section"><div class="form-section-title"><span class="sec-num">1</span>单件信息</div><div class="field-grid">
    <div class="field full"><label>商品名称</label><input id="i_name" value="${esc(v.name)}"></div>
    <div class="field"><label>品牌</label><input id="i_brand" value="${esc(v.brand||'')}"></div>
    <div class="field"><label>分类</label><select id="i_category"><option value="">未分类</option>${catOpts}</select></div>
    <div class="field"><label>货号</label><input id="i_itemNo" value="${esc(v.itemNo||'')}" placeholder="如 45470 / X000010609"></div>
    <div class="field"><label>性别</label><select id="i_gender"><option value="">—</option>${gSel.map(g=>`<option value="${esc(g)}" ${v.gender===g?'selected':''}>${esc(g)}</option>`).join('')}</select></div>
    <div class="field"><label>颜色</label><input id="i_color" value="${esc(v.color||'')}" placeholder="如 动力白/DYWH"></div>
    <div class="field"><label>尺码</label><input id="i_size" value="${esc(v.size||'')}" placeholder="如 M / L12-14"></div>
    <div class="field full"><label>基础成本(¥)</label><input type="number" step="any" id="i_unitCost" value="${baseCost}"><div class="hint">${tripShare?`另含差旅分摊 ${fmt(tripShare)},当前单件总成本 ${fmt(v.unitCost)};`:''}仅改动此项才会覆盖基础成本,手动修改后重新编辑采购单也不会覆盖此值</div></div>
  </div></div><p style="font-size:12px;color:var(--muted)">来源:${esc(v.store||'—')} · 购买于 ${esc(v.purchasedAt||'—')} · 第${v.unitIndex}件</p>`;
  $('#drawer').classList.add('open');$('#overlay').classList.add('show');
}
async function saveInventory(){
  const cur=S.inventory.find(x=>x.id===S.editingId);
  const body={name:$('#i_name').value.trim(),brand:$('#i_brand').value.trim(),category:$('#i_category').value,
    itemNo:$('#i_itemNo')?.value.trim()||'',gender:$('#i_gender')?.value||'',color:$('#i_color')?.value.trim()||'',size:$('#i_size')?.value.trim()||''};
  if(!body.name){toast('请填写商品名称');return;}
  const costRaw=$('#i_unitCost').value;
  if(costRaw===''||!isFinite(Number(costRaw))||Number(costRaw)<0){toast('基础成本必须是非负数字');return;}
  // 只有显式改动基础成本才提交 unitCost,避免普通编辑重复叠加差旅分摊
  if(cur && Math.abs(Number(costRaw)-Number(cur.baseCost!=null?cur.baseCost:cur.unitCost))>0.0001) body.unitCost=costRaw;
  try{await api('/api/inventory/'+S.editingId,{method:'PUT',body:JSON.stringify(body)});toast('已保存');closeDrawer();await loadData();}catch(e){}
}
function closeDrawer(){$('#drawer').classList.remove('open');if(!$('#modal').classList.contains('show'))$('#overlay').classList.remove('show');}

// ─────────── 通用弹窗 ───────────
function openModal(title,bodyHtml,onOk,okLabel,hideCancel){
  $('#modalTitle').textContent=title;$('#modalBody').innerHTML=bodyHtml;
  $('#modalOk').textContent=okLabel||'确认';$('#modalCancel').style.display=hideCancel?'none':'';
  S.modalAction=onOk;$('#modal').classList.add('show');$('#overlay').classList.add('show');
}
function closeModal(){$('#modal').classList.remove('show');if(!$('#drawer').classList.contains('open'))$('#overlay').classList.remove('show');}
function confirmAction(title,text,onOk,label){openModal(title,`<p style="color:var(--muted);line-height:1.6;margin:0">${text}</p>`,onOk,label||'确认删除');}

// ─────────── 视图事件 ───────────
function bindViewEvents(){
  $$('[data-filter]').forEach(b=>b.onclick=()=>{S.filter=b.dataset.filter;render();});
  $$('[data-groupmode]').forEach(b=>b.onclick=()=>{S.groupMode=b.dataset.groupmode==='merge';render();});
  $$('[data-toggle-group]').forEach(b=>b.onclick=()=>{const k=b.dataset.toggleGroup;if(S.expanded.has(k))S.expanded.delete(k);else S.expanded.add(k);render();});
  $$('[data-go]').forEach(b=>b.onclick=()=>switchView(b.dataset.go));
  $$('[data-action="new-purchase"]').forEach(b=>b.onclick=()=>openPurchase(null));
  $$('[data-action="new-sale"]').forEach(b=>b.onclick=()=>openSale(null));
  $$('[data-action="new-trip"]').forEach(b=>b.onclick=()=>openTrip(null));
  $$('[data-edit-trip]').forEach(b=>b.onclick=()=>{const t=S.trips.find(x=>x.id===b.dataset.editTrip);openTrip(t);});
  $$('[data-del-trip]').forEach(b=>b.onclick=()=>{const t=S.trips.find(x=>x.id===b.dataset.delTrip);confirmAction('删除出差',`确定删除「${esc(t.name)}」?关联的采购单会保留,但不再分摊这次差旅费,成本将重新计算。`,async()=>{try{await api('/api/trips/'+t.id,{method:'DELETE'});toast('出差已删除,成本已重算');await loadData();}catch(e){}},'确认删除');});
  $$('[data-view-purchases-of-trip]').forEach(b=>b.onclick=()=>{S.search='';S.tripFilter=b.dataset.viewPurchasesOfTrip;switchView('purchases');});
  $$('[data-edit-purchase]').forEach(b=>b.onclick=()=>{const p=S.purchases.find(x=>x.id===b.dataset.editPurchase);openPurchase(p);});
  $$('[data-del-purchase]').forEach(b=>b.onclick=()=>{const p=S.purchases.find(x=>x.id===b.dataset.delPurchase);confirmAction('删除采购单',`确定删除「${esc(p.store||'该采购单')}」及其未售库存?已售商品需先删除对应销售单。`,async()=>{try{await api('/api/purchases/'+p.id,{method:'DELETE'});toast('已删除');await loadData();}catch(e){}});});
  $$('[data-sale-one]').forEach(b=>b.onclick=()=>openSale(null,b.dataset.saleOne));
  $$('[data-edit-inv]').forEach(b=>b.onclick=()=>{const v=S.inventory.find(x=>x.id===b.dataset.editInv);openInventoryEdit(v);});
  $$('[data-del-inv]').forEach(b=>b.onclick=()=>{const v=S.inventory.find(x=>x.id===b.dataset.delInv);confirmAction('删除库存件',`确定删除「${esc(v.name)}」第${v.unitIndex}件?`,async()=>{try{await api('/api/inventory/'+v.id,{method:'DELETE'});toast('已删除');await loadData();}catch(e){}});});
  $$('[data-edit-sale]').forEach(b=>b.onclick=()=>{const s=S.sales.find(x=>x.id===b.dataset.editSale);openSale(s);});
  $$('[data-del-sale]').forEach(b=>b.onclick=()=>{const s=S.sales.find(x=>x.id===b.dataset.delSale);confirmAction('删除销售单',`确定删除订单「${esc(s.orderNo||'未填单号')}」?相关商品将恢复为在库状态。`,async()=>{try{await api('/api/sales/'+s.id,{method:'DELETE'});toast('已删除,库存已恢复');await loadData();}catch(e){}});});
  const si=$('#searchInput');if(si){let t;si.oninput=e=>{clearTimeout(t);const v=e.target.value;t=setTimeout(()=>{S.search=v;render();const n=$('#searchInput');if(n){n.focus();n.setSelectionRange(v.length,v.length);}},250);};}
  const tf=$('#tripFilter');if(tf)tf.onchange=e=>{S.tripFilter=e.target.value;render();};
  const sf=$('#sizeFilter');if(sf)sf.onchange=e=>{S.sizeFilter=e.target.value;render();};
  const gf=$('#genderFilter');if(gf)gf.onchange=e=>{S.genderFilter=e.target.value;render();};
  const csf=$('#clearSpecFilter');if(csf)csf.onclick=()=>{S.sizeFilter='';S.genderFilter='';render();};
  $$('[data-action="save-rates"]').forEach(b=>b.onclick=async()=>{const currencies=(S.config.currencies||[]).map(c=>Object.assign({},c,{rate:num($(`[data-rate="${c.code}"]`)?.value)}));try{const d=await api('/api/config',{method:'PUT',body:JSON.stringify({currencies})});S.config=d.config;toast('汇率已保存');render();}catch(e){}});
  $$('[data-action="export"]').forEach(b=>b.onclick=()=>{window.location.href='/api/export';toast('备份已开始下载');});
  $$('[data-action="import"]').forEach(b=>b.onclick=()=>{const mode=b.dataset.mode;const f=$('#importFile');f.onchange=()=>{const file=f.files[0];if(!file)return;const reader=new FileReader();reader.onload=ev=>{try{const payload=JSON.parse(ev.target.result);openModal('确认导入',`<p style="color:var(--muted);line-height:1.6;margin:0">将导入数据(${mode==='replace'?'覆盖模式:替换全部数据':'合并模式:保留现有数据'})。确定继续?</p>`,async()=>{try{await api('/api/import',{method:'POST',body:JSON.stringify({purchases:payload.purchases,inventory:payload.inventory,sales:payload.sales,trips:payload.trips,items:payload.items,config:payload.config,mode})});toast('导入成功');await loadData();}catch(e){}},'确认导入');}catch(e){toast('文件格式错误');}};reader.readAsText(file);f.value='';};f.click();});
}

// ─────────── 全局事件 ───────────
function initEvents(){
  $$('.nav-item').forEach(b=>b.onclick=()=>switchView(b.dataset.view));
  $('#addBtnTop').onclick=()=>{if(S.view==='sales')openSale(null);else if(S.view==='trips')openTrip(null);else openPurchase(null);};
  $('#drawerClose').onclick=closeDrawer;$('#drawerCancel').onclick=closeDrawer;
  $('#drawerSave').onclick=()=>{if(S.drawerType==='purchase')savePurchase();else if(S.drawerType==='sale')saveSale();else if(S.drawerType==='inventory')saveInventory();else if(S.drawerType==='trip')saveTrip();};
  $('#menuBtn').onclick=()=>{$('#sidebar').classList.add('open');$('#overlay').classList.add('show');};
  $('#overlay').onclick=()=>{closeSidebar();closeDrawer();closeModal();};
  $('#modalClose').onclick=closeModal;$('#modalCancel').onclick=closeModal;
  $('#modalOk').onclick=async()=>{closeModal();if(S.modalAction)await S.modalAction();};
  window.addEventListener('keydown',e=>{if(e.key==='Escape'){closeDrawer();closeModal();closeSidebar();}});
}
initEvents();
loadData().catch(e=>{$('#content').innerHTML=`<div class="empty"><h3>加载失败</h3><p>${esc(e.message)} · 请确认本地服务正在运行</p></div>`;});
