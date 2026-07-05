'use strict';
/* app.js — 介面與圖表繪製。財務邏輯在 finance.js（OOP 核心）、預設值在 config.js。 */

const mcState = {};
const state = {};       // 各欄位目前數值（顯示單位）
let displayMode = 'nominal';

// 建一個 .group 區塊並附加到 root
function addGroup(root, html) {
  const div = document.createElement('div');
  div.className = 'group';
  div.innerHTML = html;
  root.appendChild(div);
  return div;
}

// 欄位可用條件：不滿足時反灰（調了也沒作用的欄位不該看起來能調）
const FIELD_ENABLED_WHEN = {
  retireYear:   () => document.getElementById('usage').value === 'retirement',
  cgtRate:      () => !document.getElementById('cgtAuto').checked,
  cgtExemption: () => !document.getElementById('cgtAuto').checked,
  rentMonthly:  () => document.getElementById('usage').value !== 'vacant',
  vacancyRate:  () => ['rent_out', 'retirement'].includes(document.getElementById('usage').value),
  rentTaxRate:  () => ['rent_out', 'retirement'].includes(document.getElementById('usage').value),
};

function updateFieldStates() {
  for (const [key, isEnabled] of Object.entries(FIELD_ENABLED_WHEN)) {
    const input = document.getElementById('i_' + key);
    if (!input) continue;
    const on = isEnabled();
    input.disabled = !on;
    input.closest('.field').classList.toggle('disabled', !on);
  }
}

// 房地合一稅模式開關 + ? 詳解按鈕
function buildCgtModeGroup(root) {
  const cgtg = addGroup(root, `<h3>房地合一稅模式
      <button id="cgtHelpBtn" class="qbtn" title="房地合一稅 2.0 詳解">?</button></h3>
    <label style="font-size:13px;display:flex;gap:8px;align-items:center;cursor:pointer">
      <input type="checkbox" id="cgtAuto" checked style="width:auto">
      <span>依持有年數自動帶稅率</span>
    </label>
    <div class="note">勾選時「交易與稅」的稅率／免稅額滑桿會反灰（由法定級距自動決定）；取消勾選才可手動調</div>`);
  cgtg.querySelector('#cgtAuto').addEventListener('change', recompute);
  cgtg.querySelector('#cgtHelpBtn').addEventListener('click', showCgtHelp);
}

// 房地合一稅 2.0 詳解彈窗：稅率表 + 以目前參數計算的動態範例
function showCgtHelp() {
  const params = buildParams();
  // 一律以「若賣出」試算範例（退休宅預設不賣，但範例仍展示賣出時的稅）
  const s = TWHome.analyze(Object.assign({}, params, { sellAtEnd: true })).summary;
  const g = (params.appreciation * 100).toFixed(1);
  const soldNote = s.sold && params.usage !== 'retirement' ? '' :
    `<p class="hint">📌 你目前選「退休宅」預設<b>不賣</b>（住到老），實際上<b>不會繳這筆稅</b>；下方為「若賣出」的試算。</p>`;
  document.getElementById('cgtDialogBody').innerHTML = `
    <h3>房地合一稅 2.0 是什麼？</h3>
    <p>2021/7 起，個人出售房地產的<b>獲利</b>（售價 − 取得成本 − 費用）按持有期間課稅，
    短期重稅是為了打炒房：</p>
    <table>
      <tr><th>持有期間</th><th>稅率</th></tr>
      <tr><td>2 年以內</td><td>45%</td></tr>
      <tr><td>2–5 年</td><td>35%</td></tr>
      <tr><td>5–10 年</td><td>20%</td></tr>
      <tr><td>超過 10 年</td><td>15%</td></tr>
      <tr><td>自住滿 6 年<span class="dim">（本人/配偶/未成年子女設籍實際居住）</span></td>
          <td><b>10%</b>，且獲利 <b>400 萬內免稅</b>（6 年限用一次）</td></tr>
    </table>
    <h3>依你目前的設定試算</h3>
    <ul>
      <li>持有 <b>${params.years} 年</b>、使用方式「${USAGE_LABELS[params.usage]}」
          → 適用稅率 <b>${(s.cgtRateUsed * 100).toFixed(0)}%</b>、
          免稅額 <b>${fmtWan(s.cgtExemptionUsed || 0)}</b></li>
      <li>假設房價年漲 ${g}%：期末售價約 <b>${fmtWan(s.saleGross)}</b>（已含凶宅外溢折價前）</li>
      <li>課稅獲利 = 售價 − 取得成本（房價+買進成本）− 賣出費用 ≈ <b>${fmtWan(Math.max(0, s.capitalGain))}</b></li>
      <li>應繳房地合一稅 ≈ <b style="color:var(--bad)">${fmtWan(s.cgt)}</b></li>
    </ul>
    ${soldNote}
    <p class="dim">注意：出租/空置為非自住，無 10% 優惠與 400 萬免稅額；
    退休宅入住滿 6 年後賣出可轉自住優惠（本工具已自動判斷）。
    實際申報以國稅局規定為準。</p>`;
  document.getElementById('cgtDialog').showModal();
}

