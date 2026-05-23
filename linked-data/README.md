# Dereferenceable URI Linked Data Server

This service publishes RDF resources as dereferenceable HTTP URIs. It reads the Turtle file directly and does not depend on Fuseki or any other publishing service.

Local run:

```powershell
npm start
```

Docker build:

```powershell
docker build -t tautiba-linked-data .
```

Docker run with the Turtle file mounted into the container:

```powershell
docker run --rm -p 4000:4000 `
  -v "c:\Users\PC\Desktop\Universitāte\Bakalaura darbs\bakalaurs-semantic-web\data:/app/data:ro" `
  -e DATA_FILE="/app/data/tautiba_datacube.ttl" `
  -e LOCAL_BASE="http://localhost:4000/tautiba-rdf-datacube" `
  tautiba-linked-data
```

When running with the project-level `docker-compose.yml`, this service stays separate from Fuseki and LDF. It reads:

```text
DATA_FILE=/app/data/tautiba_datacube.ttl
```

Open:

```text
http://localhost:4000
```
