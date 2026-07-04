'use strict';
/* config.js — 所有預設值與滑桿範圍集中在此，非工程師可直接修改。
 * scale：顯示值→引擎值的倍率；pct：是否為百分比(顯示 2.35 → 引擎 0.0235)。 */

const FIELDS = [
  { group: '基本設定', items: [
    { key: 'idleAssets',     label: '閒置資產',          min: 0,    max: 5000, step: 50,  def: 1000, scale: 1e4, unit: '萬',
      input: 'number', note: '直接輸入，單位：萬' },
    { key: 'price',          label: '房屋總價',          min: 0,    max: 10000,step: 100, def: 3500, scale: 1e4, unit: '萬',
      input: 'number', note: '直接輸入，單位：萬' },
    { key: 'years',          label: '持有/分析年數',      min: 5,    max: 60,   step: 1,   def: 30,   unit: '年',
      note: '退休宅模式建議設到預期壽命（如40–50年）' },
    { key: 'retireYear',     label: '退休入住年（退休宅模式）', min: 5, max: 40, step: 1, def: 20,  unit: '年',
      note: '買後第幾年退休搬進去住；僅「退休宅」模式使用' },
    { key: 'appreciation',   label: '房價年漲幅（情境）', min: -3,   max: 10,   step: 0.1, def: 2,    pct: true, unit: '%/年',
      note: '你預期這間實際每年漲多少' },
  ]},
  { group: '貸款', items: [
    { key: 'downPaymentPct', label: '頭期款比例',        min: 10,   max: 60,   step: 1,   def: 20,   pct: true, unit: '%',
      note: '首購自住最高可貸8成→頭款20%' },
    { key: 'loanTerm',       label: '貸款年限',          min: 10,   max: 40,   step: 1,   def: 30,   unit: '年' },
    { key: 'mortgageRate',   label: '房貸利率（起始）',   min: 1,    max: 5,    step: 0.05,def: 2.35, pct: true, unit: '%',
      note: '央行五大銀行新承做 2.31–2.33%' },
    { key: 'rateDelta',      label: '機動利率調整幅度',   min: -1,   max: 2,    step: 0.25,def: 0,    pct: true, unit: '%',
      note: '台灣房貸為機動利率！建議壓測 +0.5%~+1%（2022-23央行升息5次共+0.75%）' },
    { key: 'rateChangeYear', label: '利率調整生效年',     min: 2,    max: 15,   step: 1,   def: 6,    unit: '年' },
    { key: 'graceYears',     label: '寬限期（只繳息）',   min: 0,    max: 5,    step: 1,   def: 0,    unit: '年' },
  ]},
  { group: '市場假設', items: [
    { key: 'inflation',      label: '通膨率',            min: 0,    max: 6,    step: 0.1, def: 2.0,  pct: true, unit: '%',
      note: '主計總處 2026/5 CPI 年增 2.2%' },
    { key: 'depositRate',    label: '定存利率',          min: 0,    max: 4,    step: 0.05,def: 1.70, pct: true, unit: '%',
      note: '臺灣銀行一年期 1.70%' },
    { key: 'stockReturn',    label: '股市預期報酬',       min: 0,    max: 12,   step: 0.5, def: 7,    pct: true, unit: '%' },
    { key: 'bondReturn',     label: '債市預期報酬',       min: 0,    max: 8,    step: 0.5, def: 3,    pct: true, unit: '%' },
    { key: 'stockWeight',    label: '股票配置比重',       min: 0,    max: 100,  step: 5,   def: 60,   pct: true, unit: '%' },
  ]},
  { group: '持有成本', items: [
    { key: 'propertyTaxPct', label: '房屋稅+地價稅（佔市值）', min: 0, max: 0.5, step: 0.01, def: 0.10, pct: true, unit: '%/年',
      note: '出租非自住適用囤房稅，建議調高至 0.15–0.30%' },
    { key: 'maintenancePct', label: '維修/折舊提存（佔市值）', min: 0, max: 2,   step: 0.05, def: 0.50, pct: true, unit: '%/年',
      note: '建物會折舊，常被漏算' },
    { key: 'mgmtMonthly',    label: '管理費（每月）',      min: 0,    max: 20000,step: 500, def: 4000, unit: '元' },
    { key: 'insuranceAnnual',label: '火險地震險（每年）',  min: 0,    max: 20000,step: 500, def: 3000, unit: '元' },
  ]},
  { group: '交易與稅', items: [
    { key: 'buyCostPct',     label: '買進成本（契稅/代書/仲介）', min: 0, max: 6, step: 0.1, def: 2.5, pct: true, unit: '%' },
    { key: 'sellCostPct',    label: '賣出成本（仲介）',    min: 0,    max: 6,    step: 0.1, def: 4.0,  pct: true, unit: '%' },
    { key: 'cgtRate',        label: '房地合一稅率',       min: 0,    max: 45,   step: 1,   def: 10,   pct: true, unit: '%',
      note: '持有>10年+自住=10%；短期最高45%' },
    { key: 'cgtExemption',   label: '自住免稅額',         min: 0,    max: 800,  step: 50,  def: 400,  scale: 1e4, unit: '萬' },
  ]},
  { group: '租金（使用方式於下方選）', items: [
    { key: 'rentMonthly',    label: '市場月租金',         min: 20000, max: 150000, step: 1000, def: 60000, unit: '元',
      note: '中山區3500萬約NT$55k–65k（毛殖利率~2%）' },
    { key: 'vacancyRate',    label: '空置率（僅出租）',    min: 0,    max: 20,   step: 1,   def: 5,    pct: true, unit: '%' },
    { key: 'rentTaxRate',    label: '租賃所得實質稅率（僅出租）', min: 0, max: 30, step: 1, def: 10, pct: true, unit: '%',
      note: '租金列所得，可扣43%必要費用後按邊際稅率；高所得者可調高' },
  ]},
  { group: '凶宅 / 風險', items: [
    { key: 'stigmaExitPct',  label: '同棟凶宅外溢折價（賣出）', min: 0, max: 40, step: 1, def: 5, pct: true, unit: '%',
      note: '若買的是凶宅本身 → 拉到 20–40%' },
  ]},
];

