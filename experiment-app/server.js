import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const PORT = Number(process.env.PORT || 8080);
const __dirname = fileURLToPath(new URL(".", import.meta.url));
const PUBLIC_DIR = join(__dirname, "public");

const PUBLIC_CONFIG = {
  sparqlEndpoint: process.env.PUBLIC_SPARQL_ENDPOINT || process.env.SPARQL_ENDPOINT || "http://localhost:3030/tautiba/sparql",
  linkedDataBase: process.env.PUBLIC_LINKED_DATA_BASE || process.env.LINKED_DATA_BASE || "http://localhost:4000/tautiba-rdf-datacube",
  ldfEndpoint: process.env.PUBLIC_LDF_ENDPOINT || process.env.LDF_ENDPOINT || "http://localhost:5000/tautiba",
};

const SERVICE_CONFIG = {
  sparqlEndpoint: process.env.SPARQL_QUERY_ENDPOINT || PUBLIC_CONFIG.sparqlEndpoint,
  linkedDataBase: process.env.LINKED_DATA_QUERY_BASE || PUBLIC_CONFIG.linkedDataBase,
  ldfEndpoint: process.env.LDF_QUERY_ENDPOINT || PUBLIC_CONFIG.ldfEndpoint,
};

const RDF_BASE = process.env.RDF_BASE || PUBLIC_CONFIG.linkedDataBase;
const QB_OBSERVATION = "http://purl.org/linked-data/cube#Observation";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const SKOS_PREF_LABEL = "http://www.w3.org/2004/02/skos/core#prefLabel";
const DIM = `${RDF_BASE}/dim/`;
const MEASURE = `${RDF_BASE}/measure/`;
const LDF_JOIN_PAGE_SIZE = 5000;
const LDF_SUBJECT_PAGE_SIZE = 100;

const SCENARIOS = {
  distribution: "Tautību sadalījums teritorijā un gadā",
  trend: "Vienas tautības izmaiņas pa gadiem",
  regionComparison: "Vienas tautības salīdzinājums statistiskajos reģionos",
};

const STATISTICAL_REGIONS = [
  { code: "lv00a", label: "Rīga" },
  { code: "lv00b", label: "Kurzeme" },
  { code: "lv00c", label: "Vidzeme" },
  { code: "lv009", label: "Zemgale" },
  { code: "lv005", label: "Latgale" },
];

function createMethodStats() {
  return {
    totalQueries: 0,
    successfulQueries: 0,
    failedQueries: 0,
    totalDurationMs: 0,
    minDurationMs: null,
    maxDurationMs: null,
    totalHttpRequests: 0,
    totalRows: 0,
    lastQueryAt: null,
  };
}

const serverTracker = {
  startedAt: new Date().toISOString(),
  methods: {
    sparql: createMethodStats(),
    ldf: createMethodStats(),
    linkedData: createMethodStats(),
  },
};

function recordMethodStats(method, { ok, durationMs, requestCount, rowCount }) {
  const stats = serverTracker.methods[method];
  if (!stats) {
    return;
  }
  stats.totalQueries += 1;
  stats.lastQueryAt = new Date().toISOString();
  if (ok) {
    stats.successfulQueries += 1;
    stats.totalDurationMs += durationMs || 0;
    stats.totalHttpRequests += requestCount || 0;
    stats.totalRows += rowCount || 0;
    if (stats.minDurationMs === null || durationMs < stats.minDurationMs) {
      stats.minDurationMs = durationMs;
    }
    if (stats.maxDurationMs === null || durationMs > stats.maxDurationMs) {
      stats.maxDurationMs = durationMs;
    }
  } else {
    stats.failedQueries += 1;
  }
}

function resetServerTracker() {
  serverTracker.startedAt = new Date().toISOString();
  for (const key of Object.keys(serverTracker.methods)) {
    serverTracker.methods[key] = createMethodStats();
  }
}

function getServerStats() {
  const methods = {};
  for (const [key, stats] of Object.entries(serverTracker.methods)) {
    methods[key] = {
      ...stats,
      avgDurationMs: stats.successfulQueries > 0
        ? stats.totalDurationMs / stats.successfulQueries
        : null,
    };
  }
  return {
    startedAt: serverTracker.startedAt,
    uptimeMs: Date.now() - new Date(serverTracker.startedAt).getTime(),
    methods,
  };
}

const CONTENT_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        req.destroy();
        reject(new Error("Request body is too large."));
      }
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

function iri(value) {
  return `<${value}>`;
}

function yearUri(year) {
  return `http://reference.data.gov.uk/id/gregorian-year/${year}`;
}

function areaUri(code) {
  return `${RDF_BASE}/concept/area/${code}`;
}

function ethnicityUri(code) {
  return `${RDF_BASE}/concept/ethnicity/${code}`;
}

function yearFromUri(uri) {
  return String(uri).split("/").pop();
}

function codeFromUri(uri) {
  return String(uri).split("/").pop();
}

function literalValue(binding) {
  if (!binding) {
    return "";
  }

  return binding.value;
}

