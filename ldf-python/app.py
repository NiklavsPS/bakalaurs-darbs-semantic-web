from pathlib import Path
from html import escape

from flask import Flask, request, Response, url_for
from pyoxigraph import Store, RdfFormat, NamedNode, Literal


APP_ROOT = Path(__file__).parent
DATA_DIR = APP_ROOT / "data"

TTL_PATH = DATA_DIR / "tautiba_datacube.ttl"
STORE_PATH = DATA_DIR / "oxigraph_store"
MARKER_PATH = DATA_DIR / ".loaded"

DATASET_PATH = "tautiba"
PAGE_SIZE = 100
MAX_PAGE_SIZE = 5000

app = Flask(__name__)
store = Store(str(STORE_PATH))


def load_dataset_once():
    if MARKER_PATH.exists():
        return

    if not TTL_PATH.exists():
        raise FileNotFoundError(f"Missing RDF file: {TTL_PATH}")

    print(f"Loading RDF data from {TTL_PATH}. This may take a while...")

    with TTL_PATH.open("rb") as file:
        store.load(file, RdfFormat.TURTLE)

    MARKER_PATH.write_text("loaded", encoding="utf-8")
    print("RDF data loaded into Oxigraph store.")


def parse_term(value):
    if not value:
        return None

    value = value.strip()

    if not value:
        return None

    if value.startswith("http://") or value.startswith("https://"):
        return NamedNode(value)

    if value.startswith("<") and value.endswith(">"):
        return NamedNode(value[1:-1])

    if value.startswith('"') and value.endswith('"'):
        return Literal(value[1:-1])

    return NamedNode(value)


def term_to_turtle(term):
    class_name = term.__class__.__name__

    if class_name == "NamedNode":
        return f"<{term.value}>"

    if class_name == "BlankNode":
        return f"_:{term.value}"

    if class_name == "Literal":
        escaped_value = term.value.replace("\\", "\\\\").replace('"', '\\"')

        if term.language:
            return f'"{escaped_value}"@{term.language}'

        datatype = term.datatype
        if datatype:
            return f'"{escaped_value}"^^<{datatype.value}>'

        return f'"{escaped_value}"'

    return str(term)


def matching_triples(subject=None, predicate=None, object_=None):
    for quad in store.quads_for_pattern(subject, predicate, object_, None):
        yield quad.subject, quad.predicate, quad.object


def get_page(items, page, page_size, include_total=True):
    start = (page - 1) * page_size
    end = start + page_size

    result = []
    total = 0

    for index, item in enumerate(items):
        total += 1

        if start <= index < end:
            result.append(item)

        if not include_total and index >= end:
            return result, None

    return result, total


def requested_page_size():
    try:
        page_size = int(request.args.get("page_size", str(PAGE_SIZE)))
    except ValueError:
        page_size = PAGE_SIZE

    return min(max(page_size, 1), MAX_PAGE_SIZE)


def should_include_total():
    return request.args.get("include_total", "true").lower() not in {
        "0",
        "false",
        "no",
    }


@app.route("/")
def index():
    load_dataset_once()

    dataset_url = url_for("fragment", _external=True)

    html = f"""
    <!doctype html>
    <html lang="lv">
    <head>
        <meta charset="utf-8">
        <title>Python Linked Data Fragments server</title>
    </head>
    <body>
        <h1>Linked Data Fragments server</h1>

        <h2>Available datasets</h2>

        <ul>
            <li>
                <a href="{dataset_url}">
                    Iedzīvotāju skaits pēc tautības
                </a>
            </li>
        </ul>
    </body>
    </html>
    """

    return Response(html, mimetype="text/html")


@app.route(f"/{DATASET_PATH}")
def fragment():
    load_dataset_once()

    subject_raw = request.args.get("subject", "")
    predicate_raw = request.args.get("predicate", "")
    object_raw = request.args.get("object", "")

    try:
        page = int(request.args.get("page", "1"))
    except ValueError:
        page = 1

    if page < 1:
        page = 1

    page_size = requested_page_size()
    include_total = should_include_total()

    subject = parse_term(subject_raw)
    predicate = parse_term(predicate_raw)
    object_ = parse_term(object_raw)

    triples, total = get_page(
        matching_triples(subject, predicate, object_),
        page,
        page_size,
        include_total
    )

    accept = request.headers.get("Accept", "")
    wants_turtle = "text/turtle" in accept or request.args.get("format") == "turtle"

    if wants_turtle:
        return turtle_response(
            triples=triples,
            total=total,
            subject_raw=subject_raw,
            predicate_raw=predicate_raw,
            object_raw=object_raw,
            page=page,
            page_size=page_size
        )

    return html_response(
        triples=triples,
        total=total,
        subject_raw=subject_raw,
        predicate_raw=predicate_raw,
        object_raw=object_raw,
        page=page,
        page_size=page_size
    )


