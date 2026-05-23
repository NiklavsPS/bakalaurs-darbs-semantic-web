import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

import express from "express";
import cors from "cors";

const app = express();
const PORT = Number(process.env.PORT || 4000);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = process.env.DATA_FILE || path.resolve(__dirname, "../data/tautiba_datacube.ttl");

const RDF_BASE = process.env.RDF_BASE || "http://localhost:4000/tautiba-rdf-datacube";
const LOCAL_BASE = process.env.LOCAL_BASE || `http://localhost:${PORT}/tautiba-rdf-datacube`;

const subjectIndex = new Map();
const observationIndex = [];
const prefixes = [];
const prefixMap = new Map();

const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const QB_OBSERVATION = "http://purl.org/linked-data/cube#Observation";
const DIM_AREA = `${RDF_BASE}/dim/refArea`;
const DIM_ETHNICITY = `${RDF_BASE}/dim/ethnicity`;
const DIM_PERIOD = `${RDF_BASE}/dim/refPeriod`;
const MEASURE_COUNT = `${RDF_BASE}/measure/numb`;
const MEASURE_COUNT_X = `${RDF_BASE}/measure/numb_x`;
const MEASURE_PERCENT = `${RDF_BASE}/measure/pc`;
const MEASURE_PERCENT_X = `${RDF_BASE}/measure/pc_x`;

app.use(cors());

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function toLocalLink(uri) {
  if (!uri.startsWith(RDF_BASE)) {
    return null;
  }

  return uri.replace(RDF_BASE, LOCAL_BASE);
}

function termToDisplay(term) {
  if (term.type === "iri") {
    return term.value;
  }

  return term.raw;
}

function termToTurtle(term) {
  return term.raw;
}

function normalizePredicate(rawPredicate) {
  if (rawPredicate === "a") {
    return {
      raw: "<http://www.w3.org/1999/02/22-rdf-syntax-ns#type>",
      value: "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
      type: "iri",
    };
  }

  if (rawPredicate.startsWith("<") && rawPredicate.endsWith(">")) {
    return {
      raw: rawPredicate,
      value: rawPredicate.slice(1, -1),
      type: "iri",
    };
  }

  return expandPrefixedTerm(rawPredicate);
}

function parseObject(rawObject) {
  const trimmed = rawObject.trim();

  if (trimmed.startsWith("<") && trimmed.endsWith(">")) {
    return {
      raw: trimmed,
      value: trimmed.slice(1, -1),
      type: "iri",
    };
  }

  if (/^\w[\w-]*:.+/.test(trimmed) && !trimmed.startsWith("http")) {
    return expandPrefixedTerm(trimmed);
  }

  const literalValue = trimmed.match(/^"([^"]*)"/)?.[1] ?? trimmed;

  return {
    raw: trimmed,
    value: literalValue,
    type: "literal",
  };
}

function expandPrefixedTerm(term) {
  if (term === "a") {
    return {
      raw: "<http://www.w3.org/1999/02/22-rdf-syntax-ns#type>",
      value: "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
      type: "iri",
    };
  }

  const [prefix, localName] = term.split(/:(.*)/s);
  const namespace = prefixMap.get(prefix);

  if (!namespace || !localName) {
    return {
      raw: term,
      value: term,
      type: "prefixed",
    };
  }

  return {
    raw: term,
    value: `${namespace}${localName}`,
    type: "iri",
  };
}

function parsePredicateObject(line) {
  const cleaned = line.trim().replace(/[.;]\s*$/, "").trim();
  const match = cleaned.match(/^(\S+)\s+(.+)$/);

  if (!match) {
    return null;
  }

  return {
    predicate: normalizePredicate(match[1]),
    object: parseObject(match[2]),
  };
}

function addTriple(subject, predicate, object) {
  if (!subjectIndex.has(subject)) {
    subjectIndex.set(subject, []);
  }

  subjectIndex.get(subject).push({ predicate, object });
}

function codeFromUri(uri) {
  return String(uri).split("/").pop();
}

function yearFromUri(uri) {
  return String(uri).split("/").pop();
}

