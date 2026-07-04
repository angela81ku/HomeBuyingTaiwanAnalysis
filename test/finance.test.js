'use strict';
const test = require('node:test');
const assert = require('node:assert');
const TW = require('../finance.js');

const approx = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

// ---- Assumptions ------------------------------------------------------
test('Assumptions: 股債加權報酬計算正確', () => {
  const a = new TW.Assumptions({ stockReturn: 0.08, bondReturn: 0.03, stockWeight: 0.6 });
  assert.ok(approx(a.portfolioReturn, 0.6 * 0.08 + 0.4 * 0.03));
});

test('Assumptions: alternative=deposit 時用定存利率當機會成本', () => {
  const a = new TW.Assumptions({ depositRate: 0.017, alternative: 'deposit' });
  assert.strictEqual(a.investReturn, 0.017);
});

// ---- Mortgage ---------------------------------------------------------
test('Mortgage: 月付金符合等額本息公式', () => {
  const m = new TW.Mortgage({ principal: 10000000, annualRate: 0.02, years: 30 });
  const c = 0.02 / 12, n = 360;
  const expected = 10000000 * c / (1 - Math.pow(1 + c, -n));
  assert.ok(approx(m.monthlyPayment, expected, 1e-3));
});

test('Mortgage: 期末本金攤還至 0', () => {
  const m = new TW.Mortgage({ principal: 28000000, annualRate: 0.0235, years: 30 });
  assert.ok(m.balanceAt(30) < 1, `期末餘額應約為0，實際=${m.balanceAt(30)}`);
});

test('Mortgage: 年繳本息 = 年繳利息 + 年繳本金，且本金減少', () => {
  const m = new TW.Mortgage({ principal: 28000000, annualRate: 0.0235, years: 30 });
  const pay = m.annualPayment(1);
  const interest = m.annualInterest(1);
  const principalPaid = m.balanceAt(0) - m.balanceAt(1);
  assert.ok(approx(pay, interest + principalPaid, 1e-3));
  assert.ok(m.balanceAt(1) < m.balanceAt(0));
});

test('Mortgage: 寬限期內只繳息，本金不變', () => {
  const m = new TW.Mortgage({ principal: 10000000, annualRate: 0.03, years: 30, graceYears: 3 });
  assert.ok(approx(m.balanceAt(3), 10000000, 1e-3), '寬限期末本金應仍為原始本金');
  assert.ok(approx(m.annualInterest(1), 10000000 * 0.03, 1e-2));
});

// ---- HoldingCosts -----------------------------------------------------
test('HoldingCosts: 稅與維修隨市值、管理費隨通膨', () => {
  const h = new TW.HoldingCosts({ propertyTaxPct: 0.001, maintenancePct: 0.005, mgmtMonthly: 4000, insuranceAnnual: 3000, inflation: 0.02 });
  const y1 = h.forYear(1, 35000000);
  assert.ok(approx(y1.tax, 35000), '房屋稅地價稅');
  assert.ok(approx(y1.maint, 175000), '維修折舊');
  assert.ok(approx(y1.mgmt, 48000), '第1年管理費無通膨加成');
  const y2 = h.forYear(2, 35000000);
  assert.ok(y2.mgmt > y1.mgmt, '第2年管理費應隨通膨上升');
});

// ---- RealEstateTax ----------------------------------------------------
test('RealEstateTax: 免稅額內不課稅', () => {
  const t = new TW.RealEstateTax({ exemption: 4000000, rate: 0.10 });
  const r = t.onSale({ salePrice: 38000000, acquisitionCost: 35000000, transferCost: 1000000 });
  assert.strictEqual(r.tax, 0, '獲利 200 萬 < 免稅額 400 萬 → 免稅');
});

test('RealEstateTax: 超過免稅額按稅率課徵', () => {
  const t = new TW.RealEstateTax({ exemption: 4000000, rate: 0.10 });
  const r = t.onSale({ salePrice: 50000000, acquisitionCost: 35000000, transferCost: 2000000 });
  // gain = 13,000,000；taxable = 9,000,000；tax = 900,000
  assert.ok(approx(r.tax, 900000, 1e-3));
});

// ---- Simulation 整合 --------------------------------------------------
test('Simulation: 房價漲越多，買房期末淨值越高（diff 對 g 單調遞增）', () => {
  const sim = new TW.Simulation({});
  const d1 = sim.run(0.00).summary.diff;
  const d2 = sim.run(0.03).summary.diff;
  const d3 = sim.run(0.06).summary.diff;
  assert.ok(d1 < d2 && d2 < d3, '漲幅越高應越划算');
});

