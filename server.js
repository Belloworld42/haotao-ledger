/**
 * 海淘利润账本 — 本地局域网服务 (v3 三层模型 + 出差成本)
 * 零依赖:仅使用 Node.js 内置模块,无需 npm install
 * 模型:出差(差旅费用) → 采购单(多品类明细,关联出差) → 逐件库存 → 销售订单(一单多件)
 * 差旅费用按采购件数平均分摊到库存件成本,利润自动扣除差旅
 * 数据存于 data/ 目录 JSON 文件,同一 WiFi 下 Mac / iPhone 均可访问
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const PURCHASES_FILE = path.join(DATA_DIR, 'purchases.json');
const INVENTORY_FILE = path.join(DATA_DIR, 'inventory.json');
const SALES_FILE = path.join(DATA_DIR, 'sales.json');
const TRIPS_FILE = path.join(DATA_DIR, 'trips.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const RATE_CACHE_FILE = path.join(DATA_DIR, 'rates-cache.json');
const LEGACY_FILE = path.join(DATA_DIR, 'items.json');
const PORT = Number(process.env.PORT) || 3789;

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(PUBLIC_DIR)) fs.mkdirSync(PUBLIC_DIR, { recursive: true });

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function bad(message) { return new HttpError(400, message); }
function isNum(v) { return v !== '' && v !== null && v !== undefined && typeof v !== 'boolean' && Number.isFinite(Number(v)); }
function parseNum(v, label, opts = {}) {
  if (!isNum(v)) throw bad(`${label}必须是有效数字`);
  const n = Number(v);
  if (opts.min !== undefined && n < opts.min) throw bad(`${label}不能小于 ${opts.min}`);
  if (opts.max !== undefined && n > opts.max) throw bad(`${label}不能大于 ${opts.max}`);
  if (opts.int && !Number.isInteger(n)) throw bad(`${label}必须是整数`);
  return n;
}
function readJSON(file, fallback, fatal = false) {
  try {
    if (!fs.existsSync(file)) return fallback;
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Array.isArray(fallback) && !Array.isArray(data)) throw new Error('应为数组');
    return data;
  } catch (e) {
    console.error('[读取失败]', file, e.message);
    if (fatal) throw new Error(`数据文件损坏，已中止启动以防覆盖: ${file} (${e.message})`);
    return fallback;
  }
}
function writeJSON(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}
function genId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function num(v) { const n = Number(v); return isFinite(n) ? n : 0; }
function round2(n) { return Math.round(n * 100) / 100; }
const CORE_FILES = () => [[PURCHASES_FILE, purchases], [INVENTORY_FILE, inventory], [SALES_FILE, sales], [TRIPS_FILE, trips]];
/** 若上次写入中断留下半截文件，从 .bak 恢复；清理未完成的 .tmp */
function recoverBackups() {
  [PURCHASES_FILE, INVENTORY_FILE, SALES_FILE, TRIPS_FILE].forEach(f => {
    if (fs.existsSync(f + '.tmp')) { try { fs.unlinkSync(f + '.tmp'); } catch (e) {} }
    if (!fs.existsSync(f) && fs.existsSync(f + '.bak')) {
      fs.copyFileSync(f + '.bak', f);
      console.warn('[恢复] 从备份还原缺失数据文件:', f);
    }
  });
}
/** 先写齐全部临时文件再依次替换，并为每个文件保留上一版 .bak */
function saveAll() {
  const files = CORE_FILES();
  files.forEach(([f, data]) => fs.writeFileSync(f + '.tmp', JSON.stringify(data, null, 2), 'utf8'));
  files.forEach(([f]) => {
    if (fs.existsSync(f)) fs.copyFileSync(f, f + '.bak');
    fs.renameSync(f + '.tmp', f);
  });
}
/** 导入/覆盖前的自动快照（仅保留最近 5 份，存于 data/backups） */
function snapshotBeforeImport() {
  const dir = path.join(DATA_DIR, 'backups');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(dir, `before-import-${stamp}.json`);
  fs.writeFileSync(file, JSON.stringify({ app: '海淘利润账本', snapshotAt: new Date().toISOString(),
    purchases, inventory, sales, trips, config }, null, 2), 'utf8');
  const old = fs.readdirSync(dir).filter(n => n.startsWith('before-import-') && n.endsWith('.json')).sort();
  while (old.length > 5) { try { fs.unlinkSync(path.join(dir, old.shift())); } catch (e) {} }
  return file;
}

const DEFAULT_CONFIG = {
  currencies: [
    { code: 'USD', name: '美元', rate: 7.15 }, { code: 'EUR', name: '欧元', rate: 7.75 },
    { code: 'JPY', name: '日元', rate: 0.048 }, { code: 'GBP', name: '英镑', rate: 9.1 },
    { code: 'HKD', name: '港币', rate: 0.92 }, { code: 'AUD', name: '澳元', rate: 4.7 },
    { code: 'SGD', name: '新加坡元', rate: 5.35 }, { code: 'KRW', name: '韩元', rate: 0.0052 },
    { code: 'CHF', name: '瑞士法郎', rate: 8.1 }, { code: 'CAD', name: '加元', rate: 5.2 },
    { code: 'THB', name: '泰铢', rate: 0.21 }, { code: 'NZD', name: '新西兰元', rate: 4.3 },
    { code: 'DKK', name: '丹麦克朗', rate: 1.04 }, { code: 'SEK', name: '瑞典克朗', rate: 0.68 },
    { code: 'NOK', name: '挪威克朗', rate: 0.66 }, { code: 'MYR', name: '马来西亚林吉特', rate: 1.55 },
    { code: 'VND', name: '越南盾', rate: 0.00029 }, { code: 'TWD', name: '新台币', rate: 0.22 },
    { code: 'MOP', name: '澳门元', rate: 0.89 },
    { code: 'CNY', name: '人民币', rate: 1 }
  ],
  platforms: ['闲鱼', '转转', '得物', '小红书', '朋友圈', '其他'],
  // 含从尺码表导入的实际类别，保留原始名称不做归一化
  categories: ['包袋', '服饰', '服装', '鞋履', 'shoe', '美妆护肤', '唇', '唇釉', '眼影',
    '香水', 'mku', 'skc', '电子产品', '手表珠宝', '母婴', '其他']
};

