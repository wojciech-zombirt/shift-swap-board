// Parser for Facebook group posts like:
//   "Przyjmę 9.11 fala 17-22", "Oddam fala popo 9.11", "Zamienię 14.11 fala popo na rano",
//   "Oddam 9.11 i 10.11 fala rano" (two entries), "Szukam AWARYJNIE ratownika: / 31.10 Fala 15-22 / Premia"
// A type keyword on its own line (e.g. heading "Przyjmę") applies to the lines below it;
// a line with only a shift/pool/station (e.g. "RANO", "Fala", "zielony") fills in the entries just above it.

const TYPE_LABEL = { przyjme: "Przyjmę", oddam: "Oddam", zamienie: "Zamienię" };
const POOL_LABEL = { fala: "Fala", zatoka: "Zatoka Sportu", styrska: "Styrska" };
const SHIFT_HOURS = { rano: "6–14", popo: "14–22" };
const KIER_LABEL = { tak: "z funkcją kierownika", "lub-bez": "z funkcją kierownika lub bez", "tylko-funkcja": "tylko funkcja kierownika" };
const KIER_POST = { tak: "kiero", "lub-bez": "kiero lub bez", "tylko-funkcja": "sama funkcja kierownika" };

// Polish letters are not \w, so use explicit "not preceded/followed by a letter" instead of \b
const LET = "a-ząćęłńóśźż";
const NL = `(?![${LET}])`;
const WB = `(?<![${LET}])`;

const ODDAM_RE = new RegExp(
  `oddam|oddaj[eę]|${WB}odda${NL}|kto[sś]? (?:przyjmie|weźmie|wezmie|mo[zż]e wzi[aą][cć])|zastępstw|zastepstw` +
  `|pozbęd[eę] si[eę]|pozbed[eę] si[eę]|podmieni[cć]? mnie|zast[aą]pi[cć]? mnie|szukam (?:\\S+ )?ratownik` +
  `|szukam (?:kogo[sś]|osoby|zast[eę]pcy|ch[eę]tn)|kto[sś]? ch[eę]tn|ch[eę]tn(?:y|a|i) na|potrzebuj[eę] (?:kogo|zast)|kto[sś]? mo[zż]e (?:za mnie|wej[sś][cć]|przyj[sś][cć])`, "g");
const PRZYJME_RE = new RegExp(`przyjm[eę]${NL}|wezm[eę]${NL}|bior[eę]${NL}|mog[eę] wzi[aą][cć]|${WB}(?:oraz|i|a|też|tez) przyjmie${NL}`, "g");
const ZAMIENIE_RE = /zamie[nń]|zamian|wymie[nń]/g;
// "Oddam lub zamienię na rano", "mogę się wymienić za 14.11": an alternative, not a second entry
const ALT_RE = /(?:lub|albo|bądź|badz|ewentualnie|ew\.|\/)\s*(?:si[eę]\s+)?(?:zamie[nń]\S*|wymie[nń]\S*|zienie)(?:\s+si[eę])?|mog[eę] si[eę] (?:wymieni|zamieni)\S*/;
const ALT_PREFIX_RE = /(?:lub|albo|bądź|badz|ewentualnie|ew\.|\/|mog[eę](?: si[eę])?)\s*$/;

function typeMatches(l) {
  const out = [];
  for (const [type, re] of [["oddam", ODDAM_RE], ["przyjme", PRZYJME_RE], ["zamienie", ZAMIENIE_RE]])
    for (const m of l.matchAll(re)) out.push({ type, index: m.index });
  return out.sort((a, b) => a.index - b.index);
}
function detectType(l) {
  const m = typeMatches(String(l).toLowerCase())[0];
  return m ? m.type : null;
}

