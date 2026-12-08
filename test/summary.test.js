// 오늘 예산·월별 계산 함수만 DB 없이 확인해요. (홈·월별 점검에서 나온 문제)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { calc } = require('../src/routes/summary');

const tx = (date, amount, category, merchant = '가게') => ({ date, amount, category, merchant, isExpense: true });

test('[C 오늘] 카테고리 전체 고정비보다 더 쓰면 넘은 만큼은 쓴 돈에 들어간다', () => {
  const setting = { monthlyBudget: 500000, fixedCosts: [{ name: '그 외 교통비', amount: 50000, category: '교통', wholeCategory: true }] };
  const transactions = [
    tx('2026-12-03', 40000, '교통', '코레일'),
    tx('2026-12-05', 30000, '교통', '카카오T'), // 여기서 2만 원이 고정비를 넘어요
    tx('2026-12-08', 130000, '교통', '고속버스'), // 오늘 13만 원 모두 넘은 돈
  ];
  const r = calc.calcToday({ today: '2026-12-08', setting, transactions });
  assert.equal(r.spentBeforeToday, 20000);
  assert.equal(r.spentToday, 130000);
});

test('[C 오늘] 이름으로 등록한 고정비는 그대로 쓴 돈에서 빠진다', () => {
  const setting = { monthlyBudget: 300000, fixedCosts: [{ name: '넷플릭스', amount: 13500 }] };
  const r = calc.calcToday({ today: '2026-12-08', setting, transactions: [tx('2026-12-08', 13500, '구독', '넷플릭스코리아'), tx('2026-12-08', 2000, '카페')] });
  assert.equal(r.spentToday, 2000);
});

test('[C 월별] 이번 달은 지난달 같은 기간과 비교하고, 미래 날짜는 빼고 센다', () => {
  const r = calc.calcMonthly({
    month: '2026-12',
    today: '2026-12-08',
    current: [tx('2026-12-02', 10000, '카페'), tx('2026-12-31', 99000, '카페')],
    previous: [tx('2026-11-05', 4000, '카페'), tx('2026-11-20', 50000, '카페')],
  });
  assert.equal(r.untilDay, 8);
  assert.equal(r.total, 10000);
  assert.equal(r.prevTotal, 4000);
  assert.deepEqual(r.byCategory, [{ category: '카페', amount: 10000, prevAmount: 4000, diff: 6000 }]);
});

test('[C 월별] 지나간 달은 달 전체끼리 비교한다', () => {
  const r = calc.calcMonthly({
    month: '2026-10',
    today: '2026-12-08',
    current: [tx('2026-10-30', 10000, '카페')],
    previous: [tx('2026-09-25', 3000, '카페')],
  });
  assert.equal(r.untilDay, null);
  assert.equal(r.total, 10000);
  assert.equal(r.prevTotal, 3000);
});

test('[C 월별] 0000년 같은 달 값은 받지 않는다', () => {
  assert.equal(calc.MONTH_PATTERN.test('0000-01'), false);
  assert.equal(calc.MONTH_PATTERN.test('2026-12'), true);
});