// ─────────── 数据 ───────────
recoverBackups();
let purchases = readJSON(PURCHASES_FILE, [], true);
let inventory = readJSON(INVENTORY_FILE, [], true);
let sales = readJSON(SALES_FILE, [], true);
let trips = readJSON(TRIPS_FILE, [], true);
const savedConfig = readJSON(CONFIG_FILE, {});
config = Object.assign({}, DEFAULT_CONFIG, savedConfig);
// 币种按 code 合并:保留用户改过的备用汇率,同时补齐新增币种
const savedRates = {};
(savedConfig.currencies || []).forEach(c => { if (c && c.code) savedRates[c.code] = c; });
config.currencies = DEFAULT_CONFIG.currencies.map(c => Object.assign({}, c, savedRates[c.code] || {}));
(savedConfig.currencies || []).forEach(c => { if (c && c.code && !config.currencies.some(x => x.code === c.code)) config.currencies.push(c); });

// 旧版本 items.json 迁移:每条旧记录 → 一个采购单 + 一件库存(有售则再生成销售单)
function migrateLegacy() {
  const legacy = readJSON(LEGACY_FILE, []);
  if (!Array.isArray(legacy) || legacy.length === 0) return;
  console.log(`[迁移] 检测到 ${legacy.length} 条旧数据,正在转换为新模型...`);
  legacy.forEach(it => {
    const pid = genId();
    const p = {
      id: pid, date: it.purchaseDate || new Date().toISOString().slice(0, 10),
      country: it.country || '', store: it.store || '', currency: it.currency || 'CNY',
      exchangeRate: num(it.exchangeRate) || 1, discount: num(it.discount) || 100,
      refundCurrency: it.refundCurrency || it.currency || 'CNY', refundRate: num(it.refundRate) || num(it.exchangeRate) || 1,
      taxRefund: num(it.taxRefund), shippingFee: num(it.shippingFee), otherCost: num(it.otherCost),
      note: it.note || '', rateManual: !!it.rateManual, createdAt: it.createdAt || new Date().toISOString(),
      items: [{ id: genId(), name: it.name || '未命名', brand: it.brand || '', category: it.category || '',
        image: it.image || '', unitPrice: num(it.originalPrice), quantity: 1, note: '' }]
    };
    purchases.push(p);
    invFromPurchase(p).forEach(v => inventory.push(v));
    if (it.status === 'sold') {
      const v = inventory.find(x => x.purchaseId === p.id);
      const sid = genId();
      sales.push({ id: sid, orderNo: '', date: it.saleDate || p.date, platform: it.platform || '',
        buyer: '', shippingFee: num(it.platformFee), note: '', createdAt: new Date().toISOString(),
        items: [{ inventoryId: v.id, name: v.name, unitCost: v.unitCost, salePrice: num(it.salePrice) }] });
      v.status = 'sold'; v.soldIn = sid;
    }
  });
  saveAll();
  console.log('[迁移] 完成');
}
function saveAll() {
  writeJSON(PURCHASES_FILE, purchases);
  writeJSON(INVENTORY_FILE, inventory);
  writeJSON(SALES_FILE, sales);
  writeJSON(TRIPS_FILE, trips);
}

/**
 * 差旅成本分摊重算(按件数平均)。
 * 每件库存成本 = 基础货值成本(baseCost) + 所属出差的人均差旅分摊(tripShare)。
 * 每次出差的总费用(各笔外币 × 汇率之和) ÷ 该出差关联采购的所有库存件数 = 每件分摊。
 * 已售件也参与分摊,并同步销售单里的成本快照,使利润真实扣除差旅。
 */
function recalcTripShares() {
  // 1) 先把所有库存件重置为基础成本
  inventory.forEach(v => {
    if (v.baseCost == null) v.baseCost = v.unitCost != null ? v.unitCost : 0;
    v.tripShare = 0;
    v.unitCost = round2(num(v.baseCost));
  });
  // 2) 逐次出差计算分摊
  trips.forEach(t => {
    const totalCNY = (t.expenses || []).reduce((s, e) => s + num(e.amount) * num(e.rate || 1), 0);
    const pids = new Set(purchases.filter(p => p.tripId === t.id).map(p => p.id));
    const vs = inventory.filter(v => pids.has(v.purchaseId));
    if (!vs.length || !totalCNY) return;
    const per = totalCNY / vs.length;           // 精确值,最后一件用余数补齐保证总额一致
    let allocated = 0;
    vs.forEach((v, i) => {
      const share = i === vs.length - 1 ? round2(totalCNY - allocated) : round2(per);
      v.tripShare = share;
      v.unitCost = round2(num(v.baseCost) + share);
      allocated = round2(allocated + share);
    });
  });
  // 3) 同步销售单成本快照
  sales.forEach(s => s.items.forEach(si => {
    const v = inventory.find(x => x.id === si.inventoryId);
    if (v) si.unitCost = v.unitCost;
  }));
}

migrateLegacy();
// 兼容旧数据:为没有 baseCost 的库存件补上(首次启动)
recalcTripShares();

// ─────────── 汇率模块 ───────────
let rateCache = readJSON(RATE_CACHE_FILE, {});
const rateInflight = new Map();
function saveRateCache() { writeJSON(RATE_CACHE_FILE, rateCache); }

async function fetchFromSource(code, date) {
  const c = code.toLowerCase();
  const isDate = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const candidates = isDate ? [date, 'latest'] : ['latest'];
  let lastErr = '';
  for (const d of candidates) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 9000);
      const url = `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${d}/v1/currencies/${c}.json`;
      const resp = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!resp.ok) { lastErr = `数据源返回 ${resp.status}`; continue; }
      const data = await resp.json();
      const val = data && data[c] && data[c].cny;
      if (!val || !isFinite(val)) { lastErr = '汇率数据缺失'; continue; }
      return { rate: Number(Number(val).toPrecision(9)), actualDate: data.date || d,
        requestedDate: date, isLatestFallback: d === 'latest' && isDate && data.date !== date };
    } catch (e) { lastErr = e.name === 'AbortError' ? '请求超时' : e.message; }
  }
  throw new Error(lastErr || '汇率获取失败');
}
async function getRate(codeInput, dateInput) {
  const code = String(codeInput || '').toUpperCase().trim();
  if (!/^[A-Z]{3}$/.test(code)) throw new Error('币种代码无效');
  const known = (config.currencies || []).map(c => c.code);
  if (known.length && !known.includes(code)) throw new Error('暂不支持该币种');
  if (code === 'CNY') return { code, rate: 1, actualDate: dateInput, requestedDate: dateInput, isLatestFallback: false, source: 'fixed' };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateInput || '') ? dateInput : new Date().toISOString().slice(0, 10);
  const key = code + '_' + date;
  if (rateCache[key] && rateCache[key].rate) return Object.assign({}, rateCache[key], { code, source: 'cache' });
  if (rateInflight.has(key)) return rateInflight.get(key);
  const p = fetchFromSource(code, date)
    .then(r => { const result = Object.assign({ code, source: 'network' }, r); rateCache[key] = result; saveRateCache(); return result; })
    .finally(() => rateInflight.delete(key));
  rateInflight.set(key, p);
  return p;
}

