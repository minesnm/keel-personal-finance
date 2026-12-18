// Made-up data for the public demo of My Portfolio: a fictional person, Alex, who lives in Madrid.
// Generated in the browser with dates relative to today, so the demo always looks current. The random
// numbers come from fixed seeds, so the story is the same on every visit. Nothing here is real.
// Fills in what the real app gets from prices.js, bank.js, balances.js and data\portfolio.js.
(function () {
  "use strict";
  window.DEMO = true;
  window.PRICES_ERROR = null;

  // ---- tools ----
  const rng = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const DAY = 86400000;
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const ymd = (y, m, d) => Date.UTC(y, m, d);
  const iso = t => new Date(t).toISOString().slice(0, 10);
  const parts = t => { const d = new Date(t); return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), w: d.getUTCDay() }; };
  const weekday = t => { const w = parts(t).w; return w !== 0 && w !== 6; };
  const nextWeekday = t => { while (!weekday(t)) t += DAY; return t; };
  const lastWeekdayOfMonth = (y, m) => { let t = ymd(y, m + 1, 0); while (!weekday(t)) t -= DAY; return t; };
  const r2 = v => Math.round(v * 100) / 100;
  const START = ymd(now.getFullYear() - 3, 0, 1);
  const START_YEAR = parts(START).y;
  const lastMonthEnd = ymd(now.getFullYear(), now.getMonth(), 0);   // the credit card statement goes up to here

  // ---- fund prices: a random walk with a fixed seed, nudged to end at a chosen total gain ----
  const pr = rng(2024);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - pr())) * Math.cos(2 * Math.PI * pr());
  const priceDays = [];
  for (let t = START - 40 * DAY; t <= today; t += DAY) if (weekday(t)) priceDays.push(iso(t));
  function pricePath(start, drift, vol, gain) {
    let l = 0;
    const ls = priceDays.map(() => (l += (drift - vol * vol / 2) / 252 + vol / Math.sqrt(252) * gauss()));
    const fix = Math.log(1 + gain) - ls[ls.length - 1];
    return priceDays.map((d, i) => [d, r2(start * Math.exp(ls[i] + fix * i / (ls.length - 1)))]);
  }
  const FUNDS = {
    WRLD: { name: "World Equity UCITS ETF Acc", short: "World", isin: "IE00DEMO0001", exchange: "XET", color: "--f1", hist: pricePath(84, 0.08, 0.15, 0.30) },
    TECH: { name: "Tech Leaders UCITS ETF Acc", short: "Tech", isin: "IE00DEMO0002", exchange: "XET", color: "--f2", hist: pricePath(46, 0.13, 0.25, 0.45) }
  };
  const closeOn = (sym, d) => {
    const h = FUNDS[sym].hist; let lo = 0, hi = h.length - 1, best = h[0][1];
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (h[mid][0] <= d) { best = h[mid][1]; lo = mid + 1; } else hi = mid - 1; }
    return best;
  };
  const lastPriceDay = priceDays[priceDays.length - 1];
  window.PRICES = {
    fetchedAt: new Date(now.getTime() - 4 * 60000).toISOString(),
    fx: { USD: 1.08, GBP: 0.84, CHF: 0.93 },
    funds: Object.fromEntries(Object.entries(FUNDS).map(([k, f]) => [k, { ticker: k, live: f.hist[f.hist.length - 1][1], liveTime: lastPriceDay + "T17:35", history: f.hist.slice(0, -1) }]))
  };

  // ---- the bank accounts, day by day ----
  const br = rng(1984);
  const rand = (a, b) => a + (b - a) * br(), chance = p => br() < p, pick = a => a[Math.floor(br() * a.length)];
  const REV = 0, SAN = 1, CARD = 2;
  const bal = [600, 4800, 0];
  const tx = [], trades = [], cardSpend = {};
  let count = 0, savings = 0, savingsChecked = 0, degiroCash = 0;
  const CHECKED = today - 12 * DAY;   // the day Alex last copied the savings balance from the Revolut app
  const monthKey = t => { const p = parts(t); return p.y * 12 + p.m; };

  // one transaction: [date, amount, name, description, account, currency, id, moment, merchant, category, subcategory, detail, note, yours, transfer note]
  function rec(acc, t, amount, name, desc, cat, sub, o = {}) {
    amount = r2(amount);
    bal[acc] = r2(bal[acc] + amount);
    const d = iso(t);
    const moment = o.time != null ? `${d}T${String(Math.floor(o.time)).padStart(2, "0")}:${String(Math.floor((o.time % 1) * 60)).padStart(2, "0")}:00` : null;
    const yours = chance(t > today - 90 * DAY ? 0.55 : 0.93) ? 1 : 0;   // recent rows are often still the app's guess
    tx.push([d, amount, name, desc || "", acc, "EUR", "demo-" + (++count), moment, o.merchant || name, cat, sub || "", o.detail || "", o.note || "", yours, ""]);
    if (acc === CARD && amount < 0) cardSpend[monthKey(t)] = r2((cardSpend[monthKey(t)] || 0) - amount);
  }
  const topUp = t => {
    rec(SAN, t, -500, "ALEX ROMERO DIAZ", "Transferencia a Revolut", "Transfers", "Santander - Revolut");
    rec(REV, t, 500, "Alex Romero Díaz", "Top-up from Santander", "Transfers", "Santander - Revolut");
  };
  // a purchase or payment: the card only shows up to the last statement, and Revolut is topped up when it runs low
  function spend(acc, t, amount, name, cat, sub, o = {}) {
    if (acc === CARD && t > lastMonthEnd) return;
    if (acc === REV && bal[REV] - amount < 60) topUp(t);
    rec(acc, t, -amount, name, o.desc || name, cat, sub, { time: o.time != null ? o.time : rand(9, 21.5), ...o });
  }
  const payWith = () => (chance(0.35) ? CARD : REV);

  // trips: flights and hotel booked ahead on the card, then a few days of spending away
  const TRIPS = [["Lisbon", "fly"], ["Porto", "fly"], ["Paris", "fly"], ["Rome", "fly"], ["Berlin", "fly"], ["Amsterdam", "fly"],
    ["Seville", "train"], ["Asturias", "train"], ["Canary Islands", "fly"], ["Copenhagen", "fly"], ["Valencia", "train"], ["Prague", "fly"]];
  const tripPlan = [];
  for (let y = START_YEAR, i = 0; y <= parts(today).y; y++) {
    for (const [m, days] of [[3, 4], [7, 7], [10, 3]]) {
      const [where, how] = TRIPS[i++ % TRIPS.length];
      tripPlan.push({ where, how, start: ymd(y, m, 8 + Math.floor(rand(0, 12))), days: days + Math.floor(rand(0, 2)) });
    }
  }
  const tripOn = t => tripPlan.find(p => t >= p.start && t < p.start + p.days * DAY);

  // DEGIRO: a buy every month and a half or so, when the Santander account can afford it
  let nextBuy = START + 24 * DAY, buyNo = 0;
  const GIFT_DAY = nextWeekday(START + 640 * DAY);
  function buy(t, sym, amount) {
    const price = closeOn(sym, iso(t)), qty = Math.floor(amount / price), cost = qty * price + 3;
    if (qty < 1 || bal[SAN] < cost + 2500) return false;
    const sent = Math.ceil(cost);
    rec(SAN, t, -sent, "flatexDEGIRO Bank AG", "Transferencia a DEGIRO", "Investments", "DEGIRO");
    trades.push({ date: iso(t), sym, qty, price, fee: 3 });
    degiroCash = r2(degiroCash + sent - cost);
    return true;
  }

  const FRIENDS = ["Marta Gil", "Javier Ruiz", "Lucía Pérez", "Dani Ortega", "Sara Molina"];
  const GROCERS = [["Mercadona", 0.45, 18, 85], ["Lidl", 0.2, 15, 60], ["Carrefour Express", 0.15, 5, 25], ["Alcampo", 0.08, 30, 95], ["DIA", 0.12, 8, 40]];

  for (let t = START; t < today; t += DAY) {
    const p = parts(t), yr = p.y - START_YEAR, wk = weekday(t);
    // savings grow every day (Revolut Flexible Cash Funds)
    savings *= Math.pow(1 + [3.0, 3.3, 2.7, 2.3][Math.min(yr, 3)] / 100, 1 / 365);
    if (t === CHECKED) savingsChecked = r2(savings);

    // ---- fixed monthly things ----
    if (p.d === 1) {
      spend(SAN, t, [850, 880, 910, 935][Math.min(yr, 3)], "LUCIA FERNANDEZ MORA", "House Rent", "Flat", { desc: "Alquiler piso", time: null });
      spend(REV, t, 21.8, "Metro de Madrid", "Transportation", "Metro", { desc: "Abono transporte" });
    }
    if (p.d === 2) {
      rec(SAN, t, -1600, "ALEX ROMERO DIAZ", "Transferencia a Revolut", "Transfers", "Santander - Revolut");
      rec(REV, t, 1600, "Alex Romero Díaz", "Top-up from Santander", "Transfers", "Santander - Revolut");
    }
    if (p.d === 3) spend(SAN, t, 38 + (p.m >= 10 || p.m <= 2 ? rand(25, 45) : rand(0, 15)), "IBERDROLA CLIENTES", "Bills & Utilities", "Electricity & gas", { time: null });
    if (p.d === 4 && t > START + 20 * DAY) {
      const owed = cardSpend[monthKey(t) - 1] || 0;
      if (owed) {
        spend(REV, t, owed, "Revolut Credit Card", "Transfers", "Card repayment", { desc: "Credit card repayment", time: 8 });
        if (t <= lastMonthEnd) rec(CARD, t, owed, "Repayment", "Credit card repayment", "Transfers", "Card repayment", { time: 8 });
      }
    }
    if (p.d === 5) spend(REV, t, 29.99, "Basic-Fit", "Health", "Gym", { time: 7 });
    if (p.d === 6) {
      const amt = Math.round(rand(300, 650) / 50) * 50;
      if (bal[REV] - amt > 350) { rec(REV, t, -amt, "Flexible Cash Funds", "To Flexible Cash Funds", "Transfers", "Savings", { time: 10 }); savings += amt; }
    }
    if (p.d === 8) spend(SAN, t, yr >= 2 ? 32 : 30, "DIGI SPAIN TELECOM", "Bills & Utilities", "Internet & phone", { time: null });
    if (p.d === 12) spend(CARD, t, 11.99, "Spotify", "Subscriptions", "Music", { time: 6 });
    if (p.d === 15) spend(SAN, t, 15, "MEDICOS SIN FRONTERAS", "Gifts & Charity", "Donations", { time: null });
    if (p.d === 18) spend(CARD, t, yr >= 2 ? 14.99 : 13.99, "Netflix", "Subscriptions", "Streaming", { time: 6 });
    if (p.d === 20 && p.m % 2 === 0) spend(SAN, t, rand(26, 44), "CANAL DE ISABEL II", "Bills & Utilities", "Water", { time: null });
    if (p.d === 22) spend(CARD, t, 2.99, "Apple iCloud", "Subscriptions", "Storage", { time: 6 });
    if (p.m === 1 && p.d === 10) spend(SAN, t, 165, "MAPFRE ESPAÑA", "Bills & Utilities", "Home insurance", { time: null });

    // pay: on the last weekday of the month, plus the two extra payments in June and December
    const pay = r2(2650 * Math.pow(1.04, yr));
    if (t === lastWeekdayOfMonth(p.y, p.m)) rec(SAN, t, pay, "NORTHWIND IBERIA SL", "Nomina", "Income", "Salary");
    if ((p.m === 5 || p.m === 11) && t === nextWeekday(ymd(p.y, p.m, 20))) rec(SAN, t, pay, "NORTHWIND IBERIA SL", "Paga extra", "Income", "Salary");
    if (p.m === 6 && p.d === 9 && yr > 0) rec(SAN, t, r2(rand(150, 600)), "AEAT DEVOLUCION RENTA", "Devolucion IRPF", "Income", "Tax refund");
    if (t === GIFT_DAY) rec(SAN, t, 3000, "CARMEN DIAZ LOPEZ", "Regalo", "Gifts received", "Family");

    // ---- investing ----
    if (t >= nextBuy && wk) {
      buyNo++;
      const big = t > GIFT_DAY && t < GIFT_DAY + 10 * DAY;
      const ok = buy(t, buyNo % 5 === 2 || buyNo % 5 === 4 ? "TECH" : "WRLD", big ? 2600 : rand(900, 1700) * (1 + 0.15 * yr));
      nextBuy = t + (ok ? Math.round(rand(35, 60)) : 7) * DAY;
    }
    if (t === GIFT_DAY + 3 * DAY) nextBuy = Math.min(nextBuy, t);

    // ---- trips ----
    for (const trip of tripPlan) {
      const dear = trip.how === "fly" && trip.days > 5;
      if (t === trip.start - 45 * DAY) spend(CARD, t, trip.how === "fly" ? rand(dear ? 220 : 90, dear ? 420 : 260) : rand(70, 140), trip.how === "fly" ? pick(["Ryanair", "Vueling", "Iberia", "TAP Air Portugal"]) : "Renfe", "Travel", trip.where, { time: 22 });
      if (t === trip.start - 30 * DAY) spend(CARD, t, rand(dear ? 420 : 180, dear ? 780 : 420), pick(["Booking.com", "Airbnb"]), "Travel", trip.where, { time: 21 });
      if (t === trip.start - 33 * DAY && dear && savings > 3000) { rec(REV, t, 600, "Flexible Cash Funds", "From Flexible Cash Funds", "Transfers", "Savings", { time: 11 }); savings -= 600; }
    }
    const away = tripOn(t);
    if (away) {
      for (let k = 0, n = 2 + Math.floor(rand(0, 3)); k < n; k++)
        spend(payWith(), t, rand(4, 38), pick(["Café Central", "Restaurante do Bairro", "Market Hall", "Street Food", "Bistro Nord", "Pizzeria Roma"]), "Travel", away.where, { time: rand(9, 22) });
      if (chance(0.6)) spend(REV, t, rand(3, 16), pick(["Local transport", "Uber", "City Bike"]), "Travel", away.where);
      if (chance(0.3)) spend(REV, t, rand(10, 25), pick(["Museum", "Guided tour", "Gallery"]), "Travel", away.where, { time: rand(10, 17) });
      continue;   // no everyday Madrid spending while away
    }

    // ---- everyday life in Madrid ----
    if (chance(0.32)) {
      let x = br(), g = GROCERS[0];
      for (const c of GROCERS) { if (x < c[1]) { g = c; break; } x -= c[1]; }
      spend(chance(0.25) ? CARD : REV, t, rand(g[2], g[3]), g[0], "Groceries", g[0], { time: rand(17.5, 21) });
    }
    if (chance(0.35)) spend(REV, t, rand(2.2, 5.5), pick(["Starbucks", "Granier", "Café del Barrio", "La Mallorquina"]), "Food & Drinks", "Coffee", { time: rand(8, 11) });
    if (wk && chance(0.18)) spend(payWith(), t, rand(11, 18), pick(["Vips", "100 Montaditos", "Honest Greens", "Taberna El Sur"]), "Food & Drinks", "Lunch", { time: rand(13.5, 15) });
    if (!wk || p.w === 5) {
      if (chance(0.38)) {
        const amt = rand(14, 52), shared = amt > 30 && chance(0.35);
        spend(payWith(), t, amt, pick(["Casa Lola", "La Tasquita", "Sushi Kan", "Bar El Rincón", "Trattoria Nonna"]), "Food & Drinks", "Restaurants", { time: rand(20.5, 23) });
        if (shared) rec(SAN, t + DAY, r2(amt / 2), pick(FRIENDS), "Bizum: cena", "People", "Dinner split", { note: "Paid me back half" });
      }
    }
    if (chance(0.06)) spend(REV, t, rand(14, 32), pick(["Glovo", "Just Eat"]), "Food & Drinks", "Delivery", { time: rand(20.5, 22.5) });
    if (chance(0.05)) spend(REV, t, rand(7, 19), "Cabify", "Transportation", "Taxi", { time: rand(0, 2) + (chance(0.5) ? 22 : 8) });
    if (chance(0.03)) spend(REV, t, rand(5, 24), "Farmacia Lavapiés", "Health", "Pharmacy");
    if (chance(0.08)) {
      const [shop, sub, a, b] = pick([["Amazon", "Online Shopping", 12, 80], ["Amazon", "Online Shopping", 12, 80], ["Zara", "Clothes", 25, 90], ["IKEA", "Home", 20, 180], ["Decathlon", "Sports", 15, 70], ["El Corte Inglés", "Clothes", 20, 110]]);
      spend(chance(0.6) ? CARD : REV, t, rand(a, b), shop, "Shopping", sub);
    }
    if (chance(0.06)) {
      const [what, sub, a, b] = pick([["Cines Yelmo", "Cinema", 9.9, 9.9], ["Ticketmaster", "Concerts", 35, 75], ["Museo del Prado", "Museums", 15, 15], ["Playtomic", "Padel", 6, 12]]);
      spend(payWith(), t, rand(a, b), what, "Leisure", sub, { time: rand(17, 21) });
    }
    if (chance(0.02)) { const f = pick(FRIENDS); rec(SAN, t, -r2(rand(10, 40)), f, "Bizum: entradas", "People", "Shared tickets", { time: rand(12, 22) }); }
    if (chance(0.012)) spend(SAN, t, 50, "CAJERO SANTANDER", "Cash", "", { time: rand(10, 20) });
    if ((p.m === 2 && p.d === 14) || (p.m === 8 && p.d === 2) || (p.m === 10 && p.d === 27)) spend(CARD, t, rand(25, 60), "Amazon", "Gifts & Charity", "Birthdays");
  }

  // ---- what the app reads ----
  const lastFetch = new Date(now.getTime() - 3 * 3600000).toISOString();
  const validUntil = days => new Date(today + days * DAY).toISOString();
  window.BANK = {
    generatedAt: lastFetch, minHours: 6, excelNote: null, learnedMerchants: 46, learnedUsed: 0,
    banks: [
      { bank: "Revolut", country: "ES", validUntil: validUntil(141), accounts: [{ name: "Alex Romero Díaz", currency: "EUR", type: "CACC", ibanLast4: "4821", label: "Revolut EUR ··4821", balance: bal[REV], balanceDate: iso(today), lastFetch, error: null }] },
      { bank: "Banco Santander", country: "ES", validUntil: validUntil(142), accounts: [{ name: "ALEX ROMERO DIAZ", currency: "EUR", type: "CACC", ibanLast4: "3307", label: "Banco Santander EUR ··3307", balance: bal[SAN], balanceDate: iso(today), lastFetch, error: null }] },
      { bank: "Revolut", country: "ES", validUntil: null, source: "statement", accounts: [{ id: "revolut-credit", custom: false, name: "Credit card", currency: "EUR", type: "CARD", ibanLast4: "", label: "Revolut Credit card", balance: bal[CARD], balanceDate: iso(lastMonthEnd), lastFetch: new Date(lastMonthEnd + 2 * DAY).toISOString(), error: null, status: null }] }
    ],
    categories: [
      ...["House Rent", "Bills & Utilities", "Groceries", "Food & Drinks", "Transportation", "Travel", "Health", "Shopping", "Leisure", "Subscriptions",
        "Gifts & Charity", "Cash", "People", "Other"].map(name => ({ name, kind: "Spending" })),
      { name: "Income", kind: "Money in" }, { name: "Gifts received", kind: "Money in" },
      { name: "Transfers", kind: "Not counted" }, { name: "Investments", kind: "Not counted" }
    ],
    tx
  };
  window.EXTRA_BALANCES = {
    source: "Revolut", checkedAt: iso(CHECKED),
    items: [{ name: "Revolut Flexible Cash Funds (EUR)", amount: savingsChecked, currency: "EUR", apy: 2.3, followsTransfers: true }]
  };
  window.PORTFOLIO_FILE = {
    priceDate: lastPriceDay, cash: degiroCash,
    funds: Object.fromEntries(Object.entries(FUNDS).map(([k, f]) => [k, { name: f.name, short: f.short, isin: f.isin, exchange: f.exchange, price: f.hist[f.hist.length - 1][1], color: f.color }])),
    splits: [], transactions: trades.map((t, i) => ({ id: "demo-trade-" + i, ...t })),
    settings: { firstName: "Alex", sellFee: 3, otherMoneyMin: 2000, taxYear: parts(today).y, taxBrackets: [[6000, 0.19], [50000, 0.21], [200000, 0.23], [300000, 0.27], [null, 0.30]] },
    manual: [], savingsChecks: {}, fixedBalances: {},
    savedAt: ""   // older than anything a visitor changes, so their changes (kept in their browser) win
  };
})();