const USAGE_LABELS = {
  vacant: '空置（純賭增值）',
  self_use: '自住（省下房租）',
  rent_out: '出租（收租金）',
  retirement: '退休宅（先出租→退休入住）',
};

// 蒙地卡羅專用參數（改動時只重跑模擬，不影響上方確定性計算）
const MC_FIELDS = [
  { key: 'trials',     label: '模擬次數',        min: 500, max: 10000, step: 500, def: 3000, unit: '次' },
  { key: 'stockVol',   label: '股市年化波動',     min: 5,   max: 35,   step: 1,   def: 18, pct: true, unit: '%', note: '台股歷史約 20%' },
  { key: 'bondVol',    label: '債市年化波動',     min: 0,   max: 15,   step: 1,   def: 6,  pct: true, unit: '%' },
  { key: 'houseVol',   label: '房價年化波動',     min: 2,   max: 20,   step: 1,   def: 8,  pct: true, unit: '%' },
  { key: 'rhoStockHouse', label: '股市↔房價相關性', min: 0, max: 80,   step: 5,   def: 40, pct: true, unit: '%',
    note: '台灣長期約0.3–0.5；愈高=危機時兩者同跌，買房愈難避險' },
  { key: 'swanProb',   label: '黑天鵝年發生機率', min: 0,   max: 8,    step: 0.5, def: 1.5, pct: true, unit: '%', note: '1.5%≈30年內36%會遇到' },
  { key: 'swanHouse',  label: '黑天鵝→房價衝擊',  min: -60, max: 0,    step: 5,   def: -35, pct: true, unit: '%', note: '崩盤/大地震（單一實體資產最痛）' },
  { key: 'swanMarket', label: '黑天鵝→股市衝擊',  min: -60, max: 0,    step: 5,   def: -20, pct: true, unit: '%', note: '系統性危機才會兩者齊跌' },
];

// 購屋身分：影響可貸成數與寬限期（央行第七波信用管制，2024/9 起）
const PROFILES = {
  first:  { label: '首購（自然人第1戶）',  minDownPct: 10, graceAllowed: true,
            note: '無限貸令限制，銀行實務約可貸7–8成' },
  second: { label: '第2戶以上（限貸令）',  minDownPct: 50, graceAllowed: false,
            note: '央行第七波：台北第2戶上限5成、不得有寬限期；囤房稅2.0適用，建議房屋稅%調高' },
};

const SOURCES = `資料來源：通膨—行政院主計總處(2026/5 CPI 年增2.20%、核心2.12%、2025全年1.66%)；
房貸利率—中央銀行五大銀行新承做購屋貸款利率(2026/1–4 約2.31–2.33%)；
定存—臺灣銀行一年期定存固定利率1.70%。股債報酬為長期名目假設，可自行調整。
限貸令—中央銀行第七波選擇性信用管制(2024/9)。本工具為教育用途，非投資建議。`;