function buildControls() {
  const root = document.getElementById('controls');

  // 1️⃣ 使用方式最先選——它決定租金邏輯與下方哪些欄位有作用
  const useg = addGroup(root, `<h3>🏠 使用方式（先選這個）</h3>
    <select id="usage">
      <option value="rent_out">出租 — 收租金（扣空置與所得稅）</option>
      <option value="vacant">空置 — 純賭增值，無租金</option>
      <option value="self_use">自住 — 省下房租（僅自住者適用）</option>
      <option value="retirement">退休宅 — 先出租，退休年入住自住，期末不賣</option>
    </select>
    <div class="note">退休宅：對照組「不買」的人退休後無房，需以通膨後租金租到老（租金避險價值）。
      高齡租屋在台灣常遭房東拒絕，此風險未量化，可自行調高市場月租金反映</div>`);
  useg.querySelector('select').addEventListener('change', recompute);

  // 2️⃣ 購屋身分（央行限貸令：第2戶成數上限5成、禁寬限期）
  const profg = addGroup(root, `<h3>👤 購屋身分（限貸令）</h3>
    <select id="profile">
      <option value="first">${PROFILES.first.label}</option>
      <option value="second">${PROFILES.second.label}</option>
    </select>
    <div class="note" id="profileNote">${PROFILES.first.note}</div>`);
  profg.querySelector('select').addEventListener('change', () => { applyProfile(); recompute(); });

  // 3️⃣ 參數滑桿群組；「交易與稅」前插入房地合一稅模式開關
  FIELDS.forEach(g => {
    if (g.group === '交易與稅') buildCgtModeGroup(root);
    const box = document.createElement('div');
    box.className = 'group';
    box.innerHTML = `<h3>${g.group}</h3>`;
    g.items.forEach(f => {
      state[f.key] = f.def;
      const field = document.createElement('div');
      field.className = 'field';
      // input:'number' → 手動輸入框（如閒置資產/房屋總價）；預設為滑桿
      const control = f.input === 'number'
        ? `<input type="number" class="numinput" id="i_${f.key}" min="${f.min}" step="${f.step}" value="${f.def}">`
        : `<input type="range" id="i_${f.key}" min="${f.min}" max="${f.max}" step="${f.step}" value="${f.def}">`;
      field.innerHTML = `
        <div class="row">
          <label>${f.label}</label>
          <span class="val" id="v_${f.key}"></span>
        </div>
        ${control}
        ${f.note ? `<div class="note">${f.note}</div>` : ''}`;
      box.appendChild(field);
      const input = field.querySelector('input');
      input.addEventListener('input', () => {
        const v = parseFloat(input.value);
        if (!isFinite(v)) return; // 輸入框清空/輸入中：保留上次有效值
        state[f.key] = v;
        document.getElementById('v_' + f.key).textContent = fmtVal(f, v);
        recompute();
      });
      setTimeout(() => { document.getElementById('v_' + f.key).textContent = fmtVal(f, state[f.key]); });
    });
    root.appendChild(box);
  });

  // 4️⃣ 機會成本基準
  const sel = addGroup(root, `<h3>機會成本基準</h3>
    <select id="alt">
      <option value="portfolio">股債投資組合（依上方股債設定）</option>
      <option value="deposit">定存</option>
    </select>
    <div class="note">「不買房時把錢拿去哪」決定機會成本報酬率</div>`);
  sel.querySelector('select').addEventListener('change', recompute);

  // 蒙地卡羅參數群組
  const mcg = document.createElement('div');
  mcg.className = 'group';
  mcg.innerHTML = `<h3>🎲 蒙地卡羅 / 黑天鵝</h3>`;
  MC_FIELDS.forEach(f => {
    mcState[f.key] = f.def;
    const field = document.createElement('div');
    field.className = 'field';
    field.innerHTML = `
      <div class="row"><label>${f.label}</label><span class="val" id="mv_${f.key}">${fmtVal(f, f.def)}</span></div>
      <input type="range" id="mi_${f.key}" min="${f.min}" max="${f.max}" step="${f.step}" value="${f.def}">
      ${f.note ? `<div class="note">${f.note}</div>` : ''}`;
    mcg.appendChild(field);
    field.querySelector('input').addEventListener('input', (e) => {
      mcState[f.key] = parseFloat(e.target.value);
      document.getElementById('mv_' + f.key).textContent = fmtVal(f, mcState[f.key]);
      runMC();
    });
  });
  root.appendChild(mcg);

  document.getElementById('tgNominal').addEventListener('click', () => setMode('nominal'));
  document.getElementById('tgReal').addEventListener('click', () => setMode('real'));
  document.getElementById('runMC').addEventListener('click', runMC);
  document.getElementById('sources').textContent = SOURCES;
}