function numericValue(binding) {
  const value = Number(literalValue(binding));
  return Number.isFinite(value) ? value : null;
}


function buildWhere(filters, scenario) {
  const area = areaUri(filters.area);
  const ethnicity = ethnicityUri(filters.ethnicity);
  const period = yearUri(filters.year);

  const scenarioPatterns = {
    distribution: `
      ?obs ${iri(`${DIM}refArea`)} ${iri(area)} .
      ?obs ${iri(`${DIM}refPeriod`)} ${iri(period)} .
      ?obs ${iri(`${DIM}ethnicity`)} ?ethnicity .
      BIND(${iri(area)} AS ?area)
      BIND(${iri(period)} AS ?period)
    `,
    trend: `
      ?obs ${iri(`${DIM}refArea`)} ${iri(area)} .
      ?obs ${iri(`${DIM}ethnicity`)} ${iri(ethnicity)} .
      ?obs ${iri(`${DIM}refPeriod`)} ?period .
      BIND(${iri(area)} AS ?area)
      BIND(${iri(ethnicity)} AS ?ethnicity)
    `,
    regionComparison: `
      VALUES ?area { ${STATISTICAL_REGIONS.map((region) => iri(areaUri(region.code))).join(" ")} }
      ?obs ${iri(`${DIM}refArea`)} ?area .
      ?obs ${iri(`${DIM}ethnicity`)} ${iri(ethnicity)} .
      ?obs ${iri(`${DIM}refPeriod`)} ${iri(period)} .
      BIND(${iri(ethnicity)} AS ?ethnicity)
      BIND(${iri(period)} AS ?period)
    `,
    comparison: `
      ?obs ${iri(`${DIM}ethnicity`)} ${iri(ethnicity)} .
      ?obs ${iri(`${DIM}refPeriod`)} ${iri(period)} .
      ?obs ${iri(`${DIM}refArea`)} ?area .
      BIND(${iri(ethnicity)} AS ?ethnicity)
      BIND(${iri(period)} AS ?period)
    `,
  }[scenario] || `
      ?obs ${iri(`${DIM}refArea`)} ${iri(area)} .
      ?obs ${iri(`${DIM}refPeriod`)} ${iri(period)} .
      ?obs ${iri(`${DIM}ethnicity`)} ?ethnicity .
      BIND(${iri(area)} AS ?area)
      BIND(${iri(period)} AS ?period)
    `;

  return `
    ${scenarioPatterns}
    OPTIONAL { ?obs ${iri(`${MEASURE}numb_x`)} ?countX . }
    OPTIONAL { ?obs ${iri(`${MEASURE}numb`)} ?countPlain . }
    OPTIONAL { ?obs ${iri(`${MEASURE}pc_x`)} ?percentageX . }
    OPTIONAL { ?obs ${iri(`${MEASURE}pc`)} ?percentagePlain . }
    BIND(COALESCE(?countX, ?countPlain) AS ?count)
    BIND(COALESCE(?percentageX, ?percentagePlain) AS ?percentage)
    OPTIONAL {
      ?area ${iri(SKOS_PREF_LABEL)} ?areaLabel .
      FILTER(LANG(?areaLabel) = "lv" || LANG(?areaLabel) = "")
    }
    OPTIONAL {
      ?ethnicity ${iri(SKOS_PREF_LABEL)} ?ethnicityLabel .
      FILTER(LANG(?ethnicityLabel) = "lv" || LANG(?ethnicityLabel) = "")
    }
    FILTER(BOUND(?count))
    FILTER(BOUND(?percentage))
  `;
}

function buildSparqlQuery(filters, scenario) {
  return `
    SELECT ?obs ?area ?areaLabel ?ethnicity ?ethnicityLabel ?period ?count ?percentage
    WHERE {
      ${buildWhere(filters, scenario)}
    }
    ORDER BY ?period ?areaLabel ?ethnicityLabel
    LIMIT 80
  `;
}

function buildAreaQuery(search) {
  const safeSearch = String(search || "").replaceAll("\\", "\\\\").replaceAll('"', '\\"').toLowerCase();
  return `
    SELECT DISTINCT ?area ?areaLabel
    WHERE {
      ?obs ${iri(`${DIM}refArea`)} ?area .
      OPTIONAL {
        ?area ${iri(SKOS_PREF_LABEL)} ?areaLabel .
        FILTER(LANG(?areaLabel) = "lv" || LANG(?areaLabel) = "")
      }
      BIND(LCASE(STR(COALESCE(?areaLabel, STRAFTER(STR(?area), "/area/")))) AS ?searchText)
      FILTER("${safeSearch}" = "" || CONTAINS(?searchText, "${safeSearch}") || CONTAINS(LCASE(STRAFTER(STR(?area), "/area/")), "${safeSearch}"))
    }
    ORDER BY ?areaLabel ?area
    LIMIT 60
  `;
}