// pools: the first one named wins; "fala/zatoka" or "Zatoka/styrska" = either pool (poolAlt, preview asks)
const POOL_RES = [["fala", new RegExp(`${WB}fal(?:a|i|ę|e|ą)${NL}`, "g")], ["zatoka", /zato[kc]/g], ["styrska", /styrsk/g]];
function detectPools(s) {
  const found = [];
  for (const [p, re] of POOL_RES) for (const m of s.matchAll(re)) found.push({ p, i: m.index, end: m.index + m[0].length });
  if (!found.length) return null;
  found.sort((a, b) => a.i - b.i);
  const first = found[0];
  const tail = s.slice(first.end).replace(/^[a-ząćęłńóśźż]*/, "");
  const sep = /^\s*(?:\/|lub|albo)\s*/.exec(tail);
  if (sep) {
    const at = s.length - tail.length + sep[0].length;
    const next = found.find((f) => f.i === at && f.p !== first.p);
    if (next) return { pool: first.p, alt: [first.p, next.p] };
  }
  return { pool: first.p, alt: null };
}
function detectPool(s) { const r = detectPools(s); return r ? r.pool : null; }
const POOL_WORDS_RE = new RegExp(`${WB}fal(?:a|i|ę|e|ą)${NL}|zato[kc]\\S*|styrsk\\S*`, "g");

// "na fali", "na zatoce", "na styrskiej" name the pool, they are not "swap X na Y"
const POOL_PHRASE_RE = /(?<![a-ząćęłńóśźż])na\s+(?:fal[iię]|zatoc[eę]|zatok[ęe]|styrsk\S*|basenie)/g;

