[English](./README.md) | [日本語](./README.ja.md) | [简体中文](./README.zh.md) | [한국어](./README.ko.md) | [Español](./README.es.md) | [Français](./README.fr.md) | [Deutsch](./README.de.md) | [Português](./README.pt.md) | [Русский](./README.ru.md)

<div align="center">

# mermaid-erd-cli

**Erzeugt ein [Mermaid](https://mermaid.js.org/)-ER-Diagramm aus einer aktiven Datenbank oder einem Schema-Dump – ohne ORM oder Framework.**

<a href="https://koedame.github.io/mermaid-erd-cli/#eyJzZWxlY3RNb2RlbHMiOlsidGVhbXMiLCJ1c2VycyIsInBvc3RzIiwiY29tbWVudHMiLCJ0YWdzIiwicG9zdF90YWdzIl0sImlzUHJldmlld1JlbGF0aW9ucyI6ZmFsc2UsImlzU2hvd1JlbGF0aW9uQ29tbWVudCI6ZmFsc2UsImlzU2hvd0tleSI6dHJ1ZSwiaXNTaG93Q29tbWVudCI6ZmFsc2UsImlzSGlkZUNvbHVtbnMiOmZhbHNlfQ=="><img alt="Der HTML-Viewer von mermaid-erd-cli mit sechs Tabellen eines Beispiel-Blog-Schemas und den Fremdschlüssel-Beziehungen zwischen ihnen" src="https://raw.githubusercontent.com/koedame/mermaid-erd-cli/main/docs/images/hero.png" width="800"></a>

[![CI](https://github.com/koedame/mermaid-erd-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/koedame/mermaid-erd-cli/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/mermaid-erd-cli?color=336699)](https://www.npmjs.com/package/mermaid-erd-cli)
![Node.js 22.12+](https://img.shields.io/badge/node-%E2%89%A522.12-336699)
[![License: MIT](https://img.shields.io/badge/license-MIT-336699)](./LICENSE)

[Live-Demo](https://koedame.github.io/mermaid-erd-cli/#eyJzZWxlY3RNb2RlbHMiOlsidGVhbXMiLCJ1c2VycyIsInBvc3RzIiwiY29tbWVudHMiLCJ0YWdzIiwicG9zdF90YWdzIl0sImlzUHJldmlld1JlbGF0aW9ucyI6ZmFsc2UsImlzU2hvd1JlbGF0aW9uQ29tbWVudCI6ZmFsc2UsImlzU2hvd0tleSI6dHJ1ZSwiaXNTaG93Q29tbWVudCI6ZmFsc2UsImlzSGlkZUNvbHVtbnMiOmZhbHNlfQ==) · [Schnellstart](#schnellstart) · [Verwendung](#verwendung) · [Docker](#docker) · [Optionen](#optionen)

</div>

Es untersucht (introspiziert) Ihr Schema (Tabellen, Spalten, Primärschlüssel, Fremdschlüssel, Kommentare) und kann wahlweise Folgendes ausgeben:

- einen einzelnen, eigenständigen **HTML-Viewer** (Mermaid, Vue und Tailwind inline gebündelt, offline nutzbar), in dem Sie Tabellen auswählen und als SVG/PNG exportieren, oder
- rohen **Mermaid**-Text / **JSON** auf die **Standardausgabe**, sodass er sich mit anderen Werkzeugen kombinieren lässt.

Beziehungen werden aus Fremdschlüsseln abgeleitet: Die referenzierte Tabelle ist die „Eins“-Seite, die Tabelle mit dem Fremdschlüssel die „Viele“-Seite. Ein `NOT NULL`-Fremdschlüssel wird als verpflichtende Beziehung (`||--o{`) dargestellt, ein nullbarer als optionale (`|o--o{`).

## Highlights

- **Drei Live-Datenbanken, zwei Dump-Formate.** PostgreSQL, MySQL und SQLite direkt; Rails-`schema.rb` und SQL-DDL-Dateien ohne Datenbankverbindung und ohne Treiber.
- **Eine einzige eigenständige HTML-Datei.** Mermaid, Vue und Tailwind sind inline gebündelt, der Viewer läuft also offline: Tabellen auswählen, dann als SVG oder PNG exportieren.
- **Lässt sich in jede Pipe einhängen.** `--format mermaid` und `--format json` schreiben auf die Standardausgabe.
- **Läuft im Container.** Ein Distroless-Docker-Image bündelt alle drei Treiber (GHCR und Docker Hub).
- **Viewer in 9 Sprachen.** English, 日本語, 简体中文, 한국어, Español, Français, Deutsch, Português und Русский.

## Schnellstart

Erfordert Node.js 22.12 oder neuer. `npx` lädt die CLI, es muss also nichts vorab installiert werden:

```bash
npx mermaid-erd-cli --schema ./db/schema.rb
```

Das schreibt `erd/index.html` – im Browser öffnen, in der Seitenleiste Tabellen auswählen und als SVG oder PNG exportieren. Für eine Live-Datenbank übergeben Sie stattdessen `--db "postgres://user:pass@localhost:5432/mydb"` (oder einen SQLite-Dateipfad). Weitere Beispiele stehen unter [Verwendung](#verwendung).

## Verwendung

```bash
# Interaktiver HTML-Viewer (Standard → erd/index.html)
npx mermaid-erd-cli --db "postgres://user:pass@localhost:5432/mydb"
npx mermaid-erd-cli --db ./dev.sqlite3
npx mermaid-erd-cli --db ./dev.sqlite3 --serve        # über HTTP bereitstellen (zufälliger Port)
npx mermaid-erd-cli --db ./dev.sqlite3 --serve --port 5173   # auf einem festen Port bereitstellen

# Schema-Dumps – keine Datenbankverbindung nötig
npx mermaid-erd-cli --schema ./db/schema.rb           # Rails schema.rb
npx mermaid-erd-cli --schema ./dump.sql               # SQL-DDL (CREATE TABLE ...)

# Mermaid / JSON auf die Standardausgabe schreiben (in alles weiterleitbar)
npx mermaid-erd-cli --db ./dev.sqlite3 --format mermaid           # erDiagram-Text
npx mermaid-erd-cli --db ./dev.sqlite3 --format mermaid > er.mmd
npx mermaid-erd-cli --schema schema.rb --format mermaid | mmdc -i - -o er.svg
npx mermaid-erd-cli --db ./dev.sqlite3 --format json | jq '.Models[].TableName'
```

Mit `--out -` erzwingen Sie jede Ausgabe (auch HTML) auf die Standardausgabe.

Das erzeugte HTML sowie die Ausgabe von `--format json` und `--format mermaid` enthalten das Schema Ihrer Datenbank, einschließlich Tabellen- und Spaltennamen, Typen, Kommentaren und Beziehungen. Geben Sie sie nur in dem Kreis weiter oder hosten Sie sie nur dort, in dem Sie auch das Schema selbst teilen würden.

### Unterstützte Datenbanken

Der Treiber für Ihre Datenbank wird nur bei Bedarf geladen – installieren Sie also nur den, den Sie verwenden:

| Quelle | Treiberpaket |
| --- | --- |
| PostgreSQL | `pg` |
| MySQL | `mysql2` |
| SQLite | `better-sqlite3` |

Das Parsen von Schema-Dumps (`--schema`) benötigt gar keinen Treiber.

### Verbindung zu MySQL 8

MySQL 8 meldet sich mit `caching_sha2_password` an. Über eine Verbindung ohne TLS weigert sich der Treiber `mysql2`, den öffentlichen Schlüssel des Servers abzurufen, weil jeder auf dem Netzwerkpfad ihn durch seinen eigenen ersetzen und das Passwort wiederherstellen könnte. Die Verbindung scheitert dann mit `Server requested authentication using caching_sha2_password ... allowPublicKeyRetrieval`. Wähle eine der folgenden Möglichkeiten:

- **TLS verwenden (empfohlen).** Hänge `ssl` an die URL an. `?ssl=%7B%7D` (also `{}`) aktiviert TLS und prüft das Serverzertifikat gegen die CAs, denen dein System vertraut. Ein Server mit selbstsigniertem Zertifikat (der MySQL-Standard) besteht diese Prüfung nicht; `?ssl={"rejectUnauthorized":false}` verschlüsselt die Verbindung, prüft aber nicht, wer antwortet.
- **Abruf des öffentlichen Schlüssels erlauben.** Hänge `?allowPublicKeyRetrieval=true` an, nur für eine Wegwerf-Datenbank in einem vertrauenswürdigen Netzwerk, etwa einen lokalen Entwicklungscontainer. In einem nicht vertrauenswürdigen Netzwerk kann ein Angreifer auf dem Pfad das Passwort wiederherstellen.

```bash
npx mermaid-erd-cli --db "mysql://user:pass@db.example.com:3306/mydb?ssl=%7B%7D"
npx mermaid-erd-cli --db 'mysql://user:pass@localhost:3306/mydb?ssl={"rejectUnauthorized":false}'
```

## Docker

Vorgefertigte Images werden mit jedem Release in der GitHub Container Registry
und auf Docker Hub veröffentlicht. Die Laufzeit ist ein minimales, distroless
Image, das alle drei Datenbanktreiber enthält, sodass die Live-Introspektion
ohne weitere Installation funktioniert.

```bash
docker pull ghcr.io/koedame/mermaid-erd-cli   # oder: docker pull koedame/mermaid-erd-cli
```

Der Container arbeitet in `/work`; mounten Sie dorthin das Verzeichnis, das Sie
lesen und beschreiben möchten. Die Beispiele verwenden das GHCR-Image — ersetzen
Sie `ghcr.io/koedame/mermaid-erd-cli` durch `koedame/mermaid-erd-cli` für
Docker Hub.

```bash
# Schema-Dump im aktuellen Verzeichnis -> erd/index.html daneben
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:/work" \
  ghcr.io/koedame/mermaid-erd-cli --schema schema.rb

# Mermaid / JSON auf die Standardausgabe
docker run --rm -v "$PWD:/work" ghcr.io/koedame/mermaid-erd-cli --schema dump.sql --format mermaid

# Live-SQLite-Datei
docker run --rm -v "$PWD:/work" ghcr.io/koedame/mermaid-erd-cli --db /work/dev.sqlite3 --format mermaid
```

Das Image läuft als Nicht-Root-Benutzer; fügen Sie daher `-u "$(id -u):$(id -g)"`
hinzu, wenn es in ein Host-Verzeichnis schreibt, das Ihnen gehört (wie im ersten
Beispiel); Befehle, die nur auf die Standardausgabe schreiben, benötigen dies
nicht.

Um eine auf dem Host laufende Datenbank zu erreichen, beachten Sie, dass
`localhost` innerhalb des Containers der Container selbst ist. Verwenden Sie
`host.docker.internal` (Docker Desktop) oder `--network host` (Linux):

```bash
docker run --rm --network host ghcr.io/koedame/mermaid-erd-cli \
  --db "postgres://user:pass@localhost:5432/mydb" --format mermaid
```

Um den Viewer bereitzustellen, binden Sie im Container an `0.0.0.0` und
veröffentlichen Sie den Port – er bleibt nur über den veröffentlichten Port
erreichbar:

```bash
docker run --rm -p 8080:8080 -v "$PWD:/work" ghcr.io/koedame/mermaid-erd-cli \
  --db /work/dev.sqlite3 --serve --host 0.0.0.0 --port 8080
# dann http://localhost:8080 öffnen
```

Um das Image selbst zu bauen, anstatt es herunterzuladen:

```bash
docker build -t mermaid-erd-cli .
docker run --rm -v "$PWD:/work" mermaid-erd-cli --schema schema.rb
```

### Open-Source-Komponenten im Image

Das Image basiert auf Debian 12 distroless (`gcr.io/distroless/nodejs22-debian12`) und enthält daher Debian-Pakete, die nicht unter der MIT-Lizenz dieses Projekts stehen: glibc (LGPL-2.1+) sowie libstdc++, libgcc und libgomp (GPL-3+ mit GCC Runtime Library Exception). Der vollständige Lizenztext jedes Pakets liegt im Image unter `/usr/share/doc/<Paketname>/copyright` (die Lizenz von Node.js selbst unter `/nodejs/LICENSE`). Den passenden Quellcode gibt es als Debian-Quellpakete (`glibc`, `gcc-12` und weitere) unter <https://sources.debian.org/> und <https://snapshot.debian.org/>. Die genauen Paketversionen eines Images stehen in `/var/lib/dpkg/status.d/`.

## Optionen

| Option | Beschreibung | Standard |
| --- | --- | --- |
| `--db <url>` | Verbindungs-URL oder SQLite-Pfad | — |
| `--schema <path>` | Schema-Dump (`.rb` Rails-Schema, `.sql` DDL) | — |
| `--pg-schema <name>` | Zu introspizierendes PostgreSQL-Schema | `public` |
| `--format <html\|mermaid\|json>` | Ausgabeformat (`mmd` ist ein Alias für `mermaid`) | `html` |
| `--out <path>` | Ausgabepfad; `-` bedeutet Standardausgabe | `erd/index.html` (html); Standardausgabe (mermaid/json) |
| `--serve` | HTML rendern und über HTTP bereitstellen | aus |
| `--port <number>` | Port, auf dem `--serve` lauscht | zufällig |
| `--host <address>` | Adresse, an die `--serve` bindet. `0.0.0.0` macht das vollständige Schema auf allen Netzwerkschnittstellen zugänglich — nur in vertrauenswürdigen Netzwerken verwenden | `127.0.0.1` |
| `--ignore-tables <patterns>` | Komma-getrennte Regex-Muster zum Ausschließen | `^schema_migrations$,^ar_internal_metadata$` |
| `--config <path>` | Pfad zur Konfigurationsdatei | `mermaid-erd.yml` |
| `--title <name>` | Im HTML-Viewer angezeigter Titel | `Database` |

Ausschlussmuster können Sie auch in einer `mermaid-erd.yml` ablegen:

```yaml
ignore_tables:
  - "^schema_migrations$"
  - "_old$"
```

## Entwicklung

```bash
npm install
npm run build      # TypeScript nach dist/ kompilieren
npm test           # Unit- und Integrationstests (vitest)
npm run e2e        # Headless-Browser-Prüfung des erzeugten Viewers
```

## Danksagung

Der HTML-Viewer und die mitgelieferten Frontend-Bibliotheken stammen von [rails-mermaid_erd](https://github.com/koedame/rails-mermaid_erd) (MIT, [LICENSE](./assets/LICENSE.rails-mermaid_erd)) ab. Dieses Projekt behält denselben Viewer und den `SCHEMA_DATA`-Vertrag bei und ersetzt die Rails/ActiveRecord-Extraktion durch direkte Datenbank-Introspektion und das Parsen von Schema-Dumps. Die mitgelieferten Builds von Mermaid und Vue sowie das mit Tailwind CSS erzeugte Stylesheet werden unter ihren eigenen Lizenzen weiterverteilt (MIT, ISC, BSD-3-Clause, Apache-2.0 und einige weitere). Ihre Urheberrechtshinweise und Lizenztexte stehen in [`assets/vendor/LICENSES.md`](./assets/vendor/LICENSES.md) und am Anfang jeder erzeugten HTML-Datei.

## Marken

Dieses Projekt steht in keiner Verbindung zum Mermaid-Projekt oder zu Mermaid Chart Inc. und wird von ihnen weder unterstützt noch gesponsert. Mermaid Chart Inc. hat die Marken MERMAID CHART und MERMAID in den USA eingetragen oder angemeldet. PostgreSQL, MySQL, SQLite, Docker und alle übrigen Marken sind Eigentum ihrer jeweiligen Inhaber.

## Lizenz

MIT – siehe [LICENSE](./LICENSE).