// ─────────── 成本分摊算法 ───────────
/**
 * 采购单整单费用按明细金额比例分摊,算出每行单件成本。
 * 1) 每行外币小计 = 单价 × 数量
 * 2) 整单折后 = 外币总计 × 折扣%;每行折后按占比
 * 3) 整单退税(外币)按各行折后金额比例分摊 → 各行退税后外币
 * 4) 各行退税后外币 × 汇率 = 各行人民币货值
 * 5) 整单附加费用(运费+其他,人民币)按各行人民币货值比例分摊
 * 6) 单件成本 = (行人民币货值 + 分摊费用) / 数量
 * 边界:总额为 0 时按数量比例分摊
 */
function calcPurchase(p) {
  const lines = (p.items || []).map(l => Object.assign({}, l, {
    unitPrice: num(l.unitPrice), quantity: Math.max(1, Math.floor(num(l.quantity) || 1))
  }));
  const discount = num(p.discount) > 0 ? num(p.discount) / 100 : 1;
  const rate = num(p.exchangeRate);
  const refundCurrency = p.refundCurrency || p.currency || 'CNY';
  // 退税币种与购买币种一致时沿用购买汇率;不一致时用独立的退税汇率
  const refundRate = refundCurrency === p.currency ? rate : num(p.refundRate);
  const taxRefund = num(p.taxRefund);
  // 把退税金额折算成购买币种等价额,再按原逻辑分摊
  const refundEquiv = rate > 0 ? taxRefund * refundRate / rate : 0;
  const addCost = num(p.shippingFee) + num(p.otherCost);

  const foreignTotal = lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
  const afterDiscountTotal = foreignTotal * discount;
  const qtyTotal = lines.reduce((s, l) => s + l.quantity, 0);

  // 各行折后金额
  const perLineAfterDisc = lines.map(l => l.unitPrice * l.quantity * discount);
  // 退税分摊
  const perLineRefund = perLineAfterDisc.map(v => afterDiscountTotal > 0 ? refundEquiv * (v / afterDiscountTotal) : refundEquiv / (lines.length || 1));
  // 各行退税后人民币货值
  const perLineCNY = perLineAfterDisc.map((v, i) => Math.max(0, v - perLineRefund[i]) * rate);
  const cnyTotal = perLineCNY.reduce((s, v) => s + v, 0);
  // 附加费用分摊
  const perLineFee = perLineCNY.map(v => cnyTotal > 0 ? addCost * (v / cnyTotal) : addCost / (lines.length || 1));

  const result = lines.map((l, i) => {
    const lineCost = perLineCNY[i] + perLineFee[i];
    return Object.assign({}, l, {
      lineForeign: round2(l.unitPrice * l.quantity),
      lineAfterDiscount: round2(perLineAfterDisc[i]),
      lineRefund: round2(perLineRefund[i]),
      lineCNY: round2(perLineCNY[i]),
      lineFee: round2(perLineFee[i]),
      lineCost: round2(lineCost),
      unitCost: round2(lineCost / l.quantity)
    });
  });
  return {
    lines: result,
    summary: {
      foreignTotal: round2(foreignTotal), afterDiscount: round2(afterDiscountTotal),
      currency: p.currency || 'CNY', refundCurrency, refundRate: round2(refundRate),
      taxRefund: round2(taxRefund), refundCNY: round2(taxRefund * refundRate),
      cnyGoods: round2(cnyTotal), addCost: round2(addCost),
      totalCost: round2(cnyTotal + addCost), totalQty: qtyTotal
    }
  };
}

/** 由采购单生成逐件库存 */
function invFromPurchase(p) {
  const calc = calcPurchase(p);
  const out = [];
  calc.lines.forEach((ln, li) => {
    for (let n = 0; n < ln.quantity; n++) {
      out.push({
        id: genId(), purchaseId: p.id, lineId: ln.id, lineIndex: li, unitIndex: n + 1,
        name: ln.name, brand: ln.brand || '', category: ln.category || '', image: ln.image || '',
        gender: ln.gender || '', color: ln.color || '', size: ln.size || '', itemNo: ln.itemNo || '', note: ln.note || '',
        unitCost: ln.unitCost, baseCost: ln.unitCost, tripShare: 0,
        purchasedAt: p.date, store: p.store || '', country: p.country || '',
        status: 'available', soldIn: null, createdAt: new Date().toISOString()
      });
    }
  });
  return out;
}

/** 编辑采购单后,按新明细数量调整库存件(增加则补件,减少则删除多余的未售件) */
function syncInventoryLines(p) {
  (p.items || []).forEach(ln => {
    ln.quantity = Math.max(1, Math.floor(num(ln.quantity) || 1));
    const vs = inventory.filter(v => v.purchaseId === p.id && v.lineId === ln.id);
    const soldOnes = vs.filter(v => v.status === 'sold');
    const availableOnes = vs.filter(v => v.status === 'available');
    const need = ln.quantity - soldOnes.length;
    if (need > availableOnes.length) {
      // 补件
      for (let i = availableOnes.length; i < need; i++) {
        inventory.push({ id: genId(), purchaseId: p.id, lineId: ln.id,
          lineIndex: p.items.indexOf(ln), unitIndex: soldOnes.length + i + 1,
          name: ln.name, brand: ln.brand || '', category: ln.category || '', image: ln.image || '',
          gender: ln.gender || '', color: ln.color || '', size: ln.size || '', itemNo: ln.itemNo || '', note: ln.note || '',
          unitCost: 0, baseCost: 0, tripShare: 0, purchasedAt: p.date, store: p.store || '', country: p.country || '',
          status: 'available', soldIn: null, createdAt: new Date().toISOString() });
      }
    } else if (need < availableOnes.length) {
      // 删除多余的未售件(从后往前)
      let toRemove = availableOnes.length - need;
      for (let i = availableOnes.length - 1; i >= 0 && toRemove > 0; i--, toRemove--) {
        inventory = inventory.filter(x => x.id !== availableOnes[i].id);
      }
    }
  });
  // 清除已不存在的明细行对应的库存件(仅未售)
  const lineIds = new Set((p.items || []).map(l => l.id));
  inventory = inventory.filter(v => v.purchaseId !== p.id || v.status === 'sold' || lineIds.has(v.lineId));
}

