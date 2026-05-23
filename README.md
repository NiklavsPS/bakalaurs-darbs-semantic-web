# Semantiskā tīmekļa datu publicēšanas metožu salīdzinājums

Bakalaura darbs par RDF datu publicēšanas metodēm semantiskajā tīmeklī.
Projekts salīdzina trīs datu publicēšanas pieejas, izmantojot Latvijas iedzīvotāju
skaitīšanas datus kā datu kopu.

## Konteksts

Semantiskais tīmeklis piedāvā dažādas metodes strukturētu datu publicēšanai.
Šajā darbā tiek salīdzinātas trīs pieejas:

- **SPARQL galapunkts** — datu vaicāšana ar SPARQL valodu (Apache Jena Fuseki)
- **Saistītie dati ar dereferenciējamiem URI** — katrs resurss pieejams pēc sava URI
- **Saistīto datu fragmenti (LDF)** — Linked Data Fragments protokols ar lapošanu

Katrs publicēšanas pakalpojums darbojas kā neatkarīgs serviss. Eksperimentu
lietotne mēra veiktspēju, veicot identiski definētus vaicājumus pret visiem trim
servisiem un salīdzinot rezultātus.

## Datu kopa

Latvijas iedzīvotāju skaitīšanas dati RDF Data Cube formātā (`tautiba_datacube.ttl`).
Datu fails nav iekļauts repozitorijā tā lieluma dēļ (226 MB).

## Servisi

| Serviss | Ports | Apraksts |
|---------|-------|----------|
| `fuseki` | 3030 | Apache Jena Fuseki SPARQL serveris |
| `ldf-python` | 5000 | Linked Data Fragments serveris (Python) |
| `linked-data` | 4000 | Dereferenciējamo URI serveris (Node.js) |
| `experiment-app` | 8080 | Eksperimentu lietotne |

## Palaišana

Nepieciešams Docker un datu fails `data/tautiba_datacube.ttl`.

Izveidojiet `.env` failu pēc `.env.example` parauga, tad palaidiet:

```bash
docker compose up --build
```

Eksperimentu lietotne būs pieejama adresē `http://localhost:8080`.

## Struktūra

```
experiment-app/   Eksperimentu lietotne (Node.js + Express)
ldf-python/       LDF serveris (Python + Flask)
linked-data/      Dereferenciējamo URI serveris (Node.js)
fuseki/           Fuseki konfigurācija
data/             RDF datu kopa (nav iekļauta repozitorijā)
docker-compose.yml
```