const TIME_RE = /(\d{1,2}(?:[:.]\d{2})?)\s*[-–]\s*(\d{1,2}(?:[:.]\d{2})?)/;
const TIME_G = new RegExp(TIME_RE.source, "g");
const DATE_RE = /\b(\d{1,2})[./](\d{1,2})\b/g;
// "9-10.11" = days 9 and 10 of November (not preceded by an hour like "7.30-")
const DAY_RANGE_RE = /(?<![\d.:])\b(\d{1,2})\s*[-–]\s*(\d{1,2})[./](\d{1,2})\b/g;
const OD_DO_DATES_RE = /od (\d{1,2})[./](\d{1,2}) do (\d{1,2})[./](\d{1,2})\b/g;
const OD_DO_HOURS_RE = /od (?:godz\.? ?)?(\d{1,2}(?::\d{2})?) do (\d{1,2}(?::\d{2})?)(?![\d.])/g;
// relative days: "jutro", and weekday names ("w sobotę" = the next Saturday, today if it is Saturday)
const WEEKDAYS = [/^niedziel/, /^poniedzia/, /^wtor/, /^(?:ś|s)rod/, /^czwart/, /^pi(?:ą|a)t/, /^sobot/];
const REL_RE = new RegExp(`${WB}(dzisiaj|dziś|dzis|pojutrze|jutro|poniedzia[lł]ek|poniedzia[lł]ku|wtorek|wtorku|[śs]rod[aęey]|czwartek|czwartku|pi[aą]tek|pi[aą]tku|sobot[aęey]|niedziel[aęi])${NL}`, "g");
const REL_FIXED = { dzisiaj: 0, "dziś": 0, dzis: 0, jutro: 1, pojutrze: 2 };
const REL_DAYS = new Proxy({}, { get: (_, w) => REL_FIXED[w] ?? null });
function relOffset(word, todayISO) {
  if (word in REL_FIXED) return REL_FIXED[word];
  const wd = WEEKDAYS.findIndex((re) => re.test(word));
  if (wd < 0) return 0;
  const t = new Date(`${todayISO}T12:00:00Z`).getUTCDay();
  return (wd - t + 7) % 7;
}
// a bare day of month: "Oddam 30 fala popo", "Oddam 16(piątek)" (only when the post has no full date)
const DAY_ONLY_RE = /(?<![\d.:/+(\-–])(?<![a-ząćęłńóśźż])(\d{1,2})(?![\d.:/]|\s*[-–]\s*\d)/g;

// money is never computed or converted: an amount is kept only when written as a number with "+" or "zł",
// exactly as the poster wrote it ("+50zł", "+ 30 blik", "+100 b.", "50 zl"); "3 dyszki" stays in the note
const AMOUNT_RE = /\+\s*\d{1,4}(?![\d.:,])(?!\s+\d)(?:\s*(?:zł|zl|pln|blik|b\.))?|\d{1,4}\s*(?:zł|zl|złotych|zlotych|pln)(?![a-ząćęłńóśźż])/i;
const AMOUNT_MASK_RE = new RegExp(AMOUNT_RE.source + "|(?:\\d{1,2}\\s*)?dysz\\S*", "gi");
function detectAmount(s) { const m = String(s).match(AMOUNT_RE); return m ? m[0].replace(/\s+/g, " ").trim().slice(0, 20) : ""; }
// "dołożę 3 dyszki", "dodam stówkę": the words go to the note as written
const MONEY_WORDS_RE = /(?:dołożę|dołoże|doloze|dopłacę|doplace|dorzucę|dorzuce|dodam)\s+(?:blik\s+)?(?:\d{1,2}\s*)?(?:dysz|stów|stow)[a-ząćęłńóśźż]*/i;
const PREMIA_RE = /premi|dopłac|doplac|dołoż|doloz|dorzuc|blik/;
const PILNE_RE = /pilne|pilnie|awaryjn/;

function detectKier(s) {
  if (!/kiero|kierown/.test(s)) return "";
  if (/(?:lub|albo|bądź|ew\.?)\s+bez/.test(s)) return "lub-bez";
  if (/funkcj/.test(s) && !/cał|caly|cala|lub|albo/.test(s)) return "tylko-funkcja";
  return "tak";
}

// lifeguard stations (go to the note, they are not a shift)
const STATIONS = [["zielony", /zielon/], ["żółty", /żółt|zolt|żołt/], ["biały", /biał|bial/], ["fioletowy", /fiolet/],
  ["niebieski", /niebiesk/], ["zjeżdżalnie", /zje[zż]d[zż]al/], ["plandeki", /plandek/],
  ["misy", new RegExp(`${WB}mis[yaie]${NL}`)], ["zwykły", /zwykł|zwykl/]];
function detectNotes(s) { return STATIONS.filter(([, re]) => re.test(s)).map(([n]) => n); }

const RANO_RE = new RegExp(`${WB}(?:po)?ran(?:o|a|ek|n[a-ząćęłńóśźż]*)`);
const POPO_RE = /popo|po ?połud|po ?polud|wiecz/;
const SHIFT_MAP = { "6-14": "rano", "5:45-13:45": "rano", "14-22": "popo", "13:45-21:45": "popo" };

function timeText(a, b) {
  const raw = `${a.replace(/[:.]00$/, "")}-${b.replace(/[:.]00$/, "")}`;
  const key = `${a.replace(".", ":").replace(/:00$/, "")}-${b.replace(".", ":").replace(/:00$/, "")}`;
  return SHIFT_MAP[key] || raw;
}
function shiftIn(s) {
  const times = [...new Set([...s.matchAll(TIME_G)].map((t) => timeText(t[1], t[2])))];
  if (times.length) return times.join(", ").slice(0, 30);
  if (/rano\s*(?:\/|lub|albo)\s*popo|popo\s*(?:\/|lub|albo)\s*rano/.test(s)) return "rano/popo";
  const r = s.search(RANO_RE), p = s.search(POPO_RE);
  if (r >= 0 && (p < 0 || r < p)) return "rano";
  if (p >= 0) return "popo";
  if (/cał[ya] dz|caly dz|cala dz/.test(s)) return "cały dzień";
  const od = s.match(new RegExp(`${WB}od (?:godz\\.? ?)?(\\d{1,2}(?::\\d{2})?)(?![\\d.:\\-–])`));
  if (od) return `od ${od[1]}`;
  return "";
}
// "popo lub 15-17", "7-9 albo cały poranny": the first option counts
function detectShift(seg) {
  const cut = seg.search(/\s(?:lub|albo|bądź|badz)\s/);
  return (cut >= 0 && shiftIn(seg.slice(0, cut))) || shiftIn(seg);
}

function pad(n) { return String(n).padStart(2, "0"); }

function warsawToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw" }).format(new Date());
}

// "9", "11" -> "2026-11-09": picks the year (last, this, next) that puts the date closest to today
function toISO(d, m, todayISO = warsawToday()) {
  d = +d; m = +m;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const y = +todayISO.slice(0, 4), now = new Date(`${todayISO}T12:00:00Z`);
  let best = null, bestDiff = Infinity;
  for (const yy of [y - 1, y, y + 1]) {
    const dt = new Date(`${yy}-${pad(m)}-${pad(d)}T12:00:00Z`);
    if (dt.getUTCDate() !== d || dt.getUTCMonth() + 1 !== m) continue; // e.g. 31.11, 29.02
    const diff = Math.abs(dt - now);
    if (diff < bestDiff) { bestDiff = diff; best = `${yy}-${pad(m)}-${pad(d)}`; }
  }
  return best;
}