test('Simulation: 損益兩平漲幅處 diff 約為 0', () => {
  const sim = new TW.Simulation({});
  const g = sim.solveBreakEven();
  const diff = sim.run(g).summary.diff;
  assert.ok(Math.abs(diff) < 50000, `兩平點 diff 應接近 0，實際=${diff}`);
});

test('Simulation: 在兩平漲幅之上買房才勝出', () => {
  const sim = new TW.Simulation({});
  const g = sim.solveBreakEven();
  assert.ok(sim.run(g + 0.01).summary.diff > 0, '高於兩平點 → 買房勝');
  assert.ok(sim.run(g - 0.01).summary.diff < 0, '低於兩平點 → 投資勝');
});

test('analyze: 回傳名目與實質兩平漲幅，且實質 = 名目 - 通膨', () => {
  const r = TW.analyze({ inflation: 0.02 });
  assert.ok(typeof r.summary.breakEvenNominal === 'number');
  assert.ok(approx(r.summary.breakEvenReal, r.summary.breakEvenNominal - 0.02, 1e-9));
});

test('analyze: 頭期款不足以全額支付時，會回報需額外投入現金', () => {
  // 閒置資產僅 700 萬，頭期款 20% = 700 萬，買進成本另計 → 必然抽乾投資部位
  const r = TW.analyze({ idleAssets: 7000000, price: 35000000, downPaymentPct: 0.20 });
  assert.ok(r.summary.externalCashNeeded > 0, '應提示需額外現金');
});

// ---- 租金三模式 -------------------------------------------------------
test('Property: 毛租金殖利率 = 年租金 / 房價', () => {
  const p = new TW.Property({ price: 35000000, rentMonthly: 60000 });
  assert.ok(approx(p.grossYield, 720000 / 35000000, 1e-9));
});

test('租金模式: vacant 與「不給租金」結果一致（向後相容）', () => {
  const base = { usage: 'vacant', rentMonthly: 0 };
  const withRentButVacant = { usage: 'vacant', rentMonthly: 60000 };
  const a = TW.analyze(base).summary.diff;
  const b = TW.analyze(withRentButVacant).summary.diff;
  assert.ok(approx(a, b, 1), '空置模式下租金不應影響結果');
});

test('租金模式: 自住(省房租) 比 空置 更划算（兩平漲幅更低）', () => {
  const vacant = TW.analyze({ usage: 'vacant' }).summary.breakEvenNominal;
  const selfUse = TW.analyze({ usage: 'self_use', rentMonthly: 60000 }).summary.breakEvenNominal;
  assert.ok(selfUse < vacant, `自住兩平${selfUse} 應低於 空置${vacant}`);
});

test('租金模式: 出租收租 比 空置 更划算', () => {
  const vacant = TW.analyze({ usage: 'vacant' }).summary.breakEvenNominal;
  const rentOut = TW.analyze({ usage: 'rent_out', rentMonthly: 60000 }).summary.breakEvenNominal;
  assert.ok(rentOut < vacant);
});

test('租金模式: 出租時淨租金扣空置與稅', () => {
  const r = TW.analyze({ usage: 'rent_out', rentMonthly: 60000, vacancyRate: 0.05, rentTaxRate: 0.10, years: 1, inflation: 0 });
  // 第1年淨租金 = 720000*(1-0.05)*(1-0.10) = 615600
  assert.ok(approx(r.summary.totalNetRent, 615600, 1), `淨租金=${r.summary.totalNetRent}`);
});

// ---- 槓桿 / 集中度 / 持有年數稅率 -------------------------------------
test('槓桿倍數 = 房價 / 頭款', () => {
  const r = TW.analyze({ price: 35000000, downPaymentPct: 0.20 });
  assert.ok(approx(r.summary.leverageRatio, 5, 1e-9), '頭款2成→槓桿5倍');
});

test('集中度: 不動產佔淨值比介於 0~1', () => {
  const r = TW.analyze({});
  assert.ok(r.summary.concentration > 0 && r.summary.concentration <= 1);
});

test('房地合一稅率自動: 自住滿6年=10%, 持有15年非自住=15%, 3年=35%', () => {
  assert.strictEqual(TW.RealEstateTax.forHolding(30, 'self_use').rate, 0.10);
  assert.strictEqual(TW.RealEstateTax.forHolding(15, 'vacant').rate, 0.15);
  assert.strictEqual(TW.RealEstateTax.forHolding(3, 'rent_out').rate, 0.35);
});

test('analyze: cgtAuto 預設開啟，依持有年數帶入稅率', () => {
  const r15 = TW.analyze({ years: 15, usage: 'vacant' });
  assert.strictEqual(r15.summary.cgtRateUsed, 0.15);
  const r30 = TW.analyze({ years: 30, usage: 'self_use' });
  assert.strictEqual(r30.summary.cgtRateUsed, 0.10);
});

