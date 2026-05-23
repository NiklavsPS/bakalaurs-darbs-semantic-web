/* ── Error display ─────────────────────────────────────────────────────────── */
function showError(msg) {
  const el = document.getElementById("jsErrorBanner");
  if (!el) return;
  el.textContent = msg;
  el.style.display = "block";
}

window.addEventListener("error", (e) => {
  showError(`JS kļūda: ${e.message} (${e.filename?.split("/").pop()}:${e.lineno})`);
});

window.addEventListener("unhandledrejection", (e) => {
  const stack = e.reason?.stack || "";
  const line = stack.split("\n").find((l) => l.includes("app.js")) || "";
  showError(`Promise kļūda: ${e.reason?.message || String(e.reason)} — ${line.trim()}`.slice(0, 400));
});

/* ── State ─────────────────────────────────────────────────────────────────── */
const state = {
  config: null,
  rows: [],
  timings: [],
  benchmark: null,
  loadTest: null,
};

/* ── Constants ─────────────────────────────────────────────────────────────── */
const ETHNICITIES = [
  ["e_lat", "latvietis / latviete"],
  ["e_rus", "krievs / krieviete"],
  ["e_bru", "baltkrievs / baltkrieviete"],
  ["e_ukr", "ukrainis / ukrainiete"],
  ["e_pol", "polis / poliete"],
  ["e_lit", "lietuvietis / lietuviete"],
  ["e_est", "igaunis / igauniete"],
  ["e_rom", "čigāns (roms) / čigāniete (romiete)"],
  ["e_geo", "gruzīns / gruzīniete"],
  ["e_jew", "ebrejs / ebrejiete"],
  ["e_ttr", "tatārs / tatāriete"],
  ["total", "TOTAL"],
];

const METHOD_COLORS = {
  "SPARQL endpoint":        "var(--accent)",
  "Dereferenceable URI":    "var(--blue)",
  "Linked Data Fragments":  "var(--amber)",
};

/* ── Cached element references ─────────────────────────────────────────────── */
const els = {
  statusGrid:          document.querySelector("#statusGrid"),
  scenario:            document.querySelector("#scenario"),
  area:                document.querySelector("#area"),
  year:                document.querySelector("#year"),
  ethnicity:           document.querySelector("#ethnicity"),
  resourcePath:        document.querySelector("#resourcePath"),
  repetitions:         document.querySelector("#repetitions"),
  loadMaxConcurrency:  document.querySelector("#loadMaxConcurrency"),
  loadRequestsPerLevel:document.querySelector("#loadRequestsPerLevel"),
  runAll:              document.querySelector("#runAll"),
  runBenchmark:        document.querySelector("#runBenchmark"),
  runLoadTest:         document.querySelector("#runLoadTest"),
  exportBenchmark:     document.querySelector("#exportBenchmark"),
  runSparql:           document.querySelector("#runSparql"),
  runLinkedData:       document.querySelector("#runLinkedData"),
  runLdf:              document.querySelector("#runLdf"),
  sparqlBadge:         document.querySelector("#sparqlBadge"),
  linkedDataBadge:     document.querySelector("#linkedDataBadge"),
  ldfBadge:            document.querySelector("#ldfBadge"),
  sparqlMetrics:       document.querySelector("#sparqlMetrics"),
  linkedDataMetrics:   document.querySelector("#linkedDataMetrics"),
  ldfMetrics:          document.querySelector("#ldfMetrics"),
  sparqlQuery:         document.querySelector("#sparqlQuery"),
  linkedDataTriples:   document.querySelector("#linkedDataTriples"),
  resetServerStats:    document.querySelector("#resetServerStats"),
  summary:             document.querySelector("#summary"),
  chart:               document.querySelector("#chart"),
  resultsBody:         document.querySelector("#resultsBody"),
  selectedRegionText:  document.querySelector("#selectedRegionText"),
  regionStats:         document.querySelector("#regionStats"),
  ethnicityBreakdown:  document.querySelector("#ethnicityBreakdown"),
  breakdownSource:     document.querySelector("#breakdownSource"),
  mapRegions:          document.querySelectorAll(".map-region"),
  territoryList:       document.querySelector("#territoryList"),
  territoryCount:      document.querySelector("#territoryCount"),
  territorySearch:     document.querySelector("#territorySearch"),
  analysisTitle:       document.querySelector("#analysisTitle"),
  trendChart:          document.querySelector("#trendChart"),
};

/* ── Helpers ───────────────────────────────────────────────────────────────── */
function byId(id) { return document.getElementById(id); }

function filters() {
  return {
    area:      els.area.value.trim(),
    year:      els.year.value.trim(),
    ethnicity: els.ethnicity.value.trim(),
  };
}

