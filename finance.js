/*
 * finance.js — 台北買房 vs 投資 財務模型
 * --------------------------------------------------
 * 設計原則：
 *   - OOP：每個財務概念一個類別，職責單一、可獨立測試。
 *   - 純邏輯：不碰 DOM，瀏覽器與 Node 共用（檔尾 UMD 匯出）。
 *   - 單位：全部以「新台幣元」為單位（不是萬元）。
 *
 * 核心問題：手上有一筆閒置資產，要拿去「買房長期持有」還是「投資（股債/定存）」？
 *   買房路徑：頭期款 + 買進成本先付掉，剩餘投資；每年養房現金流（房貸本息 + 持有成本）
 *             從投資部位提領；期末賣房（扣交易成本、房地合一稅、清償餘額）。
 *   投資路徑：閒置資產全額複利成長，無養房支出。
 *   損益兩平漲幅 g*：使「買房期末淨值 = 投資期末淨值」的房價年複合漲幅。
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;            // Node / 測試
  } else {
    root.TWHome = api;               // 瀏覽器：window.TWHome
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const pow = Math.pow;
  const pick = (v, d) => (v === undefined || v === null ? d : v);

  // ---- 可重現亂數（seed 化，讓蒙地卡羅可被測試） ----------------------
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  // Box-Muller：標準常態亂數
  function gaussian(rng) {
    let u = 0, v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  // 相關常態對（Cholesky 2x2）：z2 與 z1 的相關係數為 rho
  function correlatedGaussians(rng, rho) {
    const z1 = gaussian(rng), z2 = gaussian(rng);
    return [z1, rho * z1 + Math.sqrt(1 - rho * rho) * z2];
  }
  function percentile(sorted, q) {
    if (sorted.length === 0) return NaN;
    const i = (sorted.length - 1) * q;
    const lo = Math.floor(i), hi = Math.ceil(i);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
  }
  function describe(arr) {
    const s = arr.slice().sort((x, y) => x - y);
    const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
    return {
      mean, min: s[0], max: s[s.length - 1],
      p5: percentile(s, 0.05), p25: percentile(s, 0.25), p50: percentile(s, 0.5),
      p75: percentile(s, 0.75), p95: percentile(s, 0.95),
    };
  }

  // ---- 假設參數（利率、通膨、報酬率） ------------------------------------
  class Assumptions {
    constructor(o = {}) {
      this.inflation    = pick(o.inflation,    0.02);   // 年通膨
      this.mortgageRate = pick(o.mortgageRate, 0.0235); // 房貸年利率
      this.depositRate  = pick(o.depositRate,  0.017);  // 定存年利率
      this.stockReturn  = pick(o.stockReturn,  0.07);   // 股市年報酬
      this.bondReturn   = pick(o.bondReturn,   0.03);   // 債市年報酬
      this.stockWeight  = pick(o.stockWeight,  0.6);    // 股票配置比重
      this.alternative  = pick(o.alternative,  'portfolio'); // 'portfolio' | 'deposit'
    }
    // 股債混合的加權報酬
    get portfolioReturn() {
      const w = this.stockWeight;
      return w * this.stockReturn + (1 - w) * this.bondReturn;
    }
    // 「不買房時這筆錢的機會成本報酬率」
    get investReturn() {
      return this.alternative === 'deposit' ? this.depositRate : this.portfolioReturn;
    }
  }

  // ---- 房貸：本息攤還 + 寬限期 + 機動利率 --------------------------------
  // 台灣房貸幾乎全為機動計息：利率調整時，以「剩餘本金＋剩餘期數」重算月付金。
  // rateChanges: [{ year, delta }] → 自第 year 年起，利率 = annualRate + delta。
  class Mortgage {
    constructor({ principal, annualRate, years, graceYears = 0, rateChanges = [] }) {
      this.principal = principal;
      this.annualRate = annualRate;
      this.years = years;
      this.graceYears = graceYears;
      this.rateChanges = rateChanges;
      this._build();
    }
    _build() {
      const graceM = Math.round(this.graceYears * 12);
      const totalM = Math.round(this.years * 12);
      const changeAt = new Map(); // 月序(1-based) → 新年利率
      for (const rc of this.rateChanges) {
        changeAt.set(Math.round((rc.year - 1) * 12) + 1, this.annualRate + rc.delta);
      }
      let annual = this.annualRate;
      let c = annual / 12;
      let bal = this.principal;
      let M = null; // 目前月付金；寬限期結束與每次利率調整時重算
      const recast = (m) => {
        const rem = totalM - (m - 1);
        return c === 0 ? bal / rem : bal * c / (1 - pow(1 + c, -rem));
      };
      const sched = [];
      let maxPay = 0;
      for (let m = 1; m <= totalM; m++) {
        if (changeAt.has(m)) {
          annual = changeAt.get(m); c = annual / 12;
          if (m > graceM) M = recast(m);
        }
        if (m === graceM + 1) M = recast(m); // 寬限期結束，開始攤還
        const interest = bal * c;
        let pay, principalPaid;
        if (m <= graceM) {            // 寬限期：只繳息
          pay = interest;
          principalPaid = 0;
        } else {                      // 攤還期：本息
          pay = M;
          principalPaid = pay - interest;
        }
        bal = Math.max(0, bal - principalPaid);
        if (m > graceM && pay > maxPay) maxPay = pay;
        sched.push({ m, pay, interest, principalPaid, balance: bal, rate: annual });
      }
      this.schedule = sched;
      this.monthlyPayment = sched[graceM] ? sched[graceM].pay : sched[0].pay; // 首期攤還月付
      this.maxMonthlyPayment = maxPay;                                       // 升息後最高月付
    }
    // 第 year 年末的剩餘本金（year=0 → 原始本金）
    balanceAt(year) {
      if (year <= 0) return this.principal;
      const idx = Math.min(Math.round(year * 12), this.schedule.length) - 1;
      return this.schedule[idx].balance;
    }
    _sumYear(year, key) {
      const start = (year - 1) * 12;
      const end = Math.min(year * 12, this.schedule.length);
      let s = 0;
      for (let i = start; i < end; i++) s += this.schedule[i][key];
      return s;
    }
    annualPayment(year)  { return this._sumYear(year, 'pay'); }
    annualInterest(year) { return this._sumYear(year, 'interest'); }
    totalInterest() {
      return this.schedule.reduce((s, r) => s + r.interest, 0);
    }
  }

  // ---- 持有成本（每年）：房屋稅+地價稅、維修折舊、管理費、保險 -----------
  class HoldingCosts {
    constructor(o = {}) {
      this.propertyTaxPct  = pick(o.propertyTaxPct,  0.001);  // 房屋稅+地價稅 占市值約 %
      this.maintenancePct  = pick(o.maintenancePct,  0.005);  // 維修/折舊提存 占市值 %
      this.mgmtMonthly     = pick(o.mgmtMonthly,     4000);   // 管理費（月，元）
      this.insuranceAnnual = pick(o.insuranceAnnual, 3000);   // 火險地震險（年，元）
      this.inflation       = pick(o.inflation,       0.02);
    }
    // 第 year 年的持有成本。tax/maint 隨市值走，mgmt/ins 隨通膨走。
    forYear(year, marketValueStartOfYear) {
      const infl = pow(1 + this.inflation, year - 1);
      const tax  = marketValueStartOfYear * this.propertyTaxPct;
      const maint = marketValueStartOfYear * this.maintenancePct;
      const mgmt = this.mgmtMonthly * 12 * infl;
      const ins  = this.insuranceAnnual * infl;
      return { tax, maint, mgmt, ins, total: tax + maint + mgmt + ins };
    }
  }

  // ---- 房地合一稅 2.0（賣出資本利得稅） ---------------------------------
  // 預設：持有>10年 + 自住，稅率 10%、免稅額 400 萬。
  // （短期/非自住請改：35%(2~5年)、20%(5~10年)、15%(>10年)）
  class RealEstateTax {
    constructor(o = {}) {
      this.exemption = pick(o.exemption, 4000000); // 自住免稅額
      this.rate      = pick(o.rate,      0.10);     // 稅率
    }
    onSale({ salePrice, acquisitionCost, transferCost }) {
      const gain = salePrice - acquisitionCost - transferCost;
      const taxable = Math.max(0, gain - this.exemption);
      return { gain, taxable, tax: taxable * this.rate };
    }
    // 依持有年數與使用方式，自動給出房地合一 2.0 稅率與免稅額
    //   自住(設籍滿6年)：10% + 400萬免稅額
    //   非自住：≤2年45%、2~5年35%、5~10年20%、>10年15%（無自住免稅額）
    static forHolding(years, usage) {
      if (usage === 'self_use' && years >= 6) return { rate: 0.10, exemption: 4000000 };
      let rate;
      if (years <= 2) rate = 0.45;
      else if (years <= 5) rate = 0.35;
      else if (years <= 10) rate = 0.20;
      else rate = 0.15;
      return { rate, exemption: 0 };
    }
  }

  // ---- 稅制決策：把「用哪個稅率」的政策判斷從 analyze 抽離 ---------------
  class TaxPolicy {
    // cgtAuto=false → 尊重手動值；否則依持有年數+使用方式查法定級距
    static resolve({ years, usage, cgtAuto, cgtRate, cgtExemption }) {
      if (cgtAuto === false) {
        return { rate: pick(cgtRate, 0.10), exemption: pick(cgtExemption, 4000000) };
      }
      return RealEstateTax.forHolding(pick(years, 30), pick(usage, 'rent_out'));
    }
  }

  // ---- 標的物件 ---------------------------------------------------------
  class Property {
    constructor(o = {}) {
      this.price          = pick(o.price,          35000000);
      this.downPaymentPct = pick(o.downPaymentPct, 0.20);  // 最低頭期款（自住可貸8成）
      this.buyCostPct     = pick(o.buyCostPct,     0.025); // 買進成本（契稅/代書/仲介）
      this.sellCostPct    = pick(o.sellCostPct,    0.04);  // 賣出成本（仲介）
      this.stigmaExitPct  = pick(o.stigmaExitPct,  0.05);  // 同棟凶宅外溢折價（賣出時）
      // 租金相關
      this.usage          = pick(o.usage,          'rent_out'); // 'vacant'|'self_use'|'rent_out'
      this.rentMonthly    = pick(o.rentMonthly,    60000);  // 月租金（市場行情，元）
      this.vacancyRate    = pick(o.vacancyRate,    0.05);   // 空置率（僅出租）
      this.rentTaxRate    = pick(o.rentTaxRate,    0.10);   // 租賃所得實質稅率（僅出租）
    }
    get downPayment() { return this.price * this.downPaymentPct; }
    get loanAmount()  { return this.price - this.downPayment; }
    get buyCost()     { return this.price * this.buyCostPct; }
    get annualRent()  { return this.rentMonthly * 12; }
    get grossYield()  { return this.annualRent / this.price; } // 毛租金殖利率
  }

  // ---- 模擬引擎：逐年推演買房 vs 投資 -----------------------------------
  class Simulation {
    constructor(cfg = {}) {
      this.assumptions = cfg.assumptions instanceof Assumptions ? cfg.assumptions : new Assumptions(cfg.assumptions);
      this.property    = cfg.property    instanceof Property    ? cfg.property    : new Property(cfg.property);
      this.holding     = cfg.holding     instanceof HoldingCosts? cfg.holding     : new HoldingCosts(cfg.holding);
      this.cgt         = cfg.cgt         instanceof RealEstateTax? cfg.cgt        : new RealEstateTax(cfg.cgt);
      this.idleAssets  = pick(cfg.idleAssets, 10000000);
      this.years       = pick(cfg.years, 30);
      this.loanTerm    = pick(cfg.loanTerm, 30);
      this.graceYears  = pick(cfg.graceYears, 0);
      this.appreciation = pick(cfg.appreciation, 0.02); // 房價年漲幅（情境假設）
      this.rateChanges = cfg.rateChanges || [];          // 機動利率調整 [{year, delta}]
      this.retireYear  = pick(cfg.retireYear, 20);       // 退休宅：第幾年入住
      // 退休宅預設不賣（住到老/遺產）；其他模式預設期末賣出實現
      this.sellAtEnd   = pick(cfg.sellAtEnd, this.property.usage !== 'retirement');
    }

    // 房貸只依建構參數而定，與房價漲幅無關 → 快取。
    // （solveBreakEven 二分法與蒙地卡羅數千次呼叫不必重建 360 期攤還表）
    get mortgage() {
      if (!this._mort) {
        const a = this.assumptions, p = this.property;
        this._mort = new Mortgage({
          principal: p.loanAmount,
          annualRate: a.mortgageRate,
          years: this.loanTerm,
          graceYears: this.graceYears,
          rateChanges: this.rateChanges,
        });
      }
      return this._mort;
    }

    // 第 y 年租金現金流（隨通膨成長）：
    //   rent_out    → 買房路徑收淨租金（扣空置、所得稅）
    //   self_use    → 替代路徑需付房租（僅自住者適用）
    //   retirement  → 退休宅：第 retireYear 年前出租，之後入住自住
    //                 （替代路徑退休後無房，需以通膨後租金租到老）
    _rentFor(y) {
      const p = this.property;
      const rentY = p.annualRent * pow(1 + this.assumptions.inflation, y - 1);
      let usage = p.usage;
      if (usage === 'retirement') usage = y <= this.retireYear ? 'rent_out' : 'self_use';
      return {
        netRent: usage === 'rent_out' ? rentY * (1 - p.vacancyRate) * (1 - p.rentTaxRate) : 0,
        altRent: usage === 'self_use' ? rentY : 0,
      };
    }

    // 期末處分：sellAtEnd=true 賣出實現（仲介費+房地合一稅）；
    // false = 續住/遺產，以市價(含凶宅折價)減貸款餘額計淨值，無交易成本與稅
    _terminalValue(houseValEnd, mort) {
      if (this.sellAtEnd) return this._settleSale(houseValEnd, mort);
      const afterStigma = houseValEnd * (1 - this.property.stigmaExitPct);
      return {
        tax: { gain: 0, taxable: 0, tax: 0 },
        netSale: afterStigma - mort.balanceAt(this.years),
      };
    }

    // 期末賣出結算：凶宅外溢折價 → 仲介費 → 房地合一稅 → 清償房貸餘額
    _settleSale(houseValEnd, mort) {
      const p = this.property;
      const afterStigma = houseValEnd * (1 - p.stigmaExitPct);
      const sellComm = afterStigma * p.sellCostPct;
      const tax = this.cgt.onSale({
        salePrice: afterStigma,
        acquisitionCost: p.price + p.buyCost,
        transferCost: sellComm,
      });
      const remaining = mort.balanceAt(this.years);
      return { tax, netSale: afterStigma - sellComm - tax.tax - remaining };
    }

    // 以指定房價漲幅 g 跑完整推演
    //
    // 對稱比較：兩條路徑消耗相同的「閒置資產 + 逐年養房預算」。
    //   買房：頭款+買進成本投入房子，剩餘投資；養房現金流由收入支應（被房子吃掉）。
    //   投資：不買房，連同「本來要拿去養房的那筆錢」也一起逐年投入市場。
    // 如此兩邊現金流入完全相同，差別只在「擺進房子 vs 擺進股債」，比較才公允。
    run(g = this.appreciation) {
      const a = this.assumptions, p = this.property;
      const r = a.investReturn;
      const N = this.years;
      const mort = this.mortgage;

      // 統一公式（以「共同養房預算」對齊兩路徑，使曲線都為正、且 diff 與框架無關）：
      //   買房路徑 pBuy：起手剩餘投資金，每年僅加入「淨租金收入」（出租才有）。
      //   替代路徑 pAlt：起手全額閒置資產，每年加入「養房預算 − 自住應付房租」。
      //   vacant：兩者租金皆 0 → 與原模型完全相同。
      //   self_use：pAlt 需付房租（少投資）→ 反映買房省下的房租。
      //   rent_out：pBuy 收淨租金（多投資）→ 反映租金收益。
      const side0 = this.idleAssets - p.downPayment - p.buyCost;
      let totalHolding = 0, totalNetRent = 0, totalAltRent = 0, totalInterestPaid = 0;
      let peakCarry = 0, peakNetCarry = -Infinity;
      let pBuy = side0;
      let pAlt = this.idleAssets;

      const series = {
        year: [0],
        houseValue: [p.price],
        loanBalance: [p.loanAmount],
        side: [side0],
        buyNW: [side0 + (p.price - p.loanAmount)],
        investNW: [this.idleAssets],
        carry: [0],
      };

      for (let y = 1; y <= N; y++) {
        const valStart = p.price * pow(1 + g, y - 1);
        const hc = this.holding.forYear(y, valStart).total;
        const pay = mort.annualPayment(y);
        const carry = pay + hc;                 // 當年養房總現金流
        totalHolding += hc;
        totalInterestPaid += mort.annualInterest(y); // 只累計持有期間實付利息
        if (carry > peakCarry) peakCarry = carry;

        const { netRent, altRent } = this._rentFor(y);
        totalNetRent += netRent;
        totalAltRent += altRent;
        const netCarry = carry - netRent;        // 出租後實際口袋現金流
        if (netCarry > peakNetCarry) peakNetCarry = netCarry;

        pBuy = pBuy * (1 + r) + netRent;
        pAlt = pAlt * (1 + r) + (carry - altRent);

        const valEnd = p.price * pow(1 + g, y);
        const bal = mort.balanceAt(y);
        series.year.push(y);
        series.houseValue.push(valEnd);
        series.loanBalance.push(bal);
        series.side.push(pBuy);
        series.carry.push(carry);
        series.buyNW.push(pBuy + (valEnd - bal));
        series.investNW.push(pAlt);
      }
      // 期末處分（賣出實現，或退休宅續住以市價計）
      const saleGross = p.price * pow(1 + g, N);
      const { tax, netSale } = this._terminalValue(saleGross, mort);

      const buyFinal = pBuy + netSale;
      const investFinal = pAlt;
      const inflD = pow(1 + a.inflation, N);

      // 槓桿與集中度
      const leverageRatio = p.downPayment > 0 ? p.price / p.downPayment : Infinity; // 以頭款控制全額資產的倍數
      const equityAtHorizon = saleGross - mort.balanceAt(N);
      const buyNWPreSale = pBuy + equityAtHorizon; // 賣出前的市值淨值
      const concentration = buyNWPreSale > 0 ? equityAtHorizon / buyNWPreSale : 1; // 不動產佔淨值比（流動性差、單一標的）

      const summary = {
        investReturn: r,
        buyFinal,
        investFinal,
        diff: buyFinal - investFinal,
        buyFinalReal: buyFinal / inflD,
        investFinalReal: investFinal / inflD,
        saleGross,
        netSale,
        cgt: tax.tax,
        capitalGain: tax.gain,
        totalInterest: totalInterestPaid,   // 持有期間（至賣出年）實付利息
        totalInterestFullTerm: mort.totalInterest(), // 完整貸款期總利息（參考）
        totalHolding,
        downPayment: p.downPayment,
        buyCost: p.buyCost,
        loanAmount: p.loanAmount,
        monthlyPayment: mort.monthlyPayment,
        maxMonthlyPayment: mort.maxMonthlyPayment,  // 升息後最高月付
        peakAnnualCarry: peakCarry,                 // 每年養房現金流高峰（毛）
        peakNetCarry: peakNetCarry,                 // 扣租金後實際口袋現金流高峰
        externalCashNeeded: side0 < 0 ? -side0 : 0, // 閒置資產不足支付頭款+買進成本的缺口
        usage: p.usage,
        grossYield: p.grossYield,                   // 毛租金殖利率
        annualRent: p.annualRent,
        totalNetRent,                               // 30年累計淨租金收入（出租）
        totalAltRent,                               // 30年累計省下/付出房租（自住）
        leverageRatio,                              // 槓桿倍數 = 房價 / 頭款
        concentration,                              // 期末不動產佔總淨值比（集中度）
        equityAtHorizon,                            // 期末房屋淨值（市值-貸款餘額）
        sold: this.sellAtEnd,                       // 期末是否賣出實現
        retireYear: this.retireYear,                // 退休宅入住年（僅 retirement 模式）
      };
      return { series, summary };
    }

    // 單一隨機路徑：投資報酬與房價漲幅逐年給定（黑天鵝已內含於陣列中）
    // rates[y-1] = 第 y 年投資報酬；growths[y-1] = 第 y 年房價漲幅
    // 與 run() 共用房貸/租金/賣出結算邏輯，僅逐年報酬與房價路徑不同。
    runStochastic(rates, growths) {
      const p = this.property;
      const N = this.years;
      const mort = this.mortgage;
      let pBuy = this.idleAssets - p.downPayment - p.buyCost;
      let pAlt = this.idleAssets;
      let houseVal = p.price;
      for (let y = 1; y <= N; y++) {
        const hc = this.holding.forYear(y, houseVal).total;
        const carry = mort.annualPayment(y) + hc;
        const { netRent, altRent } = this._rentFor(y);
        const r = rates[y - 1];
        pBuy = pBuy * (1 + r) + netRent;
        pAlt = pAlt * (1 + r) + (carry - altRent);
        houseVal = houseVal * (1 + growths[y - 1]);
      }
      const { netSale } = this._terminalValue(houseVal, mort);
      return { buyFinal: pBuy + netSale, investFinal: pAlt, netSale, houseVal };
    }

    // 損益兩平房價年漲幅：使 buyFinal == investFinal
    solveBreakEven() {
      const f = (g) => this.run(g).summary.diff; // 對 g 單調遞增
      let lo = -0.10, hi = 0.30;
      let flo = f(lo), fhi = f(hi);
      if (flo > 0) return lo;   // 連房價跌都划算（極少見）
      if (fhi < 0) return hi;   // 漲到 30% 都不划算
      for (let i = 0; i < 100; i++) {
        const mid = (lo + hi) / 2;
        const fm = f(mid);
        if (fm > 0) hi = mid; else lo = mid;
      }
      return (lo + hi) / 2;
    }
  }

  // ---- 蒙地卡羅：讓報酬與房價逐年隨機波動，含黑天鵝 -------------------
  class MonteCarlo {
    constructor(sim, cfg = {}) {
      this.sim = sim;
      this.trials     = pick(cfg.trials,     3000);
      this.stockVol   = pick(cfg.stockVol,   0.18);  // 股市年化波動
      this.bondVol    = pick(cfg.bondVol,    0.06);  // 債市年化波動
      this.houseVol   = pick(cfg.houseVol,   0.08);  // 房價年化波動
      this.swanProb   = pick(cfg.swanProb,   0.015); // 黑天鵝年發生機率
      this.swanHouse  = pick(cfg.swanHouse, -0.35);  // 黑天鵝對房價衝擊（單年）
      this.swanMarket = pick(cfg.swanMarket,-0.20);  // 黑天鵝對股市衝擊（單年）
      this.rhoStockHouse = pick(cfg.rhoStockHouse, 0.4); // 股市↔房價年報酬相關係數
      this.seed       = pick(cfg.seed,       123456789);
    }
    run() {
      const rng = mulberry32(this.seed);
      const a = this.sim.assumptions;
      const N = this.sim.years;
      const isDeposit = a.alternative === 'deposit';
      const buyArr = [], invArr = [];
      let wins = 0, buyNegEquity = 0, swanHits = 0;

      for (let t = 0; t < this.trials; t++) {
        const rates = [], growths = [];
        for (let y = 0; y < N; y++) {
          // 股市與房價的隨機衝擊具正相關（台灣長期約 0.3~0.5）：
          // 系統性危機時兩者同跌，獨立假設會低估買房路徑的尾部風險
          const [zStock, zHouse] = correlatedGaussians(rng, this.rhoStockHouse);
          let r;
          if (isDeposit) {
            r = a.depositRate; // 定存幾乎無波動
          } else {
            const stock = a.stockReturn + this.stockVol * zStock;
            const bond = a.bondReturn + this.bondVol * gaussian(rng);
            r = a.stockWeight * stock + (1 - a.stockWeight) * bond;
          }
          let g = this.sim.appreciation + this.houseVol * zHouse;
          if (rng() < this.swanProb) {          // 黑天鵝：同年衝擊房價與（非定存的）市場
            g += this.swanHouse;
            if (!isDeposit) r += this.swanMarket;
            swanHits++;
          }
          rates.push(r); growths.push(g);
        }
        const res = this.sim.runStochastic(rates, growths);
        buyArr.push(res.buyFinal);
        invArr.push(res.investFinal);
        if (res.buyFinal > res.investFinal) wins++;
        if (res.netSale < 0) buyNegEquity++;    // 賣屋不足清償房貸（負資產）
      }
      return {
        trials: this.trials,
        pBuyWins: wins / this.trials,
        pBuyNegEquity: buyNegEquity / this.trials,
        swanRatePerYear: swanHits / (this.trials * N),
        swanAtLeastOnce: 1 - pow(1 - this.swanProb, N),
        buy: describe(buyArr),
        invest: describe(invArr),
        buyArr, invArr,
      };
    }
  }

  // ---- 便捷入口：吃扁平參數物件，回傳完整分析 -------------------------
  function analyze(params = {}) {
    // 房地合一稅：政策判斷交給 TaxPolicy（cgtAuto=false 時尊重手動值）
    // 退休宅若期末賣出：入住滿 6 年視同自住（設籍自住優惠）
    const cgtAuto = params.cgtAuto !== false;
    let taxUsage = pick(params.usage, 'rent_out');
    if (taxUsage === 'retirement') {
      const lived = pick(params.years, 30) - pick(params.retireYear, 20);
      taxUsage = lived >= 6 ? 'self_use' : 'rent_out';
    }
    const cgtR = TaxPolicy.resolve({
      years: params.years, usage: taxUsage, cgtAuto,
      cgtRate: params.cgtRate, cgtExemption: params.cgtExemption,
    });
    const cgtRate = cgtR.rate, cgtExemption = cgtR.exemption;
    // 機動利率：rateDelta ≠ 0 時，自第 rateChangeYear 年起利率調整
    const rateChanges = params.rateDelta
      ? [{ year: pick(params.rateChangeYear, 6), delta: params.rateDelta }]
      : [];
    const sim = new Simulation({
      assumptions: {
        inflation: params.inflation,
        mortgageRate: params.mortgageRate,
        depositRate: params.depositRate,
        stockReturn: params.stockReturn,
        bondReturn: params.bondReturn,
        stockWeight: params.stockWeight,
        alternative: params.alternative,
      },
      property: {
        price: params.price,
        downPaymentPct: params.downPaymentPct,
        buyCostPct: params.buyCostPct,
        sellCostPct: params.sellCostPct,
        stigmaExitPct: params.stigmaExitPct,
        usage: params.usage,
        rentMonthly: params.rentMonthly,
        vacancyRate: params.vacancyRate,
        rentTaxRate: params.rentTaxRate,
      },
      holding: {
        propertyTaxPct: params.propertyTaxPct,
        maintenancePct: params.maintenancePct,
        mgmtMonthly: params.mgmtMonthly,
        insuranceAnnual: params.insuranceAnnual,
        inflation: params.inflation,
      },
      cgt: {
        exemption: cgtExemption,
        rate: cgtRate,
      },
      idleAssets: params.idleAssets,
      years: params.years,
      loanTerm: params.loanTerm,
      graceYears: params.graceYears,
      appreciation: params.appreciation,
      rateChanges,
      retireYear: params.retireYear,
      sellAtEnd: params.sellAtEnd,
    });
    const result = sim.run();
    const breakEvenNominal = sim.solveBreakEven();
    result.summary.breakEvenNominal = breakEvenNominal;
    result.summary.breakEvenReal = breakEvenNominal - sim.assumptions.inflation;
    result.summary.cgtAuto = cgtAuto;
    result.summary.cgtRateUsed = cgtRate;
    result.summary.cgtExemptionUsed = cgtExemption;
    result.sim = sim;
    return result;
  }

  // 便捷入口：以 analyze 相同參數建 Simulation，跑蒙地卡羅
  function monteCarlo(params = {}, mcParams = {}) {
    const sim = analyze(params).sim;
    return new MonteCarlo(sim, mcParams).run();
  }

  return {
    Assumptions, Mortgage, HoldingCosts, RealEstateTax, TaxPolicy, Property,
    Simulation, MonteCarlo, analyze, monteCarlo, mulberry32, correlatedGaussians,
  };
});
