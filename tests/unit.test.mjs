/* 단위 테스트 — 외부 패키지 없이 node:test 사용
 *   node --test tests/unit.test.mjs
 * 수집 스크립트의 계산·정리 함수, AI 문장 다듬기, 지표 정의 일관성, 데이터 구조 검증을 확인 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { COMPUTED, clean, guessFreq, trim, valueAsOf, round, parseWorldBank, parseSpdr, frontTicker, spliceRecent } from '../scripts/fetch-data.mjs';
import { readSheet } from '../scripts/lib/xlsx.mjs';
import { deflateRawSync } from 'node:zlib';
import { clean as aiClean, soften, cleanWatch, groundRefs, checkNumbers, stats as aiStats, weeklyBlock, energyLinks, chainLinks, macroLines, focusLines, modelOrder } from '../scripts/ai-insight.mjs';
import { readPairs, linkHealth, linkBlock, linkTelegram, linkJson, summary as linkSummary, WHY, KIND, weekly, trendChanges, trendJudge } from '../scripts/lib/link-health.mjs';
import { obsAsOf, rateDecomp, seasonDevAt, oilTightness, basketIndex, goldRealGap, yoySameWeek } from '../scripts/lib/combo.mjs';
import { SOURCES } from '../scripts/sources.mjs';
import { tgPost, failReason } from '../scripts/lib/telegram.mjs';
import { checkHealth, failCause } from '../scripts/alerts.mjs';
import { lastTrade, frontAt, ticker as futTicker, contractsFor, curveSpread, curveState } from '../scripts/lib/curve.mjs';
import { loadConfig } from '../scripts/lib/config.mjs';
import { validateData } from '../scripts/validate-data.mjs';
import { buildCatalog } from '../scripts/catalog.mjs';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

/* ---------- 계산 지표 공식 ---------- */
test('3-2-1 크랙 스프레드 = (휘발유×42×2 + 디젤×42 − WTI×3) ÷ 3', () => {
  near(COMPUTED.crack321.calc(2.5, 3.0, 80), (2.5 * 84 + 3.0 * 42 - 240) / 3);   // 32.0
  near(COMPUTED.crack321.calc(2.5, 3.0, 80), 32);
});
test('LNG 수출 마진 = TTF(€/MWh)×유로/달러÷3.412 − 헨리허브', () => {
  near(COMPUTED.lng_spread.calc(34.12, 1.0, 3), 7);
});
test('항공유: 크랙(항공유 $/gal ×42 − 브렌트)·디젤과의 차이·재고 일수, 수집 소스 순서', () => {
  near(COMPUTED.jet_crack.calc(3.0, 100), 26);
  near(COMPUTED.jet_diesel.calc(3.2, 3.0), 8.4);
  near(COMPUTED.jet_diesel.calc(2.9, 3.0), -4.2);          // 항공유가 더 싸면 음수
  near(COMPUTED.jet_days.calc(45, 1.6), 28.125);
  for (const k of ['jet_crack', 'jet_diesel']) assert.equal(COMPUTED[k].asof, true);
  assert.deepEqual(COMPUTED.jet_crack.inputs, ['jet_fuel', 'brent']);
  assert.deepEqual(COMPUTED.jet_diesel.inputs, ['jet_fuel', 'diesel']);
  assert.deepEqual(SOURCES.jet_fuel.map(x => x.fred || x.eia), ['DJFUELUSGULF', 'PET.EER_EPJK_PF4_RGC_DPG.D']);
  assert.equal(SOURCES.jet_demand[0].avg, 4);
  assert.equal(SOURCES.us_jet[0].scale, 0.001);
});
test('LNG 수출 마진: 유럽행(TTF €/MWh → $/MMBtu 환산)·아시아행(JKM 은 이미 $/MMBtu 라 그대로 뺄셈)', () => {
  near(COMPUTED.lng_spread.calc(88, 1.124, 3.0), 88 * 1.124 / 3.412 - 3.0);   // ≈ 25.99
  near(COMPUTED.jkm_hh.calc(29.9, 3.0), 26.9);
  near(COMPUTED.jkm_hh.calc(2, 3.0), -1);                                       // 아시아 가스가 더 싸면 음수
  assert.deepEqual(COMPUTED.jkm_hh.inputs, ['jkm', 'natgas']);
  assert.equal(COMPUTED.jkm_hh.asof, true);
});
test('석탄÷가스 상대가격 = 뉴캐슬 석탄($/t) ÷ JKM($/MMBtu), 같은 달끼리', () => {
  near(COMPUTED.coal_jkm.calc(140, 28), 5);
  assert.equal(COMPUTED.coal_jkm.byMonth, true);
  assert.deepEqual(COMPUTED.coal_jkm.inputs, ['coal', 'aux_jkm_m']);
});
test('단순 계산 지표', () => {
  near(COMPUTED.brent_wti.calc(85, 80), 5);
  near(COMPUTED.gold_silver.calc(4000, 50), 80);
  near(COMPUTED.hy_ig.calc(3.2, 0.8), 2.4);
  near(COMPUTED.us_crude_total.calc(420, 280), 700);
  near(COMPUTED.kr_us_base.calc(2.5, 4.0), -1.5);
});
test('디젤 크랙·재고 일수·비료 구매력', () => {
  near(COMPUTED.diesel_crack.calc(3.0, 100), 26);              // 3$/gal × 42 − 100
  near(COMPUTED.gasoline_crack.calc(2.5, 80), 25);             // 2.5$/gal × 42 − 80
  near(COMPUTED.distill_days.calc(102.6, 3.9), 102.6 / 3.9);   // 백만 bbl ÷ 백만 b/d = 일
  near(COMPUTED.gasoline_days.calc(208, 8.32), 25);
  near(COMPUTED.fert_afford_urea.calc(400, 200), 2);
  near(COMPUTED.fert_afford_dap.calc(800, 200), 4);
  for (const k of ['fert_afford_urea', 'fert_afford_dap']) { assert.equal(COMPUTED[k].byMonth, true); assert.equal(COMPUTED[k].inputs[1], 'aux_maize_m'); }
});

/* ---------- 관측치 정리 ---------- */
test('clean: 중복 날짜는 마지막 값, 오름차순, 비유한값 제거, 배율 적용', () => {
  const out = clean([['2026-01-03', 3], ['2026-01-01', 1], ['2026-01-02', NaN], ['2026-01-03', 4], ['', 9]], 0.5);
  assert.deepEqual(out, [['2026-01-01', 0.5], ['2026-01-03', 2]]);
});
test('guessFreq: 관측 간격으로 주기 추정', () => {
  const mk = (step, n = 10) => Array.from({ length: n }, (_, i) => [new Date(Date.UTC(2025, 0, 1 + i * step)).toISOString().slice(0, 10), i]);
  assert.equal(guessFreq(mk(1)), 'D');
  assert.equal(guessFreq(mk(7)), 'W');
  assert.equal(guessFreq(mk(30)), 'M');
  assert.equal(guessFreq(mk(91)), 'Q');
});
test('trim: 일간은 2년만 보관', () => {
  const old = [new Date(Date.now() - 3 * 365 * 86400000).toISOString().slice(0, 10), 1];
  const now = [new Date().toISOString().slice(0, 10), 2];
  assert.deepEqual(trim([old, now], 'D'), [now]);
  assert.deepEqual(trim([old, now], 'M'), [old, now]);
});
test('valueAsOf: 그날 이전 가장 최근 값', () => {
  const obs = [['2026-01-01', 1], ['2026-01-05', 5], ['2026-01-09', 9]];
  assert.equal(valueAsOf(obs, '2026-01-06'), 5);
  assert.equal(valueAsOf(obs, '2026-01-09'), 9);
  assert.equal(valueAsOf(obs, '2025-12-31'), null);
});
test('round: 유효숫자 8자리', () => { assert.equal(round(1 / 3), 0.33333333); });

/* ---------- AI 문장 다듬기 ---------- */
test('soften: 과장 표현 완화', () => {
  assert.equal(soften('전례 없는 상승'), '이례적인 상승');
  assert.equal(soften('가능성이 큽니다'), '가능성이 있습니다');
});
test('AI clean: 매수·매도 권유 문장 제거, 사상 최고 교정, 내부 필드명 제거', () => {
  assert.equal(aiClean('유가가 올랐다. 지금 매수하세요.', 200), '유가가 올랐다.');
  assert.match(aiClean('금값이 사상 최고다.', 200), /최근 수년 중 최고/);
  assert.equal(aiClean('chg_1m 이 컸다.', 200), null);
  assert.equal(aiClean('   ', 200), null);
});
test('관심 종목 문장: 목표가·수익 보장 제거', () => {
  assert.equal(cleanWatch('업황 개선 기대. 목표가 50달러.', 200), '업황 개선 기대.');
});