// bare day of month -> nearest upcoming date with that day (today counts)
function nextDayOfMonth(d, todayISO) {
  d = +d;
  if (d < 1 || d > 31) return null;
  let y = +todayISO.slice(0, 4), m = +todayISO.slice(5, 7);
  if (d < +todayISO.slice(8, 10)) m++;
  for (let k = 0; k < 4; k++, m++) {
    if (m > 12) { m = 1; y++; }
    const dt = new Date(Date.UTC(y, m - 1, d, 12));
    if (dt.getUTCDate() === d) return `${y}-${pad(m)}-${pad(d)}`;
  }
  return null;
}

function addDaysISO(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}

// days from today to an ISO date (negative = past)
function daysFrom(dateISO, todayISO = warsawToday()) {
  return Math.round((new Date(`${dateISO}T12:00:00Z`) - new Date(`${todayISO}T12:00:00Z`)) / 864e5);
}

// index of the " na " / " za " that separates "swap X na Y" (pool phrases masked), or -1
function swapIndex(text) {
  const t = text.replace(POOL_PHRASE_RE, (x) => " ".repeat(x.length));
  return Math.max(t.lastIndexOf(" na "), t.lastIndexOf(" za "));
}

const blank = (s) => " ".repeat(s.length);
const maskTimes = (l) => l.replace(TIME_G, blank).replace(AMOUNT_MASK_RE, blank);
function numericDates(l) {
  return [...maskTimes(l).matchAll(DATE_RE)].filter((m) => +m[2] >= 1 && +m[2] <= 12);
}

// "10. 11", "22 .11" -> "10.11"; "07.11.2026" -> "07.11"
function normalize(text) {
  return String(text)
    .replace(/(\d{1,2}[./]\d{1,2})[./]20\d{2}(?!\d)/g, "$1")
    .replace(/(?<![\d.:/])(\d{1,2})(?:[ \t]*\.[ \t]+|[ \t]+\.[ \t]*)(\d{1,2})(?![\d:])/g,
      (all, d, m) => (+m >= 1 && +m <= 12 && +d >= 1 && +d <= 31 ? `${d}.${m}` : all));
}