/** 重新计算采购单对应库存件的成本(保留状态与销售关联) */
function refreshInventoryForPurchase(p) {
  const calc = calcPurchase(p);
  const costMap = {};
  calc.lines.forEach(ln => { costMap[ln.id] = ln.unitCost; });
  const overrides = p.overrides || {};
  inventory.forEach(v => {
    if (v.purchaseId === p.id) {
      if (costMap[v.lineId] != null) {
        // baseCost 是单件基础货值成本(手动改过的单件成本优先),差旅分摊由 recalcTripShares 叠加
        v.baseCost = overrides[v.id] != null ? num(overrides[v.id]) : costMap[v.lineId];
        v.name = (calc.lines.find(l => l.id === v.lineId) || {}).name || v.name;
        v.category = (calc.lines.find(l => l.id === v.lineId) || {}).category || v.category;
        v.brand = (calc.lines.find(l => l.id === v.lineId) || {}).brand || v.brand;
        v.image = (calc.lines.find(l => l.id === v.lineId) || {}).image || v.image;
        const srcLine = calc.lines.find(l => l.id === v.lineId) || {};
        if (srcLine.gender !== undefined) v.gender = srcLine.gender;
        if (srcLine.color !== undefined) v.color = srcLine.color;
        if (srcLine.size !== undefined) v.size = srcLine.size;
        if (srcLine.itemNo !== undefined) v.itemNo = srcLine.itemNo;
        if (srcLine.note !== undefined) v.note = srcLine.note;
        v.purchasedAt = p.date; v.store = p.store || ''; v.country = p.country || '';
      }
    }
  });
  recalcTripShares();   // 统一由重算函数叠加差旅分摊并同步销售快照
}

/** 计算单个销售订单(订单级费用按售价比例分摊到各行) */
function calcSale(s) {
  const items = (s.items || []).map(si => {
    const v = inventory.find(x => x.id === si.inventoryId);
    const cost = v ? v.unitCost : num(si.unitCost);
    return { inventoryId: si.inventoryId, name: si.name || (v ? v.name : ''), unitCost: cost, salePrice: num(si.salePrice) };
  });
  const totalSale = items.reduce((a, b) => a + b.salePrice, 0);
  const totalCost = items.reduce((a, b) => a + b.unitCost, 0);
  const fee = num(s.shippingFee);
  const profit = round2(totalSale - fee - totalCost);
  const rows = items.map(it => {
    const feeShare = totalSale > 0 ? fee * (it.salePrice / totalSale) : 0;
    return Object.assign({}, it, { feeShare: round2(feeShare), rowProfit: round2(it.salePrice - feeShare - it.unitCost) });
  });
  return { rows, totalSale: round2(totalSale), totalCost: round2(totalCost), fee: round2(fee), profit,
    profitRate: totalSale > 0 ? round2(profit / totalSale * 100) : 0 };
}

function getStats() {
  const totalQty = inventory.length;
  const availableQty = inventory.filter(v => v.status === 'available').length;
  const soldQty = inventory.filter(v => v.status === 'sold').length;
  const totalInvest = round2(inventory.reduce((s, v) => s + v.unitCost, 0));
  const inventoryValue = round2(inventory.filter(v => v.status === 'available').reduce((s, v) => s + v.unitCost, 0));
  let totalSales = 0, totalFees = 0, soldCost = 0, profit = 0;
  sales.forEach(s => { const c = calcSale(s); totalSales += c.totalSale; totalFees += c.fee; soldCost += c.totalCost; profit += c.profit; });
  return {
    totalQty, availableQty, soldQty, purchaseCount: purchases.length, saleCount: sales.length,
    totalInvest: round2(totalInvest), inventoryValue,
    totalSales: round2(totalSales), totalFees: round2(totalFees), soldCost: round2(soldCost),
    totalProfit: round2(profit), avgProfitRate: totalSales > 0 ? round2(profit / totalSales * 100) : 0
  };
}

/**
 * 按出差汇总统计:单次出差的差旅费、关联采购、已售收入与利润,供横向对比。
 * 利润 = 关联商品销售额 − 平台费 − 已售商品成本(已含差旅分摊)。
 * 未关联任何出差的采购归入"未归类"(单独一组,不参与出差横向对比)。
 */
