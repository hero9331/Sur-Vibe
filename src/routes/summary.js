// F4 오늘 예산, F5 월별 보기 — 담당: 1학년 C
// 설명서: docs/guides/C-summary.md / API 형식: docs/API.md
const express = require('express');
const { Transaction, Setting } = require('../models');
const { HttpError } = require('../utils/httpError');
const { isFixedCost } = require('../services/fixedCosts');

const router = express.Router();

const MONTH_PATTERN = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/; // 0000년 같은 값은 막아요

// ---------- 계산 함수 (DB 없이 테스트할 수 있어요) ----------

// 한국 시간 기준 오늘 날짜 "2026-11-19"
function kstToday(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(now);
}

// "2026-11" → 30
function daysInMonth(month) {
  const [year, mon] = month.split('-').map(Number);
  return new Date(Date.UTC(year, mon, 0)).getUTCDate();
}

// "2027-01" → "2026-12"
function previousMonth(month) {
  const [year, mon] = month.split('-').map(Number);
  return mon === 1 ? `${year - 1}-12` : `${year}-${String(mon - 1).padStart(2, '0')}`;
}

const sumAmount = (list) => list.reduce((total, item) => total + item.amount, 0);

// 오늘 쓴 돈이 하루 예산의 몇 %인지에 따라 ok / warning / over
function budgetLevel(spentToday, dailyAllowance) {
  if (dailyAllowance <= 0) return spentToday > 0 ? 'over' : 'ok';
  const ratio = spentToday / dailyAllowance;
  if (ratio >= 1) return 'over';
  if (ratio >= 0.8) return 'warning';
  return 'ok';
}

// 고정비는 예산에서 이미 뺐으니 쓴 돈에서는 빼요 (두 번 계산 방지)
// 카테고리 전체를 고정비로 본 항목(예: "그 외 교통비" 5만 원)은 등록한 금액까지만 빼고,
// 넘게 쓴 만큼은 쓴 돈에 넣어요. 그래야 넘게 쓴 돈이 사라지지 않아요.
function countableSpending(expenses, fixedCosts) {
  const used = new Map();
  const result = [];
  for (const t of [...expenses].sort((a, b) => a.date.localeCompare(b.date))) {
    if (isFixedCost(t.merchant, fixedCosts)) continue; // 이름으로 등록한 고정비
    const whole = fixedCosts.find((c) => c.wholeCategory && c.category === t.category);
    if (!whole) {
      result.push(t);
      continue;
    }
    const before = used.get(whole) || 0;
    used.set(whole, before + t.amount);
    const over = Math.min(t.amount, Math.max(0, before + t.amount - whole.amount));
    if (over > 0) result.push({ ...t, amount: over });
  }
  return result;
}

// today: "2026-11-19", setting: { monthlyBudget, fixedCosts } 또는 null,
// transactions: 이번 달 거래 목록 (지출이 아닌 것, 다른 달 것이 섞여 있어도 걸러요)
function calcToday({ today, setting, transactions }) {
  const month = today.slice(0, 7);
  const monthlyBudget = setting?.monthlyBudget || 0;
  const fixedCosts = setting?.fixedCosts || [];
  const fixedTotal = sumAmount(fixedCosts);

  const spent = countableSpending(
    transactions.filter((t) => t.isExpense && t.date.startsWith(month) && t.date <= today),
    fixedCosts,
  );
  const spentBeforeToday = sumAmount(spent.filter((t) => t.date < today));
  const spentToday = sumAmount(spent.filter((t) => t.date === today));

  const remainingDays = daysInMonth(month) - Number(today.slice(8, 10)) + 1;
  const dailyAllowance = Math.max(0, Math.floor((monthlyBudget - fixedTotal - spentBeforeToday) / remainingDays));

  return {
    date: today,
    monthlyBudget,
    fixedTotal,
    spentBeforeToday,
    spentToday,
    remainingDays,
    dailyAllowance,
    level: budgetLevel(spentToday, dailyAllowance),
  };
}

// 지출만 카테고리별로 더해요 → { 카페: 12000, ... }
function totalsByCategory(transactions) {
  const totals = {};
  for (const t of transactions) {
    if (!t.isExpense) continue;
    totals[t.category] = (totals[t.category] || 0) + t.amount;
  }
  return totals;
}

// current: 이번 달 거래, previous: 지난달 거래, today: 오늘 날짜 (없으면 달 전체끼리 비교)
// 이번 달을 볼 때는 오늘까지만 더하고, 지난달도 같은 날짜까지만 더해서 비교해요.
// (12월 8일이면 12월 1~8일과 11월 1~8일을 비교)
function calcMonthly({ month, current, previous, today }) {
  const untilDay = today && today.slice(0, 7) === month ? Number(today.slice(8, 10)) : null;
  const inRange = (t) => untilDay === null || Number(t.date.slice(8, 10)) <= untilDay;
  const now = totalsByCategory(current.filter(inRange));
  const prev = totalsByCategory(previous.filter(inRange));
  const byCategory = Object.entries(now)
    .filter(([, amount]) => amount > 0)
    .map(([category, amount]) => {
      const prevAmount = prev[category] || 0;
      return { category, amount, prevAmount, diff: amount - prevAmount };
    })
    .sort((a, b) => b.amount - a.amount);

  return {
    month,
    total: Object.values(now).reduce((s, v) => s + v, 0),
    prevMonth: previousMonth(month),
    prevTotal: Object.values(prev).reduce((s, v) => s + v, 0),
    untilDay, // 이번 달이면 오늘 날짜(일), 아니면 null
    byCategory,
  };
}

// ---------- DB 조회 ----------

// 그 달의 내 지출 거래만 가져와요
function findMonthExpenses(userId, month) {
  return Transaction.find({
    user: userId,
    isExpense: true,
    date: { $gte: `${month}-01`, $lte: `${month}-31` },
  }).lean();
}

// ---------- 라우터 ----------

router.get('/today', async (req, res) => {
  const today = kstToday();
  const [setting, transactions] = await Promise.all([
    Setting.findOne({ user: req.userId }).lean(),
    findMonthExpenses(req.userId, today.slice(0, 7)),
  ]);
  res.json(calcToday({ today, setting, transactions }));
});

router.get('/monthly', async (req, res) => {
  const { month } = req.query;
  if (typeof month !== 'string' || !MONTH_PATTERN.test(month)) {
    throw new HttpError(400, '달은 2026-11처럼 보내 주세요');
  }
  const [current, previous] = await Promise.all([
    findMonthExpenses(req.userId, month),
    findMonthExpenses(req.userId, previousMonth(month)),
  ]);
  res.json(calcMonthly({ month, current, previous, today: kstToday() }));
});

module.exports = router;
module.exports.calc = { MONTH_PATTERN, kstToday, daysInMonth, previousMonth, budgetLevel, countableSpending, calcToday, calcMonthly };