function normalizeSparqlRows(json) {
  return json.results.bindings.map((row) => ({
    observation: literalValue(row.obs),
    area: literalValue(row.area),
    areaCode: codeFromUri(literalValue(row.area)),
    areaLabel: literalValue(row.areaLabel) || codeFromUri(literalValue(row.area)),
    ethnicity: literalValue(row.ethnicity),
    ethnicityCode: codeFromUri(literalValue(row.ethnicity)),
    ethnicityLabel: literalValue(row.ethnicityLabel) || codeFromUri(literalValue(row.ethnicity)),
    year: yearFromUri(literalValue(row.period)),
    count: numericValue(row.count),
    percentage: numericValue(row.percentage),
  }));
}

function normalizeAreaRows(json) {
  return json.results.bindings.map((row) => ({
    code: codeFromUri(literalValue(row.area)),
    uri: literalValue(row.area),
    label: literalValue(row.areaLabel) || codeFromUri(literalValue(row.area)),
  }));
}

async function postSparql(query) {
  const started = performance.now();
  const response = await fetch(SERVICE_CONFIG.sparqlEndpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/sparql-query",
      Accept: "application/sparql-results+json",
    },
    body: query,
  });
  const durationMs = performance.now() - started;

  if (!response.ok) {
    throw new Error(`SPARQL endpoint returned ${response.status}: ${await response.text()}`);
  }

  return { json: await response.json(), durationMs };
}

async function fetchLdfPattern(subject, predicate, object, page = 1, pageSize = LDF_SUBJECT_PAGE_SIZE) {
  const url = new URL(SERVICE_CONFIG.ldfEndpoint);

  if (subject) {
    url.searchParams.set("subject", subject);
  }

  if (predicate) {
    url.searchParams.set("predicate", predicate);
  }

  if (object) {
    url.searchParams.set("object", object);
  }

  url.searchParams.set("page", String(page));
  url.searchParams.set("page_size", String(pageSize));
  url.searchParams.set("include_total", "false");
  url.searchParams.set("format", "turtle");

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 30_000);

  let response;
  try {
    response = await fetch(url, { headers: { Accept: "text/turtle" }, signal: controller.signal });
  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error(`LDF fragment request timed out after 30s: ${url}`);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }

  const text = await response.text();

  if (!response.ok) {
    throw new Error(`LDF server returned ${response.status}: ${text.slice(0, 500)}`);
  }

  if (text.trimStart().startsWith("<!doctype") || text.trimStart().startsWith("<html")) {
    throw new Error("LDF server returned HTML instead of Turtle. Check the LDF endpoint URL.");
  }

  return text;
}

async function mapWithConcurrency(items, concurrency, mapper) {
  const results = [];
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(items[index], index);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker())
  );

  return results;
}

async function fetchLdfPatternPages(
  subject,
  predicate,
  object,
  maxPages = 60,
  pageSize = LDF_SUBJECT_PAGE_SIZE,
) {
  const triples = [];
  let requestCount = 0;

  for (let page = 1; page <= maxPages; page += 1) {
    const turtle = await fetchLdfPattern(subject, predicate, object, page, pageSize);
    requestCount += 1;

    const pageTriples = parseTurtleTriples(turtle).filter((triple) => {
      if (subject && triple.subject !== subject) {
        return false;
      }

      if (predicate && triple.predicate !== predicate) {
        return false;
      }

      if (object && triple.object !== object) {
        return false;
      }

      return true;
    });

    if (pageTriples.length === 0) {
      break;
    }

    triples.push(...pageTriples);

    if (pageTriples.length < pageSize) {
      break;
    }
  }

  return { triples, requestCount };
}

function parseTurtleTriples(turtle) {
  const prefixes = new Map();
  const prefixRegex = /^@prefix\s+([^:]+):\s+<([^>]+)>/gim;
  let prefixMatch;

  while ((prefixMatch = prefixRegex.exec(turtle))) {
    prefixes.set(prefixMatch[1], prefixMatch[2]);
  }

  const triples = [];
  const tripleRegex = /<([^>]+)>\s+(<[^>]+>|\S+:\S+|a)\s+(<[^>]+>|\S+:\S+|a|"[^"]*"(?:\^\^<[^>]+>|@[a-z-]+)?|[-]?\d+(?:\.\d+)?)\s*\./gi;
  let match;

  while ((match = tripleRegex.exec(turtle))) {
    let predicate = match[2];
    if (predicate.startsWith("<") && predicate.endsWith(">")) {
      predicate = predicate.slice(1, -1);
    } else if (predicate === "a") {
      predicate = RDF_TYPE;
    } else {
      predicate = expandTurtleTerm(predicate, prefixes);
    }

    let object = match[3];
    if (object.startsWith("<") && object.endsWith(">")) {
      object = object.slice(1, -1);
    }

    if (object.startsWith('"')) {
      object = object.replace(/^"|"(\^\^<[^>]+>|@[a-z-]+)?$/g, "");
    } else {
      object = expandTurtleTerm(object, prefixes);
    }

    triples.push({ subject: match[1], predicate, object });
  }

  return triples;
}