function getTripStats() {
  const byTrip = trips.map(t => {
    const pids = new Set(purchases.filter(p => p.tripId === t.id).map(p => p.id));
    const vs = inventory.filter(v => pids.has(v.purchaseId));
    const vIds = new Set(vs.map(v => v.id));
    const expenseTotal = round2((t.expenses || []).reduce((s, e) => s + num(e.amount) * num(e.rate || 1), 0));
    const days = Math.max(1, Math.floor(num(t.days) || 1));
    let salesAmt = 0, fees = 0, soldCost = 0, soldQty = 0;
    sales.forEach(s => {
      const hit = s.items.filter(si => vIds.has(si.inventoryId));
      if (!hit.length) return;
      const c = calcSale(s);
      // 只统计属于本次出差的那些明细
      hit.forEach(si => {
        const v = inventory.find(x => x.id === si.inventoryId);
        salesAmt += num(si.salePrice);
        soldCost += num(v ? v.unitCost : si.unitCost);
        soldQty++;
      });
      // 平台费按命中行的售价比例分摊（c.fee 为订单实收平台费/运费，销售单无 s.fee）
      const hitSale = hit.reduce((a, b) => a + num(b.salePrice), 0);
      fees += (c.totalSale > 0 ? c.fee * hitSale / c.totalSale : 0);
    });
    const profit = round2(salesAmt - fees - soldCost);
    const invest = round2(vs.reduce((s, v) => s + num(v.unitCost), 0));
    const invValue = round2(vs.filter(v => v.status === 'available').reduce((s, v) => s + num(v.unitCost), 0));
    const byCat = {};
    (t.expenses || []).forEach(e => { const k = e.category || '其他'; byCat[k] = round2((byCat[k] || 0) + num(e.amount) * num(e.rate || 1)); });
    return {
      id: t.id, name: t.name || '未命名出差', destination: t.destination || '',
      startDate: t.startDate || '', endDate: t.endDate || '', days,
      expenseTotal, expenseByCat: byCat,
      purchaseCount: pids.size, totalQty: vs.length, soldQty, availableQty: vs.length - soldQty,
      invest, invValue, sales: round2(salesAmt), fees: round2(fees), soldCost: round2(soldCost),
      profit, profitRate: salesAmt > 0 ? round2(profit / salesAmt * 100) : 0,
      perUnitTrip: vs.length ? round2(expenseTotal / vs.length) : 0,   // 每件分摊的差旅费
      perDay: round2(expenseTotal / days)
    };
  }).sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''));

  // 未归类:没有 tripId 的采购单
  const loose = purchases.filter(p => !p.tripId);
  const looseIds = new Set(loose.map(p => p.id));
  const looseVs = inventory.filter(v => looseIds.has(v.purchaseId));
  const looseVIds = new Set(looseVs.map(v => v.id));
  let lSales = 0, lFees = 0, lCost = 0, lSold = 0;
  sales.forEach(s => {
    const hit = s.items.filter(si => looseVIds.has(si.inventoryId));
    if (!hit.length) return;
    const c = calcSale(s);
    const hitSale = hit.reduce((a, b) => a + num(b.salePrice), 0);
    hit.forEach(si => { const v = inventory.find(x => x.id === si.inventoryId); lSales += num(si.salePrice); lCost += num(v ? v.unitCost : si.unitCost); lSold++; });
    lFees += (c.totalSale > 0 ? c.fee * hitSale / c.totalSale : 0);
  });
  const unassigned = {
    purchaseCount: loose.length, totalQty: looseVs.length, soldQty: lSold,
    invest: round2(looseVs.reduce((s, v) => s + num(v.unitCost), 0)),
    sales: round2(lSales), fees: round2(lFees), soldCost: round2(lCost),
    profit: round2(lSales - lFees - lCost), expenseTotal: 0
  };
  return { trips: byTrip, unassigned };
}