// 以 key 取欄位定義（單一事實來源：config.js 的 FIELDS）
function fieldByKey(key) {
  for (const g of FIELDS) for (const f of g.items) if (f.key === key) return f;
  return null;
}

// 更新滑桿的值與顯示標籤（保持 state / DOM / 標籤三者一致）
function setSliderValue(key, value) {
  const f = fieldByKey(key);
  state[key] = value;
  document.getElementById('i_' + key).value = value;
  document.getElementById('v_' + key).textContent = fmtVal(f, value);
}

// 依購屋身分套用限貸令約束：頭款下限與寬限期
function applyProfile() {
  const prof = PROFILES[document.getElementById('profile').value];
  const dp = document.getElementById('i_downPaymentPct');
  const grace = document.getElementById('i_graceYears');
  document.getElementById('profileNote').textContent = prof.note;
  dp.min = prof.minDownPct;
  if (state.downPaymentPct < prof.minDownPct) setSliderValue('downPaymentPct', prof.minDownPct);
  grace.disabled = !prof.graceAllowed;
  if (!prof.graceAllowed && state.graceYears > 0) setSliderValue('graceYears', 0);
}

// ---- URL 參數同步：目前情境可直接複製網址分享 --------------------------
const URL_SELECTS = ['usage', 'alt', 'profile'];
let _urlTimer = null;
function scheduleUrlSync() {
  clearTimeout(_urlTimer);
  _urlTimer = setTimeout(() => {
    const q = new URLSearchParams();
    FIELDS.forEach(g => g.items.forEach(f => {
      if (state[f.key] !== f.def) q.set(f.key, state[f.key]);
    }));
    MC_FIELDS.forEach(f => {
      if (mcState[f.key] !== f.def) q.set('m_' + f.key, mcState[f.key]);
    });
    URL_SELECTS.forEach(id => {
      const el = document.getElementById(id);
      if (el && el.value !== el.options[0].value) q.set(id, el.value);
    });
    if (!document.getElementById('cgtAuto').checked) q.set('cgtAuto', '0');
    const qs = q.toString();
    history.replaceState(null, '', qs ? '?' + qs : location.pathname);
  }, 300);
}