function expandTurtleTerm(term, prefixes) {
  const match = String(term).match(/^([^:]+):(.+)$/);

  if (!match) {
    return term;
  }

  const namespace = prefixes.get(match[1]);
  return namespace ? `${namespace}${match[2]}` : term;
}

async function fetchLdfRows(filters, scenario) {
  if (scenario === "regionComparison") {
    return fetchLdfRegionComparison(filters);
  }

  const started = performance.now();
  const candidateResult = await ldfObservationCandidates(filters, scenario);
  const subjectCandidates = candidateResult.subjects;
  let requestCount = candidateResult.requestCount;
  const { rows, requestCount: rowRequestCount } = await ldfRowsFromSubjects(
    subjectCandidates,
    filters,
    scenario,
    80
  );
  requestCount += rowRequestCount;

  return {
    rows,
    durationMs: performance.now() - started,
    requestCount,
  };
}

async function fetchLdfRegionComparison(filters) {
  const started = performance.now();
  const rows = [];
  let requestCount = 0;

  for (const region of STATISTICAL_REGIONS) {
    const candidateResult = await ldfObservationCandidates({
      ...filters,
      area: region.code,
    }, "distribution");
    requestCount += candidateResult.requestCount;

    const result = await ldfRowsFromSubjects(
      candidateResult.subjects,
      {
        ...filters,
        area: region.code,
      },
      "regionComparison",
      1
    );
    requestCount += result.requestCount;

    if (result.rows[0]) {
      rows.push({
        ...result.rows[0],
        areaLabel: region.label,
      });
    }
  }

  return {
    rows,
    durationMs: performance.now() - started,
    requestCount,
  };
}

async function ldfObservationCandidates(filters, scenario) {
  const required = [];
  let requestCount = 0;

  if (filters.area) {
    required.push([`${DIM}refArea`, areaUri(filters.area)]);
  }

  if (!filters.area && filters.year) {
    required.push([`${DIM}refPeriod`, yearUri(filters.year)]);
  }

  if (!filters.area && filters.ethnicity) {
    required.push([`${DIM}ethnicity`, ethnicityUri(filters.ethnicity)]);
  }

  const candidateSets = [];

  for (const [predicate, object] of required) {
    const result = await fetchLdfPatternPages("", predicate, object, 200, LDF_JOIN_PAGE_SIZE);
    requestCount += result.requestCount;
    const subjects = result.triples.map((triple) => triple.subject);
    candidateSets.push(new Set(subjects));
  }

  if (candidateSets.length === 0) {
      const result = await fetchLdfPatternPages("", RDF_TYPE, QB_OBSERVATION, 200, LDF_JOIN_PAGE_SIZE);
    return {
      subjects: result.triples.map((triple) => triple.subject),
      requestCount: result.requestCount,
    };
  }

  return {
    subjects: [...candidateSets[0]].filter((subject) => candidateSets.every((set) => set.has(subject))),
    requestCount,
  };
}

async function ldfRowsFromSubjects(subjectCandidates, filters, scenario, limit) {
  const rows = [];
  let requestCount = 0;
  const batchSize = 40;
  const maxCandidates = 2000;
  const candidates = subjectCandidates.slice(0, maxCandidates);

  for (let start = 0; start < candidates.length && rows.length < limit; start += batchSize) {
    const batch = candidates.slice(start, start + batchSize);
    const results = await mapWithConcurrency(batch, 8, async (observation) => {
      const result = await fetchLdfPatternPages(observation, "", "", 1);
      const triples = result.triples.filter((triple) => triple.subject === observation);

      return {
        requestCount: result.requestCount,
        row: ldfTriplesToRow(observation, triples),
      };
    });

    for (const result of results) {
      requestCount += result.requestCount;

      if (result.row && ldfRowMatches(result.row, filters, scenario)) {
        rows.push(result.row);

        if (rows.length >= limit) {
          break;
        }
      }
    }
  }

  return { rows, requestCount };
}

function ldfRowMatches(row, filters, scenario) {
  if (scenario === "distribution") {
    return row.areaCode === filters.area && row.year === filters.year;
  }

  if (scenario === "trend") {
    return row.areaCode === filters.area && row.ethnicityCode === filters.ethnicity;
  }

  if (scenario === "regionComparison") {
    return (
      row.areaCode === filters.area &&
      row.year === filters.year &&
      row.ethnicityCode === filters.ethnicity
    );
  }

  return true;
}

function ldfTriplesToRow(observation, triples) {
  const byPredicate = new Map(triples.map((triple) => [triple.predicate, triple.object]));
  const area = byPredicate.get(`${DIM}refArea`);
  const ethnicity = byPredicate.get(`${DIM}ethnicity`);
  const period = byPredicate.get(`${DIM}refPeriod`);

  if (!area || !ethnicity || !period) {
    return null;
  }

  return {
    observation,
    area,
    areaCode: codeFromUri(area),
    areaLabel: codeFromUri(area),
    ethnicity,
    ethnicityCode: codeFromUri(ethnicity),
    ethnicityLabel: codeFromUri(ethnicity),
    year: yearFromUri(period),
    count: Number(byPredicate.get(`${MEASURE}numb_x`) || byPredicate.get(`${MEASURE}numb`) || 0),
    percentage: Number(byPredicate.get(`${MEASURE}pc_x`) || byPredicate.get(`${MEASURE}pc`) || 0),
  };
}

