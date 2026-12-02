// The app's money maths, kept separate from the page so it can be tested (tests\money.test.js, run with Node).
// Pure functions only: everything they need comes in as arguments.
(function (root) {
  "use strict";

  // "7,92" / "7.92" -> 7.92 (prices and shares)
  const parseNum = s => { s = String(s).trim().replace(/\s/g, ""); if (s.includes(",")) s = s.replace(/\./g, "").replace(",", "."); return parseFloat(s); };
  // euro amounts: "10.000" means ten thousand (Spanish style)
  const parseAmount = s => { s = String(s).trim().replace(/\s|€/g, ""); if (!s.includes(",") && /^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ""); return parseNum(s); };

  // Yearly return taking the timing of each money flow into account. flows: [{date, amount}], money in negative.
  function calcXirr(flows) {
    if (!flows.length) return null;
    const d0 = new Date(flows[0].date), YEAR = 31557600000;
    const yrs = f => (new Date(f.date) - d0) / YEAR;
    const npv = r => flows.reduce((s, f) => s + f.amount / Math.pow(1 + r, yrs(f)), 0);
    let lo = -0.99, hi = 10;
    if (npv(lo) * npv(hi) > 0) return null;
    for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; (npv(mid) > 0 ? lo = mid : hi = mid); }
    return (lo + hi) / 2;
  }

  // How a gain between `from` and `to` (cumulative savings income this year) falls into the tax brackets.
  // brackets: [[upTo, rate], ...] with the last upTo = Infinity.
  function taxSlices(from, to, brackets) {
    const out = []; let lo = 0;
    for (const [top, rate] of brackets) {
      const a = Math.max(lo, from), b = Math.min(top, to);
      if (b > a) out.push({ lo, top, amount: b - a, rate, tax: (b - a) * rate });
      lo = top;
    }
    return out;
  }

  // Oldest-shares-first lots of one fund, in today's (post-split) shares. Recorded sells use up the oldest lots.
  // trades: sorted by date; splitFactor(sym, date) -> how many of today's shares one share bought on that date is.
  function fifoLots(trades, sym, splitFactor) {
    const lots = [], realised = [];
    for (const t of trades.filter(t => t.sym === sym)) {
      const units = Math.abs(t.qty) * splitFactor(t.sym, t.date);
      if (t.qty > 0) { lots.push({ date: t.date, units, unitCost: (t.qty * t.price + t.fee) / units }); continue; }
      let left = units, basis = 0;
      while (left > 1e-9 && lots.length) {
        const l = lots[0], take = Math.min(left, l.units);
        basis += take * l.unitCost; l.units -= take; left -= take;
        if (l.units <= 1e-9) lots.shift();
      }
      realised.push({ date: t.date, gain: -t.qty * t.price - t.fee - basis });
    }
    return { lots, realised };
  }

  // Savings history: starting from 0, money moved in (+) / out (-) per day, growing at one steady yearly rate
  // chosen so the last day ends at `target`. Returns { rate, balance[], earned[] } aligned with `moved`.
  function calibrateSavings(moved, target) {
    const run = (rate, keep) => {
      const r = Math.pow(1 + rate, 1 / 365) - 1, bal = keep ? [] : null, earn = keep ? [] : null;
      let balance = 0, earned = 0;
      for (let i = 0; i < moved.length; i++) {
        const e = balance * r; earned += e; balance = Math.max(0, balance + e + moved[i]);
        if (keep) { bal.push(balance); earn.push(earned); }
      }
      return { balance, bal, earn };
    };
    let lo = -0.5, hi = 1;
    for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; (run(mid).balance < target ? lo = mid : hi = mid); }
    const rate = (lo + hi) / 2, r = run(rate, true);
    return { rate, balance: r.bal, earned: r.earn };
  }

  // Where a change in net worth came from, between two points {total, value, invested, earned, t}.
  // otherIn = money from other people in the period. The parts always add up to the change.
  function growthSplit(a, b, otherIn) {
    const change = b.total - a.total;
    const etf = (b.value - b.invested) - (a.value - a.invested), interest = b.earned - a.earned;
    return { change, etf, interest, other: otherIn, pay: change - etf - interest - otherIn,
      funds: b.value - a.value, putIn: b.invested - a.invested, months: (b.t - a.t) / (30.44 * 86400000) };
  }

  // Transfers with no matching opposite amount in another of your accounts within `days` days:
  // money that went to / came from somewhere the app doesn't see. tx: [{a, acc, booked}]
  function unmatchedTransfers(candidates, all, days) {
    const win = (days || 4) * 86400000;
    return candidates.filter(t => !all.some(u => u !== t && u.acc !== t.acc && Math.abs(u.a + t.a) < 0.01 && Math.abs(Date.parse(u.booked) - Date.parse(t.booked)) <= win));
  }

  // Lowest end-of-day balance of an account when rebuilt backwards from today's balance. tx: [{a, booked}]
  // Same-day transactions are netted, so their order within the day doesn't matter.
  function lowestBalance(balanceNow, tx) {
    const perDay = new Map();
    for (const t of tx) perDay.set(t.booked, (perDay.get(t.booked) || 0) + t.a);
    let bal = balanceNow, low = { balance: balanceNow, date: null };
    for (const d of [...perDay.keys()].sort().reverse()) {   // newest first
      bal -= perDay.get(d);   // the balance at the end of the day before
      if (bal < low.balance - 1e-9) low = { balance: bal, date: d };
    }
    return low;
  }

  const Money = { parseNum, parseAmount, calcXirr, taxSlices, fifoLots, calibrateSavings, growthSplit, unmatchedTransfers, lowestBalance };
  if (typeof module !== "undefined" && module.exports) module.exports = Money; else root.Money = Money;
})(typeof window !== "undefined" ? window : globalThis);