// lines -> sentences (". " and ";"; a part without a type word stays glued to the previous one, so
// "godz. 7-9" is not torn apart) -> split again where a second type word starts ("... oraz przyjmę 15.11")
function pieces(text) {
  const out = [];
  for (const raw of normalize(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split(/\.\s+|;\s*/).map((x) => x.trim()).filter(Boolean);
    const merged = [];
    for (const part of parts) {
      if (merged.length && !detectType(part)) merged[merged.length - 1] += " " + part;
      else merged.push(part);
    }
    for (const m of merged) {
      const low = m.toLowerCase();
      const cuts = typeMatches(low).slice(1).filter((t) => !ALT_PREFIX_RE.test(low.slice(0, t.index)) && !/^(?:zamie|wymie)/.test(low.slice(t.index)) ).map((t) => t.index);
      let from = 0;
      for (const c of cuts) { if (low.slice(from, c).trim()) out.push(m.slice(from, c).trim()); from = c; }
      out.push(m.slice(from).trim());
    }
  }
  return out.filter(Boolean);
}

// "9-10.11" -> "9.11 10.11", "od 19.10 do 22.10" -> four dates (short spans only);
// "od 15:00 do 17:00" -> "15:00-17:00"
function expandRanges(l) {
  const span = (a, b, m, all) => {
    a = +a; b = +b;
    if (+m < 1 || +m > 12 || a < 1 || b > 31 || b <= a || b - a > 6) return all;
    const days = [];
    for (let d = a; d <= b; d++) days.push(`${d}.${m}`);
    return days.join(" ");
  };
  return l
    .replace(OD_DO_DATES_RE, (all, a, m1, b, m2) => (m1 === m2 ? span(a, b, m1, all) : all))
    .replace(DAY_RANGE_RE, (all, a, b, m) => span(a, b, m, all))
    .replace(OD_DO_HOURS_RE, "$1-$2");
}

const isTypeOnly = (l) => !l.replace(ODDAM_RE, " ").replace(PRZYJME_RE, " ").replace(ZAMIENIE_RE, " ")
  .replace(/\S*(?:zamie|wymie)\S*/g, " ").replace(/si[eę]|dyżur\S*|dyzur\S*|[^a-ząćęłńóśźż0-9]/g, "").trim();

// the swap target text: "na 15.11 rano fala" -> "15.11 rano"
function targetText(s, ownDates = []) {
  let t = s.replace(/^\s*(?:na|za)(?:\s|$)/, " ");
  for (const d of ownDates) t = t.replace(new RegExp(`(?<![\\d.])0?${+d[1]}[./]0?${+d[2]}(?![\\d])`), " ");
  return t.replace(POOL_PHRASE_RE, " ").replace(POOL_WORDS_RE, " ").replace(/[!?:;()]+/g, " ").replace(/(^|\s)[\/,.-]+(?=\s|$)/g, " ").replace(/\s+/g, " ").trim().slice(0, 30);
}
// target without dates: shift, plus the pool if it is another one ("za falę rano" -> "rano fala")
function targetShift(s, ownPool) {
  const sh = detectShift(s) || (/cokolwiek|obojętnie|obojetnie|dowoln/.test(s) ? "cokolwiek" : "");
  const tp = detectPools(s);
  const pool = tp ? (tp.alt ? tp.alt.join("/") : tp.pool !== ownPool ? tp.pool : "") : "";
  return [sh, pool].filter(Boolean).join(" ").slice(0, 30);
}

function parsePost(text, todayISO = warsawToday()) {
  const ps = pieces(text).map((src) => ({ src, l: expandRanges(src.toLowerCase().replace(/\s+/g, " ")) }));

  // pre-pass: which type blocks contain a full date ("Szukam ratownika jutro / 26.10 ..." -> ignore "jutro")
  let blk = 0;
  const blockNum = {};
  for (const p of ps) {
    if (detectType(p.l) && !ALT_RE.test(p.l.slice(0, 12)) || false) blk++;
    p.block = blk;
    if (numericDates(p.l).length) blockNum[blk] = true;
  }
  const postHasDate = /\d{1,2}[./]\d{1,2}/.test(maskTimes(ps.map((p) => p.l).join(" ")));

  const out = [];
  const flags = { premia: {}, amount: {}, pilne: {}, kier: {} };
  const setFlag = (k, key, v) => { if (v && !flags[k][key]) flags[k][key] = v; };
  let curType = null, curPool = null, curAlt = null, curShift = "", curTo = "", curNote = [];
  let curBlock = 0; // flags (premia, pilne, kierownik) belong to the type block they were written in
  let last = [], blockEntries = [], prevTypeOnly = false, altMode = false, targetMode = false;

  for (const { src, l, block } of ps) {
    // "Lub zamienię na" on its own line: the lines below are the swap alternative, not entries
    if (ALT_RE.test(l) && l.search(ALT_RE) === 0) {
      if (prevTypeOnly && !blockEntries.length) { curNote = [...curNote, "lub zamiana"]; continue; } // "Oddam / lub zamienię się"
      altMode = true; for (const e of last) addNote(e, "lub zamiana");
      continue;
    }
    const t = detectType(l);
    if (t) {
      const only = isTypeOnly(l);
      if (only && prevTypeOnly && curType) { curNote = [...curNote, "lub zamiana"]; continue; } // "Oddam / zamienię się"
      prevTypeOnly = only;
      curBlock++;
      curType = t; curShift = ""; curTo = ""; curNote = []; altMode = false; targetMode = false; last = []; blockEntries = [];
    } else prevTypeOnly = false;
    if (altMode) continue;

    const key = curType ? curBlock : "*";
    // flags of the whole piece
    const amount = detectAmount(src);
    if (amount || PREMIA_RE.test(l)) setFlag("premia", key, true);
    if (amount) setFlag("amount", key, amount);
    const moneyWords = src.match(MONEY_WORDS_RE);
    if (PILNE_RE.test(l)) setFlag("pilne", key, true);

    // own part (without the swap target / the alternative)
    let own = l, target = null;
    if (curType === "zamienie") {
      if (/^(?:na|za)[\s:]*$/.test(l)) { targetMode = true; continue; }
      if (/^(?:na|za)\s/.test(l) || targetMode) {
        // "na 23.10 rano zatoka" under the swap above
        if (last.length) {
          const tx = numericDates(l).length ? targetText(l, last.map((e) => [0, +e.date.slice(8), +e.date.slice(5, 7)])) : targetShift(l.replace(/^(?:na|za)\s/, ""), last[0].pool);
          for (const e of last) e.toShift = targetMode && e.toShift && !numericDates(l).length ? (e.toShift.includes(tx) ? e.toShift : `${e.toShift} ${tx}`.trim().slice(0, 30)) : tx;
          targetMode = true;
          continue;
        }
      }
      const na = swapIndex(l);
      if (na >= 0) { own = l.slice(0, na); target = l.slice(na + 4); }
    } else {
      const a = l.search(ALT_RE);
      if (a > 0) {
        if (numericDates(l.slice(0, a)).length || REL_RE.test(l.slice(0, a))) own = l.slice(0, a);
        else own = l.replace(new RegExp(ALT_RE.source + "(?:\\s+(?:na|za)\\s+\\S+)?"), " ");
        REL_RE.lastIndex = 0;
      }
    }
    const altNote = own !== l && curType !== "zamienie" && numericDates(l.slice(0, l.search(ALT_RE))).length ? ["lub zamiana"] : [];

    const kier = detectKier(own);
    if (kier) setFlag("kier", key, kier);
    // "8.11 rano (lub popo styrska)": a pool named only in the alternative doesn't count
    const lubAt = own.search(/[\s(](?:lub|albo|bądź|badz)\s/);
    const altHasDate = lubAt >= 0 && (numericDates(own.slice(lubAt)).length || new RegExp(REL_RE.source).test(own.slice(lubAt)));
    const pools = (lubAt >= 0 && !altHasDate ? detectPools(own.slice(0, lubAt)) : detectPools(own)) || (target != null ? detectPools(target) : null);
    if (pools) { curPool = pools.pool; curAlt = pools.alt; }
    const notes = [...detectNotes(own), ...altNote, ...(moneyWords ? [moneyWords[0]] : [])];

    // dates: full dates, else "jutro"/"dziś" (if this type block has no full date), else a bare day of month
    const masked = maskTimes(own);
    let dates = [...masked.matchAll(DATE_RE)];
    if (!dates.length && !blockNum[block]) {
      dates = [...masked.matchAll(REL_RE)].map((r) => Object.assign(r, { relWord: r[1] }));
      // "Oddam 16(piątek)": a day of month beats a weekday name
      if (dates.length && dates.every((d) => !(d.relWord in REL_FIXED)) && !postHasDate && new RegExp(DAY_ONLY_RE.source).test(masked.replace(REL_RE, " "))) dates = [];
    }
    if (!dates.length && !postHasDate && curType) {
      dates = [...masked.matchAll(DAY_ONLY_RE)]
        .filter((m) => !/(?:od|do|godz\.?|o|ok\.?|około|w)\s*$/.test(masked.slice(0, m.index)))
        .map((m) => Object.assign(m, { dayOnly: true }));
    }

    if (!dates.length) {
      // a line without dates: fills in the entries just above it, and applies to the lines below
      const sh = detectShift(own);
      if (curType === "zamienie" && target != null) { curShift = sh; curTo = targetShift(target, pools ? pools.pool : curPool); }
      else if (sh) curShift = sh;
      for (const e of blockEntries) {
        if (!e.shift && sh) e.shift = sh;
        if (e.poolGuess && pools) { e.pool = pools.pool; if (pools.alt) e.poolAlt = pools.alt; else { delete e.poolGuess; delete e.poolAlt; } }
        for (const n of notes) addNote(e, n);
      }
      if (notes.length) curNote = [...new Set([...curNote, ...notes])];
      continue;
    }
    if (!curType) { last = []; continue; }

    // whole own part without any dates: shared shift/pool for "Oddam 9.11 i 10.11 fala rano"
    let rest = own;
    for (const m of [...dates].reverse()) rest = rest.slice(0, m.index) + blank(m[0]) + rest.slice(m.index + m[0].length);
    const lineShift = detectShift(rest);
    let toShift = curTo;
    if (target != null) {
      const tDates = numericDates(target);
      toShift = tDates.length ? targetText(target) : targetShift(target, pools ? pools.pool : curPool) || curTo;
    }

    const made = [];
    dates.forEach((m, i) => {
      const date = m.relWord ? addDaysISO(todayISO, relOffset(m.relWord, todayISO)) : m.dayOnly ? nextDayOfMonth(m[1], todayISO) : toISO(m[1], m[2], todayISO);
      if (!date) return;
      let shift = lineShift || curShift, pool = pools, segNotes = notes;
      if (dates.length > 1) {
        // the text between this date and the next one may name its own shift/pool/station
        const seg = own.slice(m.index + m[0].length, i + 1 < dates.length ? dates[i + 1].index : own.length);
        shift = detectShift(seg) || (/obojętnie|obojetnie|cokolwiek|dowoln/.test(seg) ? "" : shift);
        pool = detectPools(seg) || pool;
        const sn = detectNotes(seg);
        if (sn.length) segNotes = [...new Set([...sn, ...altNote])];
      }
      const e = { type: curType, date, pool: pool ? pool.pool : curPool || "fala", shift, toShift: curType === "zamienie" ? toShift : "", source: src };
      const alt = pool ? pool.alt : curAlt;
      if (alt) { e.poolAlt = alt; e.poolGuess = true; }
      if (!pool && !curPool) e.poolGuess = true; // no pool named in the post; defaulted to Fala
      if (m.relWord) { e.rel = true; e.relWord = m.relWord; } // date came from "jutro" etc. — worth a check
      if (m.dayOnly) e.dayOnly = true; // only a day of month was given
      Object.defineProperty(e, "block", { value: curBlock, enumerable: false });
      for (const n of segNotes.length ? segNotes : curNote) addNote(e, n);
      made.push(e);
    });
    out.push(...made);
    last = made;
    blockEntries.push(...made);
    targetMode = false;
  }

    // premia / pilne / kierownik: from the type block they were written in, or from before any type word
  for (const e of out) {
    const get = (k) => flags[k][e.block] || flags[k]["*"];
    if (get("premia")) { e.premia = true; e.premiaText = get("amount") || ""; }
    if (get("pilne")) e.pilne = true;
    if (get("kier")) e.kierownik = get("kier");
  }
  return out;
}

function addNote(e, n) {
  if (!n) return;
  const have = e.note ? e.note.split(", ") : [];
  if (!have.includes(n)) e.note = [...have, n].join(", ");
}

function postText(e) {
  const [, m, d] = e.date.split("-");
  let s = `${TYPE_LABEL[e.type]} ${+d}.${+m} ${e.pool}${e.shift ? " " + e.shift : ""}`;
  if (e.kierownik && KIER_POST[e.kierownik]) s += " " + KIER_POST[e.kierownik];
  if (e.type === "zamienie" && e.toShift) s += ` na ${e.toShift}`;
  const extra = [e.premia && (e.premiaText || "premia"), e.pilne && "pilne"].filter(Boolean);
  if (extra.length) s += " " + extra.join(", ");
  return s;
}

// which filter slots a shift text belongs to: rano 6–14, popo 14–22, part = not a full shift (e.g. 15–22)
function hoursRange(s) {
  const m = String(s || "").match(/(\d{1,2})(?:[.:](\d{2}))?\s*[-–]\s*(\d{1,2})(?:[.:](\d{2}))?/);
  if (!m) return null;
  const a = +m[1] + (+m[2] || 0) / 60; let b = +m[3] + (+m[4] || 0) / 60;
  if (b <= a) b += 24;
  return [a, b];
}
function shiftSlots(s) {
  const t = String(s || "").toLowerCase(), out = new Set();
  if (/rano/.test(t)) out.add("rano");
  if (/popo|wiecz/.test(t)) out.add("popo");
  const r = hoursRange(t);
  if (r) {
    const [a, b] = r, len = b - a;
    const ov = (x, y) => Math.max(0, Math.min(b, y) - Math.max(a, x));
    if (ov(6, 14) >= Math.min(2, len / 2)) out.add("rano");
    if (ov(14, 22) + ov(30, 38) >= Math.min(2, len / 2)) out.add("popo");
    const full = (Math.abs(a - 6) < .01 && Math.abs(b - 14) < .01) || (Math.abs(a - 14) < .01 && Math.abs(b - 22) < .01);
    if (!full) out.add("part");
  }
  return out;
}

if (typeof module !== "undefined") module.exports = { shiftSlots, hoursRange, TYPE_LABEL, POOL_LABEL, SHIFT_HOURS, KIER_LABEL, KIER_POST, parsePost, postText, toISO, nextDayOfMonth, daysFrom, addDaysISO, detectShift, detectType, detectPools, detectAmount, detectKier, warsawToday, pieces };