async function fetchLinkedDataResource(resourcePath) {
  const started = performance.now();
  const cleanPath = resourcePath.replace(/^\/+/, "");
  const requestUrl = `${SERVICE_CONFIG.linkedDataBase}/${cleanPath}`;
  const publicUrl = `${PUBLIC_CONFIG.linkedDataBase}/${cleanPath}`;
  const response = await fetch(`${requestUrl}?format=turtle`, { headers: { Accept: "text/turtle" } });
  const durationMs = performance.now() - started;

  if (!response.ok) {
    throw new Error(`Linked Data server returned ${response.status}: ${await response.text()}`);
  }

  const turtle = await response.text();
  return {
    url: publicUrl,
    turtle,
    triples: parseTurtleTriples(turtle),
    durationMs,
  };
}

async function fetchLinkedDataResources(resourcePaths) {
  const started = performance.now();
  const resources = [];
  const errors = [];

  for (const resourcePath of resourcePaths) {
    try {
      const result = await fetchLinkedDataResource(resourcePath);
      resources.push(result);
    } catch (error) {
      errors.push({
        resourcePath,
        error: error.message,
      });
    }
  }

  return {
    durationMs: performance.now() - started,
    requestCount: resourcePaths.length,
    resources,
    errors,
    triples: resources.flatMap((resource) => resource.triples),
    turtle: resources
      .map((resource) => `# ${resource.url}\n${resource.turtle.trim()}`)
      .join("\n\n"),
  };
}

function linkedDataResourceToRow(resource) {
  const subject = resource.triples.find((triple) => triple.subject)?.subject || resource.url;
  return ldfTriplesToRow(subject, resource.triples);
}

function linkedDataCollectionUrl(filters, scenario) {
  const url = new URL(`${SERVICE_CONFIG.linkedDataBase}/observations`);

  if (scenario === "distribution") {
    url.searchParams.set("area", filters.area);
    url.searchParams.set("year", filters.year);
  } else if (scenario === "trend") {
    url.searchParams.set("area", filters.area);
    url.searchParams.set("ethnicity", filters.ethnicity);
  } else if (scenario === "regionComparison") {
    url.searchParams.set("year", filters.year);
    url.searchParams.set("ethnicity", filters.ethnicity);
  } else {
    url.searchParams.set("area", filters.area);
    url.searchParams.set("year", filters.year);
  }

  url.searchParams.set("limit", "80");
  return url;
}

async function fetchLinkedDataByScenario(filters, scenario) {
  const started = performance.now();

  if (scenario === "regionComparison") {
    return fetchLinkedDataRegionComparison(filters, started);
  }

  const collectionUrl = linkedDataCollectionUrl(filters, scenario);
  const collectionResponse = await fetch(collectionUrl, {
    headers: { Accept: "application/json" },
  });

  if (!collectionResponse.ok) {
    throw new Error(`Linked Data collection returned ${collectionResponse.status}: ${await collectionResponse.text()}`);
  }

  const collection = await collectionResponse.json();
  const resourcePaths = collection.resources.map((resource) => resource.path);
  const resourceResult = await fetchLinkedDataResources(resourcePaths);

  return {
    ...resourceResult,
    durationMs: performance.now() - started,
    requestCount: 1 + resourceResult.requestCount,
    collectionUrl: String(collectionUrl).replace(SERVICE_CONFIG.linkedDataBase, PUBLIC_CONFIG.linkedDataBase),
    collectionCount: collection.count,
    rows: resourceResult.resources
      .map(linkedDataResourceToRow)
      .filter(Boolean),
  };
}

async function fetchLinkedDataRegionComparison(filters, started = performance.now()) {
  const resourcePaths = [];
  const collectionUrls = [];
  let collectionRequestCount = 0;

  for (const region of STATISTICAL_REGIONS) {
    const url = new URL(`${SERVICE_CONFIG.linkedDataBase}/observations`);
    url.searchParams.set("area", region.code);
    url.searchParams.set("year", filters.year);
    url.searchParams.set("ethnicity", filters.ethnicity);
    url.searchParams.set("limit", "1");

    const response = await fetch(url, { headers: { Accept: "application/json" } });
    collectionRequestCount += 1;
    collectionUrls.push(String(url).replace(SERVICE_CONFIG.linkedDataBase, PUBLIC_CONFIG.linkedDataBase));

    if (!response.ok) {
      throw new Error(`Linked Data collection returned ${response.status}: ${await response.text()}`);
    }

    const collection = await response.json();
    const resource = collection.resources[0];

    if (resource?.path) {
      resourcePaths.push(resource.path);
    }
  }

  const resourceResult = await fetchLinkedDataResources(resourcePaths);

  return {
    ...resourceResult,
    durationMs: performance.now() - started,
    requestCount: collectionRequestCount + resourceResult.requestCount,
    collectionUrl: collectionUrls.join("\n"),
    collectionCount: resourcePaths.length,
    rows: resourceResult.resources
      .map(linkedDataResourceToRow)
      .filter(Boolean),
  };
}