function buildObservationIndex() {
  observationIndex.length = 0;

  for (const [subject, triples] of subjectIndex.entries()) {
    const byPredicate = new Map(triples.map(({ predicate, object }) => [predicate.value, object]));
    const type = byPredicate.get(RDF_TYPE)?.value;

    if (type !== QB_OBSERVATION) {
      continue;
    }

    const area = byPredicate.get(DIM_AREA)?.value;
    const ethnicity = byPredicate.get(DIM_ETHNICITY)?.value;
    const period = byPredicate.get(DIM_PERIOD)?.value;

    if (!area || !ethnicity || !period) {
      continue;
    }

    const countTerm = byPredicate.get(MEASURE_COUNT_X) || byPredicate.get(MEASURE_COUNT);
    const percentageTerm = byPredicate.get(MEASURE_PERCENT_X) || byPredicate.get(MEASURE_PERCENT);

    observationIndex.push({
      uri: subject,
      path: subject.replace(`${RDF_BASE}/`, ""),
      area: codeFromUri(area),
      ethnicity: codeFromUri(ethnicity),
      year: yearFromUri(period),
      count: Number(String(countTerm?.value || "0").replace(/^"|"$/g, "")),
      percentage: Number(String(percentageTerm?.value || "0").replace(/^"|"$/g, "")),
    });
  }
}

async function loadTurtleIndex() {
  if (!fs.existsSync(DATA_FILE)) {
    throw new Error(`RDF data file not found: ${DATA_FILE}`);
  }

  const stream = fs.createReadStream(DATA_FILE, { encoding: "utf8" });
  const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });

  let currentSubject = null;
  let pendingLine = "";

  for await (const rawLine of lines) {
    const line = rawLine.trim();

    if (!line) {
      continue;
    }

    if (line.startsWith("@prefix")) {
      prefixes.push(line);
      const prefixMatch = line.match(/^@prefix\s+([^:]+):\s+<([^>]+)>/);

      if (prefixMatch) {
        prefixMap.set(prefixMatch[1], prefixMatch[2]);
      }

      continue;
    }

    const subjectMatch = line.match(/^<([^>]+)>\s+(.+)$/);

    if (subjectMatch) {
      currentSubject = subjectMatch[1];
      pendingLine = subjectMatch[2];
    } else if (currentSubject) {
      pendingLine = `${pendingLine} ${line}`;
    } else {
      continue;
    }

    if (!/[.;]\s*$/.test(line)) {
      continue;
    }

    const parsed = parsePredicateObject(pendingLine);

    if (parsed) {
      addTriple(currentSubject, parsed.predicate, parsed.object);
    }

    if (line.endsWith(".")) {
      currentSubject = null;
    }

    pendingLine = "";
  }

  buildObservationIndex();
  console.log(`Indexed ${subjectIndex.size} dereferenceable RDF resources from ${DATA_FILE}`);
  console.log(`Indexed ${observationIndex.length} observation resources for URI discovery`);
}

function buildResourceUri(req) {
  if (!req.path.startsWith("/tautiba-rdf-datacube/")) {
    return null;
  }

  return req.path.replace("/tautiba-rdf-datacube", RDF_BASE);
}

function buildHtmlPage(resourceUri, triples) {
  const tableRows = triples
    .map(({ predicate, object }) => {
      const objectValue = termToDisplay(object);
      const localObjectLink = object.type === "iri" ? toLocalLink(objectValue) : null;

      let objectHtml;

      if (localObjectLink) {
        objectHtml = `<a href="${escapeHtml(localObjectLink)}">${escapeHtml(objectValue)}</a>`;
      } else if (object.type === "iri") {
        objectHtml = `<a href="${escapeHtml(objectValue)}">${escapeHtml(objectValue)}</a>`;
      } else {
        objectHtml = escapeHtml(objectValue);
      }

      return `
        <tr>
          <td><code>${escapeHtml(predicate.value)}</code></td>
          <td>${objectHtml}</td>
        </tr>
      `;
    })
    .join("");

  return `
<!doctype html>
<html lang="lv">
<head>
  <meta charset="utf-8">
  <title>Linked Data resource</title>
  <style>
    body {
      font-family: Arial, sans-serif;
      max-width: 1100px;
      margin: 40px auto;
      line-height: 1.5;
      color: #222;
    }

    h1 {
      font-size: 28px;
      margin-bottom: 8px;
    }

    .uri {
      background: #f3f3f3;
      padding: 12px;
      border-radius: 6px;
      overflow-wrap: anywhere;
    }

    .links {
      margin: 20px 0;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 20px;
    }

    th, td {
      border: 1px solid #ddd;
      padding: 10px;
      vertical-align: top;
    }

    th {
      background: #f7f7f7;
      text-align: left;
    }

    code {
      overflow-wrap: anywhere;
    }
  </style>
</head>
<body>
  <h1>Linked Data resource</h1>

  <p>This page is an HTML representation of the RDF resource:</p>

  <div class="uri">
    <code>${escapeHtml(resourceUri)}</code>
  </div>

  <div class="links">
    <a href="?format=turtle">View as Turtle</a>
  </div>

  <h2>RDF properties</h2>

  <table>
    <thead>
      <tr>
        <th>Predicate</th>
        <th>Object</th>
      </tr>
    </thead>
    <tbody>
      ${tableRows}
    </tbody>
  </table>
</body>
</html>
  `;
}