function applyUrlParams() {
  const q = new URLSearchParams(location.search);
  if (![...q.keys()].length) return;
  FIELDS.forEach(g => g.items.forEach(f => {
    const v = parseFloat(q.get(f.key));
    if (q.has(f.key) && isFinite(v)) setSliderValue(f.key, v);
  }));
  MC_FIELDS.forEach(f => {
    const v = parseFloat(q.get('m_' + f.key));
    if (!q.has('m_' + f.key) || !isFinite(v)) return;
    mcState[f.key] = v;
    document.getElementById('mi_' + f.key).value = v;
    document.getElementById('mv_' + f.key).textContent = fmtVal(f, v);
  });
  URL_SELECTS.forEach(id => {
    const el = document.getElementById(id);
    if (el && q.has(id)) el.value = q.get(id);
  });
  if (q.get('cgtAuto') === '0') document.getElementById('cgtAuto').checked = false;
  applyProfile();
}

function buildMcParams() {
  const p = {};
  MC_FIELDS.forEach(f => { let v = mcState[f.key]; if (f.pct) v = v / 100; p[f.key] = v; });
  // seed 不設定 → 使用引擎預設固定 seed，結果穩定可比較（單一事實來源在 finance.js）
  return p;
}

function fmtVal(f, v) {
  if (f.unit === '元') return Math.round(v).toLocaleString() + ' 元';
  return v + ' ' + f.unit;
}

function setMode(m) {
  displayMode = m;
  document.getElementById('tgNominal').classList.toggle('on', m === 'nominal');
  document.getElementById('tgReal').classList.toggle('on', m === 'real');
  recompute();
}

function buildParams() {
  const p = {};
  FIELDS.forEach(g => g.items.forEach(f => {
    let v = state[f.key];
    if (f.pct) v = v / 100;
    if (f.scale) v = v * f.scale;
    p[f.key] = v;
  }));
  p.alternative = document.getElementById('alt').value;
  p.usage = document.getElementById('usage').value;
  p.cgtAuto = document.getElementById('cgtAuto').checked;
  return p;
}

const wan = n => (n / 1e4);
const fmtWan = n => {
  const v = wan(n);
  if (Math.abs(v) >= 10000) return (v / 10000).toFixed(2) + ' 億';
  return Math.round(v).toLocaleString() + ' 萬';
};

