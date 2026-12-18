// Reads any bank's statement export into transactions: CSV (any separator, any encoding), Excel .xlsx, and the
// HTML or XML tables some banks save as ".xls". A "profile" says which column is what. The first time the app
// sees a bank's file it guesses the profile and you check it; after that, files with the same column names are
// read the same way. Pure functions, except readTable (it unzips .xlsx with the browser's DecompressionStream).
// Tested in tests\.
(function (root) {
  "use strict";

  const plain = s => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  const blank = v => v == null || String(v).trim() === "";
  const r2 = v => Math.round(v * 100) / 100;
  const pad2 = n => String(n).padStart(2, "0");

  // ---- reading the file into rows of cells ----
  function decodeText(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) return new TextDecoder("utf-8").decode(b.subarray(3));
    if (b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder("utf-16le").decode(b.subarray(2));
    if (b[0] === 0xFE && b[1] === 0xFF) return new TextDecoder("utf-16be").decode(b.subarray(2));
    if (b.length > 3 && b[1] === 0 && b[3] === 0 && b[0] !== 0) return new TextDecoder("utf-16le").decode(b);
    try { return new TextDecoder("utf-8", { fatal: true }).decode(b); }
    catch (e) { return new TextDecoder("windows-1252").decode(b); }   // older Spanish/Portuguese bank exports
  }

  function countOutsideQuotes(line, ch) {
    let n = 0, q = false;
    for (const c of line) { if (c === '"') q = !q; else if (c === ch && !q) n++; }
    return n;
  }
  // the separator that splits the most lines into the same number of cells
  function detectDelimiter(text) {
    const lines = text.split(/\r?\n/).filter(l => l.trim()).slice(0, 40);
    let best = ",", bestScore = -1;
    for (const d of [";", ",", "\t", "|"]) {
      const freq = {};
      for (const l of lines) { const n = countOutsideQuotes(l, d); if (n) freq[n] = (freq[n] || 0) + 1; }
      const top = Object.entries(freq).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
      const score = top ? top[1] * 100 + +top[0] : -1;
      if (score > bestScore) { best = d; bestScore = score; }
    }
    return best;
  }

  function parseCsv(text, sep) {
    text = String(text).replace(/^﻿/, "");
    if (!sep) sep = detectDelimiter(text);
    const rows = []; let row = [], cell = "", q = false;
    const end = () => { row.push(cell); cell = ""; if (row.some(x => x.trim() !== "")) rows.push(row.map(x => x.trim())); row = []; };
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"' && cell.trim() === "") { q = true; cell = ""; }
      else if (c === sep) { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; end(); }
      else cell += c;
    }
    end();
    return rows;
  }

  const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", euro: "€", ordm: "º", ordf: "ª", iexcl: "¡", iquest: "¿" };
  // accented letters, written the HTML way (&aacute; &Ntilde; &ccedil; ...)
  const ACCENTS = { acute: "́", grave: "̀", circ: "̂", tilde: "̃", uml: "̈", cedil: "̧" };
  const decodeEntities = s => String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : +e.slice(1));
    if (ENTITIES[e.toLowerCase()]) return ENTITIES[e.toLowerCase()];
    const a = e.match(/^([a-zA-Z])(acute|grave|circ|tilde|uml|cedil)$/);
    return a ? (a[1] + ACCENTS[a[2]]).normalize("NFC") : m;
  });

  // HTML tables (what many banks really send when the file is called .xls)
  function readHtmlTable(text) {
    const rows = [];
    for (const tr of String(text).match(/<tr\b[\s\S]*?<\/tr>/gi) || []) {
      const cells = [];
      for (const td of tr.match(/<t[dh]\b[^>]*>[\s\S]*?<\/t[dh]>/gi) || []) {
        const span = +((td.match(/\bcolspan\s*=\s*["']?(\d+)/i) || [])[1] || 1);
        const v = decodeEntities(td.replace(/^<t[dh]\b[^>]*>|<\/t[dh]>$/gi, "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
        cells.push(v); for (let k = 1; k < span; k++) cells.push("");
      }
      if (cells.some(c => c)) rows.push(cells);
    }
    return rows;
  }

  // Excel 2003 XML ("SpreadsheetML"), another thing banks call .xls
  function readSpreadsheetXml(text) {
    const rows = [];
    for (const row of String(text).match(/<(?:ss:)?Row\b[\s\S]*?<\/(?:ss:)?Row>/g) || []) {
      const cells = [];
      for (const c of row.match(/<(?:ss:)?Cell\b[^>]*?(?:\/>|>[\s\S]*?<\/(?:ss:)?Cell>)/g) || []) {
        const idx = +((c.match(/\bss:Index="(\d+)"/) || [])[1] || 0);
        while (idx && cells.length < idx - 1) cells.push("");
        const data = c.match(/<(?:ss:)?Data\b([^>]*)>([\s\S]*?)<\/(?:ss:)?Data>/);
        if (!data) { cells.push(""); continue; }
        const v = decodeEntities(data[2].replace(/<[^>]+>/g, "")).trim();
        cells.push(/ss:Type="Number"/.test(data[1]) && v !== "" && !isNaN(+v) ? +v : v);
      }
      if (cells.some(c => !blank(c))) rows.push(cells);
    }
    return rows;
  }

  async function inflateRaw(data) {
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  // the files we need from a zip (an .xlsx is a zip of XML files)
  async function unzip(bytes, wanted) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error("This file looks damaged (it isn't a complete Excel file).");
    const count = v.getUint16(eocd + 10, true), files = {};
    let p = v.getUint32(eocd + 16, true);
    for (let k = 0; k < count && v.getUint32(p, true) === 0x02014b50; k++) {
      const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nlen = v.getUint16(p + 28, true);
      const xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nlen)).replace(/^\//, "");
      p += 46 + nlen + xlen + clen;
      if (!wanted(name)) continue;
      const start = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true);
      const data = bytes.subarray(start, start + size);
      files[name.toLowerCase()] = new TextDecoder("utf-8").decode(method === 0 ? data : await inflateRaw(data));
    }
    return files;
  }
  const colIndex = ref => { let n = 0; for (const ch of ref.replace(/\d+$/, "")) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  // the sheet that looks most like a list of transactions (some files start with a summary sheet)
  function bestSheet(sheets) {
    let best = sheets[0] || [], bestScore = -1;
    for (const rows of sheets) {
      const score = rows.filter(r => r.some(c => dateParts(c)) && r.some(c => typeof c === "number" || parseAmount(c) != null)).length;
      if (score > bestScore) { best = rows; bestScore = score; }
    }
    return best;
  }

  function readXlsxSheet(xml, shared) {
    const rows = [];
    for (const row of xml.match(/<row\b[\s\S]*?<\/row>|<row\b[^>]*\/>/g) || []) {
      const cells = [];
      for (const m of row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = m[1], inner = m[2] || "";
        const ref = (attrs.match(/\br="([A-Z]+)\d+"/) || [])[1];
        const at = ref ? colIndex(ref) : cells.length;
        while (cells.length < at) cells.push("");
        const t = (attrs.match(/\bt="(\w+)"/) || [])[1];
        const raw = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        let v = "";
        if (t === "s") v = raw != null ? shared[+raw] ?? "" : "";
        else if (t === "inlineStr") v = decodeEntities((inner.match(/<t\b[^>]*>[\s\S]*?<\/t>/g) || []).map(x => x.replace(/<[^>]+>/g, "")).join(""));
        else if (t === "str" || t === "e") v = t === "e" ? "" : decodeEntities(raw || "");
        else if (t === "b") v = raw === "1" ? "TRUE" : "FALSE";
        else if (raw != null && raw !== "") v = isNaN(+raw) ? decodeEntities(raw) : +raw;
        cells[at] = typeof v === "string" ? v.trim() : v;
      }
      if (cells.some(c => !blank(c))) rows.push(cells);
    }
    return rows;
  }
  async function readXlsx(bytes) {
    const f = await unzip(bytes, n => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedstrings\.xml|worksheets\/[^/]+\.xml)$/i.test(n));
    // some programs write every tag with a prefix (<x:row>, <x:c>): the same thing, so the prefixes are dropped
    for (const k in f) f[k] = f[k].replace(/<(\/?)[A-Za-z][\w.-]*:(?=[A-Za-z])/g, "<$1");
    const wb = f["xl/workbook.xml"] || "", rels = f["xl/_rels/workbook.xml.rels"] || "";
    const targets = {};
    for (const rel of rels.match(/<Relationship\b[^>]*>/g) || []) targets[(rel.match(/\bId="([^"]+)"/) || [])[1]] = (rel.match(/\bTarget="([^"]+)"/) || [])[1];
    // the sheets in the workbook's order, then any others
    const paths = [];
    for (const sh of wb.match(/<sheet\b[^>]*>/g) || []) {
      const t = targets[(sh.match(/\s(?:\w+:)?id="([^"]+)"/) || [])[1]];
      if (t) paths.push((t.startsWith("/") ? t.slice(1) : "xl/" + t.replace(/^\.\//, "")).toLowerCase());
    }
    for (const k of Object.keys(f).filter(k => k.startsWith("xl/worksheets/")).sort()) if (!paths.includes(k)) paths.push(k);
    const found = paths.filter(p => f[p]);
    if (!found.length) throw new Error("No sheet found in this Excel file.");
    const shared = [];
    for (const si of (f["xl/sharedstrings.xml"] || "").match(/<si>[\s\S]*?<\/si>/g) || []) {
      const s = si.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
      shared.push(decodeEntities((s.match(/<t\b[^>]*>[\s\S]*?<\/t>/g) || []).map(t => t.replace(/<[^>]+>/g, "")).join("")));
    }
    return bestSheet(found.map(p => readXlsxSheet(f[p], shared)));
  }

  // ---- old Excel files (.xls): a "compound file" holding a Workbook stream of BIFF records ----
  function compoundStream(b, names) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const ss = 1 << v.getUint16(30, true), cutoff = v.getUint32(56, true);
    const at = id => (id + 1) * ss;
    const fatSectors = [];
    for (let i = 0; i < 109; i++) { const s = v.getInt32(76 + i * 4, true); if (s >= 0) fatSectors.push(s); }
    for (let d = v.getInt32(68, true), n = v.getUint32(72, true); d >= 0 && n-- > 0; d = v.getInt32(at(d) + ss - 4, true))
      for (let i = 0; i < ss / 4 - 1; i++) { const s = v.getInt32(at(d) + i * 4, true); if (s >= 0) fatSectors.push(s); }
    const fat = [];
    for (const s of fatSectors) for (let i = 0; i < ss / 4 && at(s) + i * 4 + 4 <= b.length; i++) fat.push(v.getInt32(at(s) + i * 4, true));
    const chain = (start, table) => { const out = []; for (let s = start; s >= 0 && s < table.length && out.length < 1e6; s = table[s]) out.push(s); return out; };
    const readChain = (start, size, table, sector, offsetOf, source) => {
      const out = new Uint8Array(size); let p = 0;
      for (const s of chain(start, table)) { const n = Math.min(sector, size - p); if (n <= 0) break; out.set(source.subarray(offsetOf(s), offsetOf(s) + n), p); p += n; }
      return out;
    };
    const dirSectors = chain(v.getInt32(48, true), fat), entries = [];
    for (const s of dirSectors) for (let o = at(s); o + 128 <= at(s) + ss && o + 128 <= b.length; o += 128) {
      const len = v.getUint16(o + 64, true);
      let name = ""; for (let k = 0; k + 2 < len; k += 2) name += String.fromCharCode(v.getUint16(o + k, true));
      entries.push({ name, type: v.getUint8(o + 66), start: v.getInt32(o + 116, true), size: v.getUint32(o + 120, true) });
    }
    const e = entries.find(x => x.type === 2 && names.includes(x.name));
    if (!e) return null;
    if (e.size >= cutoff) return readChain(e.start, e.size, fat, ss, at, b);
    // small streams live in the "mini stream", in 64-byte pieces
    const root = entries[0], mini = readChain(root.start, root.size, fat, ss, at, b);
    const miniFat = [], mfs = chain(v.getInt32(60, true), fat);
    for (const s of mfs) for (let i = 0; i < ss / 4; i++) miniFat.push(v.getInt32(at(s) + i * 4, true));
    const ms = 1 << v.getUint16(32, true);
    return readChain(e.start, e.size, miniFat, ms, id => id * ms, mini);
  }
  // the shared strings of a BIFF8 workbook (SST), which may go on in CONTINUE records: a string's characters can carry
  // over into the next one, which then starts with its own options byte
  function readSst(chunks) {
    let ci = 0, p = 8;
    const total = chunks[0].length >= 8 ? new DataView(chunks[0].buffer, chunks[0].byteOffset, 8).getUint32(4, true) : 0;
    const next = () => { while (ci < chunks.length && p >= chunks[ci].length) { ci++; p = 0; } return ci < chunks.length; };
    const byte = () => (next() ? chunks[ci][p++] : 0);
    const u16 = () => byte() | (byte() << 8);
    const skip = n => { while (n > 0 && next()) { const k = Math.min(n, chunks[ci].length - p); p += k; n -= k; } };
    const out = [];
    for (let s = 0; s < total && next(); s++) {
      const cch = u16(); let flags = byte();
      const rich = flags & 8 ? u16() : 0, ext = flags & 4 ? (u16() | (u16() << 16)) >>> 0 : 0;
      let str = "", left = cch;
      while (left > 0 && ci < chunks.length) {
        if (p >= chunks[ci].length) { ci++; p = 0; if (ci >= chunks.length) break; flags = chunks[ci][p++]; }
        const c = chunks[ci], wide = flags & 1, n = Math.min(left, Math.floor((c.length - p) / (wide ? 2 : 1)));
        for (let k = 0; k < n; k++) { str += String.fromCharCode(wide ? c[p] | (c[p + 1] << 8) : c[p]); p += wide ? 2 : 1; }
        left -= n;
        if (n === 0) p = c.length;
      }
      skip(rich * 4 + ext);
      out.push(str);
    }
    return out;
  }
  function readXls(bytes) {
    const wb = compoundStream(bytes, ["Workbook", "Book", "WORKBOOK", "BOOK"]);
    if (!wb) throw new Error("This .xls file has no workbook inside.");
    const v = new DataView(wb.buffer, wb.byteOffset, wb.byteLength), recs = [];
    for (let p = 0; p + 4 <= wb.length; ) { const len = v.getUint16(p + 2, true); recs.push({ type: v.getUint16(p, true), off: p + 4, len }); p += 4 + len; }
    let biff8 = true, cp = 1252, sst = [];
    const sheets = [];
    for (let i = 0; i < recs.length; i++) {
      const r = recs[i];
      if (i === 0 && (r.type & 0xFF) === 0x09) biff8 = r.type === 0x0809 && v.getUint16(r.off, true) === 0x0600;
      else if (r.type === 0x002F) { const e = new Error("password-protected"); e.code = "protected"; throw e; }
      else if (r.type === 0x0042 && r.len >= 2) cp = v.getUint16(r.off, true);
      else if (r.type === 0x0085 && v.getUint8(r.off + 5) === 0) sheets.push(v.getUint32(r.off, true));
      else if (r.type === 0x00FC) {
        const chunks = [wb.subarray(r.off, r.off + r.len)];
        for (let j = i + 1; j < recs.length && recs[j].type === 0x003C; j++) chunks.push(wb.subarray(recs[j].off, recs[j].off + recs[j].len));
        sst = readSst(chunks);
      } else if (r.type === 0x000A) break;
    }
    let dec; try { dec = new TextDecoder(cp === 1200 ? "utf-16le" : cp === 65001 ? "utf-8" : "windows-" + cp); } catch (e) { dec = new TextDecoder("windows-1252"); }
    const str8 = o => dec.decode(wb.subarray(o + 2, o + 2 + v.getUint16(o, true)));
    const strU = o => {
      const cch = v.getUint16(o, true), f = v.getUint8(o + 2); let q = o + 3, s = "";
      if (f & 8) q += 2; if (f & 4) q += 4;
      for (let k = 0; k < cch && q < wb.length; k++) { s += String.fromCharCode(f & 1 ? v.getUint16(q, true) : v.getUint8(q)); q += f & 1 ? 2 : 1; }
      return s;
    };
    const text = o => (biff8 ? strU(o) : str8(o));
    const rk = x => {
      let n;
      if (x & 2) n = (x | 0) >> 2;
      else { const d = new DataView(new ArrayBuffer(8)); d.setUint32(4, (x & 0xFFFFFFFC) >>> 0, true); n = d.getFloat64(0, true); }
      return x & 1 ? n / 100 : n;
    };
    const readSheet = pos => {
      const cells = new Map(), set = (r, c, val) => { if (!cells.has(r)) cells.set(r, []); cells.get(r)[c] = val; };
      let i = recs.findIndex(x => x.off - 4 === pos), formula = null;
      if (i < 0) return [];
      for (i++; i < recs.length && recs[i].type !== 0x000A; i++) {
        const { type, off, len } = recs[i];
        const row = () => v.getUint16(off, true), col = () => v.getUint16(off + 2, true);
        if (type === 0x00FD) set(row(), col(), sst[v.getUint32(off + 6, true)] ?? "");                 // LABELSST
        else if (type === 0x0203) set(row(), col(), v.getFloat64(off + 6, true));                       // NUMBER
        else if (type === 0x027E) set(row(), col(), rk(v.getUint32(off + 6, true)));                    // RK
        else if (type === 0x00BD) {                                                                      // MULRK
          const last = v.getUint16(off + len - 2, true);
          for (let c = col(), q = off + 4; c <= last; c++, q += 6) set(row(), c, rk(v.getUint32(q + 2, true)));
        } else if (type === 0x0204 || type === 0x00D6) set(row(), col(), text(off + 6));                // LABEL, RSTRING
        else if (type === 0x0006) {                                                                      // FORMULA: its last result
          if (v.getUint16(off + 12, true) === 0xFFFF) {
            const t = v.getUint8(off + 6);
            if (t === 0) formula = [row(), col()]; else if (t === 1) set(row(), col(), v.getUint8(off + 8) ? "TRUE" : "FALSE");
          } else set(row(), col(), v.getFloat64(off + 6, true));
        } else if (type === 0x0207 && formula) { set(formula[0], formula[1], text(off)); formula = null; } // STRING (a formula's text)
        else if (type === 0x0205 && !v.getUint8(off + 7)) set(row(), col(), v.getUint8(off + 6) ? "TRUE" : "FALSE"); // BOOLERR
      }
      return [...cells.keys()].sort((a, b) => a - b)
        .map(r => Array.from(cells.get(r), x => (x === undefined ? "" : typeof x === "string" ? x.trim() : x)))
        .filter(r => r.some(c => !blank(c)));
    };
    return bestSheet((sheets.length ? sheets : [recs.length ? 0 : -1]).map(readSheet));
  }

  // ---- the standard money formats some banks offer besides CSV ----
  // OFX / QFX (Microsoft Money, Quicken): one <STMTTRN> per transaction, closing tags optional
  function readOfx(text) {
    const rows = [["Date", "Description", "Amount", "Type"]];
    for (const t of String(text).split(/<STMTTRN>/i).slice(1)) {
      const body = t.split(/<\/STMTTRN>|<\/BANKTRANLIST>/i)[0];
      const tag = n => { const m = body.match(new RegExp("<" + n + ">([^<\\r\\n]*)", "i")); return m ? decodeEntities(m[1].trim()) : ""; };
      const d = (tag("DTPOSTED") || tag("DTUSER")).replace(/\D/g, "").slice(0, 8);
      const name = tag("NAME"), memo = tag("MEMO");   // who, then what for
      if (d.length === 8) rows.push([`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, [name, memo].filter((x, i, a) => x && a.indexOf(x) === i).join(" · "), tag("TRNAMT"), tag("TRNTYPE")]);
    }
    return rows;
  }
  // QIF (Quicken): one line per field (D date, T amount, P payee, M memo, L category), "^" ends a transaction
  function readQif(text) {
    const rows = [["Date", "Payee", "Memo", "Amount", "Category"]];
    let cur = {};
    for (const raw of String(text).split(/\r?\n/)) {
      const line = raw.trim(); if (!line) continue;
      const k = line[0], val = line.slice(1).trim();
      if (k === "^") { if (cur.D) rows.push([cur.D, cur.P || "", cur.M || "", cur.T || cur.U || "", cur.L || ""]); cur = {}; }
      else if ("DTUPML".includes(k) && cur[k] == null) cur[k] = k === "D" ? val.replace(/'\s*/, "/").replace(/\s+/g, "") : val;
    }
    // Quicken writes dates month first unless the file shows otherwise (a first number over 12): written out as yyyy-mm-dd
    const fmt = detectDateFormat(rows.slice(1).map(r => r[0]));
    const order = fmt === "DMY" && !rows.slice(1).some(r => { const m = String(r[0]).match(/^(\d{1,2})\D/); return m && +m[1] > 12; }) ? "MDY" : fmt;
    for (const r of rows.slice(1)) { const d = parseDate(r[0], order); if (d) r[0] = d.date; }
    return rows;
  }
  // CAMT.053 / .052 (the European standard bank-statement XML): one <Ntry> per transaction
  function readCamt(text) {
    const rows = [["Booking date", "Description", "Name", "Amount", "Currency"]];
    const x = String(text).replace(/<(\/?)[\w.-]+:(?=[A-Za-z])/g, "<$1");
    for (const e of x.match(/<Ntry>[\s\S]*?<\/Ntry>/g) || []) {
      const g = re => { const m = e.match(re); return m ? decodeEntities(m[1].trim()) : ""; };
      const out = g(/<CdtDbtInd>\s*([A-Z]+)/) === "DBIT";
      const date = g(/<BookgDt>\s*<Dt(?:Tm)?>([^<]+)</) || g(/<ValDt>\s*<Dt(?:Tm)?>([^<]+)</);
      const desc = (e.match(/<Ustrd>[^<]*<\/Ustrd>/g) || []).map(u => decodeEntities(u.replace(/<\/?Ustrd>/g, "").trim())).join(" ") || g(/<AddtlTxInf>([^<]+)</) || g(/<AddtlNtryInf>([^<]+)</);
      const name = out ? g(/<Cdtr>[\s\S]*?<Nm>([^<]+)<\/Nm>/) : g(/<Dbtr>[\s\S]*?<Nm>([^<]+)<\/Nm>/);
      rows.push([date.slice(0, 10), desc, name, (out ? "-" : "") + g(/<Amt\b[^>]*>([^<]+)<\/Amt>/), g(/<Amt\b[^>]*Ccy="([^"]+)"/)]);
    }
    return rows;
  }

  // Any file -> { rows, kind, text? }
  async function readTable(buffer) {
    const b = new Uint8Array(buffer);
    if (b[0] === 0x50 && b[1] === 0x4B && b[2] === 0x03 && b[3] === 0x04) return { rows: await readXlsx(b), kind: "xlsx" };
    if (b[0] === 0xD0 && b[1] === 0xCF && b[2] === 0x11 && b[3] === 0xE0) {
      try { return { rows: readXls(b), kind: "xls" }; }
      catch (err) { if (err.code) throw err; const e = new Error(err.message); e.code = "xls"; throw e; }   // the app then asks Excel, if there is one
    }
    if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) { const e = new Error("PDF"); e.code = "pdf"; throw e; }
    const text = decodeText(b), head = text.slice(0, 3000).trimStart();
    if (/OFXHEADER|<OFX>/i.test(head)) return { rows: readOfx(text), kind: "ofx" };
    if (/^!(Type|Account|Option)\b/im.test(head)) return { rows: readQif(text), kind: "qif" };
    if (/<(\w+:)?BkToCstmr(Stmt|AcctRpt|DbtCdtNtfctn)\b/.test(head) || /urn:iso:std:iso:20022:tech:xsd:camt\./.test(head)) return { rows: readCamt(text), kind: "camt" };
    if (/urn:schemas-microsoft-com:office:spreadsheet/i.test(head) || /^(<\?xml[^>]*>\s*)?(<\?mso[^>]*>\s*)?<(ss:)?Workbook\b/i.test(head)) return { rows: readSpreadsheetXml(text), kind: "xml" };
    if (/^<(!doctype|html|table|meta|head|body|\?xml)/i.test(head) || /<table\b/i.test(head)) return { rows: readHtmlTable(text), kind: "html" };
    const sep = detectDelimiter(text);
    return { rows: parseCsv(text, sep), kind: "csv", sep, text };
  }

  // The two formats with their own import (import-statements.ps1): the Revolut credit card statement and your own
  // sheet. A Revolut statement for other accounts (Product: Current, Savings...) is read like any bank's file.
  function knownFormat(rows) {
    const head = (rows[0] || []).map(c => String(c).trim());
    if (["Account", "Date", "Category", "Amount"].every(h => head.includes(h))) return "sheet";
    const h = head.join(",");
    if (/Started Date/.test(h) && /Description/.test(h) && /Amount/.test(h) && /Balance/.test(h)) {
      const prod = head.indexOf("Product");
      if (prod < 0 || rows.slice(1).some(r => /credit/i.test(r[prod]))) return "revolut";   // its credit card rows
    }
    return null;
  }

  // ---- dates ----
  const MONTH_NAMES = { juin: 6, juil: 7, jan: 1, ene: 1, feb: 2, fev: 2, mar: 3, apr: 4, abr: 4, avr: 4, may: 5, mai: 5, jun: 6, jul: 7,
    aug: 8, ago: 8, aou: 8, sep: 9, set: 9, oct: 10, out: 10, okt: 10, nov: 11, dec: 12, dic: 12, dez: 12 };
  const monthNum = w => { w = plain(w); return MONTH_NAMES[w.slice(0, 4)] || MONTH_NAMES[w.slice(0, 3)] || 0; };
  function dateParts(v) {
    if (typeof v === "number") return v > 20000 && v < 80000 ? { serial: v } : null;
    const s = plain(v);
    const time = (s.match(/(?:^|[ t,])(\d{1,2}):(\d{2})(?::\d{2})?/) || []);
    const tm = time[1] != null && +time[1] < 24 ? pad2(+time[1]) + ":" + time[2] : "";
    let m = s.match(/^(\d{1,4})[\/.\-](\d{1,2})[\/.\-](\d{1,4})(?![\d])/);
    if (m) return { nums: [+m[1], +m[2], +m[3]], first4: m[1].length === 4, time: tm };
    m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (m) return { nums: [+m[1], +m[2], +m[3]], first4: true, time: "" };
    m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[ \-\/.]*(?:de )?([a-z]{3,})\.?[ \-\/.,]*(?:de )?(\d{2,4})\b/);
    if (m && monthNum(m[2])) return { y: +m[3], mo: monthNum(m[2]), d: +m[1], time: tm };
    m = s.match(/^([a-z]{3,})\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})\b/);
    if (m && monthNum(m[1])) return { y: +m[3], mo: monthNum(m[1]), d: +m[2], time: tm };
    return null;
  }
  // which order the day, month and year are in: "DMY", "MDY" or "YMD" (Excel dates and month names read either way)
  function detectDateFormat(values) {
    let dmy = 0, mdy = 0, ymd = 0;
    for (const v of values) {
      const p = dateParts(v); if (!p || !p.nums) continue;
      if (p.first4) { ymd++; continue; }
      const [a, b] = p.nums;
      if (a > 12 && b <= 12) dmy++; else if (b > 12 && a <= 12) mdy++;
    }
    return ymd > dmy + mdy ? "YMD" : mdy > dmy ? "MDY" : "DMY";
  }
  function parseDate(v, fmt) {
    const p = dateParts(v); if (!p) return null;
    let y, mo, d, time = p.time || "";
    if (p.serial != null) {
      const ms = Math.round((p.serial - 25569) * 86400000), dt = new Date(ms);
      y = dt.getUTCFullYear(); mo = dt.getUTCMonth() + 1; d = dt.getUTCDate();
      if (p.serial % 1) time = pad2(dt.getUTCHours()) + ":" + pad2(dt.getUTCMinutes());
    } else if (p.nums) {
      const [a, b, c] = p.nums;
      if (p.first4) [y, mo, d] = [a, b, c];
      else if (fmt === "MDY") [mo, d, y] = [a, b, c];
      else if (fmt === "YMD") [y, mo, d] = [a, b, c];
      else [d, mo, y] = [a, b, c];
    } else ({ y, mo, d } = p);
    if (y < 100) y += 2000;
    if (!(mo >= 1 && mo <= 12 && d >= 1 && y >= 1990 && y <= 2100)) return null;
    if (d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return null;
    return { date: `${y}-${pad2(mo)}-${pad2(d)}`, time };
  }

  // ---- amounts ----
  // which character is the decimal one in a column of amounts: "comma" (1.234,56) or "dot" (1,234.56)
  function detectDecimal(values) {
    let comma = 0, dot = 0;
    for (const v of values) {
      if (typeof v === "number" || blank(v)) continue;
      const s = String(v).replace(/[^\d,.]/g, "");
      const c = s.lastIndexOf(","), d = s.lastIndexOf(".");
      if (c > d && (/,\d{1,2}$/.test(s) || d >= 0)) comma++;
      else if (d > c && (/\.\d{1,2}$/.test(s) || c >= 0)) dot++;
    }
    return dot > comma ? "dot" : "comma";
  }
  function parseAmount(v, decimal) {
    if (typeof v === "number") return isFinite(v) ? r2(v) : null;
    let s = String(v == null ? "" : v).trim();
    if (!s || !/\d/.test(s)) return null;
    let neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    s = s.replace(/[−‒–—]/g, "-");
    if (/\d\s*-$/.test(s)) { neg = !neg; s = s.replace(/-\s*$/, ""); }   // "12,50-"
    if (/\bDR\b/i.test(s)) neg = !neg;
    if (/\p{L}/u.test(s.replace(/\b(EUR|USD|GBP|CHF|CR|DR)\b/gi, ""))) return null;   // words: a description, not an amount
    s = s.replace(/[’ʼ]/g, "'").replace(/[^\d,.\-+']/g, "").replace(/'/g, "");
    if (/^[-+]/.test(s)) { if (s[0] === "-") neg = !neg; s = s.slice(1); }
    if (/[-+]/.test(s)) return null;   // a date or a reference, not an amount
    const dec = decimal === "dot" ? "." : decimal === "comma" ? "," : (s.lastIndexOf(",") > s.lastIndexOf(".") ? "," : ".");
    s = s.split(dec === "," ? "." : ",").join("");
    if (dec === ",") s = s.replace(",", ".");
    if (!/^\d*\.?\d+$|^\d+\.$/.test(s)) return null;
    const n = parseFloat(s);
    return isNaN(n) ? null : r2(neg ? -n : n);
  }

  // ---- which column is what ----
  const ROLES = {
    date: ["fecha operacion", "fecha de operacion", "f. operacion", "fecha op.", "data movimento", "data mov.", "data mov", "data de movimento", "data operacao",
      "data lanc.", "data lanc", "data lancamento", "data de lancamento", "data do movimento",
      "data da operacao", "transaction date", "booking date", "posting date", "started date", "date operation", "buchungstag", "fecha", "data", "date", "datum",
      "data operazione", "data contabile", "boekdatum", "transactiedatum", "buchungsdatum", "date comptable", "date de l'operation", "data operacji",
      "data ksiegowania", "trans. date", "trans date", "post date", "date posted",
      "completed date", "fecha valor", "f. valor", "data valor", "data-valor", "value date", "valuta", "wertstellung", "data valuta", "valutadatum", "date de valeur", "rentedatum"],
    desc: ["concepto", "descripcion", "description", "descricao", "descritivo", "movimiento", "movimento", "detalle", "details", "concept", "narrative", "texto",
      "libelle", "libelle operation", "verwendungszweck", "buchungstext", "beschreibung", "descrizione", "causale", "omschrijving", "naam / omschrijving", "opis",
      "particulars", "transaction description", "transaction details", "transaction", "payment reference", "reference", "referencia", "memo", "observaciones", "detail"],
    name: ["payee", "merchant", "comercio", "beneficiario", "ordenante", "counterparty", "contraparte", "nombre", "name", "empfanger", "auftraggeber",
      "destinatario", "beguenstigter/zahlungspflichtiger", "auftraggeber/empfanger", "zahlungsempfanger", "counter party", "counterparty name", "naam", "tiers", "beneficiaire", "kontrahent"],
    amount: ["importe", "amount", "montante", "valor", "betrag", "montant", "cantidad", "monto", "importo", "bedrag", "kwota", "importe eur", "importe (eur)", "amount (eur)",
      "value", "umsatz", "paid amount", "transaction amount"],
    out: ["cargo", "cargos", "debito", "debitos", "debit", "debits", "debit amount", "debe", "money out", "paid out", "withdrawal", "withdrawals", "gastos", "salida", "salidas",
      "soll", "ausgang", "belastung", "lastschrift", "uscite", "addebiti", "addebito", "out"],
    in: ["abono", "abonos", "credito", "creditos", "credit", "credits", "credit amount", "haber", "money in", "paid in", "deposit", "deposits", "ingresos", "ingreso", "entrada",
      "entradas", "haben", "eingang", "gutschrift", "entrate", "accrediti", "accredito", "in"],
    balance: ["saldo", "balance", "saldo disponible", "saldo contable", "running balance", "running bal.", "running bal", "available balance", "saldo tras movimiento",
      "kontostand", "solde", "saldo apos movimento", "saldo na mutatie", "saldo dopo"],
    category: ["categoria", "category", "categorie", "kategorie"],
    fee: ["fee", "fees", "comision", "comisiones", "comissao", "comissoes", "gebuhr", "gebuhren", "frais", "commissione", "commissioni"],
    status: ["state", "status", "estado", "situacion", "situacao", "statut", "stato"]
  };
  function roleScore(header, role) {
    const h = plain(header).replace(/[:*]+$/, "").trim(), words = h.split(/[^a-z0-9]+/).filter(Boolean);
    let best = 0;
    ROLES[role].forEach((k, i) => {
      const rank = 1 - i / 100;   // earlier keywords are preferred (e.g. the operation date over the value date)
      if (h === k) best = Math.max(best, 100 * rank);
      else if (k.length > 3 && (h.startsWith(k + " ") || h.startsWith(k + "(") || h.endsWith(" " + k))) best = Math.max(best, 70 * rank);
      else if (!k.includes(" ") && k.length > 3 && words.includes(k)) best = Math.max(best, 55 * rank);
    });
    return best;
  }
  const share = (vals, test) => { const v = vals.filter(x => !blank(x)); return v.length ? v.filter(test).length / v.length : 0; };
  // a column that says whether each amount went out or came in (Dutch "Af/Bij", "D/C", "Debit/Credit"...), for files whose amounts have no sign
  const SIGN_OUT = new Set(["af", "d", "dr", "debit", "debito", "debe", "cargo", "s", "soll", "out", "withdrawal", "debet", "uscita", "addebito", "-"]);
  const SIGN_IN = new Set(["bij", "c", "cr", "credit", "credito", "haber", "abono", "h", "haben", "in", "deposit", "entrata", "accredito", "+"]);
  const signWord = v => { const w = plain(v).replace(/[.:]/g, ""); return SIGN_OUT.has(w) ? -1 : SIGN_IN.has(w) ? 1 : 0; };
  // a status that means the payment didn't (or didn't yet) happen
  const NOT_DONE = /revert|declin|rechaz|recusad|anulad|cancel|fail|pending|pendiente|pendente|refus|annul|storn|abgelehnt/i;

  // the row with the column names: the first row followed by rows that have a date and an amount
  function findHeaderRow(rows) {
    const limit = Math.min(rows.length, 40);
    let best = 0, bestScore = -1;
    for (let i = 0; i < limit; i++) {
      const r = rows[i] || [], texts = r.filter(c => typeof c === "string" && c.trim() && !/\d/.test(c) && c.length < 60).length;
      if (texts < 2) continue;
      const next = rows.slice(i + 1, i + 6);
      const dated = next.filter(n => n.some(c => dateParts(c))).length, money = next.filter(n => n.some(c => parseAmount(c) != null && !dateParts(c))).length;
      const keywords = r.filter(c => Object.keys(ROLES).some(role => roleScore(c, role) >= 55)).length;
      const score = keywords * 3 + texts + (dated >= Math.min(2, next.length) ? 10 : 0) + (money ? 3 : 0);
      if (score > bestScore) { best = i; bestScore = score; }
    }
    return best;
  }
  const signature = cells => (cells || []).map(c => plain(c)).join("|");
  const columnName = (rows, headerRow, i) => { const h = rows[headerRow] && rows[headerRow][i]; return blank(h) ? "Column " + String.fromCharCode(65 + (i % 26)) : String(h).trim(); };

  // A first guess at the profile for a file nobody has set up yet
  function guessProfile(rows, headerRow) {
    if (headerRow == null) headerRow = findHeaderRow(rows);
    const head = rows[headerRow] || [], data = rows.slice(headerRow + 1, headerRow + 201);
    const width = Math.max(head.length, ...data.slice(0, 50).map(r => r.length), 0);
    const col = i => data.map(r => r[i]);
    const isDate = Array.from({ length: width }, (_, i) => share(col(i), v => !!dateParts(v)) >= 0.6);
    const isNum = Array.from({ length: width }, (_, i) => !isDate[i] && share(col(i), v => parseAmount(v) != null) >= 0.6);
    const taken = new Set(), cols = { date: -1, desc: -1, name: -1, amount: -1, in: -1, out: -1, balance: -1, category: -1, sign: -1, fee: -1, status: -1 };
    const pick = (role, ok) => {
      let bi = -1, bs = 0;
      for (let i = 0; i < width; i++) { if (taken.has(i) || !ok(i)) continue; const s = roleScore(head[i], role); if (s > bs) { bs = s; bi = i; } }
      if (bi >= 0) { cols[role] = bi; taken.add(bi); }
    };
    pick("date", i => isDate[i]);
    pick("amount", i => isNum[i]);
    if (cols.amount < 0) { pick("out", i => share(col(i), v => blank(v) || parseAmount(v) != null) >= 0.9); pick("in", i => share(col(i), v => blank(v) || parseAmount(v) != null) >= 0.9); }
    pick("balance", i => isNum[i]);
    pick("fee", i => isNum[i]);
    pick("status", i => !isDate[i] && !isNum[i] && share(col(i), v => /^[a-z _-]{3,20}$/i.test(String(v).trim())) >= 0.9);
    pick("desc", i => !isDate[i] && !isNum[i]);
    pick("name", i => !isDate[i] && !isNum[i]);
    // nothing recognisable in the column names: go by what's in the columns
    if (cols.date < 0) { const i = isDate.findIndex((d, k) => d && !taken.has(k)); if (i >= 0) { cols.date = i; taken.add(i); } }
    if (cols.amount < 0 && (cols.in < 0 || cols.out < 0)) {
      cols.in = cols.out = -1;
      const nums = isNum.map((n, i) => n && !taken.has(i) ? i : -1).filter(i => i >= 0);
      const withMinus = nums.find(i => col(i).some(v => (parseAmount(v) || 0) < 0));
      const i = withMinus != null ? withMinus : nums[0];
      if (i != null) { cols.amount = i; taken.add(i); }
      if (cols.balance < 0) { const j = nums.find(k => !taken.has(k)); if (j != null) { cols.balance = j; taken.add(j); } }
    }
    // amounts with no minus signs, and a column of "Af"/"Bij" (or D/C...) next to them: that column gives the sign
    if (cols.amount >= 0 && !col(cols.amount).some(v => (parseAmount(v) || 0) < 0)) {
      for (let i = 0; i < width; i++) if (!taken.has(i) && share(col(i), v => signWord(v) !== 0) >= 0.9 && col(i).some(v => signWord(v) < 0)) { cols.sign = i; taken.add(i); break; }
    }
    if (cols.desc < 0) {
      let bi = -1, bl = 0;
      for (let i = 0; i < width; i++) {
        if (taken.has(i) || isDate[i] || isNum[i]) continue;
        const l = col(i).reduce((s, v) => s + String(v == null ? "" : v).length, 0);
        if (l > bl) { bl = l; bi = i; }
      }
      if (bi >= 0) { cols.desc = bi; taken.add(bi); }
    }
    const amountVals = [cols.amount, cols.in, cols.out, cols.balance, cols.fee].filter(i => i >= 0).flatMap(col);
    const p = { headerRow, sig: signature(head), cols, dateFormat: detectDateFormat(cols.date >= 0 ? col(cols.date) : []),
      decimal: detectDecimal(amountVals), flip: false };
    // the sign: checked against the balance column when there is one, else most rows being positive means spending is positive
    const sign = signFromBalance(applyProfile(rows, p).txs);
    if (sign) p.flip = sign === "flip";
    else if (cols.amount >= 0 && cols.sign < 0) {
      const v = col(cols.amount).map(x => parseAmount(x, p.decimal)).filter(x => x != null && x !== 0);
      p.flip = v.length >= 3 && v.filter(x => x > 0).length > 2 * v.filter(x => x < 0).length;
    }
    return p;
  }

  // Rows -> transactions, using a profile. Rows without a date or an amount (titles, totals) are skipped.
  function applyProfile(rows, p) {
    const txs = [], c = p.cols;
    let skipped = 0, excluded = 0;
    for (let i = p.headerRow + 1; i < rows.length; i++) {
      const r = rows[i] || [], cell = k => (k == null || k < 0 ? "" : r[k]);
      const d = parseDate(cell(c.date), p.dateFormat);
      let amount = null;
      if (c.amount >= 0) amount = parseAmount(cell(c.amount), p.decimal);
      else if (c.in >= 0 || c.out >= 0) {
        const a = parseAmount(cell(c.in), p.decimal), b = parseAmount(cell(c.out), p.decimal);
        if (a != null || b != null) amount = r2(Math.abs(a || 0) - Math.abs(b || 0));
      }
      if (!d || amount == null || amount === 0) { if (!d || amount == null) skipped++; continue; }
      if (c.status >= 0 && NOT_DONE.test(String(cell(c.status)))) { excluded++; continue; }   // declined, reverted or still pending
      if (c.sign >= 0) { const w = signWord(cell(c.sign)); if (w) amount = w * Math.abs(amount); }
      if (c.fee >= 0) { const fee = parseAmount(cell(c.fee), p.decimal); if (fee) amount = r2(amount - Math.abs(fee)); }
      if (p.flip) amount = -amount;
      const text = k => String(cell(k) == null ? "" : cell(k)).replace(/\s+/g, " ").trim();
      const name = text(c.name), desc = text(c.desc) || name;
      const balance = c.balance >= 0 ? parseAmount(cell(c.balance), p.decimal) : null;
      txs.push({ date: d.date, time: d.time, amount, desc: desc || "(no description)", name, category: text(c.category), balance });
    }
    return { txs, skipped, excluded };
  }

  // Does the balance column move with the amounts as they are ("same"), or the other way round ("flip")?
  function signFromBalance(txs) {
    const t = txs.filter(x => x.balance != null);
    if (t.length < 3) return null;
    const list = t[0].date > t[t.length - 1].date ? t.slice().reverse() : t;
    let same = 0, flip = 0;
    for (let i = 1; i < list.length; i++) {
      const diff = r2(list[i].balance - list[i - 1].balance);
      if (Math.abs(diff - list[i].amount) < 0.011) same++;
      else if (Math.abs(diff + list[i].amount) < 0.011) flip++;
    }
    if (same + flip < (list.length - 1) / 2) return null;
    return same >= flip ? "same" : "flip";
  }

  // The balance after the most recent transaction in the file, when it has a balance column
  function latestBalance(txs) {
    const t = txs.filter(x => x.balance != null);
    if (!t.length) return null;
    const newestFirst = txs.length > 1 && txs[0].date > txs[txs.length - 1].date;
    const max = t.reduce((m, x) => (x.date > m ? x.date : m), "");
    const day = t.filter(x => x.date === max);
    const x = newestFirst ? day[0] : day[day.length - 1];
    return { balance: x.balance, date: x.date };
  }

  // What tells one bank's files from another's when their column names are the same: the title lines above the
  // columns and the file's name, without the numbers, dates and month names that change from file to file
  const MONTH_WORDS = new Set(("enero febrero marzo abril mayo junio julio agosto septiembre setiembre octubre noviembre diciembre january february march april " +
    "may june july august september october november december janeiro fevereiro marco maio junho julho setembro outubro novembro dezembro " +
    "jan feb mar apr abr may jun jul aug ago sep set sept oct out nov dec dic dez ene fev").split(" "));
  const stripVarying = s => plain(s).replace(/[^a-z\s|]+/g, " ").split(/\s+/).filter(w => w && !MONTH_WORDS.has(w)).join(" ").replace(/\s*\|\s*/g, "|");
  const titleSignature = (rows, headerRow) => stripVarying(rows.slice(0, headerRow).map(r => r.filter(c => !blank(c)).join(" ")).join(" | "));
  const fileSignature = name => stripVarying(String(name || "").replace(/\.[a-z0-9]+$/i, ""));

  // A saved profile that fits this file: same column names, on the same row or near it. "strong" when the title
  // lines or the file name agree too; otherwise it may be another bank whose files happen to have the same columns.
  function matchProfile(rows, profiles, fileName) {
    let weak = null;
    for (const p of profiles || []) {
      let headerRow = -1;
      if (rows[p.headerRow] && signature(rows[p.headerRow]) === p.sig) headerRow = p.headerRow;
      else for (let i = 0; i < Math.min(rows.length, 40) && headerRow < 0; i++) if (signature(rows[i]) === p.sig) headerRow = i;
      if (headerRow < 0) continue;
      const title = titleSignature(rows, headerRow), file = fileSignature(fileName);
      const known = (p.titleSig != null && p.titleSig !== "") || (p.nameSig != null && p.nameSig !== "");
      if (!known || (p.titleSig && p.titleSig === title) || (p.nameSig && p.nameSig === file)) return { profile: p, headerRow, strong: true };
      if (!weak) weak = { profile: p, headerRow, strong: false };
    }
    return weak;
  }

  const api = { decodeText, detectDelimiter, parseCsv, readHtmlTable, readSpreadsheetXml, readXlsx, readXls, readOfx, readQif, readCamt, readTable, knownFormat,
    parseDate, detectDateFormat, parseAmount, detectDecimal, findHeaderRow, guessProfile, applyProfile, signFromBalance,
    latestBalance, matchProfile, signature, titleSignature, fileSignature, columnName };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.StatementImport = api;
})(this);