function safeRepetitions(value) {
  const repetitions = Number(value || 5);
  if (!Number.isFinite(repetitions)) {
    return 5;
  }
  return Math.min(Math.max(Math.round(repetitions), 1), 10);
}

function safeLoadMaxConcurrency(value) {
  const maxConcurrency = Number(value || 16);
  if (!Number.isFinite(maxConcurrency)) {
    return 16;
  }
  return Math.min(Math.max(Math.round(maxConcurrency), 1), 64);
}

function safeLoadRequestsPerLevel(value) {
  const requests = Number(value || 2);
  if (!Number.isFinite(requests)) {
    return 2;
  }
  return Math.min(Math.max(Math.round(requests), 1), 8);
}

function average(values) {
  if (values.length === 0) {
    return null;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function standardDeviation(values) {
  if (values.length < 2) {
    return 0;
  }
  const avg = average(values);
  const variance = values.reduce((sum, value) => sum + ((value - avg) ** 2), 0) / (values.length - 1);
  return Math.sqrt(variance);
}

function summarizeRuns(method, runs) {
  const successfulRuns = runs.filter((run) => run.ok);
  const durations = successfulRuns.map((run) => run.durationMs);
  const requestCounts = successfulRuns.map((run) => run.requestCount || 0);
  const rowCounts = successfulRuns.map((run) => run.rowCount || 0);
  const tripleCounts = successfulRuns.map((run) => run.tripleCount || 0);

  return {
    method,
    runs: runs.length,
    successfulRuns: successfulRuns.length,
    failedRuns: runs.length - successfulRuns.length,
    avgDurationMs: average(durations),
    minDurationMs: durations.length ? Math.min(...durations) : null,
    maxDurationMs: durations.length ? Math.max(...durations) : null,
    stdDevDurationMs: standardDeviation(durations),
    avgRequestCount: average(requestCounts),
    avgRowCount: average(rowCounts),
    avgTripleCount: average(tripleCounts),
    errors: runs.filter((run) => !run.ok).map((run) => run.error),
  };
}

async function runBenchmarkMethod(method, filters, scenario) {
  if (method === "sparql") {
    const query = buildSparqlQuery(filters, scenario);
    try {
      const { json, durationMs } = await postSparql(query);
      const rows = normalizeSparqlRows(json);
      recordMethodStats("sparql", { ok: true, durationMs, requestCount: 1, rowCount: rows.length });
      return {
        method: "SPARQL endpoint",
        durationMs,
        requestCount: 1,
        rowCount: rows.length,
        tripleCount: null,
        query,
      };
    } catch (error) {
      recordMethodStats("sparql", { ok: false });
      throw error;
    }
  }

  if (method === "linked-data") {
    try {
      const result = await fetchLinkedDataByScenario(filters, scenario);
      const rowCount = result.rows?.length ?? result.collectionCount ?? result.resources?.length ?? 0;
      recordMethodStats("linkedData", { ok: true, durationMs: result.durationMs, requestCount: result.requestCount, rowCount });
      return {
        method: "Dereferenceable URI",
        durationMs: result.durationMs,
        requestCount: result.requestCount,
        rowCount,
        tripleCount: result.triples?.length ?? 0,
        collectionUrl: result.collectionUrl,
      };
    } catch (error) {
      recordMethodStats("linkedData", { ok: false });
      throw error;
    }
  }

  if (method === "ldf") {
    try {
      const result = await fetchLdfRows(filters, scenario);
      recordMethodStats("ldf", { ok: true, durationMs: result.durationMs, requestCount: result.requestCount, rowCount: result.rows.length });
      return {
        method: "Linked Data Fragments",
        durationMs: result.durationMs,
        requestCount: result.requestCount,
        rowCount: result.rows.length,
        tripleCount: null,
      };
    } catch (error) {
      recordMethodStats("ldf", { ok: false });
      throw error;
    }
  }

  throw new Error(`Unknown benchmark method: ${method}`);
}

function concurrencyLevels(maxConcurrency) {
  const levels = [1];

  for (let level = 2; level < maxConcurrency; level *= 2) {
    levels.push(level);
  }

  if (!levels.includes(maxConcurrency)) {
    levels.push(maxConcurrency);
  }

  return levels;
}

async function runLoadLevel(method, filters, scenario, concurrency, requestsPerLevel) {
  const totalRequests = concurrency * requestsPerLevel;
  const tasks = Array.from({ length: totalRequests }, (_, index) => index);
  const started = performance.now();
  const runs = await mapWithConcurrency(tasks, concurrency, async (index) => {
    const runStarted = performance.now();

    try {
      const result = await runBenchmarkMethod(method, filters, scenario);
      return {
        ok: true,
        iteration: index + 1,
        latencyMs: performance.now() - runStarted,
        durationMs: result.durationMs,
        requestCount: result.requestCount,
        rowCount: result.rowCount,
      };
    } catch (error) {
      return {
        ok: false,
        iteration: index + 1,
        latencyMs: performance.now() - runStarted,
        error: error.message,
      };
    }
  });
  const wallMs = performance.now() - started;
  const successfulRuns = runs.filter((run) => run.ok);
  const latencies = successfulRuns.map((run) => run.latencyMs);
  const durations = successfulRuns.map((run) => run.durationMs);
  const requestCounts = successfulRuns.map((run) => run.requestCount || 0);
  const rowCounts = successfulRuns.map((run) => run.rowCount || 0);

  return {
    method,
    concurrency,
    totalRequests,
    successfulRuns: successfulRuns.length,
    failedRuns: runs.length - successfulRuns.length,
    wallMs,
    throughputPerSecond: wallMs > 0 ? (successfulRuns.length / wallMs) * 1000 : 0,
    avgLatencyMs: average(latencies),
    avgMethodDurationMs: average(durations),
    maxLatencyMs: latencies.length ? Math.max(...latencies) : null,
    avgRequestCount: average(requestCounts),
    avgRowCount: average(rowCounts),
    errors: runs.filter((run) => !run.ok).map((run) => run.error),
  };
}

async function runLoadTest(filters, scenario, maxConcurrency, requestsPerLevel, methods = ["sparql", "linked-data", "ldf"]) {
  const levels = concurrencyLevels(maxConcurrency);
  const results = [];

  for (const concurrency of levels) {
    for (const method of methods) {
      results.push(await runLoadLevel(method, filters, scenario, concurrency, requestsPerLevel));
    }
  }

  const methodLabels = {
    sparql: "SPARQL endpoint",
    "linked-data": "Dereferenceable URI",
    ldf: "Linked Data Fragments",
  };

  return {
    scenario,
    scenarioLabel: SCENARIOS[scenario] || scenario,
    filters,
    maxConcurrency,
    requestsPerLevel,
    generatedAt: new Date().toISOString(),
    results: results.map((result) => ({
      ...result,
      method: methodLabels[result.method] || result.method,
    })),
    notes: [
      "The traffic test sends concurrent identical scenario requests to each publishing method.",
      "SPARQL requests are sent as full graph queries each time, so high concurrency stresses the query endpoint more directly.",
      "LDF retrieves triple-pattern fragments and joins on the application side, so each query makes many HTTP requests to the LDF server but keeps per-request server work low.",
      "Dereferenceable URI requests dereference each returned resource, performing similar table-producing work across the same concurrency levels.",
    ],
  };
}

async function runBenchmark(filters, scenario, repetitions, methods = ["sparql", "linked-data", "ldf"]) {
  const runsByMethod = {};

  for (const method of methods) {
    runsByMethod[method] = [];

    for (let iteration = 1; iteration <= repetitions; iteration += 1) {
      try {
        const result = await runBenchmarkMethod(method, filters, scenario);
        runsByMethod[method].push({
          ok: true,
          iteration,
          ...result,
        });
      } catch (error) {
        runsByMethod[method].push({
          ok: false,
          iteration,
          method,
          error: error.message,
        });
      }
    }
  }

  const methodLabels = {
    sparql: "SPARQL endpoint",
    "linked-data": "Dereferenceable URI",
    ldf: "Linked Data Fragments",
  };

  return {
    scenario,
    scenarioLabel: SCENARIOS[scenario] || scenario,
    filters,
    repetitions,
    generatedAt: new Date().toISOString(),
    summaries: Object.entries(runsByMethod).map(([method, runs]) => summarizeRuns(methodLabels[method] || method, runs)),
    runs: runsByMethod,
    notes: [
      "This is a scenario-based comparison for one RDF Data Cube dataset, not a universal benchmark.",
      "SPARQL evaluates flexible graph queries on the server side.",
      "Dereferenceable URI access is optimized for known resources and resource collections.",
      "Linked Data Fragments retrieves simple triple-pattern fragments and shifts joins/filtering to the application side, so selective joins can need many HTTP requests even when each fragment is cheap.",
      "LDF's main advantage is cacheability and lower server-side query work under load, not guaranteed lower latency for every single query.",
    ],
  };
}

async function handleApi(req, res) {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);

    if (req.method === "GET" && url.pathname === "/api/config") {
      return sendJson(res, 200, {
        ...PUBLIC_CONFIG,
        scenarios: SCENARIOS,
      });
    }

    if (req.method === "GET" && url.pathname === "/api/areas") {
      const search = url.searchParams.get("q") || "";
      const query = buildAreaQuery(search);
      const { json, durationMs } = await postSparql(query);

      return sendJson(res, 200, {
        search,
        durationMs,
        requestCount: 1,
        areas: normalizeAreaRows(json),
      });
    }


    if (req.method === "POST" && url.pathname === "/api/benchmark") {
      const payload = JSON.parse(await readRequestBody(req));
      const repetitions = safeRepetitions(payload.repetitions);
      const scenario = payload.scenario || "distribution";
      const filters = payload.filters || {};
      const methods = Array.isArray(payload.methods) && payload.methods.length
        ? payload.methods.filter((method) => ["sparql", "linked-data", "ldf"].includes(method))
        : ["sparql", "linked-data", "ldf"];

      const result = await runBenchmark(filters, scenario, repetitions, methods);
      return sendJson(res, 200, result);
    }

    if (req.method === "POST" && url.pathname === "/api/load-test") {
      const payload = JSON.parse(await readRequestBody(req));
      const scenario = payload.scenario || "distribution";
      const filters = payload.filters || {};
      const maxConcurrency = safeLoadMaxConcurrency(payload.maxConcurrency);
      const requestsPerLevel = safeLoadRequestsPerLevel(payload.requestsPerLevel);
      const methods = Array.isArray(payload.methods) && payload.methods.length
        ? payload.methods.filter((method) => ["sparql", "linked-data", "ldf"].includes(method))
        : ["sparql", "linked-data", "ldf"];

      const result = await runLoadTest(filters, scenario, maxConcurrency, requestsPerLevel, methods);
      return sendJson(res, 200, result);
    }

    if (req.method === "GET" && url.pathname === "/api/server-stats") {
      return sendJson(res, 200, getServerStats());
    }

    if (req.method === "POST" && url.pathname === "/api/server-stats") {
      const payload = JSON.parse(await readRequestBody(req));
      if (payload.action === "reset") {
        resetServerTracker();
      }
      return sendJson(res, 200, getServerStats());
    }

    if (req.method === "POST" && url.pathname === "/api/sparql") {
      const payload = JSON.parse(await readRequestBody(req));
      const query = buildSparqlQuery(payload.filters || {}, payload.scenario || "distribution");
      const { json, durationMs } = await postSparql(query);
      const rows = normalizeSparqlRows(json);
      recordMethodStats("sparql", { ok: true, durationMs, requestCount: 1, rowCount: rows.length });
      return sendJson(res, 200, {
        method: "SPARQL endpoint",
        query,
        durationMs,
        requestCount: 1,
        rows,
      });
    }

    if (req.method === "POST" && url.pathname === "/api/ldf") {
      const payload = JSON.parse(await readRequestBody(req));
      const result = await fetchLdfRows(payload.filters || {}, payload.scenario || "distribution");
      recordMethodStats("ldf", { ok: true, durationMs: result.durationMs, requestCount: result.requestCount, rowCount: result.rows.length });
      return sendJson(res, 200, {
        method: "Linked Data Fragments",
        durationMs: result.durationMs,
        requestCount: result.requestCount,
        rows: result.rows,
      });
    }

    if (req.method === "POST" && url.pathname === "/api/linked-data") {
      const payload = JSON.parse(await readRequestBody(req));

      if (payload.filters && payload.scenario) {
        const result = await fetchLinkedDataByScenario(payload.filters, payload.scenario);
        recordMethodStats("linkedData", { ok: true, durationMs: result.durationMs, requestCount: result.requestCount, rowCount: result.rows?.length ?? 0 });
        return sendJson(res, 200, {
          method: "Dereferenceable URI",
          ...result,
        });
      }

      if (Array.isArray(payload.resourcePaths) && payload.resourcePaths.length > 0) {
        const result = await fetchLinkedDataResources(payload.resourcePaths.slice(0, 80));
        recordMethodStats("linkedData", { ok: true, durationMs: result.durationMs, requestCount: result.requestCount, rowCount: result.resources?.length ?? 0 });
        return sendJson(res, 200, {
          method: "Dereferenceable URI",
          ...result,
        });
      }

      const result = await fetchLinkedDataResource(payload.resourcePath || "obs/0");
      recordMethodStats("linkedData", { ok: true, durationMs: result.durationMs, requestCount: 1, rowCount: 1 });
      return sendJson(res, 200, {
        method: "Dereferenceable URI",
        requestCount: 1,
        rows: [linkedDataResourceToRow(result)].filter(Boolean),
        ...result,
      });
    }

    return sendJson(res, 404, { error: "API route not found." });
  } catch (error) {
    return sendJson(res, 500, { error: error.message });
  }
}

async function serveStatic(req, res) {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const requestedPath = url.pathname === "/" ? "/index.html" : url.pathname;
  const normalizedPath = normalize(requestedPath).replace(/^(\.\.[/\\])+/, "");
  const filePath = join(PUBLIC_DIR, normalizedPath);

  try {
    const content = await readFile(filePath);
    res.writeHead(200, {
      "Content-Type": CONTENT_TYPES[extname(filePath)] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(content);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
}

createServer((req, res) => {
  if (req.url.startsWith("/api/")) {
    handleApi(req, res);
    return;
  }

  serveStatic(req, res);
}).listen(PORT, () => {
  console.log(`Experiment app running at http://localhost:${PORT}`);
});