function recompute() {
  const params = buildParams();
  const r = TWHome.analyze(params);
  const s = r.summary;

  // headline
  document.getElementById('beNominal').textContent =
    (s.breakEvenNominal * 100).toFixed(2) + ' % / 年（名目）';
  document.getElementById('beReal').innerHTML =
    '＝扣通膨後實質 ' + (s.breakEvenReal * 100).toFixed(2) + ' % / 年｜機會成本報酬率 '
    + (s.investReturn * 100).toFixed(2) + ' %　<b style="color:var(--accent)">【' + USAGE_LABELS[s.usage] + '】</b>'
    + '　毛租金殖利率 ' + (s.grossYield * 100).toFixed(2) + ' %';

  // verdict：用情境漲幅比較
  const g = params.appreciation;
  const win = s.diff >= 0;
  const v = document.getElementById('verdict');
  v.className = 'verdict ' + (win ? 'good' : 'bad');
  v.innerHTML = win
    ? `✅ 在你假設的房價年漲 <b>${(g*100).toFixed(1)}%</b> 下，<b>買房勝出</b> ${fmtWan(s.diff)}（30年後）`
    : `⚠️ 在你假設的房價年漲 <b>${(g*100).toFixed(1)}%</b> 下，<b>投資勝出</b> ${fmtWan(-s.diff)}（30年後）。房價要年漲 ${(s.breakEvenNominal*100).toFixed(2)}% 才追平。`;

  // cards
  const Y = params.years;
  const rentCards = s.usage === 'rent_out'
    ? [[Y + '年淨租金收入', fmtWan(s.totalNetRent)]]
    : s.usage === 'self_use'
      ? [[Y + '年省下房租', fmtWan(s.totalAltRent)]]
      : s.usage === 'retirement'
        ? [['出租期淨租收(前' + s.retireYear + '年)', fmtWan(s.totalNetRent)],
           ['退休後不買方需付租', fmtWan(s.totalAltRent)]]
        : [['毛租金殖利率', (s.grossYield * 100).toFixed(2) + ' %']];
  const cards = [
    ['頭期款', fmtWan(s.downPayment)],
    ['貸款金額', fmtWan(s.loanAmount)],
    ['每月房貸', Math.round(s.monthlyPayment).toLocaleString() + ' 元'],
    [s.usage === 'rent_out' ? '每年實際口袋現金流' : '每年養房高峰',
      fmtWan(s.usage === 'rent_out' ? s.peakNetCarry : s.peakAnnualCarry) + '/年'],
    ...(s.maxMonthlyPayment > s.monthlyPayment + 1
      ? [['升息後最高月付', Math.round(s.maxMonthlyPayment).toLocaleString() + ' 元']] : []),
    ...rentCards,
    [Y + '年總利息', fmtWan(s.totalInterest)],
    [Y + '年總持有成本', fmtWan(s.totalHolding)],
    s.sold
      ? ['賣房房地合一稅', fmtWan(s.cgt) + '（' + (s.cgtRateUsed*100).toFixed(0) + '%）']
      : ['期末處分', '不賣，住到老/遺產'],
    ['槓桿倍數', s.leverageRatio.toFixed(1) + ' 倍'],
    ['期末不動產佔淨值', (s.concentration*100).toFixed(0) + ' %'],
    ['買房期末淨值', fmtWan(displayMode==='real'?s.buyFinalReal:s.buyFinal)],
    ['投資期末淨值', fmtWan(displayMode==='real'?s.investFinalReal:s.investFinal)],
  ];
  document.getElementById('cards').innerHTML = cards.map(c =>
    `<div class="card"><div class="k">${c[0]}</div><div class="v">${c[1]}</div></div>`).join('');

  // warnings
  let w = '';
  if (s.externalCashNeeded > 0) {
    w += `<div class="warn">⚠️ 閒置資產不足以支付「頭期款 ${fmtWan(s.downPayment)} + 買進成本 ${fmtWan(s.buyCost)}」，
      尚缺 <b>${fmtWan(s.externalCashNeeded)}</b> 需另籌。</div>`;
  }
  if (s.usage === 'rent_out') {
    w += `<div class="warn">💸 出租模式：每年養房毛現金流高峰約 <b>${fmtWan(s.peakAnnualCarry)}</b>，
      收租金後實際口袋現金流高峰約 <b>${fmtWan(s.peakNetCarry)}</b>/年。
      租金約僅能補貼一半房貸；且出租會失去自住稅優惠（房地合一建議調 20%、房屋稅調高）。</div>`;
  } else if (s.peakAnnualCarry > 0) {
    const why = s.usage === 'self_use' ? '（自住可省房租，但房貸與持有成本仍是真實現金支出）' : '（不出租、無房租收入）';
    w += `<div class="warn">💸 此案每年養房現金流高峰約 <b>${fmtWan(s.peakAnnualCarry)}</b>（房貸+持有成本），
      ${why}需由你的收入支應。請確認現金流負擔得起。</div>`;
  }
  if (s.concentration >= 0.5) {
    w += `<div class="warn">🧺 集中度風險：期末約 <b>${(s.concentration*100).toFixed(0)}%</b> 的淨值壓在「單一不動產」上——
      單一城市、單一棟（還同棟有凶宅）、流動性差、無法部分變現。這是<b>集中</b>不是<b>分散</b>。
      若目的是分散風險，REITs／不動產基金才是「可分散、可變現」的不動產配置。</div>`;
  }
  document.getElementById('warnBox').innerHTML = w;

  drawChart(r.series, params);
  updateFieldStates();
  scheduleUrlSync();
}