function buildTurtle(resourceUri, triples) {
  const prefixText = prefixes.join("\n");
  const tripleText = triples
    .map(({ predicate, object }) => {
      return `<${resourceUri}> ${termToTurtle(predicate)} ${termToTurtle(object)} .`;
    })
    .join("\n");

  return `${prefixText}\n\n${tripleText}\n`;
}

app.get("/", (req, res) => {
  res.type("html").send(`
    <h1>Tautība RDF Data Cube Linked Data server</h1>
    <p>This server reads the Turtle file directly and publishes its subjects as dereferenceable URI resources.</p>
    <p>Indexed resources: <strong>${subjectIndex.size}</strong></p>
    <p>Indexed observations: <strong>${observationIndex.length}</strong></p>
    <p>Try these resources:</p>
    <ul>
      <li><a href="/tautiba-rdf-datacube/dataset/tautiba">Dataset</a></li>
      <li><a href="/tautiba-rdf-datacube/obs/0">Observation 0</a></li>
      <li><a href="/tautiba-rdf-datacube/concept/ethnicity/e_geo">Ethnicity e_geo</a></li>
    </ul>
  `);
});

app.get(/^\/tautiba-rdf-datacube\/?$/, (req, res) => {
  res.type("html").send(`
    <h1>Tautība RDF Data Cube</h1>
    <p>This is the base URL for the dereferenceable URI Linked Data service.</p>
    <p>Indexed resources: <strong>${subjectIndex.size}</strong></p>
    <p>Indexed observations: <strong>${observationIndex.length}</strong></p>
    <ul>
      <li><a href="/tautiba-rdf-datacube/dataset/tautiba">Dataset</a></li>
      <li><a href="/tautiba-rdf-datacube/obs/0">Observation 0</a></li>
      <li><a href="/tautiba-rdf-datacube/concept/ethnicity/e_geo">Ethnicity e_geo</a></li>
      <li><a href="/tautiba-rdf-datacube/observations">Observation collection JSON</a></li>
    </ul>
  `);
});

app.get("/tautiba-rdf-datacube/observations", (req, res) => {
  const { area, year, ethnicity, limit = "80" } = req.query;
  const maxRows = Math.min(Number(limit) || 80, 500);
  const rows = observationIndex
    .filter((row) => !area || row.area === area)
    .filter((row) => !year || row.year === year)
    .filter((row) => !ethnicity || row.ethnicity === ethnicity)
    .slice(0, maxRows);

  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.send(JSON.stringify({
    type: "DereferenceableUriObservationCollection",
    filters: { area: area || null, year: year || null, ethnicity: ethnicity || null },
    count: rows.length,
    resources: rows.map((row) => ({
      ...row,
      localUrl: row.uri.replace(RDF_BASE, LOCAL_BASE),
    })),
  }));
});

app.get(/^\/tautiba-rdf-datacube\/.*/, (req, res) => {
  const resourceUri = buildResourceUri(req);

  if (!resourceUri) {
    return res.status(400).send("Invalid resource URI");
  }

  const triples = subjectIndex.get(resourceUri);

  if (!triples) {
    return res.status(404).type("text").send(`Resource not found: ${resourceUri}`);
  }

  const wantsTurtle =
    req.query.format === "turtle" ||
    String(req.headers.accept || "").includes("text/turtle");

  if (wantsTurtle) {
    res.setHeader("Content-Type", "text/turtle; charset=utf-8");
    return res.send(buildTurtle(resourceUri, triples));
  }

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  return res.send(buildHtmlPage(resourceUri, triples));
});

loadTurtleIndex()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Linked Data server running at http://localhost:${PORT}`);
    });
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