test('analyze: 極短期持有兩平漲幅最高（來回交易成本+高稅率主導）', () => {
  const be2  = TW.analyze({ years: 2,  usage: 'self_use' }).summary.breakEvenNominal;
  const be15 = TW.analyze({ years: 15, usage: 'self_use' }).summary.breakEvenNominal;
  assert.ok(be2 > be15, `2年兩平${be2} 應遠高於 15年${be15}`);
});

test('analyze: 持有期間實付利息應少於完整貸款期總利息（15年賣、貸30年）', () => {
  const r = TW.analyze({ years: 15, loanTerm: 30 });
  assert.ok(r.summary.totalInterest < r.summary.totalInterestFullTerm,
    `15年實付利息${r.summary.totalInterest} 應 < 30年總利息${r.summary.totalInterestFullTerm}`);
});

// ---- 機動利率 ---------------------------------------------------------
test('Mortgage 機動利率: 無調整時等同固定利率公式', () => {
  const fixed = new TW.Mortgage({ principal: 28000000, annualRate: 0.0235, years: 30 });
  const float0 = new TW.Mortgage({ principal: 28000000, annualRate: 0.0235, years: 30, rateChanges: [] });
  assert.ok(approx(fixed.monthlyPayment, float0.monthlyPayment, 1e-6));
});

test('Mortgage 機動利率: 第6年升1%，月付重算變高、期末仍攤還至0、總利息增加', () => {
  const base = new TW.Mortgage({ principal: 28000000, annualRate: 0.0235, years: 30 });
  const up = new TW.Mortgage({ principal: 28000000, annualRate: 0.0235, years: 30,
    rateChanges: [{ year: 6, delta: 0.01 }] });
  assert.ok(up.maxMonthlyPayment > up.monthlyPayment, '升息後月付應高於起始月付');
  assert.ok(up.balanceAt(30) < 1, '期末餘額應約為0');
  assert.ok(up.totalInterest() > base.totalInterest(), '總利息應增加');
});

test('Mortgage 機動利率: 降息則月付變低', () => {
  const down = new TW.Mortgage({ principal: 28000000, annualRate: 0.0235, years: 30,
    rateChanges: [{ year: 6, delta: -0.005 }] });
  const payY10 = down.annualPayment(10) / 12;
  assert.ok(payY10 < down.monthlyPayment, '降息後月付應低於起始月付');
  assert.ok(down.balanceAt(30) < 1);
});

test('analyze: 升息情境使兩平漲幅上升', () => {
  const flat = TW.analyze({}).summary.breakEvenNominal;
  const up = TW.analyze({ rateDelta: 0.01, rateChangeYear: 6 }).summary.breakEvenNominal;
  assert.ok(up > flat, `升息1%後兩平(${up})應高於基準(${flat})`);
});

// ---- TaxPolicy --------------------------------------------------------
test('TaxPolicy: cgtAuto=false 尊重手動稅率', () => {
  const r = TW.TaxPolicy.resolve({ years: 30, usage: 'rent_out', cgtAuto: false, cgtRate: 0.2, cgtExemption: 0 });
  assert.strictEqual(r.rate, 0.2);
});

// ---- 相關性 -----------------------------------------------------------
test('correlatedGaussians: 樣本相關係數 ≈ 指定 rho', () => {
  const rng = TW.mulberry32(42);
  const n = 20000, rho = 0.4;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    const [x, y] = TW.correlatedGaussians(rng, rho);
    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
  }
  const cov = sxy / n - (sx / n) * (sy / n);
  const sd = Math.sqrt((sxx / n - (sx / n) ** 2) * (syy / n - (sy / n) ** 2));
  assert.ok(Math.abs(cov / sd - rho) < 0.03, `樣本rho=${cov / sd}`);
});

// ---- 黃金數字回歸（重構時守住正確性） -----------------------------------
test('黃金數字: 預設情境的關鍵輸出不得漂移', () => {
  const s = TW.analyze({}).summary;
  assert.ok(Math.abs(s.monthlyPayment - 108463) < 1, `月付=${s.monthlyPayment}`);
  assert.ok(Math.abs(s.breakEvenNominal - 0.0446) < 0.0005, `兩平=${s.breakEvenNominal}`);
  assert.strictEqual(s.cgtRateUsed, 0.15);
});

test('黃金數字: 蒙地卡羅預設(seed=1, 1000次)結果不得漂移', () => {
  const r = TW.monteCarlo({}, { trials: 1000, seed: 1 });
  assert.strictEqual(r.pBuyWins, 0.086);
  assert.ok(Math.abs(r.buy.p50 - 103256850) < 1);
});