// 讓 canvas 依實際顯示寬度以裝置解析度繪製 → 手機上文字清晰不糊
function setupCanvas(cv, cssHeight) {
  const dpr = window.devicePixelRatio || 1;
  const cssW = Math.round(cv.clientWidth || (cv.parentElement && cv.parentElement.clientWidth) || 320);
  cv.style.height = cssHeight + 'px';
  cv.width = Math.round(cssW * dpr);
  cv.height = Math.round(cssHeight * dpr);
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // 之後用 CSS 像素座標繪圖
  ctx.clearRect(0, 0, cssW, cssHeight);
  return { ctx, W: cssW, H: cssHeight };
}

let _lastChart = null, _lastMC = null; // 快取資料，供螢幕旋轉/縮放時重繪

function drawChart(series, params) {
  _lastChart = { series, params };
  const cv = document.getElementById('chart');
  const chartH = Math.max(220, Math.min(360, Math.round(cv.clientWidth * 0.5)));
  const { ctx, W, H } = setupCanvas(cv, chartH);
  const narrow = W < 430;
  const padL = narrow ? 52 : 64, padR = 14, padT = 14, padB = 28;

  const infl = params.inflation;
  const adj = (val, yr) => displayMode === 'real' ? val / Math.pow(1 + infl, yr) : val;
  const buy = series.buyNW.map((v, i) => adj(v, series.year[i]));
  const inv = series.investNW.map((v, i) => adj(v, series.year[i]));
  const N = series.year[series.year.length - 1];
  const maxV = Math.max(...buy, ...inv, 1);
  const minV = Math.min(...buy, ...inv, 0);

  const x = yr => padL + (yr / N) * (W - padL - padR);
  const y = val => H - padB - ((val - minV) / (maxV - minV)) * (H - padT - padB);

  // grid + y labels
  ctx.strokeStyle = '#2e3a47'; ctx.fillStyle = '#8b98a5';
  ctx.font = '11px sans-serif'; ctx.textAlign = 'right'; ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const val = minV + (maxV - minV) * i / 4;
    const yy = y(val);
    ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(W - padR, yy); ctx.stroke();
    ctx.fillText(fmtWan(val), padL - 6, yy + 3);
  }
  // x labels
  ctx.textAlign = 'center';
  const xStep = Math.max(1, Math.round(N / (narrow ? 4 : 6)));
  for (let yr = 0; yr <= N; yr += xStep) {
    ctx.fillText(yr + '年', x(yr), H - 10);
  }

  const drawLine = (arr, color) => {
    ctx.strokeStyle = color; ctx.lineWidth = 2.5; ctx.beginPath();
    arr.forEach((val, i) => { const px = x(series.year[i]), py = y(val);
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    ctx.stroke();
  };
  drawLine(inv, '#f9a826');
  drawLine(buy, '#4cc9f0');

  // 兩平點：用 solveBreakEven 的漲幅另跑一條買房曲線會混淆，改標示交叉年
  let crossYr = -1;
  for (let i = 1; i < buy.length; i++) {
    if ((buy[i-1] - inv[i-1]) * (buy[i] - inv[i]) < 0) { crossYr = series.year[i]; break; }
  }
  if (crossYr > 0) {
    const px = x(crossYr);
    ctx.strokeStyle = 'rgba(124,92,255,.6)'; ctx.setLineDash([4,4]);
    ctx.beginPath(); ctx.moveTo(px, padT); ctx.lineTo(px, H - padB); ctx.stroke();
    ctx.setLineDash([]); ctx.fillStyle = '#b9aaff'; ctx.textAlign = 'center';
    ctx.fillText('黃金交叉 ' + crossYr + '年', px, padT + 10);
  }
}

function runMC() {
  const params = buildParams();
  const mc = buildMcParams();
  const t0 = performance.now();
  const r = TWHome.monteCarlo(params, mc);
  const ms = Math.round(performance.now() - t0);

  document.getElementById('mcMeta').textContent =
    `　${r.trials.toLocaleString()} 次｜黑天鵝30年內至少一次 ${(r.swanAtLeastOnce*100).toFixed(0)}%｜${ms}ms`;

  const winColor = r.pBuyWins >= 0.5 ? 'var(--good)' : 'var(--bad)';
  const mcCards = [
    ['買房勝過投資的機率', (r.pBuyWins*100).toFixed(1) + ' %', winColor],
    ['賣屋負資產機率', (r.pBuyNegEquity*100).toFixed(1) + ' %', r.pBuyNegEquity>0?'var(--bad)':''],
    ['買房 最壞p5 / 中位 / 最好p95', fmtWan(r.buy.p5)+' / '+fmtWan(r.buy.p50)+' / '+fmtWan(r.buy.p95), 'var(--buy)'],
    ['投資 最壞p5 / 中位 / 最好p95', fmtWan(r.invest.p5)+' / '+fmtWan(r.invest.p50)+' / '+fmtWan(r.invest.p95), 'var(--invest)'],
  ];
  document.getElementById('mcCards').innerHTML = mcCards.map(c =>
    `<div class="card"><div class="k">${c[0]}</div><div class="v" style="color:${c[2]||'var(--txt)'};font-size:15px">${c[1]}</div></div>`).join('');

  drawMCHist(r);
  scheduleUrlSync();
}

function drawMCHist(r) {
  _lastMC = r;
  const cv = document.getElementById('mcChart');
  const histH = Math.max(200, Math.min(300, Math.round(cv.clientWidth * 0.42)));
  const { ctx, W, H } = setupCanvas(cv, histH);
  const narrow = W < 430;
  const padL = 44, padR = 12, padT = 10, padB = 26;

  // 以 p1~p99 界定範圍，避免極端值把圖拉扁
  const all = r.buyArr.concat(r.invArr).slice().sort((a, b) => a - b);
  const rangeLo = Math.min(0, all[Math.floor(all.length * 0.01)]);
  const rangeHi = all[Math.floor(all.length * 0.99)];
  const BINS = 44;
  const binW = (rangeHi - rangeLo) / BINS;
  const hist = (arr) => {
    const h = new Array(BINS).fill(0);
    arr.forEach(v => { const i = Math.floor((v - rangeLo) / binW); if (i >= 0 && i < BINS) h[i]++; });
    return h;
  };
  const histBuy = hist(r.buyArr), histInvest = hist(r.invArr);
  const maxCount = Math.max(...histBuy, ...histInvest, 1);

  const x = v => padL + ((v - rangeLo) / (rangeHi - rangeLo)) * (W - padL - padR);
  const yb = c => H - padB - (c / maxCount) * (H - padT - padB);

  // x 軸刻度
  ctx.fillStyle = '#8b98a5'; ctx.font = '10px sans-serif'; ctx.textAlign = 'center';
  const ticks = narrow ? 3 : 5;
  for (let i = 0; i <= ticks; i++) {
    const v = rangeLo + (rangeHi - rangeLo) * i / ticks;
    ctx.fillText(fmtWan(v), x(v), H - 9);
  }

  const bars = (h, color) => {
    ctx.fillStyle = color;
    for (let i = 0; i < BINS; i++) {
      if (!h[i]) continue;
      const bx = x(rangeLo + i * binW), bw = (W - padL - padR) / BINS;
      ctx.fillRect(bx, yb(h[i]), Math.max(1, bw - 1), H - padB - yb(h[i]));
    }
  };
  ctx.globalAlpha = 0.55; bars(histInvest, '#f9a826'); bars(histBuy, '#4cc9f0'); ctx.globalAlpha = 1;

  const median = (v, color) => {
    ctx.strokeStyle = color; ctx.setLineDash([5, 4]); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x(v), padT); ctx.lineTo(x(v), H - padB); ctx.stroke();
    ctx.setLineDash([]);
  };
  median(r.invest.p50, '#f9a826'); median(r.buy.p50, '#4cc9f0');
}

// 螢幕旋轉/縮放時，用快取資料重繪圖表（canvas 需重設解析度）
let _resizeTimer = null;
function onResize() {
  clearTimeout(_resizeTimer);
  _resizeTimer = setTimeout(() => {
    if (_lastChart) drawChart(_lastChart.series, _lastChart.params);
    if (_lastMC) drawMCHist(_lastMC);
  }, 150);
}
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', onResize);

buildControls();
applyUrlParams();  // 從網址還原分享的情境
recompute();
runMC();
