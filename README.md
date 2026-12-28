[English](./README.md) | [日本語](./README.ja.md) | [简体中文](./README.zh.md) | [한국어](./README.ko.md) | [Español](./README.es.md) | [Français](./README.fr.md) | [Deutsch](./README.de.md) | [Português](./README.pt.md) | [Русский](./README.ru.md)

<div align="center">

# mermaid-erd-cli

**Generate a [Mermaid](https://mermaid.js.org/) ER diagram from a live database or a schema dump — no ORM or framework required.**

<a href="https://koedame.github.io/mermaid-erd-cli/#eyJzZWxlY3RNb2RlbHMiOlsidGVhbXMiLCJ1c2VycyIsInBvc3RzIiwiY29tbWVudHMiLCJ0YWdzIiwicG9zdF90YWdzIl0sImlzUHJldmlld1JlbGF0aW9ucyI6ZmFsc2UsImlzU2hvd1JlbGF0aW9uQ29tbWVudCI6ZmFsc2UsImlzU2hvd0tleSI6dHJ1ZSwiaXNTaG93Q29tbWVudCI6ZmFsc2UsImlzSGlkZUNvbHVtbnMiOmZhbHNlfQ=="><img alt="The mermaid-erd-cli HTML viewer showing six tables of a sample blog schema and the foreign-key relations between them" src="https://raw.githubusercontent.com/koedame/mermaid-erd-cli/main/docs/images/hero.png" width="800"></a>

[![CI](https://github.com/koedame/mermaid-erd-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/koedame/mermaid-erd-cli/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/mermaid-erd-cli?color=336699)](https://www.npmjs.com/package/mermaid-erd-cli)
![Node.js 22.12+](https://img.shields.io/badge/node-%E2%89%A522.12-336699)
[![License: MIT](https://img.shields.io/badge/license-MIT-336699)](./LICENSE)

[Live demo](https://koedame.github.io/mermaid-erd-cli/#eyJzZWxlY3RNb2RlbHMiOlsidGVhbXMiLCJ1c2VycyIsInBvc3RzIiwiY29tbWVudHMiLCJ0YWdzIiwicG9zdF90YWdzIl0sImlzUHJldmlld1JlbGF0aW9ucyI6ZmFsc2UsImlzU2hvd1JlbGF0aW9uQ29tbWVudCI6ZmFsc2UsImlzU2hvd0tleSI6dHJ1ZSwiaXNTaG93Q29tbWVudCI6ZmFsc2UsImlzSGlkZUNvbHVtbnMiOmZhbHNlfQ==) · [Quick start](#quick-start) · [Usage](#usage) · [Docker](#docker) · [Options](#options)

</div>

mermaid-erd-cli introspects your schema (tables, columns, primary keys, foreign keys, comments)
and can output either:

- a single self-contained **HTML viewer** (Mermaid, Vue, Tailwind bundled inline, offline-capable) where you pick tables and export SVG/PNG, or
- raw **Mermaid** text / **JSON** to **stdout**, so it composes with other tools.

Relationships are derived from foreign keys: the referenced table is the "one" side
and the table holding the foreign key is the "many" side. A `NOT NULL` foreign key
renders as a mandatory relation (`||--o{`); a nullable one renders as optional
(`|o--o{`).

## Highlights

- **Three live databases, two dump formats.** PostgreSQL, MySQL and SQLite directly; Rails `schema.rb` and SQL DDL files with no database connection and no driver.
- **One self-contained HTML file.** Mermaid, Vue and Tailwind are bundled inline, so the viewer works offline — pick tables, then export SVG or PNG.
- **Pipes into anything.** `--format mermaid` and `--format json` write to stdout.
- **Runs from a container.** A distroless Docker image bundles all three drivers (GHCR and Docker Hub).
- **Viewer in 9 languages.** English, 日本語, 简体中文, 한국어, Español, Français, Deutsch, Português and Русский.

## Quick start

Requires Node.js 22.12 or later. `npx` fetches the CLI, so there is nothing to install first:

```bash
npx mermaid-erd-cli --schema ./db/schema.rb
```

This writes `erd/index.html` — open it in a browser, pick tables in the sidebar, and export SVG or PNG. To read a live database instead, pass `--db "postgres://user:pass@localhost:5432/mydb"` (or a SQLite file path). More examples are under [Usage](#usage).

## Usage

```bash
# Interactive HTML viewer (default → erd/index.html)
npx mermaid-erd-cli --db "postgres://user:pass@localhost:5432/mydb"
npx mermaid-erd-cli --db ./dev.sqlite3
npx mermaid-erd-cli --db ./dev.sqlite3 --serve        # serve over HTTP (random port)
npx mermaid-erd-cli --db ./dev.sqlite3 --serve --port 5173   # serve on a fixed port

# Schema dumps — no database connection needed
npx mermaid-erd-cli --schema ./db/schema.rb           # Rails schema.rb
npx mermaid-erd-cli --schema ./dump.sql               # SQL DDL (CREATE TABLE ...)

# Stream Mermaid / JSON to stdout (pipe into anything)
npx mermaid-erd-cli --db ./dev.sqlite3 --format mermaid           # erDiagram text
npx mermaid-erd-cli --db ./dev.sqlite3 --format mermaid > er.mmd
npx mermaid-erd-cli --schema schema.rb --format mermaid | mmdc -i - -o er.svg
npx mermaid-erd-cli --db ./dev.sqlite3 --format json | jq '.Models[].TableName'
```

Use `--out -` to force any format (including HTML) to stdout.

The generated HTML, and the output of `--format json` and `--format mermaid`, contains your database schema: table and column names and types, comments, and relationships. Share or host it only as widely as you would share the schema itself.

### Supported databases

The driver for your database is loaded only when needed, so install just the one you use:

| Source | Driver package |
| --- | --- |
| PostgreSQL | `pg` |
| MySQL | `mysql2` |
| SQLite | `better-sqlite3` |

Schema-dump parsing (`--schema`) needs no driver at all.

### Connecting to MySQL 8

MySQL 8 logs in with `caching_sha2_password`. Over a connection without TLS, the `mysql2` driver refuses to fetch the server's public key, because anyone on the network path could substitute their own key and recover the password. The connection then fails with `Server requested authentication using caching_sha2_password ... allowPublicKeyRetrieval`. Pick one of these:

- **Use TLS (preferred).** Add `ssl` to the URL. `?ssl=%7B%7D` (that is, `{}`) turns TLS on and checks the server certificate against the CAs your system trusts. A server with a self-signed certificate (MySQL's default) fails that check; `?ssl={"rejectUnauthorized":false}` still encrypts the connection but does not verify who answers.
- **Allow public key retrieval.** Add `?allowPublicKeyRetrieval=true`, only for a throwaway database on a network you trust, such as a local development container. On an untrusted network it lets an attacker in the path recover the password.

```bash
npx mermaid-erd-cli --db "mysql://user:pass@db.example.com:3306/mydb?ssl=%7B%7D"
npx mermaid-erd-cli --db 'mysql://user:pass@localhost:3306/mydb?ssl={"rejectUnauthorized":false}'
```

## Docker

Prebuilt images are published for each release to GitHub Container Registry and
Docker Hub. The runtime is a minimal, distroless image that bundles all three
database drivers, so live introspection works without installing anything else.

```bash
docker pull ghcr.io/koedame/mermaid-erd-cli   # or: docker pull koedame/mermaid-erd-cli
```

The container works in `/work`; mount the directory you want to read from and
write to there. The examples use the GHCR image — substitute
`koedame/mermaid-erd-cli` for Docker Hub.

```bash
# Schema dump in the current directory -> erd/index.html beside it
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:/work" \
  ghcr.io/koedame/mermaid-erd-cli --schema schema.rb

# Mermaid / JSON to stdout
docker run --rm -v "$PWD:/work" ghcr.io/koedame/mermaid-erd-cli --schema dump.sql --format mermaid

# Live SQLite file
docker run --rm -v "$PWD:/work" ghcr.io/koedame/mermaid-erd-cli --db /work/dev.sqlite3 --format mermaid
```

The image runs as a non-root user, so add `-u "$(id -u):$(id -g)"` when it
writes to a host directory you own (as in the first example); stdout-only
commands don't need it.

To reach a database running on the host, remember that `localhost` inside the
container is the container itself. Use `host.docker.internal` (Docker Desktop)
or `--network host` (Linux):

```bash
docker run --rm --network host ghcr.io/koedame/mermaid-erd-cli \
  --db "postgres://user:pass@localhost:5432/mydb" --format mermaid
```

To serve the viewer, bind to `0.0.0.0` inside the container and publish the
port — it stays reachable only through the port you publish:

```bash
docker run --rm -p 8080:8080 -v "$PWD:/work" ghcr.io/koedame/mermaid-erd-cli \
  --db /work/dev.sqlite3 --serve --host 0.0.0.0 --port 8080
# then open http://localhost:8080
```

To build the image yourself instead of pulling it:

```bash
docker build -t mermaid-erd-cli .
docker run --rm -v "$PWD:/work" mermaid-erd-cli --schema schema.rb
```

### Open-source components in the image

The image is built on Debian 12 distroless (`gcr.io/distroless/nodejs22-debian12`) and so contains Debian packages that are not covered by this project's MIT License: glibc (LGPL-2.1+) and libstdc++, libgcc and libgomp (GPL-3+ with the GCC Runtime Library Exception). The full license text of each package is in the image at `/usr/share/doc/<package>/copyright` (Node.js's own license is at `/nodejs/LICENSE`). The corresponding source is available as Debian source packages (`glibc`, `gcc-12`, and others) from <https://sources.debian.org/> and <https://snapshot.debian.org/>. The exact package versions in a given image are recorded in `/var/lib/dpkg/status.d/`.

## Options

| Option | Description | Default |
| --- | --- | --- |
| `--db <url>` | Connection URL or SQLite path | — |
| `--schema <path>` | Schema dump (`.rb` Rails schema, `.sql` DDL) | — |
| `--pg-schema <name>` | PostgreSQL schema to introspect | `public` |
| `--format <html\|mermaid\|json>` | Output format (`mmd` is an alias for `mermaid`) | `html` |
| `--out <path>` | Output path; `-` means stdout. The run fails instead of following a symbolic link at the path or at a directory between the current directory and the path | `erd/index.html` (html); stdout (mermaid/json) |
| `--serve` | Render HTML and serve it over HTTP | off |
| `--port <number>` | Port to listen on with `--serve` | random |
| `--host <address>` | Address to bind with `--serve`. `0.0.0.0` exposes your full schema on every network interface — use only on trusted networks | `127.0.0.1` |
| `--ignore-tables <patterns>` | Comma-separated regex patterns to exclude | `^schema_migrations$,^ar_internal_metadata$` |
| `--config <path>` | Config file path. Fails if the file named here cannot be read | `mermaid-erd.yml` (optional) |
| `--title <name>` | Title shown in the HTML viewer | `Database` |

You can also keep ignore patterns in a `mermaid-erd.yml`:

```yaml
ignore_tables:
  - "^schema_migrations$"
  - "_old$"
```

When `--config` is not given, `mermaid-erd.yml` in the current directory is read if it exists.
The patterns are regular expressions and are run as written, so a pathological pattern can make
the tool hang. Don't run it in a directory whose `mermaid-erd.yml` you don't trust.

## Development

```bash
npm install
npm run build      # compile TypeScript to dist/
npm test           # unit + integration tests (vitest)
npm run e2e        # headless-browser check of the generated viewer
```

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for how to set up, what a pull request should include, and how contributions are licensed (MIT, no CLA).

## Acknowledgements

The HTML viewer and the vendored front-end libraries are derived from
[rails-mermaid_erd](https://github.com/koedame/rails-mermaid_erd) (MIT, [LICENSE](./assets/LICENSE.rails-mermaid_erd)). This
project keeps the same viewer and `SCHEMA_DATA` contract, replacing the
Rails/ActiveRecord extraction with direct database introspection and schema-dump
parsing. The bundled Mermaid and Vue builds and the stylesheet built with Tailwind CSS are
redistributed under their own licenses (MIT, ISC, BSD-3-Clause, Apache-2.0 and a few
others). Their copyright notices and license texts are in [`assets/vendor/LICENSES.md`](./assets/vendor/LICENSES.md)
and at the top of every generated HTML file.

## Trademarks

This project is not affiliated with, endorsed by, or sponsored by the Mermaid project or Mermaid Chart Inc. Mermaid Chart Inc. has registered or applied for the trademarks MERMAID CHART and MERMAID in the United States. PostgreSQL, MySQL, SQLite, Docker, and all other trademarks are the property of their respective owners.

## License

MIT — see [LICENSE](./LICENSE).
