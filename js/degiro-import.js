// Reads DEGIRO's "Transactions" export (CSV) into trades. Columns are found by name in English, Spanish,
// Portuguese, Dutch or German, so the export's language doesn't matter. Pure functions; tested in tests\.
(function (root) {
  "use strict";

  // CSV with quotes; the separator (comma or semicolon) is detected from the header line
  function parseCsv(text) {
    text = String(text).replace(/^﻿/, "");
    const firstLine = text.split(/\r?\n/, 1)[0] || "";
    const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ";" : ",";
    const rows = []; let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === sep) { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(cell); cell = "";
        if (row.some(x => x.trim() !== "")) rows.push(row);
        row = [];
      } else cell += c;
    }
    row.push(cell);
    if (row.some(x => x.trim() !== "")) rows.push(row);
    return rows;
  }

  const plain = s => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  const COLS = {
    date: /^(date|fecha|data|datum)$/,
    isin: /^isin$/,
    product: /^(product|producto|produto|produkt)$/,
    qty: /^(quantity|numero|quantidade|aantal|anzahl)$/,
    price: /^(price|precio|preco|koers|kurs)$/,
    fee: /(fee|costes|custos|kosten|gebuhr|comision|transactiekosten)/,
    order: /(order|orden|ordem|auftrag)/
  };
  function findColumns(header) {
    const h = header.map(plain), out = {};
    for (const [key, rx] of Object.entries(COLS)) { const i = h.findIndex(x => rx.test(x)); if (i >= 0) out[key] = i; }
    // the currency of the price sits in the unnamed column right after it
    if (out.price != null && h[out.price + 1] === "") out.priceCur = out.price + 1;
    return out;
  }

  // "7,50" / "7.50" / "1.234,56" / "1,234.56" -> number
  function num(s) {
    s = String(s).replace(/[^\d,.\-]/g, "");
    if (!s) return NaN;
    const c = s.lastIndexOf(","), p = s.lastIndexOf(".");
    if (c >= 0 && p >= 0) s = c > p ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
    else if (c >= 0) s = s.replace(",", ".");
    return parseFloat(s);
  }
  // "23-11-2026" / "23/11/2026" / "2026-11-23" -> "2026-11-23"
  function isoDate(s) {
    s = String(s).trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/); if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    return null;
  }

  // text: the CSV. funds: { SYM: { isin } }. existing: trades already in the app [{date, sym, qty, price, orderId}].
  // splitFactor(sym, date): to recognise trades DEGIRO shows in post-split shares.
  // Returns { ok, error, trades (new ones), known (already in the app), unknownIsins: [{isin, product, count}], skipped }
  function parseDegiro(text, funds, existing, splitFactor) {
    const rows = parseCsv(text);
    if (rows.length < 2) return { ok: false, error: "The file is empty." };
    const c = findColumns(rows[0]);
    if (c.date == null || c.isin == null || c.qty == null || c.price == null)
      return { ok: false, error: "This doesn't look like DEGIRO's Transactions export. In DEGIRO, open Inbox › Transactions, pick the dates, and choose Export › CSV." };
    const byIsin = {}; for (const [sym, f] of Object.entries(funds)) if (f.isin) byIsin[String(f.isin).toUpperCase()] = sym;
    const sf = splitFactor || (() => 1);
    const same = (a, b) => Math.abs(a - b) <= Math.max(0.005, Math.abs(b) * 0.005);
    const isKnown = t => existing.some(e => (t.orderId && e.orderId === t.orderId) ||
      (e.date === t.date && e.sym === t.sym && ((same(e.qty, t.qty) && same(e.price, t.price)) ||
       (same(e.qty * sf(e.sym, e.date), t.qty) && same(e.price / sf(e.sym, e.date), t.price)))));
    const trades = [], known = [], unknown = {}; let skipped = 0;
    for (const r of rows.slice(1)) {
      const date = isoDate(r[c.date]), isin = String(r[c.isin] || "").trim().toUpperCase();
      const qty = num(r[c.qty]), price = num(r[c.price]);
      if (!date || !isin || !qty || !(price > 0)) { skipped++; continue; }
      const cur = c.priceCur != null ? String(r[c.priceCur] || "").trim().toUpperCase() : "EUR";
      if (cur && cur !== "EUR") { skipped++; continue; }
      const sym = byIsin[isin];
      if (!sym) { const k = unknown[isin] || (unknown[isin] = { isin, product: c.product != null ? String(r[c.product]).trim() : "", count: 0 }); k.count++; continue; }
      const fee = c.fee != null ? Math.abs(num(r[c.fee]) || 0) : 0;
      const t = { date, sym, qty, price, fee: Math.round(fee * 100) / 100, orderId: c.order != null ? String(r[c.order] || "").trim() || undefined : undefined };
      if (isKnown(t) || trades.some(x => x.date === t.date && x.sym === t.sym && same(x.qty, t.qty) && same(x.price, t.price) && x.orderId === t.orderId)) known.push(t);
      else trades.push(t);
    }
    trades.sort((a, b) => a.date.localeCompare(b.date));
    return { ok: true, trades, known, unknownIsins: Object.values(unknown), skipped };
  }

  const DegiroImport = { parseCsv, findColumns, parseDegiro, num, isoDate };
  if (typeof module !== "undefined" && module.exports) module.exports = DegiroImport; else root.DegiroImport = DegiroImport;
})(typeof window !== "undefined" ? window : globalThis);