function benchmarkRepetitions() {
  const v = Math.round(Number(els.repetitions.value || 5));
  return Number.isFinite(v) ? Math.max(1, Math.min(v, 10)) : 5;
}

function loadMaxConcurrency() {
  const v = Math.round(Number(els.loadMaxConcurrency.value || 16));
  return Number.isFinite(v) ? Math.max(1, Math.min(v, 64)) : 16;
}

function loadRequestsPerLevel() {
  const v = Math.round(Number(els.loadRequestsPerLevel.value || 2));
  return Number.isFinite(v) ? Math.max(1, Math.min(v, 8)) : 2;
}

function formatMs(value) {
  if (value === null || value === undefined) return "-";
  return `${Number(value).toFixed(1)} ms`;
}

function formatNumber(value) {
  return new Intl.NumberFormat("lv-LV").format(Number(value || 0));
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function uniqueBy(items, getKey) {
  const seen = new Set();
  return items.filter((item) => {
    const key = getKey(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function setBadge(el, status, label) {
  if (!el) return;
  el.className = `badge ${status}`;
  el.textContent = label;
}

function metricHtml(items) {
  return items.map(([label, value]) => `
    <div class="metric">
      <span>${label}</span>
      <strong>${value}</strong>
    </div>
  `).join("");
}

async function postJson(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const contentType = response.headers.get("content-type") || "";
  const rawBody = await response.text();
  const data = contentType.includes("application/json") && rawBody ? JSON.parse(rawBody) : null;

  if (!response.ok || data?.error) {
    throw new Error(data?.error || rawBody.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() || `Request failed ${response.status}`);
  }
  if (!data) throw new Error("Serveris neatgrieza JSON atbildi.");
  return data;
}

/* ── Row / timing state ─────────────────────────────────────────────────────── */
function rememberRows(method, rows) {
  const tagged = rows.map((row) => ({ method, ...row }));
  state.rows = state.rows.filter((r) => r.method !== method).concat(tagged);
  renderRows();
  renderEthnicityBreakdown();
}

function rememberTiming(method, durationMs, requestCount) {
  state.timings = state.timings.filter((t) => t.method !== method).concat([{ method, durationMs, requestCount }]);
  renderChart();
}

/* ── Individual method runners ─────────────────────────────────────────────── */
async function runSparql() {
  setBadge(els.sparqlBadge, "", "strādā");
  if (els.sparqlMetrics) els.sparqlMetrics.innerHTML = "";
  if (els.sparqlQuery) els.sparqlQuery.textContent = "";

  try {
    const data = await postJson("/api/sparql", { scenario: els.scenario.value, filters: filters() });
    setBadge(els.sparqlBadge, "ok", "gatavs");
    if (els.sparqlMetrics) {
      els.sparqlMetrics.innerHTML = metricHtml([
        ["Laiks",  `${data.durationMs.toFixed(1)} ms`],
        ["Rindas", data.rows.length],
        ["HTTP",   data.requestCount],
        ["Avots",  "Fuseki"],
      ]);
    }
    if (els.sparqlQuery) els.sparqlQuery.textContent = data.query.trim();
    rememberRows("SPARQL endpoint", data.rows);
    rememberTiming("SPARQL endpoint", data.durationMs, data.requestCount);
  } catch (error) {
    setBadge(els.sparqlBadge, "error", "kļūda");
    if (els.sparqlMetrics) els.sparqlMetrics.innerHTML = metricHtml([["Kļūda", error.message]]);
  } finally {
    fetchAndRenderServerStats();
  }
}

async function runLinkedData() {
  setBadge(els.linkedDataBadge, "", "strādā");
  if (els.linkedDataMetrics) els.linkedDataMetrics.innerHTML = "";
  if (els.linkedDataTriples) els.linkedDataTriples.textContent = "";

  try {
    const data = await postJson("/api/linked-data", {
      scenario: els.scenario.value,
      filters: filters(),
      resourcePath: els.resourcePath.value.trim(),
    });
    setBadge(els.linkedDataBadge, "ok", "gatavs");
    const resourceCount = data.resources?.length || 1;
    const tripleCount = data.triples?.length || 0;
    if (els.linkedDataMetrics) {
      els.linkedDataMetrics.innerHTML = metricHtml([
        ["Laiks",    `${data.durationMs.toFixed(1)} ms`],
        ["Trijnieki", tripleCount],
        ["HTTP",     data.requestCount || 1],
        ["Resursi",  resourceCount],
      ]);
    }
    if (els.linkedDataTriples) {
      els.linkedDataTriples.textContent = data.turtle?.trim()
        || `Dereferencēti ${resourceCount} resursi.`;
    }
    rememberRows("Dereferenceable URI", data.rows || []);
    rememberTiming("Dereferenceable URI", data.durationMs, data.requestCount || 1);
  } catch (error) {
    setBadge(els.linkedDataBadge, "error", "kļūda");
    if (els.linkedDataMetrics) els.linkedDataMetrics.innerHTML = metricHtml([["Kļūda", error.message]]);
  } finally {
    fetchAndRenderServerStats();
  }
}

async function runLdf() {
  setBadge(els.ldfBadge, "", "strādā");
  if (els.ldfMetrics) els.ldfMetrics.innerHTML = "";

  try {
    const data = await postJson("/api/ldf", { scenario: els.scenario.value, filters: filters() });
    setBadge(els.ldfBadge, "ok", "gatavs");
    if (els.ldfMetrics) {
      els.ldfMetrics.innerHTML = metricHtml([
        ["Laiks",  `${data.durationMs.toFixed(1)} ms`],
        ["Rindas", data.rows.length],
        ["HTTP",   data.requestCount],
      ]);
    }
    rememberRows("Linked Data Fragments", data.rows);
    rememberTiming("Linked Data Fragments", data.durationMs, data.requestCount);
  } catch (error) {
    setBadge(els.ldfBadge, "error", "kļūda");
    if (els.ldfMetrics) els.ldfMetrics.innerHTML = metricHtml([["Kļūda", error.message]]);
  } finally {
    fetchAndRenderServerStats();
  }
}

async function runAll() {
  state.rows = [];
  state.timings = [];
  renderRows();
  renderChart();
  renderEthnicityBreakdown();
  await runSparql();
  runLinkedData();
  runLdf();
}

/* ── Benchmark ─────────────────────────────────────────────────────────────── */
async function runBenchmark() {
  const btn = byId("runBenchmark");
  if (btn) btn.disabled = true;

  const meta  = byId("benchmarkMeta");
  const table = byId("benchmarkTable");
  const interp = byId("benchmarkInterpretation");

  if (meta)  meta.textContent = "strādā...";
  if (table) table.innerHTML  = '<p class="placeholder-text">Tiek veikti atkārtoti mērījumi. LDF scenārijiem tas var aizņemt ilgāku laiku...</p>';
  if (interp) interp.innerHTML = "";

  byId("benchmarkShell")?.scrollIntoView({ behavior: "smooth", block: "start" });

  try {
    const data = await postJson("/api/benchmark", {
      scenario: els.scenario.value,
      filters: filters(),
      repetitions: benchmarkRepetitions(),
    });
    state.benchmark = data;
    state.loadTest = null;
    renderBenchmark();
  } catch (error) {
    if (meta)  meta.textContent = "kļūda";
    if (table) table.innerHTML  = `<p class="placeholder-text" style="color:var(--rose)">${escapeHtml(error.message)}</p>`;
  } finally {
    const b = byId("runBenchmark");
    if (b) b.disabled = false;
    fetchAndRenderServerStats();
  }
}

function renderBenchmark() {
  const benchmark = state.benchmark;
  const meta   = byId("benchmarkMeta");
  const table  = byId("benchmarkTable");
  const interp = byId("benchmarkInterpretation");

  if (!benchmark) {
    if (meta)  meta.textContent = "Nav palaists";
    if (table) table.innerHTML  = '<p class="placeholder-text">Palaid "Atkārtots eksperiments", lai iegūtu vidējos laikus, min/max robežas un HTTP pieprasījumu skaitu.</p>';
    if (interp) interp.innerHTML = "";
    return;
  }

  const summaries = benchmark.summaries || [];
  const validSummaries = summaries.filter((s) => s.avgDurationMs !== null);
  const sorted = [...validSummaries].sort((a, b) => a.avgDurationMs - b.avgDurationMs);
  const fastest = sorted[0];
  const fewestReq = [...validSummaries].sort((a, b) => (a.avgRequestCount || 0) - (b.avgRequestCount || 0))[0];

  if (meta) meta.textContent = `${benchmark.repetitions} atkārtojumi · ${benchmark.scenarioLabel}`;

  if (table) {
    const maxTime = Math.max(...validSummaries.map((s) => s.avgDurationMs), 1);

    const barsHtml = summaries.map((item) => {
      if (item.avgDurationMs === null) return "";
      const width = Math.max((item.avgDurationMs / maxTime) * 100, 2);
      const color = METHOD_COLORS[item.method] || "var(--accent)";
      const isWinner = item === fastest;
      return `
        <div class="bench-bar-row">
          <span>${escapeHtml(item.method)}</span>
          <div class="bench-bar-track">
            <div class="bench-bar-fill" style="width:${width}%;background:${color}"></div>
          </div>
          <span class="bench-time">
            ${formatMs(item.avgDurationMs)}
            ${isWinner ? '<span class="winner-tag">Ātrākais</span>' : ""}
          </span>
        </div>
      `;
    }).join("");

    const rowsHtml = summaries.map((item) => {
      const isFastest = item === fastest;
      const isFewest  = item === fewestReq && fewestReq !== fastest;
      return `
        <tr class="${isFastest ? "bench-winner" : ""}">
          <td>
            ${escapeHtml(item.method)}
            ${isFastest ? '<span class="winner-tag">ātrākais</span>' : ""}
            ${isFewest  ? '<span class="winner-tag amber">mazāk HTTP</span>' : ""}
          </td>
          <td>${item.successfulRuns}/${item.runs}</td>
          <td>${formatMs(item.avgDurationMs)}</td>
          <td>${formatMs(item.minDurationMs)}</td>
          <td>${formatMs(item.maxDurationMs)}</td>
          <td>${formatMs(item.stdDevDurationMs)}</td>
          <td>${item.avgRequestCount === null ? "-" : Number(item.avgRequestCount).toFixed(1)}</td>
          <td>${item.avgRowCount === null ? "-" : Number(item.avgRowCount).toFixed(1)}</td>
        </tr>
      `;
    }).join("");

    table.innerHTML = `
      <div class="bench-bars">${barsHtml}</div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Metode</th>
              <th>Veiksmīgi</th>
              <th>Vid. laiks</th>
              <th>Min</th>
              <th>Max</th>
              <th>Std. nov.</th>
              <th>Vid. HTTP</th>
              <th>Vid. rindas</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  }

  if (interp) {
    const fastestName = fastest ? escapeHtml(fastest.method) : "-";
    const fastestTime = formatMs(fastest?.avgDurationMs);
    const reqNote = fewestReq && fastest && fewestReq.method !== fastest.method
      ? ` Mazāko HTTP pieprasījumu skaitu izmanto <strong>${escapeHtml(fewestReq.method)}</strong> (vid. ${Number(fewestReq.avgRequestCount).toFixed(1)} piepr.), kas atbilst tās servera puses vaicājumu modelim.`
      : "";
    interp.innerHTML = `
      <p><strong>Ātrākā metode:</strong> <strong>${fastestName}</strong> — vid. ${fastestTime} šajā scenārijā.${reqNote}</p>
      <p>Atšķirības skaidrojamas ar servera/klienta slodzes sadalījumu: SPARQL izpilda pilnu vaicājumu serverī (1 HTTP), dereferencējami URI izgūst katru resursu atsevišķi (N+1 HTTP), bet LDF klienta pusē savieno triple-pattern fragmentus (daudz HTTP, zema servera slodze).</p>
    `;
  }
}

/* ── Load test ─────────────────────────────────────────────────────────────── */
async function runLoadTest() {
  const btn = byId("runLoadTest");
  if (btn) btn.disabled = true;

  const meta   = byId("benchmarkMeta");
  const table  = byId("benchmarkTable");
  const interp = byId("benchmarkInterpretation");

  if (meta)  meta.textContent = "traffic tests darbojas...";
  if (table) table.innerHTML  = '<p class="placeholder-text">Tiek veikti slodzes testi. Tas var aizņemt 10–60 sekundes atkarībā no scenārija un LDF pieprasījumu skaita.</p>';
  if (interp) interp.innerHTML = "";

  byId("benchmarkShell")?.scrollIntoView({ behavior: "smooth", block: "start" });

  try {
    const data = await postJson("/api/load-test", {
      scenario: els.scenario.value,
      filters: filters(),
      maxConcurrency: loadMaxConcurrency(),
      requestsPerLevel: loadRequestsPerLevel(),
    });
    state.loadTest = data;
    state.benchmark = null;
    renderLoadTest();
  } catch (error) {
    if (meta)  meta.textContent = "kļūda";
    if (table) table.innerHTML  = `<p class="placeholder-text" style="color:var(--rose)">${escapeHtml(error.message)}</p>`;
  } finally {
    const b = byId("runLoadTest");
    if (b) b.disabled = false;
    fetchAndRenderServerStats();
  }
}

function renderLoadTest() {
  const loadTest = state.loadTest;
  const meta   = byId("benchmarkMeta");
  const table  = byId("benchmarkTable");
  const interp = byId("benchmarkInterpretation");

  if (!loadTest) {
    if (meta)  meta.textContent = "Nav palaists";
    if (table) table.innerHTML  = '<p class="placeholder-text">Palaid "Traffic tests", lai redzētu caurlaidību dažādos paralēlisma līmeņos.</p>';
    if (interp) interp.innerHTML = "";
    return;
  }

  if (meta) meta.textContent = `Traffic tests · max ${loadTest.maxConcurrency} paralēli`;

  if (table) {
    const rows = loadTest.results || [];
    const rowsHtml = rows.map((item) => `
      <tr>
        <td>${escapeHtml(item.method)}</td>
        <td>${item.concurrency}</td>
        <td>${item.successfulRuns}/${item.totalRequests}</td>
        <td>${formatMs(item.avgLatencyMs)}</td>
        <td>${formatMs(item.maxLatencyMs)}</td>
        <td>${Number(item.throughputPerSecond || 0).toFixed(2)}/s</td>
        <td>${item.avgRequestCount === null ? "-" : Number(item.avgRequestCount).toFixed(1)}</td>
        <td>${item.avgRowCount === null ? "-" : Number(item.avgRowCount).toFixed(1)}</td>
      </tr>
    `).join("");

    table.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Metode</th>
              <th>Paralēli</th>
              <th>Veiksmīgi</th>
              <th>Vid. latentums</th>
              <th>Max latentums</th>
              <th>Caurlaidība</th>
              <th>Vid. HTTP</th>
              <th>Rindas</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  }

  if (interp) {
    const crossover = firstLdfCrossover(loadTest.results || []);
    interp.innerHTML = `
      <p>${crossover
        ? `<strong>Šķērsošanas punkts:</strong> LDF pārspēj SPARQL pie ${crossover.concurrency} paralēliem pieprasījumiem šajā testā (LDF: ${formatMs(crossover.ldf?.avgLatencyMs)}, SPARQL: ${formatMs(crossover.sparql?.avgLatencyMs)}).`
        : "LDF neuzveic SPARQL nevienā no testētajiem paralēlisma līmeņiem."}
      </p>
      <p>Augstāks paralēlisms atklāj katras publicēšanas metodes uzvedību zem slodzes. SPARQL galapunkts apstrādā pilnus vaicājumus serverī, tāpēc augsta paralēlā slodze to ietekmē vairāk. LDF servera puses darbs ir vienkāršāks, bet katrs vaicājums veido daudzus pieprasījumus.</p>
    `;
  }
}

function firstLdfCrossover(rows) {
  const byConcurrency = new Map();
  rows.forEach((row) => {
    if (!byConcurrency.has(row.concurrency)) byConcurrency.set(row.concurrency, {});
    byConcurrency.get(row.concurrency)[row.method] = row;
  });
  for (const [concurrency, group] of [...byConcurrency.entries()].sort((a, b) => a[0] - b[0])) {
    const sparql = group["SPARQL endpoint"];
    const ldf    = group["Linked Data Fragments"];
    if (sparql?.avgLatencyMs !== null && ldf?.avgLatencyMs !== null && ldf.avgLatencyMs < sparql.avgLatencyMs) {
      return { concurrency, sparql, ldf };
    }
  }
  return null;
}

/* ── CSV export ────────────────────────────────────────────────────────────── */
function exportBenchmarkCsv() {
  if (!state.benchmark) return;
  const rows = [
    ["scenario", "filters", "method", "runs", "successfulRuns", "failedRuns",
     "avgDurationMs", "minDurationMs", "maxDurationMs", "stdDevDurationMs",
     "avgRequestCount", "avgRowCount"],
    ...state.benchmark.summaries.map((item) => [
      state.benchmark.scenarioLabel,
      JSON.stringify(state.benchmark.filters),
      item.method, item.runs, item.successfulRuns, item.failedRuns,
      item.avgDurationMs ?? "", item.minDurationMs ?? "", item.maxDurationMs ?? "",
      item.stdDevDurationMs ?? "", item.avgRequestCount ?? "", item.avgRowCount ?? "",
    ]),
  ];
  const csv = rows.map((row) => row.map((c) => `"${String(c).replaceAll('"', '""')}"`).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url  = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `rdf-benchmark-${Date.now()}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

/* ── Server stats ──────────────────────────────────────────────────────────── */
async function fetchAndRenderServerStats() {
  const table = byId("serverStatsTable");
  if (!table) return;
  try {
    const data = await fetch("/api/server-stats").then((r) => r.json());
    renderServerStats(data, table);
  } catch (error) {
    table.innerHTML = `<p class="placeholder-text" style="color:var(--rose)">${escapeHtml(error.message)}</p>`;
  }
}

function renderServerStats(data, el) {
  if (!el || !data) return;

  const methodDefs = [
    { key: "sparql",      label: "SPARQL galapunkts",      color: "var(--accent)" },
    { key: "linkedData",  label: "Dereferencējams URI",     color: "var(--blue)" },
    { key: "ldf",         label: "Linked Data Fragments",   color: "var(--amber)" },
  ];

  const uptime = Math.floor((data.uptimeMs || 0) / 1000);
  const uptimeLabel = uptime < 60 ? `${uptime}s` : `${Math.floor(uptime / 60)}m ${uptime % 60}s`;

  el.innerHTML = `
    <p class="placeholder-text" style="margin-bottom:10px">
      Statistika kopš ${new Date(data.startedAt).toLocaleTimeString()} &middot; Darbības laiks: ${uptimeLabel}
    </p>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Metode</th>
            <th>Kopā</th>
            <th>Veiksmīgi</th>
            <th>Kļūdas</th>
            <th>Vid. laiks/vaicājums</th>
            <th>Vid. laiks/HTTP ↓</th>
            <th>Min</th>
            <th>Max</th>
            <th>HTTP kopā</th>
            <th>Vid. HTTP/vaicājums</th>
            <th>Rindas kopā</th>
            <th>Pēdējais</th>
          </tr>
        </thead>
        <tbody>
          ${methodDefs.map(({ key, label, color }) => {
            const s = data.methods[key] || {};
            const avgHttpPerQuery = s.successfulQueries > 0 && s.totalHttpRequests > 0
              ? s.totalHttpRequests / s.successfulQueries : null;
            const avgMsPerHttp = avgHttpPerQuery && s.avgDurationMs
              ? s.avgDurationMs / avgHttpPerQuery : null;
            return `
              <tr>
                <td><strong style="color:${color}">${escapeHtml(label)}</strong></td>
                <td>${s.totalQueries || 0}</td>
                <td>${s.successfulQueries || 0}</td>
                <td>${s.failedQueries || 0}</td>
                <td>${formatMs(s.avgDurationMs)}</td>
                <td><strong>${formatMs(avgMsPerHttp)}</strong></td>
                <td>${formatMs(s.minDurationMs)}</td>
                <td>${formatMs(s.maxDurationMs)}</td>
                <td>${s.totalHttpRequests || 0}</td>
                <td>${avgHttpPerQuery === null ? "-" : avgHttpPerQuery.toFixed(1)}</td>
                <td>${s.totalRows || 0}</td>
                <td>${s.lastQueryAt ? new Date(s.lastQueryAt).toLocaleTimeString() : "-"}</td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    </div>
  `;
}

/* ── Chart (response-time bars) ────────────────────────────────────────────── */
function renderChart() {
  const el = els.chart;
  if (!el) return;
  if (state.timings.length === 0) { el.innerHTML = ""; return; }

  const max = Math.max(...state.timings.map((t) => t.durationMs), 1);
  el.innerHTML = state.timings.map((item) => {
    const width = Math.max((item.durationMs / max) * 100, 2);
    return `
      <div class="bar-row">
        <span>${escapeHtml(item.method)}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${width}%"></div></div>
        <span>${item.durationMs.toFixed(1)} ms</span>
      </div>
    `;
  }).join("");
}

/* ── Results table ─────────────────────────────────────────────────────────── */
function renderRows() {
  const el = els.resultsBody;
  if (!el) return;
  if (state.rows.length === 0) {
    el.innerHTML = '<tr><td colspan="7" class="empty">Palaid eksperimentu, lai redzētu datus.</td></tr>';
    if (els.summary) els.summary.textContent = "Nav palaistu eksperimentu.";
    return;
  }
  if (els.summary) els.summary.textContent = `${state.rows.length} datu rindas no palaistajām metodēm.`;
  const unique = uniqueBy(state.rows, (r) => `${r.method}:${r.observation}`);
  el.innerHTML = unique.slice(0, 240).map((row) => `
    <tr>
      <td>${escapeHtml(row.method)}</td>
      <td>${escapeHtml(row.areaLabel || row.areaCode || "")}</td>
      <td>${escapeHtml(row.ethnicityLabel || row.ethnicityCode || "")}</td>
      <td>${escapeHtml(row.year || "")}</td>
      <td>${row.count ?? ""}</td>
      <td>${row.percentage ?? ""}</td>
      <td><code>${escapeHtml(row.observation || "")}</code></td>
    </tr>
  `).join("");
}

/* ── Status header ─────────────────────────────────────────────────────────── */
function renderStatus() {
  const el = els.statusGrid;
  if (!el || !state.config) return;
  el.innerHTML = [
    ["SPARQL", state.config.sparqlEndpoint],
    ["URI",    state.config.linkedDataBase],
    ["LDF",    state.config.ldfEndpoint],
  ].map(([label, url]) => `
    <div class="status-card">
      <strong>${label}</strong>
      <span>${url}</span>
    </div>
  `).join("");
}

/* ── Ethnicity breakdown / trend / comparison ──────────────────────────────── */
function renderEthnicityBreakdown() {
  const preferredMethod = state.rows.some((r) => r.method === "SPARQL endpoint")
    ? "SPARQL endpoint" : "Linked Data Fragments";
  const methodRows = state.rows.filter((r) => r.method === preferredMethod);
  const visibleRows = visibleAnalysisRows(methodRows);

  if (visibleRows.length === 0) {
    if (els.breakdownSource) els.breakdownSource.textContent = "Nav datu";
    if (els.ethnicityBreakdown) els.ethnicityBreakdown.innerHTML = "";
    if (els.trendChart) els.trendChart.innerHTML = "";
    renderRegionStats(null, null, "-");
    return;
  }

  const unique = uniqueBy(visibleRows, (r) => r.observation);
  if (els.scenario.value === "trend") { renderTrend(unique, preferredMethod); return; }
  if (els.scenario.value === "regionComparison") { renderRegionComparison(unique, preferredMethod); return; }

  if (els.analysisTitle) els.analysisTitle.textContent = "Tautību sadalījums atlasītajā teritorijā";
  if (els.trendChart) els.trendChart.innerHTML = "";

  const totalRow = unique.find((r) => r.ethnicityCode === "total");
  const total = totalRow?.count ?? unique.reduce((s, r) => s + Number(r.count || 0), 0);
  const ranked = unique.filter((r) => r.ethnicityCode !== "total" && Number(r.count) > 0)
    .sort((a, b) => Number(b.count || 0) - Number(a.count || 0));
  const max = Math.max(...ranked.map((r) => Number(r.count || 0)), 1);

  if (els.breakdownSource) els.breakdownSource.textContent = preferredMethod;
  if (els.ethnicityBreakdown) {
    els.ethnicityBreakdown.innerHTML = ranked.slice(0, 12).map((row) => {
      const width = Math.max((Number(row.count || 0) / max) * 100, 2);
      return `
        <div class="ethnicity-row">
          <span>${escapeHtml(row.ethnicityLabel || row.ethnicityCode)}</span>
          <div class="ethnicity-track"><div class="ethnicity-fill" style="width:${width}%"></div></div>
          <strong>${formatNumber(row.count)}</strong>
        </div>
      `;
    }).join("");
  }
  renderRegionStats(total, ranked[0], preferredMethod);
}

function visibleAnalysisRows(rows) {
  if (els.scenario.value === "trend") {
    return rows.filter((r) => r.areaCode === els.area.value.trim() && r.ethnicityCode === els.ethnicity.value.trim());
  }
  if (els.scenario.value === "regionComparison") {
    return rows.filter((r) => r.year === els.year.value.trim() && r.ethnicityCode === els.ethnicity.value.trim());
  }
  return rows.filter((r) => r.areaCode === els.area.value.trim() && r.year === els.year.value.trim());
}

function renderRegionComparison(rows, preferredMethod) {
  const ordered = rows.filter((r) => Number.isFinite(Number(r.count)))
    .sort((a, b) => Number(b.count || 0) - Number(a.count || 0));
  const max = Math.max(...ordered.map((r) => Number(r.count || 0)), 1);
  const label = ETHNICITIES.find(([code]) => code === els.ethnicity.value)?.[1] || els.ethnicity.value;

  if (els.analysisTitle) els.analysisTitle.textContent = `${label}: salīdzinājums statistiskajos reģionos ${els.year.value}. gadā`;
  if (els.breakdownSource) els.breakdownSource.textContent = preferredMethod;
  if (els.trendChart) els.trendChart.innerHTML = "";
  if (els.ethnicityBreakdown) {
    els.ethnicityBreakdown.innerHTML = ordered.map((row) => {
      const width = Math.max((Number(row.count || 0) / max) * 100, 2);
      return `
        <div class="ethnicity-row">
          <span>${escapeHtml(row.areaLabel || row.areaCode)}</span>
          <div class="ethnicity-track"><div class="ethnicity-fill" style="width:${width}%"></div></div>
          <strong>${formatNumber(row.count)}</strong>
        </div>
      `;
    }).join("");
  }
  renderRegionStats(null, ordered[0], preferredMethod);
}

function renderTrend(rows, preferredMethod) {
  const ordered = rows.filter((r) => Number.isFinite(Number(r.count)))
    .sort((a, b) => Number(a.year) - Number(b.year));
  const max = Math.max(...ordered.map((r) => Number(r.count || 0)), 1);
  const label = ETHNICITIES.find(([code]) => code === els.ethnicity.value)?.[1] || els.ethnicity.value;

  if (els.analysisTitle) els.analysisTitle.textContent = `${label}: izmaiņas pa gadiem`;
  if (els.breakdownSource) els.breakdownSource.textContent = preferredMethod;
  if (els.ethnicityBreakdown) els.ethnicityBreakdown.innerHTML = "";
  if (els.trendChart) {
    els.trendChart.innerHTML = ordered.map((row) => {
      const height = Math.max((Number(row.count || 0) / max) * 100, 2);
      return `
        <div class="trend-column">
          <div class="trend-bar-wrap">
            <div class="trend-bar" style="height:${height}%"></div>
          </div>
          <strong>${formatNumber(row.count)}</strong>
          <span>${escapeHtml(row.year)}</span>
        </div>
      `;
    }).join("");
  }
  renderRegionStats(null, ordered.at(-1), preferredMethod);
}

function renderRegionStats(total, top, source) {
  const el = els.regionStats;
  if (!el) return;
  el.innerHTML = `
    <div><span>Kopā</span><strong>${total === null ? "-" : formatNumber(total)}</strong></div>
    <div><span>Lielākā grupa</span><strong>${top ? escapeHtml(top.ethnicityLabel || top.ethnicityCode) : "-"}</strong></div>
    <div><span>Avots</span><strong>${escapeHtml(source)}</strong></div>
  `;
}

/* ── Map / territory selection ─────────────────────────────────────────────── */
function selectMapRegion(button) {
  const area  = button.dataset.area;
  const label = button.dataset.label;
  els.mapRegions.forEach((r) => r.classList.toggle("active", r === button));
  els.scenario.value    = "distribution";
  els.area.value        = area;
  els.resourcePath.value = `concept/area/${area}`;
  if (els.selectedRegionText) {
    els.selectedRegionText.textContent = `${label} (${area.toUpperCase()}) · ${els.year.value}. gads`;
  }
  runAll();
}

function selectTerritory(button) {
  const area  = button.dataset.area;
  const label = button.dataset.label;
  els.territoryList?.querySelectorAll(".territory-item").forEach((i) => {
    i.classList.toggle("active", i === button);
  });
  els.scenario.value    = "distribution";
  els.area.value        = area;
  els.resourcePath.value = `concept/area/${area}`;
  if (els.selectedRegionText) {
    els.selectedRegionText.textContent = `${label} (${area.toUpperCase()}) · ${els.year.value}. gads`;
  }
  runAll();
}

async function loadTerritories(search = "") {
  if (els.territoryCount) els.territoryCount.textContent = "...";
  if (els.territoryList)  els.territoryList.innerHTML = '<p class="placeholder-text">Ielādē...</p>';

  try {
    const data  = await fetch(`/api/areas?q=${encodeURIComponent(search)}`).then((r) => r.json());
    const areas = data.areas || [];
    if (els.territoryCount) els.territoryCount.textContent = areas.length;
    if (els.territoryList) {
      if (areas.length === 0) {
        els.territoryList.innerHTML = '<p class="placeholder-text">Teritorijas netika atrastas.</p>';
        return;
      }
      els.territoryList.innerHTML = areas.map((area) => `
        <button class="territory-item" data-area="${escapeHtml(area.code)}" data-label="${escapeHtml(area.label)}">
          <span>${escapeHtml(area.label)}</span>
          <small>${escapeHtml(area.code.toUpperCase())}</small>
        </button>
      `).join("");
      els.territoryList.querySelectorAll(".territory-item").forEach((item) => {
        item.addEventListener("click", () => selectTerritory(item));
      });
    }
  } catch (error) {
    if (els.territoryCount) els.territoryCount.textContent = "!";
    if (els.territoryList)  els.territoryList.innerHTML = `<p class="placeholder-text" style="color:var(--rose)">${escapeHtml(error.message)}</p>`;
  }
}

/* ── Debounce ──────────────────────────────────────────────────────────────── */
function debounce(fn, wait) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

/* ── Init ──────────────────────────────────────────────────────────────────── */
async function init() {
  state.config = await fetch("/api/config").then((r) => r.json());

  if (els.ethnicity) {
    els.ethnicity.innerHTML = ETHNICITIES.map(([code, label]) =>
      `<option value="${code}" ${code === "e_geo" ? "selected" : ""}>${label}</option>`
    ).join("");
  }

  renderStatus();
  renderRows();
  renderEthnicityBreakdown();
  renderBenchmark();

  els.runAll?.addEventListener("click", runAll);
  els.runBenchmark?.addEventListener("click", runBenchmark);
  els.runLoadTest?.addEventListener("click", runLoadTest);
  els.exportBenchmark?.addEventListener("click", exportBenchmarkCsv);
  els.runSparql?.addEventListener("click", runSparql);
  els.runLinkedData?.addEventListener("click", runLinkedData);
  els.runLdf?.addEventListener("click", runLdf);

  els.mapRegions.forEach((btn) => btn.addEventListener("click", () => selectMapRegion(btn)));

  els.territorySearch?.addEventListener("input", debounce(() => {
    loadTerritories(els.territorySearch.value.trim());
  }, 300));

  els.scenario?.addEventListener("change", runAll);

  els.resetServerStats?.addEventListener("click", async () => {
    await fetch("/api/server-stats", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reset" }),
    });
    fetchAndRenderServerStats();
  });
}

init().catch((err) => showError(`Init kļūda: ${err.message}`));
fetchAndRenderServerStats();