/* ---------- 지표 정의 일관성 ---------- */
test('지표 정의: id 중복 없음, 분류·단위·소수자리·판단 방식 유효', async () => {
  const cfg = await loadConfig();
  const cats = new Set(cfg.categories.map(c => c.id));
  const seen = new Set();
  for (const i of cfg.indicators) {
    assert.ok(!seen.has(i.id), `id 중복: ${i.id}`); seen.add(i.id);
    assert.ok(cats.has(i.cat), `${i.id}: 분류 ${i.cat} 없음`);
    assert.ok(['pp', 'abs', 'pct'].includes(i.changeMode), `${i.id}: changeMode ${i.changeMode}`);
    assert.ok(Number.isInteger(i.dp), `${i.id}: dp`);
    if (i.derived) assert.ok(seen.has(i.derived.a) || cfg.indicators.some(x => x.id === i.derived.a), `${i.id}: derived 재료 없음`);
  }
});
test('수집 소스: 카드 지표가 아닌 소스는 가이드용(gd_·tk_)·계산용 보조(aux_)만', async () => {
  const cfg = await loadConfig();
  const ids = new Set(cfg.indicators.map(i => i.id));
  const orphan = Object.keys(SOURCES).filter(id => !ids.has(id) && !/^(gd_|tk_|aux_)/.test(id));
  assert.deepEqual(orphan, []);
  for (const id of Object.keys(COMPUTED)) assert.ok(ids.has(id), `계산 지표 ${id} 가 CONFIG 에 없음`);
});
test('지표 해설(notes.js)·계절 메모(season.js)는 있는 지표만 가리킴', async () => {
  const cfg = await loadConfig();
  const ids = new Set(cfg.indicators.map(i => i.id));
  const ctx = { window: {} }; ctx.window.window = ctx.window;
  vm.runInNewContext(await readFile(new URL('../notes.js', import.meta.url), 'utf8'), ctx);
  const bad = Object.keys(ctx.window.NOTES).filter(id => !ids.has(id));
  assert.deepEqual(bad, [], `notes.js 에만 있는 id: ${bad.join(', ')}`);
});
test('지표 카탈로그 문서가 최신', async () => {
  const cur = await readFile(new URL('../docs/indicator-catalog.md', import.meta.url), 'utf8');
  assert.equal(cur, await buildCatalog(), 'node scripts/catalog.mjs 로 다시 만드세요');
});

/* ---------- 데이터 구조 검증 ---------- */
test('validateData: 정상 구조 통과', () => {
  const d = { generatedAt: new Date().toISOString(), series: { a: { source: 'FRED:X', freq: 'D', obs: [['2026-01-01', 1], ['2026-01-02', 1.1]] } }, errors: [] };
  assert.deepEqual(validateData(d).errors, []);
});
test('validateData: 날짜 역순·중복·숫자 아님·관측치 부족은 오류', () => {
  const mk = obs => ({ generatedAt: new Date().toISOString(), series: { a: { source: 'X', freq: 'D', obs } } });
  assert.ok(validateData(mk([['2026-01-02', 1], ['2026-01-01', 2]])).errors.length);
  assert.ok(validateData(mk([['2026-01-01', 1], ['2026-01-01', 2]])).errors.length);
  assert.ok(validateData(mk([['2026-01-01', 1], ['2026-01-02', '2']])).errors.length);
  assert.ok(validateData(mk([['2026-01-01', 1]])).errors.length);
  assert.ok(validateData({ series: {} }).errors.length);
});
test('validateData: 급변은 오류가 아니라 검증 필요 메모 (값 유지)', () => {
  const d = { generatedAt: new Date().toISOString(), series: { a: { source: 'X', freq: 'D', obs: [['2026-01-01', 100], ['2026-01-02', 200]] } } };
  const r = validateData(d);
  assert.deepEqual(r.errors, []);
  assert.equal(r.stats.spikes, 1);
});

/* ---------- AI 근거 검증 ---------- */
const gRows = [
  { id: 'us10y', name: '미국 10년물 금리', cat: 'rates', value: 4.12, date: '2026-10-16', chg_prev: -0.03, chg_1m: 0.21, position: 78 },
  { id: 'wti', name: 'WTI 원유 (미국)', cat: 'energy', value: 71.35, date: '2026-10-16', chg_1m: -5.4, chg_1y: -12.33 }
];
test('AI 근거 지표: 데이터에 없는 ID 제거, 기준일은 데이터에서 붙임, ID 가 없으면 본문 이름으로 찾음', () => {
  assert.deepEqual(groundRefs(['us10y', 'made_up', 'us10y'], gRows), [{ id: 'us10y', date: '2026-10-16' }]);
  assert.deepEqual(groundRefs([], gRows, ['WTI 원유가 하락']), [{ id: 'wti', date: '2026-10-16' }]);
  assert.deepEqual(groundRefs(undefined, gRows), []);
});
test('AI 숫자 대조: 값·변화율·분포 위치와 맞는지, 날짜·연도·개수는 제외', () => {
  const g = checkNumbers(['미국 10년물 4.12%, 한 달 +0.21%p, 상위 22%. WTI 71.4달러(1개월 −5.4%)', '3가지 확인, 2026년 10월 16일, 2026-10-16 기준', '엉뚱한 9.99%'], gRows);
  assert.equal(g.checked, 6);
  assert.equal(g.matched, 5);
  assert.deepEqual(g.unmatched, ['9.99%']);
});

/* ---------- 상관관계 (corr.js) ---------- */
const loadCorr = async () => {
  const ctx = {}; vm.createContext(ctx);
  vm.runInContext(await readFile(new URL('../corr.js', import.meta.url), 'utf8'), ctx);
  return ctx.CORR;
};
/** 주간 합성 시계열: 수익률 배열 → 수준 (월요일 날짜) */
const wkSeries = (id, rets, mode = 'pct', freq = 'W') => {
  let v = 100; const t0 = Date.UTC(2024, 0, 1);   // 월요일
  const hist = rets.map((r, i) => { v = mode === 'pct' ? v * (1 + r) : v + r; return { date: new Date(t0 + i * 7 * 86400000).toISOString().slice(0, 10), value: v }; });
  return { id, mode, freq, hist };
};
const noise = n => { let s = 7; return Array.from({ length: n }, () => { s = (s * 16807) % 2147483647; return (s / 2147483647 - 0.5) * 0.04; }); };
test('상관: 같은 변화 = +1, 반대 변화 = −1, 추세만 같은 무관한 두 지표는 낮음', async () => {
  const C = await loadCorr(), r = noise(80);
  const a = wkSeries('a', r), b = wkSeries('b', r.map(x => x * 2)), c = wkSeries('c', r.map(x => -x));
  near(C.pair(a, b).windows[1].r, 1, 1e-9);
  near(C.pair(a, c).windows[1].r, -1, 1e-9);
  // 둘 다 꾸준히 오르지만 흔들림은 무관 → 수준 상관은 높아도 변화율 상관은 낮아야 함
  const r2 = noise(160).slice(80);
  const up1 = wkSeries('u1', r.map(x => x + 0.01)), up2 = wkSeries('u2', r2.map(x => x + 0.01));
  assert.ok(Math.abs(C.pair(up1, up2).windows[1].r) < 0.4);
});
test('상관: 표본 부족이면 계산 안 함, 월간이 끼면 월간 기준', async () => {
  const C = await loadCorr(), r = noise(80);
  const p = C.pair(wkSeries('a', r.slice(0, 10)), wkSeries('b', r.slice(0, 10)));
  assert.ok(p.windows.every(w => w.r == null));
  assert.equal(C.pair(wkSeries('a', r), { ...wkSeries('m', r), freq: 'M' }).basis, 'M');
  assert.equal(C.keyOf('2026-10-17', 'W'), '2026-10-12');
  assert.equal(C.keyOf('2026-10-17', 'M'), '2026-10');
});
test('상관: 선행·후행 — A 가 3주 먼저 움직이면 lag +3', async () => {
  const C = await loadCorr(), r = noise(90);
  const a = wkSeries('a', r.slice(3));
  // b 의 t 주 변화 = a 의 (t−3) 주 변화
  const b2 = wkSeries('b', [0, 0, 0, ...r.slice(3, -3)]);
  const p = C.pair(a, b2);
  assert.ok(p.lead && p.lead.lag === 3 && p.lead.r > 0.9, JSON.stringify(p.lead));
  const q = C.pair(b2, a);
  assert.ok(q.lead && q.lead.lag === -3, JSON.stringify(q.lead));
});
test('상관: 순위와 겹친 차트', async () => {
  const C = await loadCorr(), r = noise(80), r2 = noise(160).slice(80);
  const list = [wkSeries('a', r), wkSeries('same', r), wkSeries('inv', r.map(x => -x)), wkSeries('other', r2), wkSeries('short', r.slice(0, 5))];
  const t = C.top('a', list);
  assert.equal(t.pos[0].id, 'same'); assert.equal(t.neg[0].id, 'inv');
  assert.ok(!t.pos.concat(t.neg).some(x => x.id === 'short'));
  const ov = C.overlay(list[0], list[1], 52);
  assert.equal(ov.a.length, 52); near(ov.a[0], 100); near(ov.b[0], 100);
});
test('관계 분석: 민감도(기울기)·이동 상관·반전', async () => {
  const C = await loadCorr(), r = noise(120);
  const a = wkSeries('a', r), b = wkSeries('b', r.map(x => x * 0.5));
  near(C.beta(a, b).beta, 0.5, 1e-9);
  // 앞 60주는 같은 방향, 뒤 60주는 반대 방향 → 현재 음수, 반전 시점 존재
  const flipB = wkSeries('f', r.map((x, i) => (i < 60 ? x : -x)));
  const ro = C.rolling(a, flipB);
  assert.ok(ro.pts.length > 10 && ro.pts.at(-1).r < -0.9 && ro.pts[0].r > 0.9);
  assert.ok(ro.flip && ro.flip.from > 0);
});
test('관계 분석: 사건 반응 — A 급등 다음 주 B 가 오르면 평균 플러스, 연속 사건은 한 번', async () => {
  const C = await loadCorr(), r = noise(150);
  const ra = r.slice(), rb = r.map(x => x * 0.1);
  for (const i of [20, 50, 80, 110, 140]) { ra[i] = 0.2; rb[i + 1] = 0.05; }
  ra[21] = 0.2;   // 연속 급등 → 한 번으로
  const ev = C.events(wkSeries('a', ra), wkSeries('b', rb));
  assert.equal(ev.up.n, 5);
  assert.ok(ev.up.res[0].avg > 0.03 && ev.up.res[0].up >= 4, JSON.stringify(ev.up));
  assert.ok(Math.abs(ev.base.res[0].avg) < 0.01);
});
test('관계 분석: 비율·차이와 기간 내 위치', async () => {
  const C = await loadCorr(), r = noise(60);
  const ra = C.ratio(wkSeries('a', r.map(x => x + 0.01)), wkSeries('b', r));
  assert.equal(ra.kind, 'ratio'); assert.ok(ra.pctl > 90);   // A 가 꾸준히 더 오름 → 비율 최고권
  const d = C.ratio(wkSeries('a', r, 'diff'), wkSeries('b', r.map(x => x - 200), 'diff'));
  assert.equal(d.kind, 'diff');
});
test('관계 분석: 엇갈림 — 평소 같은 방향인데 최근 8주 반대로 크게 움직이면 감지', async () => {
  const C = await loadCorr(), r = noise(80);
  const rb = r.map((x, i) => (i >= 72 ? -x : x));
  const ra = r.map((x, i) => (i >= 72 ? Math.abs(x) + 0.01 : x));   // 최근 A 는 계속 오르고 B 는 반대
  const rb2 = ra.map((x, i) => (i >= 72 ? -x : x));
  const d = C.divergence(wkSeries('a', ra), wkSeries('b', rb2), 1);
  assert.ok(d && d.on && d.r1 > 0.5 && d.rr < 0, JSON.stringify(d));
  assert.equal(C.divergence(wkSeries('a', ra), wkSeries('b', ra), 1).on, false);
  assert.equal(C.divergence(wkSeries('a', ra), wkSeries('b', rb2), -1).on, false);   // 반대 짝 기대면 감지 안 함
  void rb;
});