function sendJSON(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let buf = '';
    req.on('data', c => { buf += c; if (buf.length > 8 * 1024 * 1024) { reject(bad('数据过大')); req.destroy(); } });
    req.on('end', () => {
      try { const data = buf ? JSON.parse(buf) : {};
        if (!data || typeof data !== 'object' || Array.isArray(data)) return reject(bad('请求体必须是 JSON 对象'));
        resolve(data);
      } catch (e) { reject(bad('JSON 格式错误')); }
    });
    req.on('error', reject);
  });
}
function checkArr(v, label, max = 5000) {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw bad(`${label}必须是数组`);
  if (v.length > max) throw bad(`${label}条数超过上限 ${max}`);
  return v;
}
function checkRecord(v, label) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw bad(`${label}必须是对象`);
}
function validatePurchaseBody(body) {
  checkRecord(body, '采购单');
  const items = checkArr(body.items, '商品明细', 500);
  if (!items.length) throw bad('采购单至少需要一个商品明细');
  items.forEach((l, i) => {
    checkRecord(l, `第 ${i + 1} 行明细`);
    if (typeof l.name !== 'string' || !l.name.trim()) throw bad(`第 ${i + 1} 行缺少商品名称`);
    parseNum(l.unitPrice, `第 ${i + 1} 行单价`, { min: 0 });
    parseNum(l.quantity, `第 ${i + 1} 行数量`, { min: 1, int: true });
  });
  if (body.discount !== undefined) parseNum(body.discount, '折扣', { min: 0.01, max: 100 });
  if (body.exchangeRate !== undefined) parseNum(body.exchangeRate, '购买币种汇率', { min: 0.0000001 });
  if (body.refundRate !== undefined) parseNum(body.refundRate, '退税币种汇率', { min: 0.0000001 });
  if (body.taxRefund !== undefined) parseNum(body.taxRefund, '退税总额', { min: 0 });
  if (body.shippingFee !== undefined) parseNum(body.shippingFee, '国际运费', { min: 0 });
  if (body.otherCost !== undefined) parseNum(body.otherCost, '其他费用', { min: 0 });
  return items;
}
function validateTripBody(body) {
  checkRecord(body, '出差记录');
  if (body.days !== undefined) parseNum(body.days, '出差天数', { min: 1, max: 3650, int: true });
  checkArr(body.expenses, '差旅费用', 500).forEach((e, i) => {
    checkRecord(e, `第 ${i + 1} 笔费用`);
    parseNum(e.amount, `第 ${i + 1} 笔费用金额`, { min: 0 });
    if (e.currency !== 'CNY' && e.rate !== undefined && e.rate !== '') parseNum(e.rate, `第 ${i + 1} 笔费用汇率`, { min: 0.0000001 });
  });
}
function validateSaleBody(body) {
  checkRecord(body, '销售订单');
  if (body.shippingFee !== undefined) parseNum(body.shippingFee, '平台费用/运费', { min: 0 });
  checkArr(body.items, '销售明细', 500).forEach((si, i) => {
    checkRecord(si, `第 ${i + 1} 行销售明细`);
    parseNum(si.salePrice, `第 ${i + 1} 行售价`, { min: 0 });
  });
}
function validateImportBody(body) {
  checkRecord(body, '备份数据');
  ['purchases', 'inventory', 'sales', 'trips', 'items'].forEach(k => checkArr(body[k], k));
  if (body.config !== undefined) checkRecord(body.config, 'config');
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    const pathname = decodeURIComponent(u.pathname);
    // 全局状态
    if (pathname === '/api/state' && req.method === 'GET') {
      return sendJSON(res, 200, { ok: true,
        purchases: purchases.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '')),
        inventory: inventory.slice().sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')),
        sales: sales.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '')),
        trips: trips.slice().sort((a, b) => (b.startDate || '').localeCompare(a.startDate || '')),
        stats: getStats(), tripStats: getTripStats(), config });
    }

    // ── 出差 ──
    if (pathname === '/api/trips' && req.method === 'POST') {
      const body = await readBody(req);
      validateTripBody(body);
      const now = new Date().toISOString();
      const t = Object.assign({}, body, { id: genId(), createdAt: now, updatedAt: now,
        expenses: (body.expenses || []).map(e => Object.assign({}, e, { id: e.id || genId() })) });
      trips.push(t);
      recalcTripShares(); saveAll();
      return sendJSON(res, 200, { ok: true, trip: t, stats: getStats(), tripStats: getTripStats() });
    }
    const tm = pathname.match(/^\/api\/trips\/([^/]+)$/);
    if (tm && req.method === 'PUT') {
      const body = await readBody(req);
      validateTripBody(body);
      const idx = trips.findIndex(t => t.id === tm[1]);
      if (idx < 0) return sendJSON(res, 404, { ok: false, error: '未找到出差记录' });
      trips[idx] = Object.assign({}, trips[idx], body, { id: tm[1], updatedAt: new Date().toISOString(),
        expenses: (body.expenses || trips[idx].expenses || []).map(e => Object.assign({}, e, { id: e.id || genId() })) });
      recalcTripShares(); saveAll();
      return sendJSON(res, 200, { ok: true, trip: trips[idx], stats: getStats(), tripStats: getTripStats() });
    }
    if (tm && req.method === 'DELETE') {
      const idx = trips.findIndex(t => t.id === tm[1]);
      if (idx < 0) return sendJSON(res, 404, { ok: false, error: '未找到出差记录' });
      trips.splice(idx, 1);
      // 关联采购单解除关联(不删除采购数据),差旅分摊归零
      purchases.forEach(p => { if (p.tripId === tm[1]) delete p.tripId; });
      recalcTripShares(); saveAll();
      return sendJSON(res, 200, { ok: true, stats: getStats(), tripStats: getTripStats() });
    }

    // ── 采购单 ──
    if (pathname === '/api/purchases' && req.method === 'POST') {
      const body = await readBody(req);
      validatePurchaseBody(body);
      const now = new Date().toISOString();
      const p = Object.assign({}, body, { id: genId(), createdAt: now, updatedAt: now,
        items: body.items.map(l => Object.assign({}, l, { id: l.id || genId() })) });
      purchases.push(p);
      invFromPurchase(p).forEach(v => inventory.push(v));
      recalcTripShares(); saveAll();
      return sendJSON(res, 200, { ok: true, purchase: p, calc: calcPurchase(p), stats: getStats() });
    }
    let m = pathname.match(/^\/api\/purchases\/([^/]+)$/);
    if (m && req.method === 'PUT') {
      const body = await readBody(req);
      const idx = purchases.findIndex(p => p.id === m[1]);
      if (idx < 0) return sendJSON(res, 404, { ok: false, error: '未找到采购单' });
      validatePurchaseBody(body);
      // 按明细行校验已售件数:已售件所在行不能删除,行数量不能低于该行已售数
      const newItems = body.items.map(l => Object.assign({}, l, { id: l.id || genId() }));
      if (new Set(newItems.map(l => l.id)).size !== newItems.length) throw bad('明细行 ID 重复');
      const soldByLine = {};
      inventory.filter(v => v.purchaseId === m[1] && v.status === 'sold')
        .forEach(v => { soldByLine[v.lineId] = (soldByLine[v.lineId] || 0) + 1; });
      for (const [lineId, soldQty] of Object.entries(soldByLine)) {
        const ln = newItems.find(x => x.id === lineId);
        if (!ln) throw bad('存在已售商品的明细行不能被删除');
        const qty = parseNum(ln.quantity, '明细行数量', { min: 1, int: true });
        if (qty < soldQty) throw bad(`「${ln.name}」已有 ${soldQty} 件售出,该行数量不能低于 ${soldQty}`);
      }
      purchases[idx] = Object.assign({}, purchases[idx], body, { id: m[1], updatedAt: new Date().toISOString(), items: newItems });
      // 调整库存件数量:按明细行逐行对齐
      syncInventoryLines(purchases[idx]);
      refreshInventoryForPurchase(purchases[idx]);
      saveAll();
      return sendJSON(res, 200, { ok: true, purchase: purchases[idx], calc: calcPurchase(purchases[idx]), stats: getStats() });
    }
    if (m && req.method === 'DELETE') {
      const idx = purchases.findIndex(p => p.id === m[1]);
      if (idx < 0) return sendJSON(res, 404, { ok: false, error: '未找到采购单' });
      const soldIn = inventory.filter(v => v.purchaseId === m[1] && v.status === 'sold').map(v => v.soldIn);
      if (soldIn.length) return sendJSON(res, 400, { ok: false, error: `该单有 ${soldIn.length} 件已售出,请先删除对应销售订单` });
      purchases.splice(idx, 1);
      inventory = inventory.filter(v => v.purchaseId !== m[1]);
      recalcTripShares(); saveAll();
      return sendJSON(res, 200, { ok: true, stats: getStats() });
    }

    // ── 库存件(单件编辑/删除) ──
    m = pathname.match(/^\/api\/inventory\/([^/]+)$/);
    if (m && req.method === 'PUT') {
      const body = await readBody(req);
      checkRecord(body, '库存件');
      if (body.unitCost !== undefined) parseNum(body.unitCost, '单件成本', { min: 0 });
      const v = inventory.find(x => x.id === m[1]);
      if (!v) return sendJSON(res, 404, { ok: false, error: '未找到库存件' });
      const allowed = ['name', 'brand', 'category', 'image', 'note', 'gender', 'color', 'size', 'itemNo'];
      allowed.forEach(k => { if (body[k] !== undefined) v[k] = body[k]; });
      // 仅当显式提交 unitCost 才覆盖基础成本；差旅分摊由 recalcTripShares 单独叠加
      if (body.unitCost !== undefined) v.baseCost = num(body.unitCost);
      // 同步采购明细的成本覆盖(基于基础成本,差旅分摊另行叠加)
      const p = purchases.find(x => x.id === v.purchaseId);
      if (p && body.unitCost !== undefined) { p.overrides = p.overrides || {}; p.overrides[v.id] = v.baseCost; }
      // 同步规格字段回采购明细(该明细对应的库存件;多件时只改当前件不走明细,避免互相覆盖)
      if (p && v.lineId) {
        const ln = p.items.find(l => l.id === v.lineId);
        if (ln && !inventory.some(x => x.purchaseId === p.id && x.lineId === v.lineId && x.id !== v.id)) {
          ['gender', 'color', 'size', 'itemNo', 'note'].forEach(k => { if (body[k] !== undefined) ln[k] = body[k]; });
        }
      }
      recalcTripShares();
      saveAll();
      return sendJSON(res, 200, { ok: true, item: v, stats: getStats() });
    }
    if (m && req.method === 'DELETE') {
      const v = inventory.find(x => x.id === m[1]);
      if (!v) return sendJSON(res, 404, { ok: false, error: '未找到库存件' });
      if (v.status === 'sold') return sendJSON(res, 400, { ok: false, error: '已售出的库存件不能单独删除,请先删除对应销售订单' });
      inventory = inventory.filter(x => x.id !== m[1]);
      recalcTripShares();
      // 同步采购单行数(减少对应明细 quantity)
      const p = purchases.find(x => x.id === v.purchaseId);
      if (p) {
        const ln = p.items.find(l => l.id === v.lineId);
        if (ln) {
          const remaining = inventory.filter(x => x.purchaseId === p.id && x.lineId === ln.id).length;
          if (remaining < 1) p.items = p.items.filter(l => l.id !== ln.id);
          else ln.quantity = remaining;
        }
      }
      saveAll();
      return sendJSON(res, 200, { ok: true, stats: getStats() });
    }

    // ── 销售订单 ──
    if (pathname === '/api/sales' && req.method === 'POST') {
      const body = await readBody(req);
      validateSaleBody(body);
      const items = (body.items || []).filter(si => si.inventoryId);
      if (!items.length) return sendJSON(res, 400, { ok: false, error: '请选择至少一件库存商品' });
      // 校验库存可用且未被重复选择
      const ids = items.map(si => si.inventoryId);
      if (new Set(ids).size !== ids.length) return sendJSON(res, 400, { ok: false, error: '同一件商品不能重复选择' });
      for (const id of ids) {
        const v = inventory.find(x => x.id === id);
        if (!v) return sendJSON(res, 400, { ok: false, error: '选中的库存件不存在' });
        if (v.status === 'sold') return sendJSON(res, 400, { ok: false, error: `「${v.name}」已售出,不能重复销售` });
      }
      const now = new Date().toISOString();
      const s = Object.assign({}, body, { id: genId(), createdAt: now, updatedAt: now,
        items: items.map(si => Object.assign({}, si)) });
      sales.push(s);
      items.forEach(si => { const v = inventory.find(x => x.id === si.inventoryId); if (v) { v.status = 'sold'; v.soldIn = s.id; } });
      saveAll();
      return sendJSON(res, 200, { ok: true, sale: s, calc: calcSale(s), stats: getStats() });
    }
    m = pathname.match(/^\/api\/sales\/([^/]+)$/);
    if (m && req.method === 'PUT') {
      const body = await readBody(req);
      validateSaleBody(body);
      const idx = sales.findIndex(s => s.id === m[1]);
      if (idx < 0) return sendJSON(res, 404, { ok: false, error: '未找到销售订单' });
      const old = sales[idx];
      const items = (body.items || old.items).filter(si => si.inventoryId);
      if (!items.length) return sendJSON(res, 400, { ok: false, error: '订单至少保留一件商品' });
      const ids = items.map(si => si.inventoryId);
      if (new Set(ids).size !== ids.length) return sendJSON(res, 400, { ok: false, error: '同一件商品不能重复选择' });
      // 校验:新选中的库存件要么属于本订单,要么是 available
      for (const id of ids) {
        const v = inventory.find(x => x.id === id);
        if (!v) return sendJSON(res, 400, { ok: false, error: '选中的库存件不存在' });
        if (v.status === 'sold' && v.soldIn !== m[1]) return sendJSON(res, 400, { ok: false, error: `「${v.name}」已在其他订单售出` });
      }
      // 恢复旧订单移除的库存件
      old.items.forEach(si => { if (!ids.includes(si.inventoryId)) { const v = inventory.find(x => x.id === si.inventoryId); if (v) { v.status = 'available'; v.soldIn = null; } } });
      sales[idx] = Object.assign({}, old, body, { id: m[1], updatedAt: new Date().toISOString(), items });
      items.forEach(si => { const v = inventory.find(x => x.id === si.inventoryId); if (v) { v.status = 'sold'; v.soldIn = m[1]; } });
      saveAll();
      return sendJSON(res, 200, { ok: true, sale: sales[idx], calc: calcSale(sales[idx]), stats: getStats() });
    }
    if (m && req.method === 'DELETE') {
      const idx = sales.findIndex(s => s.id === m[1]);
      if (idx < 0) return sendJSON(res, 404, { ok: false, error: '未找到销售订单' });
      sales[idx].items.forEach(si => { const v = inventory.find(x => x.id === si.inventoryId); if (v) { v.status = 'available'; v.soldIn = null; } });
      sales.splice(idx, 1);
      saveAll();
      return sendJSON(res, 200, { ok: true, stats: getStats() });
    }

    // ── 汇率 ──
    if (pathname === '/api/rate' && req.method === 'GET') {
      try { return sendJSON(res, 200, { ok: true, rate: await getRate(u.searchParams.get('currency') || '', u.searchParams.get('date') || '') }); }
      catch (e) { return sendJSON(res, 200, { ok: false, error: e.message || '汇率获取失败' }); }
    }
    if (pathname === '/api/rate-cache' && req.method === 'DELETE') {
      rateCache = {}; saveRateCache(); return sendJSON(res, 200, { ok: true });
    }

    // ── 配置 ──
    if (pathname === '/api/config' && req.method === 'GET') return sendJSON(res, 200, { ok: true, config });
    if (pathname === '/api/config' && req.method === 'PUT') {
      const body = await readBody(req);
      if (body.currencies !== undefined) {
        checkArr(body.currencies, '币种配置', 100).forEach(c => {
          checkRecord(c, '币种');
          if (!/^[A-Z]{3}$/.test(String(c.code || '').toUpperCase())) throw bad('币种代码必须是三位字母');
          parseNum(c.rate, `币种 ${c.code} 汇率`, { min: 0.0000001 });
        });
      }
      ['categories', 'platforms'].forEach(k => {
        if (body[k] !== undefined && !checkArr(body[k], k, 200).every(x => typeof x === 'string')) throw bad(`${k} 必须是字符串数组`);
      });
      config = Object.assign({}, config, body); saveConfigLocal();
      return sendJSON(res, 200, { ok: true, config });
    }
    function saveConfigLocal() { writeJSON(CONFIG_FILE, config); }

    // ── 备份/恢复 ──
    if (pathname === '/api/export' && req.method === 'GET') {
      const payload = { app: '海淘利润账本', version: 3, exportedAt: new Date().toISOString(),
        purchases, inventory, sales, trips, config };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="haotao-backup.json"' });
      return res.end(JSON.stringify(payload, null, 2));
    }
    if (pathname === '/api/import' && req.method === 'POST') {
      const body = await readBody(req);
      validateImportBody(body);
      const backupFile = snapshotBeforeImport();
      console.log('[导入] 已自动快照当前数据:', backupFile);
      const mode = body.mode === 'replace' ? 'replace' : 'merge';
      let inP = body.purchases || [], inI = body.inventory || [], inS = body.sales || [], inT = body.trips || [];
      // 兼容旧版本备份(items)
      if ((!inP.length && !inI.length) && Array.isArray(body.items)) {
        const legacy = body.items;
        inP = []; inI = []; inS = []; inT = [];
        legacy.forEach(it => {
          const p = { id: genId(), date: it.purchaseDate || new Date().toISOString().slice(0, 10), country: it.country || '',
            store: it.store || '', currency: it.currency || 'CNY', exchangeRate: num(it.exchangeRate) || 1,
            discount: num(it.discount) || 100,
            refundCurrency: it.refundCurrency || it.currency || 'CNY', refundRate: num(it.refundRate) || num(it.exchangeRate) || 1,
            taxRefund: num(it.taxRefund), shippingFee: num(it.shippingFee),
            otherCost: num(it.otherCost), note: it.note || '', rateManual: !!it.rateManual,
            createdAt: it.createdAt || new Date().toISOString(),
            items: [{ id: genId(), name: it.name || '未命名', brand: it.brand || '', category: it.category || '',
              image: it.image || '', unitPrice: num(it.originalPrice), quantity: 1, note: '' }] };
          inP.push(p);
          const vs = invFromPurchase(p); inI.push(...vs);
          if (it.status === 'sold') {
            const sid = genId();
            inS.push({ id: sid, orderNo: '', date: it.saleDate || p.date, platform: it.platform || '', buyer: '',
              shippingFee: num(it.platformFee), note: '', createdAt: new Date().toISOString(),
              items: [{ inventoryId: vs[0].id, name: vs[0].name, unitCost: vs[0].unitCost, salePrice: num(it.salePrice) }] });
            vs[0].status = 'sold'; vs[0].soldIn = sid;
          }
        });
      }
      const merge = (cur, inc) => {
        const out = cur.slice(); const seen = new Set(cur.map(x => x.id));
        inc.forEach(x => { if (!seen.has(x.id)) { out.push(x); seen.add(x.id); } });
        return out;
      };
      if (mode === 'replace') { purchases = inP; inventory = inI; sales = inS; trips = inT; }
      else {
        // 合并时整体重新生成 id,并修复四层引用关系(出差→采购单→库存件→销售单)
        const pMap = {}, vMap = {}, sMap = {}, lineMap = {}, tMap = {};
        inT.forEach(t => { tMap[t.id] = genId(); });
        inP.forEach(p => { pMap[p.id] = genId(); (p.items || []).forEach(l => { lineMap[l.id] = genId(); }); });
        inI.forEach(v => { vMap[v.id] = genId(); });
        inS.forEach(s => { sMap[s.id] = genId(); });
        inT.forEach(t => { t.id = tMap[t.id]; (t.expenses || []).forEach(e => { e.id = e.id || genId(); }); });
        inP.forEach(p => {
          p.id = pMap[p.id];
          if (p.tripId) p.tripId = tMap[p.tripId] || p.tripId;
          (p.items || []).forEach(l => { l.id = lineMap[l.id] || genId(); });
          // 单件成本覆盖的键是库存件 id，需随 vMap 一起重映射
          if (p.overrides) {
            const remapped = {};
            Object.keys(p.overrides).forEach(k => { remapped[vMap[k] || k] = p.overrides[k]; });
            p.overrides = remapped;
          }
        });
        inI.forEach(v => {
          v.id = vMap[v.id] || genId();
          v.purchaseId = pMap[v.purchaseId] || v.purchaseId;
          v.lineId = lineMap[v.lineId] || v.lineId;
          if (v.soldIn) v.soldIn = sMap[v.soldIn] || v.soldIn;
        });
        inS.forEach(s => {
          s.id = sMap[s.id];
          s.items.forEach(si => { si.inventoryId = vMap[si.inventoryId] || si.inventoryId; });
        });
        purchases = merge(purchases, inP); inventory = merge(inventory, inI); sales = merge(sales, inS); trips = merge(trips, inT);
      }
      // 兼容旧备份:导入的库存件可能没有 baseCost,补上
      inventory.forEach(v => { if (v.baseCost == null) v.baseCost = v.unitCost != null ? v.unitCost : 0; });
      recalcTripShares();
      if (body.config) config = Object.assign({}, config, body.config);
      saveAll(); writeJSON(CONFIG_FILE, config);
      return sendJSON(res, 200, { ok: true, stats: getStats() });
    }

    // ── 静态文件 ──
    let filePath = pathname === '/' ? '/index.html' : pathname;
    filePath = path.normalize(filePath).replace(/^(\.\.[/\\])+/, '');
    const full = path.join(PUBLIC_DIR, filePath);
    if (!full.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
    if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) { res.writeHead(404); return res.end('Not Found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(full).pipe(res);
  } catch (err) {
    const clientErr = err instanceof HttpError || err instanceof URIError || err.code === 'ERR_INVALID_URL';
    if (!clientErr) console.error('[请求出错]', err.message, err.stack);
    const status = err instanceof HttpError ? err.status : clientErr ? 400 : 500;
    const msg = clientErr ? (err.message || '请求参数无效') : '服务器内部错误';
    if (!res.headersSent) sendJSON(res, status, { ok: false, error: msg });
  }
});

function getLanIPs() {
  const ips = [];
  Object.values(os.networkInterfaces()).forEach(list => (list || []).forEach(n => {
    if (n.family === 'IPv4' && !n.internal) ips.push(n.address);
  }));
  return ips;
}
server.listen(PORT, '0.0.0.0', () => {
  console.log('\n  海淘利润账本 v3 已启动');
  console.log('  ────────────────────────────────────────');
  console.log('  本机访问:   http://localhost:' + PORT);
  getLanIPs().forEach(ip => console.log('  局域网访问: http://' + ip + ':' + PORT));
  console.log('  ────────────────────────────────────────');
  console.log('  iPhone 需与本机连接同一 WiFi,用上面的局域网地址访问');
  console.log('  按 Ctrl + C 停止服务\n');
});
