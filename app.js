(function () {
  "strict";
  const SUPPORTED_UNITS = new Set(["rupees", "lakhs", "crores"]);
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const PAGE_SIZE = 20;
  const CHART_MAX_POINTS = 80;
  let chartPage = 0;
  let timelinePage = 0;

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }
  function parseDate(value) {
    if (typeof value !== "string") return null;
    let m = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) return validDate(+m[1], +m[2], +m[3]);
    m = value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (m) return validDate(+m[3], +m[2], +m[1]);
    return null;
  }
  function validDate(y, m, d) {
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date : null;
  }
  function dateLabel(value) {
    const date = parseDate(value);
    return date ? `${String(date.getUTCDate()).padStart(2, "0")} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}` : String(value ?? "Unknown date");
  }
  function parseFinancialYear(value) {
    if (typeof value !== "string") return null;
    const m = value.trim().match(/^(\d{4})-(\d{2})$/);
    if (!m) return null;
    const start = +m[1];
    return +m[2] === (start + 1) % 100 ? value.trim() : null;
  }
  function normalizeUnit(value) {
    return typeof value === "string" ? value.trim().toLowerCase() : "";
  }
  function toLakhs(value, unit) {
    if (typeof value !== "number" || !Number.isFinite(value)) return null;
    const u = normalizeUnit(unit);
    if (u === "rupees") return value / 100000;
    if (u === "lakhs") return value;
    if (u === "crores") return value * 100;
    return null;
  }
  function money(value) {
    if (!Number.isFinite(value)) return "Unavailable";
    const sign = value < 0 ? "−" : "";
    const abs = Math.abs(value);
    return sign + (abs >= 100 ? `₹${(abs / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })} crore` : `₹${abs.toLocaleString("en-IN", { maximumFractionDigits: 2 })} lakh`);
  }
  function moneyRaw(value, unit) {
    return value === undefined || value === null ? "Unavailable" : `${value} ${unit || "unit not supplied"}`;
  }
  function getAccounts(filings) {
    return filings.filter((f) => normalizeUnit(f.form).replace(/[_-]+/g, " ") === "accounts");
  }
  function filingYear(filing) {
    const explicit = parseFinancialYear(filing.financial_year);
    if (explicit) return explicit;
    if (filing.financial_year === null || filing.financial_year === undefined) {
      const date = parseDate(filing.filed);
      if (!date) return null;
      const y = date.getUTCFullYear();
      const start = date.getUTCMonth() >= 3 ? y : y - 1;
      return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
    }
    return null;
  }
  function isRevision(filing) {
    const text = [filing.note, filing.revision, filing.revision_status, filing.status, filing.form]
      .filter((v) => v !== undefined).join(" ").toLowerCase();
    return /revis(ed|ion)|supersed|amend/.test(text);
  }
  function uniqueById(filings) {
    const seen = new Set();
    return filings.filter((f) => {
      const id = String(f.id ?? "");
      if (!id) return true;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }
  function cleanData(data) {
    const seen = new Map();
    const valid = (data.filings || []).filter((f) => {
      if (!f || typeof f !== "object" || Array.isArray(f)) return false;
      if (f.id === undefined || f.id === null || String(f.id).trim() === "") return false;
      if (typeof f.form !== "string" || !f.form.trim()) return false;
      if (!parseDate(f.filed)) return false;
      if (f.financial_year !== null && f.financial_year !== undefined && !parseFinancialYear(f.financial_year)) return false;
      if (normalizeUnit(f.form).replace(/[_-]+/g, " ") === "accounts") {
        if (!SUPPORTED_UNITS.has(normalizeUnit(f.unit))) return false;
        if (typeof f.revenue !== "number" || !Number.isFinite(f.revenue)) return false;
        if (typeof f.profit !== "number" || !Number.isFinite(f.profit)) return false;
      }
      return true;
    });
    valid.forEach((f) => {
      const id = String(f.id);
      const previous = seen.get(id);
      if (!previous || (parseDate(f.filed)?.getTime() || 0) >= (parseDate(previous.filed)?.getTime() || 0)) seen.set(id, f);
    });
    return {
      company: data.company,
      filings: [...seen.values()]
    };
  }
  function coverageYears(filings) {
    const years = [...new Set(filings.map(filingYear).filter(Boolean))].sort((a, b) => +a.slice(0, 4) - +b.slice(0, 4));
    const out = [];
    years.forEach((year, i) => {
      out.push(year);
      if (i < years.length - 1) {
        const gap = +years[i + 1].slice(0, 4) - +year.slice(0, 4) - 1;
        if (gap > 0) out.push(`gap:${gap}`);
      }
    });
    return out;
  }
  function duplicateIds(filings) {
    const counts = new Map();
    filings.forEach((f) => {
      const id = f.id === undefined || f.id === null ? "" : String(f.id);
      if (id) counts.set(id, (counts.get(id) || 0) + 1);
    });
    return [...counts].filter(([, count]) => count > 1).map(([id]) => id);
  }
  function validateSupported(data) {
    const errors = [];
    const warnings = [];
    if (!data || typeof data !== "object" || Array.isArray(data)) errors.push("Root must be an object.");
    if (!data || typeof data.company !== "string" || !data.company.trim()) errors.push("Root company must be a non-empty string.");
    if (!data || !Array.isArray(data.filings)) errors.push("Root filings must be an array.");
    if (errors.length) return { compatible: false, errors, warnings };
    data.filings.forEach((f, i) => {
      if (!f || typeof f !== "object" || Array.isArray(f)) errors.push(`Record ${i + 1} must be an object.`);
      else {
        if (f.id === undefined || f.id === null || String(f.id).trim() === "") errors.push(`Record ${i + 1} is missing id.`);
        if (typeof f.form !== "string" || !f.form.trim()) errors.push(`Record ${i + 1} is missing form.`);
        if (!parseDate(f.filed)) errors.push(`Record ${i + 1} has an invalid filed date.`);
        if (f.financial_year !== null && f.financial_year !== undefined && !parseFinancialYear(f.financial_year)) warnings.push(`Record ${i + 1} has an unassigned or malformed financial_year.`);
        if (normalizeUnit(f.form).replace(/[_-]+/g, " ") === "accounts") {
          if (!SUPPORTED_UNITS.has(normalizeUnit(f.unit))) errors.push(`Accounts record ${i + 1} has a missing or unknown unit.`);
          if (typeof f.revenue !== "number" || !Number.isFinite(f.revenue)) errors.push(`Accounts record ${i + 1} has an invalid revenue.`);
          if (typeof f.profit !== "number" || !Number.isFinite(f.profit)) errors.push(`Accounts record ${i + 1} has an invalid profit.`);
        }
      }
    });
    return { compatible: errors.length === 0, errors, warnings };
  }
  function flattenPaths(value, prefix = "", out = []) {
    if (Array.isArray(value)) {
      if (value.length && value[0] && typeof value[0] === "object") flattenPaths(value[0], prefix, out);
      return out;
    }
    if (value && typeof value === "object") {
      Object.keys(value).forEach((key) => {
        const path = prefix ? `${prefix}.${key}` : key;
        out.push(path);
        flattenPaths(value[key], path, out);
      });
    }
    return [...new Set(out)];
  }
  function getPath(obj, path) {
    if (!path) return obj;
    return path.split(".").reduce((v, k) => v == null ? undefined : v[k], obj);
  }
  function findLikelyArray(root) {
    if (Array.isArray(root)) return { path: "", value: root };
    const candidates = [];
    if (root && typeof root === "object") {
      Object.keys(root).forEach((k) => {
        const v = root[k];
        if (Array.isArray(v) && v.some((x) => x && typeof x === "object")) candidates.push({ path: k, value: v, length: v.length });
      });
    }
    candidates.sort((a, b) => b.length - a.length);
    return candidates[0] || { path: "", value: [] };
  }
  function inferMapping(parsed) {
    const array = findLikelyArray(parsed);
    const rootPaths = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? Object.keys(parsed) : [];
    const recordPaths = array.value.length ? flattenPaths(array.value[0]) : [];
    const aliases = {
      company: ["company", "company_name", "companyname", "name", "organization", "organisation"],
      id: ["id", "filing_id", "filingid", "record_id", "recordid", "reference", "ref"],
      form: ["form", "filing_type", "filingtype", "type", "document_type", "documenttype"],
      filed: ["filed", "filing_date", "filingdate", "date", "submitted_at", "submitted"],
      financial_year: ["financial_year", "financialyear", "fy", "year"],
      revenue: ["revenue", "turnover", "sales", "income"],
      profit: ["profit", "net_profit", "netprofit", "earnings"],
      unit: ["unit", "financial_unit", "currency_unit", "amount_unit"]
    };
    function match(paths, names) {
      const exact = paths.find((p) => names.includes(p.split(".").pop().toLowerCase().replace(/[^a-z0-9]+/g, "_")));
      return exact || "";
    }
    const companyField = match(rootPaths, aliases.company);
    return {
      company: companyField,
      records: array.path,
      id: match(recordPaths, aliases.id),
      form: match(recordPaths, aliases.form),
      filed: match(recordPaths, aliases.filed),
      financial_year: match(recordPaths, aliases.financial_year),
      revenue: match(recordPaths, aliases.revenue),
      profit: match(recordPaths, aliases.profit),
      unit: match(recordPaths, aliases.unit)
    };
  }
  function applyMapping(parsed, mapping) {
    const records = getPath(parsed, mapping.records);
    const company = getPath(parsed, mapping.company);
    return {
      company: company === undefined || company === null ? "" : String(company),
      filings: Array.isArray(records) ? records.map((record) => {
        const mapped = { ...record };
        const fieldMap = { id: "id", form: "form", filed: "filed", financial_year: "financial_year", revenue: "revenue", profit: "profit", unit: "unit" };
        Object.entries(fieldMap).forEach(([target, source]) => {
          const path = mapping[target];
          if (path) mapped[source] = getPath(record, path);
        });
        return mapped;
      }) : []
    };
  }
  function buildFindings(data) {
    const findings = [];
    const filings = data.filings;
    const accounts = getAccounts(filings);
    const duplicates = duplicateIds(filings);
    if (duplicates.length) findings.push({ title: "Duplicate filing identifiers", status: "Confirmed data inconsistency", ids: duplicates.join(", "), why: "The same identifier occurs more than once.", treatment: "Only the latest dated valid record is used in the main dashboard; duplicate records remain available in this audit.", source: filings.filter((f) => duplicates.includes(String(f.id))) });
    const formats = new Set(filings.map((f) => /^\d{4}-\d{2}-\d{2}$/.test(f.filed || "") ? "YYYY-MM-DD" : /^\d{2}\/\d{2}\/\d{4}$/.test(f.filed || "") ? "DD/MM/YYYY" : "Other"));
    if (formats.size > 1) findings.push({ title: "Mixed filing date formats", status: "Confirmed data inconsistency", ids: filings.map((f) => f.id).join(", "), why: "The supplied dates use more than one format.", treatment: "Supported formats are parsed consistently; originals remain visible.", source: filings });
    const unknownUnits = accounts.filter((f) => !SUPPORTED_UNITS.has(normalizeUnit(f.unit)));
    if (unknownUnits.length) findings.push({ title: "Unknown financial units", status: "Unable to determine", ids: unknownUnits.map((f) => f.id).join(", "), why: "At least one accounts unit is not supported.", treatment: "The affected records are excluded from the main dashboard and normalized calculations.", source: unknownUnits });
    const missingRequired = filings.filter((f) => f.id == null || f.form == null || f.filed == null);
    if (missingRequired.length) findings.push({ title: "Missing required fields", status: "Missing information", ids: missingRequired.map((f) => f.id ?? "(missing id)").join(", "), why: "Required filing fields are absent.", treatment: "Affected records are excluded from the main dashboard and calculations.", source: missingRequired });
    const malformedYears = filings.filter((f) => f.financial_year != null && !parseFinancialYear(f.financial_year));
    if (malformedYears.length) findings.push({ title: "Malformed financial years", status: "Unable to determine", ids: malformedYears.map((f) => f.id).join(", "), why: "A supplied financial-year label cannot be assigned reliably.", treatment: "Affected records are excluded from the main dashboard and year calculations.", source: malformedYears });
    const byYear = new Map();
    accounts.forEach((f) => { const y = filingYear(f); if (y) byYear.set(y, [...(byYear.get(y) || []), f]); });
    for (const [year, records] of byYear) if (records.length > 1) findings.push({ title: `Multiple accounts filings for ${year}`, status: "Potential anomaly", ids: records.map((f) => f.id).join(", "), why: "More than one accounts filing exists for the period.", treatment: "The latest dated record is used for display; every source record remains visible.", source: records });
    const revisions = filings.filter(isRevision);
    if (revisions.length) findings.push({ title: "Explicitly revised filings", status: "Potential anomaly", ids: revisions.map((f) => f.id).join(", "), why: "Source fields explicitly indicate revision, amendment or supersession.", treatment: "Revision status is displayed; no authority ranking is inferred.", source: revisions });
    const validAccounts = accounts.filter((f) => toLakhs(f.revenue, f.unit) !== null && toLakhs(f.profit, f.unit) !== null);
    const sorted = validAccounts.sort((a, b) => (parseDate(a.filed)?.getTime() || 0) - (parseDate(b.filed)?.getTime() || 0));
    for (let i = 1; i < sorted.length; i++) {
      const previous = toLakhs(sorted[i - 1].revenue, sorted[i - 1].unit);
      const current = toLakhs(sorted[i].revenue, sorted[i].unit);
      if (previous !== 0 && Number.isFinite(previous) && Number.isFinite(current) && Math.abs((current - previous) / previous) >= 0.5) {
        const f = sorted[i];
        findings.push({ title: "Unusual revenue fluctuation", status: "Potential anomaly", ids: `${sorted[i - 1].id}, ${f.id}`, why: "Revenue changes by at least 50% between consecutive supplied accounts periods.", treatment: "The change is reported for review without judging its validity.", source: [sorted[i - 1], f] });
      }
    }
    const explicitLinks = ["transaction_id", "transaction", "loan_id", "event_id", "related_filing_id", "related_id"];
    const conflictGroups = new Map();
    filings.forEach((f) => {
      const link = explicitLinks.map((k) => f[k]).find((v) => v !== undefined && v !== null);
      if (link) conflictGroups.set(String(link), [...(conflictGroups.get(String(link)) || []), f]);
    });
    for (const [link, records] of conflictGroups) {
      const sequenceRecords = records
        .map((f) => ({
          filing: f,
          sequence: f.sequence ?? f.order,
          date: parseDate(f.filed)
        }))
        .filter((entry) => entry.sequence !== undefined && entry.date);
      const sequenceIsOutOfOrder = sequenceRecords
        .slice()
        .sort((a, b) => Number(a.sequence) - Number(b.sequence))
        .some((entry, index, ordered) => index > 0 && ordered[index - 1].date > entry.date);
      if (sequenceIsOutOfOrder) {
        findings.push({ title: "Chronological inconsistency", status: "Potential anomaly", ids: records.map((f) => f.id).join(", "), why: `Records explicitly linked by ${link} have dates that conflict with their supplied sequence.`, treatment: "The explicit relationship and sequence are preserved and the chronology is flagged.", source: records });
      }
    }
    const years = coverageYears(filings);
    const suppliedYears = years.filter((y) => !y.startsWith("gap:"));
    const missingAccounts = suppliedYears.filter((y) => !accounts.some((f) => filingYear(f) === y));
    if (missingAccounts.length) findings.push({ title: "Missing accounts within supplied coverage", status: "Missing information", ids: missingAccounts.join(", "), why: "No accounts filing was supplied for these detected reporting periods.", treatment: "Missing periods are shown as gaps and never substituted with zero.", source: [] });
    return findings;
  }
  function selectAccounts(accounts) {
    const byYear = new Map();
    accounts.forEach((f) => {
      const y = filingYear(f);
      if (y) byYear.set(y, [...(byYear.get(y) || []), f]);
    });
    return [...byYear.entries()].map(([year, records]) => {
      const sorted = records.slice().sort((a, b) => (parseDate(a.filed)?.getTime() || 0) - (parseDate(b.filed)?.getTime() || 0));
      const revised = sorted.filter(isRevision);
      return { year, record: revised.length ? revised[revised.length - 1] : sorted[sorted.length - 1], all: records };
    }).sort((a, b) => +a.year.slice(0, 4) - +b.year.slice(0, 4));
  }
  function renderChart(entries, years) {
    const map = new Map(entries.map((e) => [e.year, e.record]));
    const revenue = years.map((y) => y.startsWith("gap:") ? null : map.get(y) ? toLakhs(map.get(y).revenue, map.get(y).unit) : null);
    const profit = years.map((y) => y.startsWith("gap:") ? null : map.get(y) ? toLakhs(map.get(y).profit, map.get(y).unit) : null);
    function panel(title, values, color, periods) {
      const width = Math.max(720, Math.min(1800, periods.length * 78)), height = 205, left = 58, right = 18, top = 18, bottom = 54;
      const numeric = values.filter(Number.isFinite), low = title === "Profit" ? Math.min(0, ...numeric) : 0, high = Math.max(0, ...numeric);
      const span = Math.max(1, high - low), minimum = title === "Profit" ? low - span * .08 : 0, maximum = high + span * .08;
      const x = (i) => periods.length === 1 ? left + (width - left - right) / 2 : left + i * (width - left - right) / (periods.length - 1);
      const y = (v) => top + (height - top - bottom) - (v - minimum) / (maximum - minimum) * (height - top - bottom);
      let path = "", points = "", labels = "";
      values.forEach((v, i) => {
        const showLabel = i === 0 || i === periods.length - 1 || i % Math.max(1, Math.ceil(periods.length / 12)) === 0;
        if (showLabel) labels += `<text x="${x(i)}" y="${height - 8}" text-anchor="${i === 0 ? "start" : i === periods.length - 1 ? "end" : "middle"}">${esc(periods[i].startsWith("gap:") ? `${periods[i].split(":")[1]} missing` : periods[i])}</text>`;
        if (!Number.isFinite(v)) return;
        path += `${path ? "L" : "M"}${x(i)},${y(v)}`;
        points += `<circle cx="${x(i)}" cy="${y(v)}" r="4" fill="${color}" stroke="white" stroke-width="2"><title>${esc(periods[i])}: ${esc(money(v))}</title></circle>`;
      });
      let grid = "";
      for (let i = 0; i <= 4; i++) {
        const v = minimum + (maximum - minimum) * i / 4;
        grid += `<line class="grid" x1="${left}" y1="${y(v)}" x2="${width - right}" y2="${y(v)}"/><text x="${left - 8}" y="${y(v)+4}" text-anchor="end">${esc(Math.round(v))}</text>`;
      }
      return `<div><strong>${title} · ₹ lakh</strong><svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${title} in lakh rupees">${grid}<path d="${path}" fill="none" stroke="${color}" stroke-width="3"/>${points}${labels}</svg></div>`;
    }
    if (!years.length || !entries.length) {
      $("chart").innerHTML = '<p class="small">No year-labelled accounts are available to chart.</p>';
      $("chartTable").innerHTML = "";
      return;
    }
    const chartYears = years.length > CHART_MAX_POINTS
      ? years.filter((_, i) => i % Math.ceil(years.length / CHART_MAX_POINTS) === 0 || i === years.length - 1)
      : years;
    const chartRevenue = chartYears.map((y) => y.startsWith("gap:") ? null : map.get(y) ? toLakhs(map.get(y).revenue, map.get(y).unit) : null);
    const chartProfit = chartYears.map((y) => y.startsWith("gap:") ? null : map.get(y) ? toLakhs(map.get(y).profit, map.get(y).unit) : null);
    $("chart").innerHTML = panel("Revenue", chartRevenue, "#176b4a", chartYears) + panel("Profit", chartProfit, "#3869a8", chartYears);
    $("chartNote").textContent = years.length > CHART_MAX_POINTS
      ? `Values are converted to ₹ lakh. Unsupported units are omitted. The chart samples ${chartYears.length} of ${years.length} periods; the table below retains all periods.`
      : "Values are converted to ₹ lakh. Unsupported units are omitted.";
    const tableYears = years;
    const pageCount = Math.max(1, Math.ceil(tableYears.length / PAGE_SIZE));
    chartPage = Math.min(chartPage, pageCount - 1);
    const start = chartPage * PAGE_SIZE;
    const pageYears = tableYears.slice(start, start + PAGE_SIZE);
    $("chartTable").innerHTML = `<table><thead><tr><th>Financial year</th><th>Revenue</th><th>Profit</th><th>Record</th></tr></thead><tbody>${pageYears.map((y) => {
      if (y.startsWith("gap:")) return `<tr><td>${esc(y)}</td><td>Gap</td><td>Gap</td><td>No supplied accounts</td></tr>`;
      const e = map.get(y);
      if (!e) return `<tr><td>${esc(y)}</td><td>Unavailable</td><td>Unavailable</td><td>No supplied accounts</td></tr>`;
      return `<tr><td>${esc(y)}</td><td class="num">${esc(money(toLakhs(e.revenue, e.unit)))}</td><td class="num">${esc(money(toLakhs(e.profit, e.unit)))}</td><td>${esc(e.id)} · ${esc(moneyRaw(e.revenue, e.unit))} revenue; ${esc(moneyRaw(e.profit, e.unit))} profit</td></tr>`;
    }).join("")}</tbody></table><div class="pagination"><span>Periods ${start + 1}-${Math.min(start + PAGE_SIZE, tableYears.length)} of ${tableYears.length}</span><span><button id="chartPrev" ${chartPage === 0 ? "disabled" : ""}>Previous</button> <button id="chartNext" ${chartPage >= pageCount - 1 ? "disabled" : ""}>Next</button></span></div>`;
    $("chartPrev").addEventListener("click", () => { chartPage -= 1; renderChart(entries, years); });
    $("chartNext").addEventListener("click", () => { chartPage += 1; renderChart(entries, years); });
  }
  function renderTimeline(data) {
    const years = coverageYears(data.filings);
    const valid = new Set(years.filter((y) => !y.startsWith("gap:")));
    const sections = years.map((y) => {
      if (y.startsWith("gap:")) return `<div class="year gap"><div class="year-top"><span class="year-name">Missing reporting periods</span><span class="tag gap">${esc(y.split(":")[1])} year(s)</span></div><div class="small">No records supplied for this stretch.</div></div>`;
      const rows = data.filings.filter((f) => filingYear(f) === y).sort((a, b) => (parseDate(a.filed)?.getTime() || 0) - (parseDate(b.filed)?.getTime() || 0));
      return `<div class="year"><div class="year-top"><span class="year-name">FY ${esc(y)}</span><span class="tag">${rows.length} filing(s)</span></div>${rows.map((f) => `<div class="filing"><span class="fid">${esc(f.id)}</span><div><strong>${esc(f.form)}</strong> · ${esc(dateLabel(f.filed))}${isRevision(f) ? ' <span class="tag revised">revised</span>' : ""}<div class="small">${esc(Object.entries(f).filter(([k]) => !["id", "form", "filed", "financial_year"].includes(k)).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join(" · "))}</div></div></div>`).join("")}</div>`;
    });
    const unassigned = data.filings.filter((f) => !valid.has(filingYear(f)));
    if (unassigned.length) sections.push(`<div class="year"><div class="year-top"><span class="year-name">Unassigned / malformed</span><span class="tag">${unassigned.length}</span></div>${unassigned.map((f) => `<div class="filing"><span class="fid">${esc(f.id)}</span><div><strong>${esc(f.form)}</strong> · ${esc(dateLabel(f.filed))}</div></div>`).join("")}</div>`);
    const pageCount = Math.max(1, Math.ceil(sections.length / PAGE_SIZE));
    timelinePage = Math.min(timelinePage, pageCount - 1);
    const start = timelinePage * PAGE_SIZE;
    $("timeline").innerHTML = sections.slice(start, start + PAGE_SIZE).join("") || '<p class="small">No filing records are available.</p>';
    $("timelinePagination").innerHTML = sections.length
      ? `<span>Sections ${start + 1}-${Math.min(start + PAGE_SIZE, sections.length)} of ${sections.length}</span><span><button id="timelinePrev" ${timelinePage === 0 ? "disabled" : ""}>Previous</button> <button id="timelineNext" ${timelinePage >= pageCount - 1 ? "disabled" : ""}>Next</button></span>`
      : "";
    $("timelinePrev")?.addEventListener("click", () => { timelinePage -= 1; renderTimeline(data); });
    $("timelineNext")?.addEventListener("click", () => { timelinePage += 1; renderTimeline(data); });
  }
  function render(data) {
    const clean = cleanData(data);
    const filings = clean.filings;
    const accounts = getAccounts(filings);
    const entries = selectAccounts(accounts);
    const latest = entries[entries.length - 1];
    const findings = buildFindings(data);
    const latestRevenue = latest ? toLakhs(latest.record.revenue, latest.record.unit) : null;
    const latestProfit = latest ? toLakhs(latest.record.profit, latest.record.unit) : null;
    const margin = Number.isFinite(latestRevenue) && latestRevenue !== 0 && Number.isFinite(latestProfit) ? latestProfit / latestRevenue * 100 : null;
    const missing = coverageYears(filings).filter((y) => y.startsWith("gap:"));
    const parts = [`${data.company} has ${filings.length.toLocaleString("en-IN")} supplied filing record(s).`];
    if (latest) parts.push(`The latest supplied accounts period is ${latest.year}, with revenue of ${money(latestRevenue)} and profit of ${money(latestProfit)}.`);
    else parts.push("No accounts period was supplied.");
    if (margin !== null) parts.push(`Calculated profit margin is ${margin.toLocaleString("en-IN", { maximumFractionDigits: 2 })}%.`);
    parts.push(`${findings.length} automated data-quality finding(s) were detected.`);
    if (missing.length) parts.push(`Missing reporting periods are detectable across ${missing.map((x) => x.split(":")[1]).join(", ")} year(s).`);
    $("company").textContent = data.company || "Company name not supplied";
    $("summaryText").textContent = parts.join(" ");
    const stats = [
      [latest?.year || "Unavailable", "Latest accounts period"],
      [latest ? money(latestRevenue) : "Unavailable", "Latest revenue"],
      [latest ? money(latestProfit) : "Unavailable", "Latest profit"],
      [margin === null ? "Unavailable" : `${margin.toLocaleString("en-IN", { maximumFractionDigits: 2 })}%`, "Profit margin"],
      [filings.length, "Filing records"],
      [findings.length, "Data-quality findings"]
    ];
    $("stats").innerHTML = stats.map(([v, l]) => `<div class="stat"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join("");
    renderChart(entries, coverageYears(filings));
    renderTimeline(clean);
    $("problems").innerHTML = findings.length ? findings.map((f) => `<article class="problem"><div class="problem-head"><h3>${esc(f.title)}</h3><span class="status ${f.status === "Confirmed data inconsistency" ? "confirmed" : f.status === "Missing information" ? "missing" : ""}">${esc(f.status)}</span></div><p><strong>Why:</strong> ${esc(f.why)}</p><p><strong>Treatment:</strong> ${esc(f.treatment)}</p><p><strong>Filing IDs / periods:</strong> ${esc(f.ids)}</p>${f.source.length ? `<details><summary>Source records</summary><pre class="source">${esc(JSON.stringify(f.source, null, 2))}</pre></details>` : ""}</article>`).join("") : '<p class="small">No automated anomalies detected.</p>';
  }
  function $ (id) { return document.getElementById(id); }
  function setStatus(message, type = "") {
    $("uploadStatus").className = `status-message${type ? ` ${type}` : ""}`;
    $("uploadStatus").textContent = message;
  }
  function showCompatibility(parsed, sourceName) {
    const mapping = inferMapping(parsed);
    const array = findLikelyArray(parsed);
    const recordPaths = array.value.length ? flattenPaths(array.value[0]) : [];
    const rootPaths = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? Object.keys(parsed) : [];
    const fields = [
      ["company", "Company name", ["", ...rootPaths]],
      ["records", "Filing records", ["", array.path, ...Object.keys(parsed || {}).filter((k) => Array.isArray(parsed[k]))]],
      ["id", "Filing ID", ["", ...recordPaths]],
      ["form", "Filing type", ["", ...recordPaths]],
      ["filed", "Filing date", ["", ...recordPaths]],
      ["financial_year", "Financial year", ["", ...recordPaths]],
      ["revenue", "Revenue", ["", ...recordPaths]],
      ["profit", "Profit", ["", ...recordPaths]],
      ["unit", "Financial unit", ["", ...recordPaths]]
    ];
    $("compatibilityPanel").hidden = false;
    $("compatibilityPanel").innerHTML = `<strong>Schema compatibility report</strong><p class="small">The file did not match the supported schema. Review the inferred fields before applying a mapping. Financial meanings are not guessed silently.</p><div class="mapping-grid">${fields.map(([key, label, options]) => `<label for="map-${key}">${esc(label)}</label><select id="map-${key}">${[...new Set(options)].map((o) => `<option value="${esc(o)}"${o === mapping[key] ? " selected" : ""}>${o ? esc(o) : "(not mapped)"}</option>`).join("")}</select>`).join("")}<span></span><button id="applyMapping">Apply mapping</button></div>`;
    $("applyMapping").addEventListener("click", () => {
      const map = {};
      fields.forEach(([key]) => map[key] = $(`map-${key}`).value);
      const mapped = applyMapping(parsed, map);
      const result = validateSupported(mapped);
      if (!result.compatible) {
        setStatus(`Mapping rejected: ${result.errors.join(" ")}`, "error");
        return;
      }
      activate(mapped, sourceName);
      $("compatibilityPanel").hidden = true;
    });
  }
  function activate(data, sourceName) {
    chartPage = 0;
    timelinePage = 0;
    render(data);
    const cleanCount = cleanData(data).filings.length;
    const excludedCount = data.filings.length - cleanCount;
    $("dataLabel").textContent = sourceName === "filings.json" ? "Test fixture" : "Uploaded data";
    setStatus(`Loaded ${cleanCount.toLocaleString("en-IN")} clean filing(s) from ${sourceName}.${excludedCount ? ` ${excludedCount.toLocaleString("en-IN")} anomalous or duplicate record(s) excluded from the dashboard and shown in audits.` : ""}`);
  }
  async function loadFile(file) {
    $("fileName").textContent = file.name;
    if (!file.size) return setStatus("File not loaded: the file is empty.", "error");
    let parsed;
    try { parsed = JSON.parse(await file.text()); }
    catch (error) { return setStatus(`File not loaded: invalid JSON (${error.message}).`, "error"); }
    const result = validateSupported(parsed);
    if (result.compatible) {
      $("compatibilityPanel").hidden = true;
      activate(parsed, file.name);
      if (result.warnings.length) setStatus(`Loaded ${parsed.filings.length} filing(s). Warnings: ${result.warnings.join(" ")}`, "warning");
    } else {
      setStatus("Schema compatibility report shown. Existing dashboard data remains active until you apply a valid mapping.", "warning");
      showCompatibility(parsed, file.name);
    }
  }
  async function loadFixture() {
    try {
      const response = await fetch("filings.json");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const result = validateSupported(data);
      if (!result.compatible) throw new Error(result.errors.join(" "));
      activate(data, "filings.json");
    } catch (error) {
      $("company").textContent = "No data loaded";
      $("summaryText").textContent = "The test fixture could not be loaded. Upload a filing JSON file.";
      setStatus(`Could not load filings.json: ${error.message}`, "error");
    }
  }
  if (typeof document !== "undefined") {
    $("jsonFile").addEventListener("change", (event) => loadFile(event.target.files[0]));
    loadFixture();
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { parseDate, parseFinancialYear, toLakhs, validateSupported, inferMapping, applyMapping, cleanData, buildFindings, coverageYears, filingYear, getAccounts, selectAccounts };
  }
})();