/* ---------- 월요일 주간판 ---------- */
test('주간판: 1주 변화(일간 7일 전·주간 직전 발표·월간 없음)와 이번 주 발표 여부', () => {
  const day = 86400000, now = Date.now(), iso = t => new Date(t).toISOString().slice(0, 10);
  const dObs = Array.from({ length: 40 }, (_, i) => [iso(now - (39 - i) * day), 100 + i]);
  const d = aiStats('wti', { freq: 'D', obs: dObs }, { name: 'WTI', cat: 'energy', unit: '$', dp: 2, mode: 'pct' });
  near(d.chg_1w, (139 - 132) / 132 * 100, 0.01);
  assert.equal(d.released_7d, true);
  const mObs = Array.from({ length: 24 }, (_, i) => [iso(now - (23 - i) * 30 * day - 20 * day), 3 + i / 100]);
  const m = aiStats('cpi', { freq: 'M', obs: mObs }, { name: 'CPI', cat: 'inflation', unit: '%', dp: 1, mode: 'pp' });
  assert.equal(m.chg_1w, null); assert.equal(m.released_7d, false);
});
test('주간판 지시: 한 주 크게 움직인 지표 · 이번 주 발표 · 매일 브리핑 제목', () => {
  const rows = [
    { id: 'wti', name: 'WTI', value: 70, unit: '$', date: '2026-10-16', freq: 'D', chg_1w: -6, chg_1m: -3, z_1m: -1, chg_unit: '%', released_7d: true },
    { id: 'us10y', name: '미국 10년물', value: 4.1, unit: '%', date: '2026-10-16', freq: 'D', chg_1w: 0.01, chg_1m: 0.2, z_1m: 1, chg_unit: '%p', released_7d: true },
    { id: 'cpi', name: 'CPI', value: 3, unit: '%', date: '2026-10-15', freq: 'M', chg_1w: null, chg_prev: 0.1, chg_unit: '%p', released_7d: true }
  ];
  const prev = { generatedAt: '2026-10-16T22:30:00Z', briefing: { headline: '어제' }, briefHistory: [{ date: '2026-10-12', headline: '주초 제목', top3: ['a'] }, { date: '2026-10-11', headline: '지난 주간', weekly: true }] };
  const t = weeklyBlock(prev, rows);
  assert.ok(/월요일 주간판/.test(t));
  assert.ok(t.indexOf('WTI: 1주 -6%') < t.indexOf('미국 10년물: 1주'), '평소 변동 대비 큰 순서');
  assert.ok(/CPI: 3% \(2026-10-15/.test(t));
  assert.ok(/주초 제목/.test(t) && !/지난 주간/.test(t), '지난 주간판 제목은 제외');
  assert.ok(/어제/.test(weeklyBlock({ generatedAt: '2026-10-16T22:30:00Z', briefing: { headline: '어제' } }, rows)), '기록이 없으면 지난 브리핑 하나라도');
});

/* ---------- World Bank 월간 가격표 (xlsx) ---------- */
/** 테스트용 최소 zip(xlsx) 만들기: { 이름: 내용 } — 저장·deflate 섞어서 */
function makeZip(files) {
  const locals = [], centrals = []; let off = 0;
  Object.entries(files).forEach(([name, text], i) => {
    const data = Buffer.from(text, 'utf8'), method = i % 2 ? 8 : 0, body = method ? deflateRawSync(data) : data, nm = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(method, 8); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(method, 10); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nm, body); centrals.push(ch, nm); off += 30 + nm.length + body.length;
  });
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}
const pinkSheet = () => makeZip({
  'xl/workbook.xml': '<workbook><sheets><sheet name="AFOSHEET" sheetId="1" r:id="rId1"/><sheet name="Monthly Prices" sheetId="2" r:id="rId2"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
  'xl/sharedStrings.xml': '<sst><si><t>World Bank Commodity Price Data</t></si><si><t xml:space="preserve">Urea </t></si><si><t>DAP</t></si><si><r><t>Potassium </t></r><r><t>chloride **</t></r></si><si><t>1960M01</t></si><si><t>2026M08</t></si><si><t>2026M09</t></si><si><t>&#8230;</t></si></sst>',
  'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1"><v>9</v></c></row></sheetData></worksheet>',
  'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row>' +
    '<row r="5"><c r="B5" t="s"><v>1</v></c><c r="C5" t="s"><v>2</v></c><c r="E5" t="s"><v>3</v></c></row>' +
    '<row r="6"><c r="B6" t="inlineStr"><is><t>($/mt)</t></is></c></row>' +
    '<row r="7"><c r="A7" t="s"><v>4</v></c><c r="B7" t="s"><v>7</v></c><c r="C7"><v>40.5</v></c></row>' +
    '<row r="8"><c r="A8" t="s"><v>5</v></c><c r="B8"><v>410.25</v></c><c r="C8"><v>640</v></c><c r="E8"><v>355.5</v></c></row>' +
    '<row r="9"><c r="A9" t="s"><v>6</v></c><c r="B9"><v>420</v></c><c r="C9"/><c r="E9"><v>360</v></c></row></sheetData></worksheet>'
});
test('xlsx 읽기: 시트 이름으로 찾기, 공유 문자열·서식 문자열·빈 칸·열 위치', () => {
  const rows = readSheet(pinkSheet(), /^monthly prices$/i);
  assert.equal(rows[1][1], 'Urea '); assert.equal(rows[1][4], 'Potassium chloride **');
  assert.equal(rows[4][2], 640); assert.equal(rows[4][3], null);
  assert.throws(() => readSheet(pinkSheet(), /^없는 시트$/), /시트 없음/);
  assert.throws(() => readSheet(Buffer.from('not a zip'), /x/), /zip/);
});
test('World Bank 가격표 → 월간 관측치 (품목 머리글 앞부분 일치, 숫자 아닌 값·빈 칸 제외)', () => {
  const rows = readSheet(pinkSheet(), /^monthly prices$/i);
  assert.deepEqual(parseWorldBank(rows, 'Urea'), [['2026-08-01', 410.25], ['2026-09-01', 420]]);
  assert.deepEqual(parseWorldBank(rows, 'DAP'), [['1960-01-01', 40.5], ['2026-08-01', 640]]);
  assert.deepEqual(parseWorldBank(rows, 'Potassium chloride'), [['2026-08-01', 355.5], ['2026-09-01', 360]]);
  assert.throws(() => parseWorldBank(rows, 'Phosphate rock'), /없음/);
});

