# Semantic Web Publishing Experiment App

This application supports the bachelor thesis experiment for comparing three RDF publishing approaches on the same RDF Data Cube dataset:

- SPARQL endpoint: `http://localhost:3030/tautiba/sparql`
- Dereferenceable URI server: `http://localhost:4000/tautiba-rdf-datacube`
- Linked Data Fragments server: `http://localhost:5000/tautiba`

The app is intended as a scenario-based comparison tool, not a universal RDF benchmark. It compares how the same user-facing data need is handled through different publishing approaches.

## Bachelor-thesis-ready additions

The app now includes:

- repeated experiment runs, configurable from the UI;
- average, minimum, maximum and standard deviation of response time;
- average HTTP request count;
- average returned row/resource and triple counts;
- a written interpretation note explaining that the result is scenario-specific;
- CSV export for benchmark summaries.

## Run

```powershell
cd "c:\Users\PC\Desktop\Universitāte\Bakalaura darbs\bakalaurs-semantic-web\experiment-app"
npm start
```

Open:

```text
http://localhost:8080
```

Optional endpoint overrides:

```powershell
$env:SPARQL_ENDPOINT="http://localhost:3030/tautiba/sparql"
$env:LINKED_DATA_BASE="http://localhost:4000/tautiba-rdf-datacube"
$env:LDF_ENDPOINT="http://localhost:5000/tautiba"
npm start
```

## Suggested thesis wording

The experiment should be described as a practical, scenario-based comparison. The measured times should not be interpreted as a universal proof that one RDF publishing method is always faster than another. SPARQL, dereferenceable URI access and Linked Data Fragments expose RDF data through different access models and distribute processing between server and client/application differently.