test('MonteCarlo: 股房相關性越高，買房勝率越低（分散效果消失）', () => {
  const ind = TW.monteCarlo({}, { trials: 2000, seed: 9, rhoStockHouse: 0 });
  const cor = TW.monteCarlo({}, { trials: 2000, seed: 9, rhoStockHouse: 0.7 });
  assert.ok(cor.pBuyWins <= ind.pBuyWins + 0.02,
    `rho=0.7 勝率(${cor.pBuyWins})不應明顯高於獨立(${ind.pBuyWins})`);
});

// ---- 退休宅模式 -------------------------------------------------------
test('退休宅: 兩階段租金都有作用（前段收租、退休後對手付租）', () => {
  const s = TW.analyze({ usage: 'retirement', years: 40, retireYear: 20 }).summary;
  assert.ok(s.totalNetRent > 0, '出租期應有淨租金收入');
  assert.ok(s.totalAltRent > 0, '退休期替代路徑應付房租');
  assert.strictEqual(s.sold, false, '退休宅預設不賣（遺產）');
});

test('退休宅: 租金避險使兩平漲幅低於純出租', () => {
  const beRet = TW.analyze({ usage: 'retirement', years: 40, retireYear: 20 }).summary.breakEvenNominal;
  const beRent = TW.analyze({ usage: 'rent_out', years: 40 }).summary.breakEvenNominal;
  assert.ok(beRet < beRent, `退休宅兩平(${beRet})應低於純出租(${beRent})`);
});

test('退休宅: 不賣的期末淨值高於賣出（省交易成本與稅）', () => {
  const noSell = TW.analyze({ usage: 'retirement', years: 40, retireYear: 20, sellAtEnd: false }).summary;
  const sell = TW.analyze({ usage: 'retirement', years: 40, retireYear: 20, sellAtEnd: true }).summary;
  assert.ok(noSell.buyFinal > sell.buyFinal);
  assert.strictEqual(sell.cgt > 0 || sell.saleGross > 0, true);
});

test('退休宅: 入住滿6年賣出適用自住稅率10%', () => {
  const s = TW.analyze({ usage: 'retirement', years: 40, retireYear: 20, sellAtEnd: true }).summary;
  assert.strictEqual(s.cgtRateUsed, 0.10);
  const short = TW.analyze({ usage: 'retirement', years: 22, retireYear: 20, sellAtEnd: true }).summary;
  assert.strictEqual(short.cgtRateUsed, 0.15, '只住2年→非自住15%');
});

// ---- 蒙地卡羅 ---------------------------------------------------------
test('mulberry32: 同 seed 產生相同序列（可重現）', () => {
  const a = TW.mulberry32(42), b = TW.mulberry32(42);
  for (let i = 0; i < 5; i++) assert.strictEqual(a(), b());
});

test('MonteCarlo: 同 seed 結果完全可重現', () => {
  const r1 = TW.monteCarlo({}, { trials: 500, seed: 7 });
  const r2 = TW.monteCarlo({}, { trials: 500, seed: 7 });
  assert.strictEqual(r1.pBuyWins, r2.pBuyWins);
  assert.strictEqual(r1.buy.p50, r2.buy.p50);
});

test('MonteCarlo: 機率與百分位落在合理範圍且 p5<p50<p95', () => {
  const r = TW.monteCarlo({}, { trials: 1000, seed: 1 });
  assert.ok(r.pBuyWins >= 0 && r.pBuyWins <= 1);
  assert.ok(r.buy.p5 < r.buy.p50 && r.buy.p50 < r.buy.p95);
  assert.ok(r.invest.p5 < r.invest.p50 && r.invest.p50 < r.invest.p95);
});

test('MonteCarlo: 黑天鵝使買房左尾更差（p5 下降）', () => {
  const noSwan = TW.monteCarlo({}, { trials: 2000, seed: 3, swanProb: 0 });
  const swan   = TW.monteCarlo({}, { trials: 2000, seed: 3, swanProb: 0.03, swanHouse: -0.40 });
  assert.ok(swan.buy.p5 < noSwan.buy.p5, `黑天鵝下 p5(${swan.buy.p5}) 應更差`);
});

test('MonteCarlo: 黑天鵝機率越高，賣屋負資產機率越高', () => {
  const lo = TW.monteCarlo({}, { trials: 2000, seed: 5, swanProb: 0.005, swanHouse: -0.40 });
  const hi = TW.monteCarlo({}, { trials: 2000, seed: 5, swanProb: 0.05, swanHouse: -0.40 });
  assert.ok(hi.pBuyNegEquity >= lo.pBuyNegEquity);
});

test('analyze: 利率/通膨/報酬率為目前預設值', () => {
  const r = TW.analyze({});
  assert.strictEqual(r.sim.assumptions.inflation, 0.02);
  assert.strictEqual(r.sim.assumptions.mortgageRate, 0.0235);
  assert.strictEqual(r.sim.assumptions.depositRate, 0.017);
});