/* ---------- 에너지 3축: 연결 신호 판정 ---------- */
test('에너지 연결 신호: 데이터로 [지지]·[해당 없음]·[지지·반대 공존] 판정', () => {
  const r = (id, name, value, extra = {}) => ({ id, name, value, unit: '', date: '2026-10-16', chg_unit: '%', ...extra });
  const mv = v => ({ chg_1m: v, chg_1w: v });   // 월요일(주간판)에 돌아도 같은 결과
  const rows = [
    r('brent', '브렌트유', 100, { chg_3m: 15, ...mv(5) }), r('wti', 'WTI', 95, mv(5)),
    r('jkm', 'JKM', 14, mv(8)), r('ttf', 'TTF', 40, mv(4)), r('eurusd', '유로/달러', 1.1, mv(0)), r('natgas', '헨리허브', 3, mv(-3)),
    r('coal_jkm', '석탄÷가스 상대가격', 6.5, { date: '2026-07-01' }),
    r('coal_pw_jpn', '일본 석탄 발전 비중', 29, { chg_1y: -0.4, chg_unit: '%p' }), r('coal_pw_kor', '한국 석탄 발전 비중', 37, { chg_1y: -1, chg_unit: '%p' }),
    r('lng_spread', 'LNG 수출 마진', 9), r('ng_storage', '미국 가스 저장량', 3500, { season_dev: 2 }),
    r('power_gas', '미국 가스 발전 비중', 39, { ...mv(-2), chg_unit: '%p' }), r('power_coal', '미국 석탄 발전 비중', 16, { ...mv(1.5), chg_unit: '%p' }),
    r('coking_amr', '원료탄 (AMR)', 160, mv(6)), r('nuclear_util', '미국 원전 가동률', 92),
    r('jet_crack', '항공유 크랙', 85.7, { date: '2026-10-20', unit: '$/bbl', position: 92, ...mv(2) }), r('gasoline_crack', '휘발유 크랙', 20, { unit: '$/bbl', position: 50, ...mv(1) }), r('jet_days', '항공유 재고 일수', 24.5, { date: '2026-10-16', season_dev: -6 })
  ];
  const { snap, links } = energyLinks(rows);
  const get = n => links.find(l => l.startsWith(n));
  assert.ok(snap.oil.length && snap.gas.length && snap.coal.length);
  assert.ok(snap.oil.some(x => /^항공유 크랙 85\.7\$\/bbl \(2026-10-20/.test(x)), '원유 현황에 항공유 크랙(기준일 포함)');
  assert.ok(snap.oil.some(x => /항공유 재고 일수 24\.5일 \(평년 대비 -6%, 2026-10-16 기준\)/.test(x)), '원유 현황에 항공유 재고 일수(평년 대비)');
  assert.match(get('①'), /\[지지\]/);                       // 브렌트 3개월 +15%
  assert.match(get('②'), /지지·반대 공존/);                    // 6.5 < 7 이지만 일본·한국 석탄 비중 감소
  assert.match(get('②'), /2026-07-01 기준/);
  assert.match(get('③'), /\[지지\].*아시아가 비쌈/);           // 14 − 40×1.1/3.412 ≈ 1.1
  assert.match(get('④'), /\[지지\]/);                       // 마진 9
  assert.match(get('⑤'), /\[지지\]/);                       // 가스 −2 · 석탄 +1.5
  assert.match(get('⑥'), /\[지지\]/);                       // 원유·가스·석탄 모두 +2% 넘게
  assert.match(get('⑦'), /\[해당 없음\]/);                   // 원전 92%
  assert.match(get('⑧'), /\[지지\].*항공유 크랙 85\.7.*위치 92.*항공유 마진 매우 높음/);  // 위치 85 이상
  assert.ok(snap.oil.some(x => /^휘발유 크랙 20/.test(x)), '원유 현황에 휘발유 크랙');
  assert.deepEqual(energyLinks([]).links, []);
});

/* ---------- 연결 블록: 식량·중국 철강·한국 수입 부담 ---------- */
test('연결 블록 신호: 식량·철강·한국 판정', () => {
  const r = (id, name, value, extra = {}) => ({ id, name, value, unit: '', date: '2026-10-16', chg_unit: '%', freq: 'D', ...extra });
  const mv = v => ({ chg_1m: v, chg_1w: v });
  const M = { freq: 'M', date: '2026-09-01' };
  const rows = [
    r('ttf', 'TTF', 88, { chg_3m: 20, ...mv(4) }), r('fert_urea', '요소', 410, { ...M, chg_3m: 12, chg_1m: 3 }),
    r('fert_afford_urea', '비료 구매력 (요소÷옥수수)', 2.3, { ...M, chg_3m: 9, position: 90 }), r('fert_afford_dap', '비료 구매력 (DAP÷옥수수)', 4.1, { ...M, position: 85 }),
    r('corn', '옥수수', 183, { chg_3m: -11, ...mv(-4) }), r('dxy', '달러인덱스', 102, mv(0.5)), r('fert_cf', '질소 비료 (CF)', 118, mv(-8)), r('fert_mos', 'MOS', 18, mv(-20)),
    r('iron_ore', '철광석', 90, { ...mv(-6), position: 5 }), r('coking_amr', '원료탄 (AMR)', 160, mv(-5)), r('audusd', '호주달러', 0.69, mv(-2)),
    r('usdcny', '위안/달러', 6.7, mv(0.8)), r('bdry', '벌크선', 13, mv(2)),
    r('usdkrw', '원/달러', 1330, mv(-3.5)), r('brent', '브렌트유', 110, mv(8)), r('brent_krw', '원화 환산 브렌트', 146000, { ...mv(4), chg_3m: 12, position: 90 }),
    r('jkm', 'JKM', 30, mv(10)), r('kr_cpi', '한국 CPI', 2.9, M)
  ];
  const ch = chainLinks(rows);
  const get = (k, n) => ch[k].links.find(l => l.startsWith(n));
  assert.match(get('food', '①'), /\[지지\]/);           // 가스 3개월 +20%, 요소 +12%
  assert.match(get('food', '②'), /\[지지\].*비싼 구간/);
  assert.match(get('food', '③'), /\[지지\]/);           // 옥수수 −11%, 구매력 +9%
  assert.match(get('food', '④'), /지지·반대 공존/);       // CF −8% vs 요소 +3%
  assert.match(get('food', '⑤'), /\[해당 없음\]/);
  assert.match(get('steel', '①'), /\[지지\]/);
  assert.match(get('steel', '②'), /\[지지\]/);
  assert.match(get('steel', '③'), /\[지지\]/);          // 위안 약세 + 철광석 하락
  assert.match(get('steel', '④'), /\[해당 없음\]/);
  assert.match(get('steel', '⑤'), /저점권/);
  assert.match(get('korea', '①'), /\[지지\]/);          // (1.10×0.965−1) ≈ +6.2%
  assert.match(get('korea', '②'), /\[지지\].*덜어줌/);     // 원화 강세가 유가 충격 덜어줌
  assert.match(get('korea', '④'), /\[지지\].*2026-09/);
  assert.ok(ch.korea.snap.some(x => /원화 환산 LNG.*39,900원/.test(x)));
  assert.ok(ch.food.snap.some(x => /2026-09 기준, 3개월/.test(x)));
  const empty = chainLinks([]);
  assert.deepEqual([empty.food.links, empty.steel.links, empty.korea.links], [[], [], []]);
});

/* ---------- SPDR 금 ETF 보유량 ---------- */
test('parseSpdr: 날짜(글자·엑셀 숫자)·톤 열, 휴일 행 제외', () => {
  const rows = [
    ['Date', 'Closing Price', 'Ounces of Gold per Share', 'Tonnes of Gold'],
    ['18-Nov-2004', 44.38, 0.1, 8.09],
    ['25-Nov-2004', 'US Holiday', 'US Holiday', 'US Holiday'],
    ['5-Oct-2026', 380, 0.0917, 1050.5],
    [46314, 379.69, 0.0917, 1058.47]   // 2026-10-19 (엑셀 날짜 숫자)
  ];
  assert.deepEqual(parseSpdr(rows), [['2004-11-18', 8.09], ['2026-10-05', 1050.5], ['2026-10-19', 1058.47]]);
  assert.throws(() => parseSpdr([['Date', 'Price']]), /열 없음/);
});

/* ---------- 텔레그램 받는 곳: 내용은 공유 채널로만, 개인 채팅은 운영 알림 ---------- */
test('텔레그램 내용 메시지: 공유 채널이 있으면 거기로만, 없거나 같은 ID 면 개인 채팅, 실패하면 개인 채팅에 알림', async () => {
  const realFetch = globalThis.fetch, env0 = { ...process.env };
  let sent = [], failChat = null;
  globalThis.fetch = async (url, opt) => {
    if (!String(url).includes('api.telegram.org')) return realFetch(url, opt);
    const b = JSON.parse(opt.body); sent.push({ chat: b.chat_id, text: b.text });
    return b.chat_id === failChat ? { ok: false, status: 403 } : { ok: true, status: 200 };
  };
  const col = { title: '테스트 제목', oneline: '한 줄 정리' };
  const watch = { headline: '헤드', theme: '테마', ideas: [{ ticker: 'AAA', stance: '관심', point: '핵심', invalidation: '철회' }] };
  const universe = new Map([['AAA', 'AAA · 테스트 (ETF)']]);
  const run = async (share, tag) => {
    Object.assign(process.env, { TELEGRAM_BOT_TOKEN: 'tok', TELEGRAM_CHAT_ID: '111', TELEGRAM_SHARE_CHAT_ID: share });
    const m = await import(`../scripts/ai-insight.mjs?dest-${tag}`);
    sent = [];
    await m.sendColumnTelegram(col); await m.sendWatchlistTelegram(watch, universe, 'kst'); await m.sendTelegramLong('가\n\n나', '리서치 리포트 요약');
    return sent;
  };
  try {
    // 공유 채널 설정: 세 종류 모두 공유 채널로 한 번씩만, 개인 채팅은 0건
    let r = await run('222', 'share');
    assert.deepEqual(r.map(x => x.chat), ['222', '222', '222']);
    assert.match(r[0].text, /투자 권유가 아닙니다/);                       // 칼럼: 공유 채널용 안내
    assert.match(r[1].text, /⚠️ 투자 권유가 아닙니다/);                   // 관심 종목: 강화된 안내
    assert.doesNotMatch(r[1].text, /텔레그램 전용/);
    // 공유 채널 없음: 개인 채팅으로 (시험·재생성용 personal_only 와 같은 동작)
    r = await run('', 'none');
    assert.deepEqual(r.map(x => x.chat), ['111', '111', '111']);
    assert.match(r[1].text, /텔레그램 전용/);
    assert.doesNotMatch(r[0].text, /참고용 글이며/);
    // 공유 채널이 개인 채팅과 같은 ID: 한 번만
    r = await run('111', 'same');
    assert.deepEqual(r.map(x => x.chat), ['111', '111', '111']);
    // 공유 채널 전송 실패 → 개인 채팅에 한 줄 알림 (칼럼 한 건 + 관심 종목 한 건 + 리포트 한 건)
    failChat = '222';
    r = await run('222', 'fail');
    assert.deepEqual(r.map(x => x.chat), ['222', '111', '222', '111', '222', '111']);
    assert.match(r[1].text, /공유 채널로 칼럼 전송이 실패/);
    assert.match(r[3].text, /관심 종목·ETF/);
  } finally {
    globalThis.fetch = realFetch;
    for (const k of ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'TELEGRAM_SHARE_CHAT_ID']) { if (env0[k] === undefined) delete process.env[k]; else process.env[k] = env0[k]; }
  }
});

