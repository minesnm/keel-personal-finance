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

  // Regular payments (subscriptions, rent, bills): the same shop or person paid at a steady rhythm, for steady amounts.
  // tx: [{ d: "yyyy-mm-dd", a: amount (negative = paid), m: shop or person, cat }], today: "yyyy-mm-dd".
  // Returns [{ merchant, cat, period, every (days), amount (latest), perYear, last, next, count, ended,
  //   rise: { from, to, date } or null }], the biggest per year first.
  const r2 = v => Math.round(v * 100) / 100;
  const PERIODS = [["weekly", 7, 5, 9], ["monthly", 30.44, 25, 36], ["every 3 months", 91.3, 80, 102], ["yearly", 365.25, 335, 395]];
  function recurring(tx, today) {
    const day = d => Date.parse(String(d).slice(0, 10) + "T00:00:00Z") / 86400000;
    const groups = new Map();
    for (const t of tx) {
      if (!(t.a < 0) || !t.m) continue;
      const k = String(t.m).trim().toLowerCase();
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(t);
    }
    const out = [], now = day(today);
    for (const list of groups.values()) {
      list.sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : 0));
      // several payments on the same day count as one, with their total
      const pays = [];
      for (const t of list) { const p = pays[pays.length - 1]; if (p && p.d === t.d) p.amt += -t.a; else pays.push({ d: t.d, amt: -t.a, cat: t.cat, m: t.m }); }
      const recent = pays.slice(-13);   // about the last year of monthly payments
      if (recent.length < 2) continue;
      const gaps = [];
      for (let i = 1; i < recent.length; i++) gaps.push(day(recent[i].d) - day(recent[i - 1].d));
      const median = gaps.slice().sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
      const per = PERIODS.find(([, , lo, hi]) => median >= lo && median <= hi);
      if (!per) continue;
      const [period, every, lo, hi] = per;
      if (recent.length < 3) continue;   // three payments at least (two a year apart can be chance)
      if (gaps.filter(g => g >= lo && g <= hi).length < Math.ceil(gaps.length * 0.6)) continue;   // mostly at that rhythm
      const amts = recent.map(p => p.amt).sort((a, b) => a - b), mid = amts[Math.floor(amts.length / 2)];
      if (recent.filter(p => Math.abs(p.amt - mid) <= mid * 0.35).length < Math.ceil(recent.length * 0.75)) continue;   // steady amounts
      const last = recent[recent.length - 1];
      // a price rise: the current price, after at least two payments at a lower one
      let rise = null, i = recent.length - 1;
      while (i > 0 && Math.abs(recent[i - 1].amt - last.amt) < 0.01) i--;
      if (i > 1 && last.amt > recent[i - 1].amt + 0.01 && Math.abs(recent[i - 2].amt - recent[i - 1].amt) < 0.01) rise = { from: r2(recent[i - 1].amt), to: r2(last.amt), date: recent[i].d };
      const nextDay = day(last.d) + every;
      out.push({ merchant: last.m, cat: last.cat, period, every: r2(every), amount: r2(last.amt), perYear: r2(last.amt * 365.25 / every),
        last: last.d, next: new Date(nextDay * 86400000).toISOString().slice(0, 10), count: pays.length,
        ended: now - day(last.d) > every * 1.6 + 7, rise });
    }
    return out.sort((a, b) => b.perYear - a.perYear);
  }

  const Money = { parseNum, parseAmount, calcXirr, taxSlices, fifoLots, calibrateSavings, growthSplit, unmatchedTransfers, lowestBalance, recurring };
  if (typeof module !== "undefined" && module.exports) module.exports = Money; else root.Money = Money;
})(typeof window !== "undefined" ? window : globalThis);