def turtle_response(triples, total, subject_raw, predicate_raw, object_raw, page, page_size):
    base_url = request.base_url

    lines = [
        "@prefix void: <http://rdfs.org/ns/void#> .",
        "@prefix hydra: <http://www.w3.org/ns/hydra/core#> .",
        "",
        f"<{base_url}> hydra:search [",
        f'  hydra:template "{base_url}' + '{?subject,predicate,object,page,page_size}" ;',
        '  hydra:mapping [ hydra:variable "subject" ] ;',
        '  hydra:mapping [ hydra:variable "predicate" ] ;',
        '  hydra:mapping [ hydra:variable "object" ]',
        "] .",
        ""
    ]

    if total is not None:
        lines.insert(3, f"<{base_url}> void:triples {total} .")

    for subject, predicate, object_ in triples:
        lines.append(
            f"{term_to_turtle(subject)} "
            f"{term_to_turtle(predicate)} "
            f"{term_to_turtle(object_)} ."
        )

    return Response("\n".join(lines), mimetype="text/turtle")


def html_response(triples, total, subject_raw, predicate_raw, object_raw, page, page_size):
    rows = "\n".join(
        "<tr>"
        f"<td><code>{escape(term_to_turtle(subject))}</code></td>"
        f"<td><code>{escape(term_to_turtle(predicate))}</code></td>"
        f"<td><code>{escape(term_to_turtle(object_))}</code></td>"
        "</tr>"
        for subject, predicate, object_ in triples
    )

    next_page_url = url_for(
        "fragment",
        subject=subject_raw,
        predicate=predicate_raw,
        object=object_raw,
        page=page + 1,
        page_size=page_size
    )

    turtle_url = url_for(
        "fragment",
        subject=subject_raw,
        predicate=predicate_raw,
        object=object_raw,
        page=page,
        page_size=page_size,
        format="turtle"
    )

    html = f"""
    <!doctype html>
    <html lang="lv">
    <head>
        <meta charset="utf-8">
        <title>Tautība Linked Data Fragments</title>
        <style>
            body {{
                font-family: Arial, sans-serif;
                margin: 32px;
                line-height: 1.5;
            }}

            input {{
                width: 900px;
                max-width: 100%;
                padding: 4px;
            }}

            table {{
                border-collapse: collapse;
                margin-top: 24px;
                width: 100%;
            }}

            th, td {{
                border: 1px solid #999;
                padding: 6px;
                vertical-align: top;
                word-break: break-all;
            }}

            th {{
                background: #f2f2f2;
            }}

            code {{
                font-family: Consolas, monospace;
                font-size: 13px;
            }}
        </style>
    </head>
    <body>
        <h1>Linked Data Fragments server</h1>
        <h2>Iedzīvotāju skaits pēc tautības</h2>

        <form method="get">
            <p>
                <label>
                    subject:
                    <input name="subject" value="{escape(subject_raw)}">
                </label>
            </p>

            <p>
                <label>
                    predicate:
                    <input name="predicate" value="{escape(predicate_raw)}">
                </label>
            </p>

            <p>
                <label>
                    object:
                    <input name="object" value="{escape(object_raw)}">
                </label>
            </p>

            <button type="submit">Search</button>
        </form>

        <p>
            Matches for triple pattern:
            <strong>{total if total is not None else "not counted"}</strong>
        </p>

        <p>Page: {page}</p>
        <p>Page size: {page_size}</p>

        <p>
            <a href="{next_page_url}">Next page</a>
        </p>

        <p>
            <a href="{turtle_url}">View as Turtle</a>
        </p>

        <table>
            <tr>
                <th>Subject</th>
                <th>Predicate</th>
                <th>Object</th>
            </tr>
            {rows}
        </table>
    </body>
    </html>
    """

    return Response(html, mimetype="text/html")


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000)