/* ---------- 조합 지표: 재료의 발표 시차 맞추기 ---------- */
const dayIso = (start, i) => new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10);
test('금리 분해: 두 금리가 모두 발표된 날짜만 쓰고, 한쪽만 먼저 나온 최신 날은 제외', () => {
  // 40일치: 10년물은 매일 +0.01, 실질금리는 매일 +0.004 → 30일 변화 0.30 = 실질 0.12 + 기대인플레 0.18
  const us = [], real = [];
  for (let i = 0; i < 40; i++) { us.push([dayIso('2026-09-01', i), 4 + i * 0.01]); real.push([dayIso('2026-09-01', i), 2 + i * 0.004]); }
  us.push([dayIso('2026-09-01', 40), 9]);   // 10년물만 하루 먼저 발표 (값이 튀어도 계산에 들어가면 안 됨)
  const out = rateDecomp(us, real), last = out[out.length - 1];
  assert.equal(last.date, dayIso('2026-09-01', 39), '기준일 = 둘 다 있는 마지막 날');
  assert.equal(last.base, dayIso('2026-09-01', 9));
  near(last.d10, 0.30); near(last.dReal, 0.12); near(last.dBei, 0.18); near(last.driver, -0.06);
  near(last.dReal + last.dBei, last.d10);
  // 자료 공백: 기준 시점이 30~37일 전 범위에 없으면 계산하지 않음
  const gappy = [['2026-01-01', 4], ['2026-03-20', 4.5]];
  assert.equal(rateDecomp(gappy, [['2026-01-01', 2], ['2026-03-20', 2.1]]).length, 0);
  assert.equal(typeof COMPUTED.rate_driver.build, 'function');
  assert.deepEqual(COMPUTED.rate_driver.inputs, ['us10y', 'real10y']);
});
test('순유동성: 연준 자산 날짜 기준, 7일보다 오래된 재료 값은 쓰지 않음', () => {
  const c = COMPUTED.net_liq;
  assert.deepEqual(c.inputs, ['fed_bs', 'aux_tga', 'aux_rrp']);
  assert.equal(c.asof, true); assert.equal(c.maxLag, 7);
  near(c.calc(6.7, 0.8, 0.3), 5.6);
  assert.equal(SOURCES.aux_tga[0].scale, 1e-6);    // 백만$ → 조$
  assert.equal(SOURCES.aux_rrp[0].scale, 1e-3);    // 십억$ → 조$
  const tga = [['2026-10-21', 0.8], ['2026-10-28', 0.9]];
  assert.deepEqual(obsAsOf(tga, '2026-10-28', 7), ['2026-10-28', 0.9]);
  assert.deepEqual(obsAsOf(tga, '2026-11-04', 7), ['2026-10-28', 0.9]);   // 꼭 7일 전까지는 허용
  assert.equal(obsAsOf(tga, '2026-11-11', 7), null);                       // 2주 묵은 값은 사용 안 함
  assert.equal(obsAsOf(tga, '2026-10-01', 7), null);
});
test('석유 수급 빡빡함: 평년 대비 부족 평균, 네 재료가 모두 있는 주만', () => {
  // 주간 6년치: 평년 100 → 올해 90 (평년 대비 −10%)
  const mk = (cur, lastDate = '2026-10-23') => { const o = []; for (let k = 5; k >= 1; k--) o.push([dayIso(lastDate, -k * 364), 100]); o.push([lastDate, cur]); return o; };
  near(seasonDevAt(mk(90), '2026-10-23', 90), -10);
  assert.equal(seasonDevAt(mk(90).slice(3), '2026-10-23', 90), null);   // 과거 2년뿐 → 계산 안 함
  const t = oilTightness([mk(90), mk(95), mk(100), mk(85)]).pop();
  assert.equal(t.date, '2026-10-23'); near(t.score, 7.5);               // −평균(−10, −5, 0, −15)
  assert.deepEqual(t.devs.map(Math.round), [-10, -5, 0, -15]);
  // 한 재료만 새 주(10/30)가 먼저 나오면 그 주는 계산하지 않고 10/23 에 머묾
  const ahead = mk(90).concat([['2026-10-30', 50]]);
  assert.equal(oilTightness([ahead, mk(95), mk(100), mk(85)]).pop().date, '2026-10-23');
  assert.deepEqual(COMPUTED.oil_tight.inputs, ['us_crude', 'gasoline_days', 'distill_days', 'jet_days']);
  assert.equal(COMPUTED.oil_tight.freq, 'W');
});
test('AI 조합 재료: 판정과 기준일이 줄마다 들어감', () => {
  const us = [], real = [];
  for (let i = 0; i < 40; i++) { us.push([dayIso('2026-09-01', i), 4 + i * 0.01]); real.push([dayIso('2026-09-01', i), 2 + i * 0.008]); }
  const mk = cur => { const o = []; for (let k = 5; k >= 1; k--) o.push([dayIso('2026-10-23', -k * 364), 100]); o.push(['2026-10-23', cur]); return o; };
  const series = { us10y: { obs: us }, real10y: { obs: real }, us_crude: { obs: mk(90) }, gasoline_days: { obs: mk(90) }, distill_days: { obs: mk(90) }, jet_days: { obs: mk(90) } };
  const rows = [{ id: 'net_liq', value: 5.6, date: '2026-10-28', chg_1m: 2.1 }, { id: 'fed_bs', value: 6.7, date: '2026-10-28', chg_1m: -0.4 }, { id: 'crack321', position: 20 }];
  const { lines, nums } = macroLines(rows, series);
  assert.equal(lines.length, 3);   // 재료가 있는 줄만 (구리÷금·CCC·금은 재료 없음)
  assert.match(lines[0], /금리 분해 \[실질금리 주도\] 미국 10년물 2026-09-10→2026-10-10 \+0\.30%p = 실질금리 \+0\.24%p \+ 기대인플레 \+0\.06%p/);
  assert.match(lines[1], /순유동성 \[연준 자산과 반대 방향\] 5\.6조\$ \(2026-10-28 기준/);
  assert.match(lines[2], /석유 수급 \[크게 빡빡함\].*\+10\.0% 부족 \(2026-10-23 주 기준.*괴리/);
  assert.ok(nums.length >= 4);
  assert.equal(macroLines([], {}).lines.length, 0);
});

test('바스켓 지수: 모든 종목이 거래된 날만, 동일 비중 수익률', () => {
  const a = [['2026-01-02', 100], ['2026-01-05', 110], ['2026-01-06', 121], ['2026-01-07', 121]];
  const b = [['2026-01-02', 50], ['2026-01-05', 50], ['2026-01-07', 55]];          // 1/6 휴장
  const idx = basketIndex([a, b]);
  assert.deepEqual(idx.map(o => o[0]), ['2026-01-02', '2026-01-05', '2026-01-07']);   // 1/6 은 건너뜀
  near(idx[0][1], 100); near(idx[1][1], 105);                                        // (+10% + 0%) / 2
  near(idx[2][1], 105 * 1.10);                                                       // 1/5→1/7: a +10%, b +10%
  assert.equal(COMPUTED.tanker_idx.inputs.length, 9);
  assert.deepEqual(COMPUTED.refiner_idx.inputs, ['gd_vlo', 'gd_mpc', 'gd_psx']);
});
test('금의 실질금리 괴리: 공통 날짜만, 금리로 설명되는 부분을 뺀 나머지', () => {
  // 금 일간 수익률 = −2 × 실질금리 변화(%p) + 0.05% (금리 외 꾸준한 상승)
  const gold = [], real = []; let g = 1000, r = 2;
  for (let i = 0; i < 300; i++) {
    const dr = ((i * 7) % 11 - 5) / 100; r += dr; g *= 1 + (-2 * dr + 0.05) / 100;
    gold.push([dayIso('2025-06-01', i), g]); real.push([dayIso('2025-06-01', i), r]);
  }
  gold.push([dayIso('2025-06-01', 300), g * 2]);   // 금만 먼저 나온 날 — 계산에 들어가면 안 됨
  const { beta, rows } = goldRealGap(gold, real), last = rows[rows.length - 1];
  near(beta, -2, 0.01);
  assert.equal(last.date, dayIso('2025-06-01', 299));
  near(last.gap, 63 * 0.05, 0.1);                   // 금리 외 상승분 ≈ 3.15%
  near(last.ret, last.explained + last.gap, 1e-3);
  assert.equal(goldRealGap(gold.slice(0, 50), real).rows.length, 0);   // 자료가 적으면 계산 안 함
});
test('전년 같은 주 대비: 364일 전(±3일) 값이 있을 때만', () => {
  const obs = [['2025-11-01', 100], ['2026-10-31', 110], ['2026-11-07', 120]];
  const out = yoySameWeek(obs);
  assert.deepEqual(out.map(o => o[0]), ['2026-10-31']);                 // 11/7 은 364일 전(2025-11-08) 값이 없어 제외
  near(out[0][1], 10);
});
test('추가 지표 정의: 재료·시차 방식·단위', () => {
  near(COMPUTED.copper_gold.calc(12000, 4000), 3);
  near(COMPUTED.ccc_hy.calc(9.5, 3.2), 6.3);
  near(COMPUTED.kospi_usd.calc(2800, 1400), 2000);
  assert.equal(COMPUTED.kospi_usd.asof, true); assert.equal(COMPUTED.kospi_usd.maxLag, 4);
  near(COMPUTED.mfg_avg.calc(10, -5, 4), 3); assert.equal(COMPUTED.mfg_avg.byMonth, true);
  assert.ok(!COMPUTED.copper_gold.asof && !COMPUTED.ccc_hy.asof, '같은 날짜끼리만 계산');
  assert.equal(SOURCES.t5y5y[0].fred, 'T5YIFR'); assert.equal(SOURCES.ccc_spread[0].fred, 'BAMLH0A3HYC');
  assert.equal(SOURCES.crude_exports[0].scale, 0.001); assert.equal(SOURCES.total_demand[0].avg, 4);
  assert.deepEqual(SOURCES.aux_power_total[0], { eiaGrid: 'TOTAL', avg: 7, scale: 0.001 });
  const rows = [{ id: 'copper_gold', value: 3.4, date: '2026-11-06', chg_1m: 5 }, { id: 'us10y', value: 5, date: '2026-11-05', chg_1m: -0.2 },
    { id: 'ccc_hy', value: 6.5, date: '2026-11-05', chg_1m: 0.8 }, { id: 'hy_spread', value: 3.2, date: '2026-11-05', chg_1m: 0.05 }];
  const { lines } = macroLines(rows, {});
  assert.match(lines[0], /경기 신호 \[엇갈림\] 구리÷금 3\.4배 \(2026-11-06/);
  assert.match(lines[1], /신용 깊이 \[최하위 등급만 악화\]/);
});

/* ---------- 연결 고리 건강 점검 ---------- */
test('연결 고리 점검: 화면과 같은 짝 목록, 깨짐·지속 기간·회복·오래된 재료 처리', async () => {
  const pairs = await readPairs();
  assert.ok(pairs.length >= 27, '감시 짝을 index.html 에서 읽음');
  for (const [a, b] of pairs) assert.ok(WHY[`${a}|${b}`], `${a}|${b} 의 이유 문장`);
  // 화면이 실제로 실행하는 배열과 점검이 읽는 목록이 같아야 함 (쉼표 하나 빠지면 화면에서 짝이 사라짐)
  const html = await (await import('node:fs/promises')).readFile(new URL('../index.html', import.meta.url), 'utf8');
  const live = new Function('return ' + html.match(/const WATCH_PAIRS = (\[[\s\S]*?\n\]);/)[1])();
  assert.deepEqual(live, pairs, 'WATCH_PAIRS 가 올바른 배열');
  // 주간 80주: 평소엔 같은 방향(같은 충격), 마지막 8주는 A 꾸준히 상승 · B 꾸준히 하락
  const mkPair = (breakWeeks) => {
    const A = [], B = []; let a = 100, b = 100;
    for (let i = 0; i < 80; i++) {
      const sh = ((i * 37) % 13 - 6) / 2;   // −3 ~ +3 %
      const recent = i >= 80 - breakWeeks;
      a *= 1 + (recent ? 2.5 + sh / 6 : sh) / 100; b *= 1 + (recent ? -2.5 - sh / 6 : sh) / 100;
      A.push([dayIso('2025-05-02', i * 7), a]); B.push([dayIso('2025-05-02', i * 7), b]);
    }
    return { A, B };
  };
  const meta = { x: { name: '가', mode: 'pct' }, y: { name: '나', mode: 'pct' } };
  const brokenNow = mkPair(8);
  const h = linkHealth({ x: { freq: 'W', obs: brokenNow.A }, y: { freq: 'W', obs: brokenNow.B } }, meta, [['x', 'y', 1]])[0];
  assert.equal(h.state, '깨짐'); assert.ok(h.r1 >= 0.9 && h.rr < 0);
  assert.ok(h.streak >= 1 && h.moveA > 15 && h.moveB < -15, '최근 8주 누적 움직임은 % 단위 (주당 약 ±2.5%)');
  const ok = mkPair(0);
  const h2 = linkHealth({ x: { freq: 'W', obs: ok.A }, y: { freq: 'W', obs: ok.B } }, meta, [['x', 'y', 1]])[0];
  assert.equal(h2.state, '정상'); assert.equal(h2.streak, 0); assert.equal(h2.change, null);
  // 한쪽 재료가 한 달 넘게 멈췄으면 판정하지 않음
  const stale = linkHealth({ x: { freq: 'W', obs: brokenNow.A }, y: { freq: 'W', obs: brokenNow.B.slice(0, -6) } }, meta, [['x', 'y', 1]])[0];
  assert.equal(stale.state, '데이터 부족'); assert.equal(stale.stale, true);
  // 재료가 없는 짝은 건너뜀
  assert.equal(linkHealth({ x: { freq: 'W', obs: ok.A } }, meta, [['x', 'y', 1]]).length, 0);
  const block = linkBlock([h, h2]);
  assert.match(block, /점검 2개: 정상 1 · 경계 0 · 깨짐 1/);
  assert.match(block, /\[깨진 고리\]\n- 가 · 나 \(평소 같은 방향/);
  assert.match(block, /기준일 \d{4}-\d\d-\d\d\/\d{4}-\d\d-\d\d/);
  assert.match(linkBlock([h2]), /\[깨진 고리\] 없음/);
  const tg = linkTelegram([h, h2]);
  assert.match(tg[0], /🔗 연결 고리 점검 — 2개 중 깨짐 1/); assert.match(tg[1], /평소 같이 움직이는데 최근 8주 동안 가 \+/);
  assert.deepEqual(linkTelegram([h2]), []);
  assert.deepEqual(linkSummary([h, h2, stale]), { total: 3, ok: 1, warn: 0, broken: 1, weak: 0, nodata: 1 });
});
test('연결 고리 점검 — 13주 추세 방식: 평소 3년 13주 변화 상관, 최근 13주가 반대면 깨짐', () => {
  // 주간 4년: 평소엔 A·B 가 같은 큰 흐름(사인파)을 따라감, 마지막 13주는 A 상승 · B 하락
  const mk = (breakNow) => {
    const A = [], B = [];
    for (let i = 0; i < 210; i++) {
      const base = 100 + 20 * Math.sin(i / 9), noise = ((i * 37) % 11 - 5) / 5;
      const tail = breakNow && i >= 197 ? (i - 196) * 5 : 0;   // 13주 ±65 — 평소 13주 변화폭보다 확실히 큼
      A.push([dayIso('2022-11-04', i * 7), base + noise + tail]); B.push([dayIso('2022-11-04', i * 7), base - noise / 2 - tail]);
    }
    return { A, B };
  };
  const wk = weekly([['2026-11-03', 1], ['2026-11-06', 2], ['2026-11-09', 3]]);
  assert.deepEqual(wk, [['2026-11-02', 2], ['2026-11-09', 3]], '주간 = 그 주 월요일 키 · 마지막 값');
  const br = mk(true), ok = mk(false);
  const chB = trendChanges(weekly(br.A), weekly(br.B), 'pct', 'pct');
  const dB = trendJudge(chB, 1), dOk = trendJudge(trendChanges(weekly(ok.A), weekly(ok.B), 'pct', 'pct'), 1);
  assert.ok(dOk.r1 > 0.8 && !dOk.on && !dOk.mismatch, '평소대로면 정상');
  assert.ok(dB.r1 > 0.8 && dB.on && dB.ca > 0 && dB.cb < 0, '최근 13주 반대로 크게 움직이면 깨짐');
  assert.equal(dB.n, 13); assert.equal(dB.rr, null);
  assert.equal(trendJudge(chB.slice(-40), 1), null, '평소 3년치 표본이 부족하면 판정 안 함');
  // 짝 정의: 재고·유가는 추세 방식, 가격 짝은 주간 방식
  assert.equal(KIND['us_crude|wti'], 'trend'); assert.equal(KIND['gold|real10y'], 'trend'); assert.equal(KIND['wti|etf_xle'], undefined);
  const meta = { x: { name: '가', mode: 'pct' }, y: { name: '나', mode: 'pct' } };
  // linkHealth 로 돌리면 KIND 에 없는 짝은 price 방식 → 같은 데이터라도 결과 형식이 다름 (rr 있음)
  const hp = linkHealth({ x: { freq: 'W', obs: br.A }, y: { freq: 'W', obs: br.B } }, meta, [['x', 'y', 1]])[0];
  assert.equal(hp.kind, 'price');
  const j = linkJson([hp]);
  assert.equal(j.items.length, 1); assert.deepEqual(Object.keys(j.summary), ['total', 'ok', 'warn', 'broken', 'weak', 'nodata']);
  assert.ok(!('nameA' in j.items[0]), '이름은 화면이 붙임');
});
test('연결 고리 점검 — 재고는 평년 대비로 바꿔 유가와 비교 (계절 패턴 제거)', () => {
  // 재고: 매년 같은 계절 패턴 + 올해만 평년보다 10% 많음 / 유가: 올해 13주 상승 → 반대 방향 고리(재고↑ 유가↓)가 깨짐
  const crude = [], wti = [];
  for (let i = 0; i < 6 * 52 + 1; i++) {
    const d = dayIso('2020-11-06', i * 7), season = 400 + 20 * Math.sin(2 * Math.PI * i / 52);
    // 최근 13주만 평년보다 10% 많음 (13주 전 기준점은 평년 수준)
    const thisYear = i > 6 * 52 - 13 ? 1.10 : 1, drift = ((i * 13) % 7 - 3) / 3;
    crude.push([d, season * thisYear + drift]);
    wti.push([d, 70 + 8 * Math.sin(i / 11) + (i > 6 * 52 - 13 ? (i - (6 * 52 - 13)) * 0.8 : 0)]);
  }
  const series = { us_crude: { freq: 'W', obs: crude }, wti: { freq: 'D', obs: wti } };
  const meta = { us_crude: { name: '원유 재고', mode: 'pct' }, wti: { name: 'WTI', mode: 'pct' } };
  const h = linkHealth(series, meta, [['us_crude', 'wti', -1]])[0];
  assert.equal(h.kind, 'trend'); assert.equal(h.modeA, 'season');
  assert.ok(h.moveA > 5, `재고는 평년 대비 %p 로 표시 (${h.moveA})`);
  assert.match(linkBlock([h]), /평소|데이터/);
});
test('연결 고리 점검 — 지표 단위 표시 (% 가 아닌 지표는 단위를 붙임)', () => {
  const x = { a: 'crack321', b: 'refiner_idx', expect: 1, kind: 'trend', state: '깨짐', nameA: '크랙', nameB: '정유주', unitA: '$/bbl', unitB: '',
    r1: 0.48, rr: null, n: 13, unit: '주', moveA: -16.76, moveB: 20.97, modeA: 'abs', modeB: 'pct', streak: 2, streakUnit: '주', change: null, why: '', dateA: '2026-11-09', dateB: '2026-11-06' };
  assert.match(linkBlock([x]), /크랙 −16\.76 \$\/bbl · 정유주 \+21\.0%/);
  assert.match(linkTelegram([x])[1], /크랙 −16\.76 \$\/bbl, 정유주 \+21\.0%/);
});

test('TTF 근월물 대체: 근월물 티커 계산과 최근 구간 이어 붙이기', () => {
  assert.equal(frontTicker('TTF', '.NYM', new Date('2026-11-11T10:00:00Z')), 'TTFZ26.NYM');
  assert.equal(frontTicker('TTF', '.NYM', new Date('2026-11-27T10:00:00Z')), 'TTFF27.NYM');   // 월말엔 그다음 달
  assert.equal(frontTicker('TTF', '.NYM', new Date('2026-12-05T10:00:00Z')), 'TTFF27.NYM');   // 해가 바뀜
  const prev = [['2026-11-05', 80], ['2026-11-06', 81], ['2026-11-09', 82], ['2026-11-10', 83]];
  const recent = [['2026-11-09', 82.5], ['2026-11-10', 83.5], ['2026-11-11', 86.9]];
  assert.deepEqual(spliceRecent(prev, recent), [['2026-11-05', 80], ['2026-11-06', 81], ['2026-11-09', 82.5], ['2026-11-10', 83.5], ['2026-11-11', 86.9]]);
  assert.deepEqual(spliceRecent(null, recent), recent);
  assert.deepEqual(SOURCES.ttf[0].front, { root: 'TTF', suffix: '.NYM' });
});

test('핵심 점검 지표: 분류별 묶음, [주목] 판정, 정제 마진 제품별 비교', () => {
  const r = (id, name, cat, value, x = {}) => ({ id, name, cat, value, unit: '$/bbl', date: '2026-11-12', freq: 'D', chg_1m: 0, chg_unit: '$/bbl', position: 50, z_1m: 0.3, ...x });
  const rows = [
    r('crack321', '3-2-1 크랙 스프레드', 'energy', 22, { position: 30 }),
    r('gasoline_crack', '휘발유 크랙', 'energy', 12, { position: 8, chg_1m: -6 }),
    r('diesel_crack', '디젤 크랙', 'energy', 38, { position: 92 }),
    r('jet_crack', '항공유 크랙', 'energy', 30, { position: 70, date: '2026-11-07' }),
    r('ccc_hy', 'CCC−하이일드 격차', 'market', 9.7, { unit: '%p', z_1m: 2.1 }),
    r('oil_tight', '미국 석유 수급 빡빡함', 'stocks', 4.6, { unit: '%', freq: 'W', season_dev: null }),
    r('mfg_avg', '지역 연은 제조업 평균', 'growth', 19.9, { unit: '', freq: 'M', date: '2026-10-01' }),
    r('wti', 'WTI', 'energy', 80)   // 핵심 목록에 없는 지표는 넣지 않음
  ];
  const L = focusLines(rows), txt = L.join('\n');
  assert.ok(L.includes('(에너지)') && L.includes('(시장·신용)') && L.includes('(비축·재고)'), '분류별 묶음');
  assert.ok(!/WTI/.test(txt), '목록 밖 지표 제외');
  assert.match(txt, /\[주목\] 휘발유 크랙 12\$\/bbl .*최근 기간 하위 8%/);
  assert.match(txt, /\[주목\] 디젤 크랙 .*상위 8%/);
  assert.match(txt, /\[주목\] CCC−하이일드 격차 .*평소 변동의 2\.1배/);
  assert.match(txt, /- 미국 석유 수급 빡빡함 4\.6%/, '주목 아님');
  assert.match(txt, /지역 연은 제조업 평균 19\.9 \(2026-10 기준/, '월간은 기준월');
  assert.match(txt, /디젤 크랙 38\$\/bbl .*· 항공유 크랙 30\$\/bbl \(2026-11-07.*· 휘발유 크랙 12/, '위치 순서');
  assert.match(txt, /\[제품별 엇갈림\] 디젤 강세\(위치 92\) · 휘발유 약세\(위치 8\)/);
  const calm = focusLines(rows.map(x => x.id === 'gasoline_crack' ? { ...x, position: 70 } : x.id === 'diesel_crack' ? { ...x, position: 80 } : x)).join('\n');
  assert.match(calm, /제품별 차이 작음 \(위치 70~80\)/);
});

test('Gemini 모델 순서: 새 세대 Flash급(코드명) → 번호 최고 Flash → 별칭 → Flash-Lite', () => {
  const names = ['gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-argon', 'gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-3.8-flash-tts'];
  assert.deepEqual(modelOrder(names), ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-flash-latest', 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest']);
  assert.deepEqual(modelOrder(['gemini-3.8-flash']), ['gemini-3.8-flash', 'gemini-flash-latest', 'gemini-flash-lite-latest'], '새 모델이 없으면 예전 순서');
  assert.deepEqual(modelOrder([]), ['gemini-flash-latest', 'gemini-flash-lite-latest'], '목록을 못 받으면 별칭만');
});


/* ---------- 텔레그램 전송 재시도: 서버 일시 오류(5xx·429·네트워크)만 다시, 설정 오류(4xx)는 바로 실패 ---------- */
test('텔레그램 전송: 502 는 다시 보내 성공, 403 은 한 번만, 계속 502 면 시도 횟수와 함께 실패', async () => {
  const realFetch = globalThis.fetch;
  let plan = [], calls = 0;
  globalThis.fetch = async (url, opt) => {
    if (!String(url).includes('api.telegram.org')) return realFetch(url, opt);
    const st = plan[Math.min(calls++, plan.length - 1)];
    if (st === 'net') throw new Error('fetch failed');
    return { ok: st === 200, status: st, json: async () => ({ parameters: { retry_after: 0 } }) };
  };
  const W = { waits: [0, 0, 0] };
  try {
    plan = [502, 'net', 200]; calls = 0;
    let r = await tgPost('t', 'c', 'x', W);
    assert.deepEqual([r.ok, r.tries], [true, 3]);
    plan = [403]; calls = 0;
    r = await tgPost('t', 'c', 'x', W);
    assert.deepEqual([r.ok, r.tries, calls], [false, 1, 1]);
    assert.equal(failReason(r), 'HTTP 403');
    plan = [502]; calls = 0;
    r = await tgPost('t', 'c', 'x', W);
    assert.deepEqual([r.ok, r.tries], [false, 4]);
    assert.match(failReason(r), /서버 일시 오류 HTTP 502 · 4번 시도/);
    plan = [429, 200]; calls = 0;
    r = await tgPost('t', 'c', 'x', W);
    assert.equal(r.ok, true);
  } finally { globalThis.fetch = realFetch; }
});

/* ---------- 원유 기간 구조: 만기 규칙 · 그날의 근월물 · 월물 교체일에도 같은 날 두 월물만 비교 ---------- */
test('기간 구조: WTI·브렌트 만기, 근월물 판정, 교체일 전후 스프레드, 콘탱고·백워데이션 판정', () => {
  // WTI: 인도월 전달 25일에서 3영업일 전 (12/25 휴장 → 12/24 기준) · 브렌트: 인도월 2개월 전 달 마지막 영업일
  assert.equal(lastTrade('cl', 2026, 11), '2026-11-20');   // CLZ26 (실제 Yahoo 마지막 값 11-20)
  assert.equal(lastTrade('cl', 2027, 0), '2026-12-21');    // CLF27: 12/25(금) 휴장 → 12/24 에서 3영업일 전
  assert.equal(lastTrade('brent', 2026, 11), '2026-10-30'); // BZZ26 (Yahoo 404 = 만기 지남)
  assert.equal(lastTrade('brent', 2027, 0), '2026-11-30');  // BZF27
  assert.equal(futTicker('CL', '.NYM', frontAt('cl', '2026-11-20')), 'CLZ26.NYM');   // 만기 당일까지는 그 월물
  assert.equal(futTicker('CL', '.NYM', frontAt('cl', '2026-11-23')), 'CLF27.NYM');
  assert.equal(futTicker('BZ', '.NYM', frontAt('brent', '2026-11-23')), 'BZF27.NYM');
  assert.deepEqual(contractsFor('cl', '2026-11-19', '2026-11-23', 2).map(c => futTicker('CL', '', c)), ['CLZ26', 'CLF27', 'CLG27', 'CLH27']);
  // 11-20(금)은 CLZ26−CLF27, 11-23(월)은 CLF27−CLG27 — 교체일에 연속 선물처럼 값이 튀지 않음
  const closes = new Map([
    ['CLZ26.NYM', new Map([['2026-11-20', 84]])],
    ['CLF27.NYM', new Map([['2026-11-20', 83], ['2026-11-23', 82]])],
    ['CLG27.NYM', new Map([['2026-11-20', 82.2], ['2026-11-23', 81.5]])]
  ]);
  assert.deepEqual(curveSpread('cl', 'CL', '.NYM', 1, closes, '2026-11-01'), [['2026-11-20', 1], ['2026-11-23', 0.5]]);
  // 근월물 값이 없으면(만기 지난 월물 404) 그날은 비움 — 다음 월물을 근월물로 잘못 쓰지 않음
  closes.delete('CLZ26.NYM');
  assert.deepEqual(curveSpread('cl', 'CL', '.NYM', 1, closes, '2026-11-01'), [['2026-11-23', 0.5]]);
  assert.equal(curveState(3.2), 'backwardation');
  assert.equal(curveState(-1.1), 'contango');
  assert.equal(curveState(0.2), 'flat');
});

test('AI 조합 재료: 원유 기간 구조 판정·전환·재고와 같은 방향인지', () => {
  const rows = [
    { id: 'wti_curve', value: 2.4, chg_1m: 3.1, date: '2026-11-23' },      // 한 달 전 −0.7(콘탱고) → 백워데이션 전환
    { id: 'brent_curve', value: 5.2, chg_1m: 0.4, date: '2026-11-23' },
    { id: 'us_crude', value: 417.8, season_dev: -3.7, date: '2026-11-13' }
  ];
  const { lines, nums } = macroLines(rows, {});
  const l = lines.find(x => x.startsWith('원유 기간 구조'));
  assert.match(l, /\[WTI 백워데이션 · 브렌트 백워데이션\]/);
  assert.match(l, /WTI \+2\.40\$ 백워데이션 \(2026-11-23, 1개월 \+3\.10\$ · 한 달 전 콘탱고에서 전환\)/);
  assert.match(l, /재고 부족과 같은 방향/);
  assert.ok(nums.includes(2.4) && nums.includes(5.2));
  // 이력이 한 달이 안 되면 전환 판단 없이
  const l2 = macroLines([{ id: 'brent_curve', value: -1.2, chg_1m: null, date: '2026-11-23' }], {}).lines[0];
  assert.match(l2, /\[브렌트 콘탱고\].*1개월 이력 부족/);
});

test('수집 점검 알림: 일시 장애(429)는 한 번 넘기고 이어질 때 출처별로 알림', () => {
  const errs = [
    ...Array.from({ length: 12 }, (_, i) => ({ id: 'y' + i, message: 'Yahoo:^KS11 → HTTP 429', keptPrevious: true })),
    { id: 'f', message: 'Yahoo:^SOX → HTTP 429 / 대체 소스(FRED:DEXKOUS)가 이전 값보다 오래됨', keptPrevious: true }
  ];
  assert.deepEqual(failCause(errs[0].message), { who: 'Yahoo', rateLimited: true, transient: true });
  assert.equal(failCause('ECOS:901Y009 → 응답 없음').who, '한국은행');
  const latest = { errors: errs, series: {} };
  const first = checkHealth(latest, null, []).find(h => h.id === 'health_fetch');
  assert.ok(first.quiet);                                   // 처음 한 번은 조용히(기록만)
  const second = checkHealth(latest, null, ['health_fetch']).find(h => h.id === 'health_fetch');
  assert.ok(!second.quiet);
  assert.match(second.text, /원인: Yahoo 접속 제한\(429\) 13개/);
  assert.match(second.text, /429/);
  // 값 자체가 없거나 일시 장애가 아닌 실패는 바로 알림
  const hard = checkHealth({ errors: Array.from({ length: 10 }, (_, i) => ({ id: 'e' + i, message: 'EIA:PET → HTTP 403', keptPrevious: true })), series: {} }, null, []).find(h => h.id === 'health_fetch');
  assert.ok(!hard.quiet);
  assert.match(hard.text, /원인: EIA 10개/);
});
