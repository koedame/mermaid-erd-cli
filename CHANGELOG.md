# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- "Download PNG File" on a large diagram no longer saves an empty image without saying
  so. A canvas past the browser's limits draws nothing, so the PNG is now scaled down to
  fit (16384 px a side, 100 million pixels, proportions kept), and an export that still
  cannot be encoded shows the usual error.
- The downloaded SVG and PNG now carry the background the viewer shows. They were
  transparent, so the light grey relation lines nearly vanished on a white page.

### Changed

- When MySQL 8 refuses a login without TLS (`caching_sha2_password` needs the server's
  public key, which `mysql2` no longer fetches over a plain connection), the error now
  says what to do next: connect over TLS, or add `allowPublicKeyRetrieval=true` for a
  throwaway database on a trusted network. All READMEs have a "Connecting to MySQL 8"
  section. `allowPublicKeyRetrieval` stays off by default.

## [0.3.2] - 2026-12-11

### Changed

- In the viewer, a two-finger swipe on a trackpad now moves the diagram instead of
  zooming it. Pinching still zooms (Safari's pinch gesture is handled too), and so
  does the mouse wheel. Because a mouse with smooth scrolling (such as a Magic
  Mouse) is indistinguishable from a trackpad, a "Two-Finger Scroll" switch beside
  the controls hint lets two-finger scrolling zoom instead; the choice is remembered
  in the browser.
- One mouse wheel notch now zooms by the same amount on every OS and browser. The
  zoom used to be proportional to the wheel delta, so a notch on a Mac (a delta of 4)
  moved the diagram by well under 1%.

### Fixed

- An absolute `--out` that names the current directory by another path (a
  shell's `$PWD` after `cd` through a symbolic link, or `/tmp` on macOS) is now
  checked like a relative one: a symbolic link in a directory below the current
  directory makes the run fail instead of being followed.
- An absolute `--out` that reaches a directory below the current directory through
  a symbolic link outside it is now checked the same way: the links on the way are
  resolved one at a time, and a symbolic link below the current directory makes
  the run fail instead of being followed.
- Control characters in table names and comments are written as a space, so the
  Mermaid and JSON output carries none of them.

### Documentation

- The README's Docker section now lists the Debian packages in the image that are
  under the LGPL/GPL and says where to get their license texts and source.

## [0.3.1] - 2026-11-29

### Security

- The viewer no longer bundles the Tailwind Play CDN script. Its upstream does
  not offer it under an open-source license, so it could not be redistributed
  under this package's MIT License. The package and every generated HTML now carry a
  stylesheet built from the viewer's markup with the Tailwind CSS command-line
  tool (MIT), and the viewer looks the same. Versions 0.1.0 to 0.3.0 contain the
  script; use 0.3.1 or later.
- The viewer no longer turns HTML in a column comment or relationship label
  into real elements. Mermaid's ER renderer drew those labels as HTML, so a
  comment such as `<img src=...>` produced an `<img>` that made the browser
  fetch the URL; labels are now drawn as plain SVG text (`htmlLabels: false`).
- `--serve` answers 403 to a request whose `Host` header is not `localhost`,
  `127.0.0.1`, `[::1]` or the `--host` address (any IP address when bound to
  `0.0.0.0`), so a web page cannot read the schema through DNS rebinding. The
  response also carries `X-Content-Type-Options: nosniff`.

### Changed

- Raise the minimum supported Node.js to 22.12 and drop end-of-life Node 20.
- The output file is no longer written through a symbolic link. When the
  `--out` path (or the default `erd/index.html`), or a directory between the
  current directory and it, is a symbolic link, the run now fails and what the
  link points to is left as it is.
- A run of `%` in a table name, column name or comment is now written as a
  single `%` in the viewer and in the Mermaid and JSON output.
- Reading a SQL dump with many unclosed `CREATE TABLE` bodies now takes time in
  proportion to its size; it used to slow down with the square of the size.
- The bundled Mermaid is now 11.17.2 (it was 11.15.0) and Vue 3.5.44 (it was
  3.2.40). The Audit workflow now also checks these two versions, which are
  files and not npm dependencies.
- `--config` now fails when the named file is missing or unreadable, instead of
  falling back to the default ignore list. An unreadable `mermaid-erd.yml` found
  in the current directory also fails; only an absent one is skipped.
- The stylesheet is now built with Tailwind CSS 4 (it was 3.1.8). The viewer looks
  the same; the build no longer depends on packages with an unpatched advisory.

### Added

- Every generated HTML file starts with a comment carrying this package's license
  and the copyright notice and license text of everything bundled in it (Mermaid
  and its dependencies, Vue, Tailwind CSS, Heroicons), and `assets/vendor/LICENSES.md`
  lists them. Mermaid's dependencies are MIT, ISC, BSD-3-Clause, Apache-2.0 and a
  few others, not only MIT as the file said before. The list is generated by
  `scripts/licenses/generate.mjs`.
- The Docker image includes `LICENSE`.
- The end-to-end check asserts that the viewer makes no request outside
  `file:`/`data:` and that markup in table names, column names, comments and
  `--title` stays inert.

## [0.3.0] - 2026-05-28

### Added

- Docker image for running the CLI without a local Node install. It is a
  distroless, non-root runtime that bundles all three database drivers, built
  from a `Dockerfile` and published per release to GitHub Container Registry
  (`ghcr.io/koedame/mermaid-erd-cli`) and Docker Hub (`koedame/mermaid-erd-cli`).
  The README documents volume mounts, reaching a host database, and serving the
  viewer.

### Changed

- The database drivers (`pg`, `mysql2`, `better-sqlite3`) are now declared only
  in `optionalDependencies` instead of being duplicated in `devDependencies`, so
  `npm ci --omit=dev` keeps them. No change for `npm install` users.

## [0.2.0] - 2026-05-27

### Added

- `--port` and `--host` to control the address `--serve` listens on (defaults:
  random port, loopback).

### Changed

- Raise the minimum supported Node.js to 20.19 and drop end-of-life Node 18.

## [0.1.0] - 2026-05-27

### Added

- Generate a Mermaid ERD from a live database (PostgreSQL, MySQL, SQLite) by
  introspecting the schema and deriving relationships from foreign keys.
- Generate from a schema dump without a connection: Rails `schema.rb` and SQL
  DDL (`CREATE TABLE` / `ALTER TABLE ... FOREIGN KEY`, pg_dump style).
- Output formats: self-contained HTML viewer, raw Mermaid text, and JSON.
- Stream Mermaid/JSON to stdout (`--format mermaid|json`, or `--out -`) for
  piping into other tools.
- `--serve` to view the HTML over HTTP; `--ignore-tables` and `mermaid-erd.yml`
  config for excluding tables.
- `--pg-schema <name>` to introspect a non-`public` PostgreSQL schema.
- HTML viewer UI translated into 9 languages (English, Japanese, Chinese,
  Korean, Spanish, French, German, Portuguese, Russian), auto-detected from the
  browser language with a manual selector.

[0.3.2]: https://github.com/koedame/mermaid-erd-cli/releases/tag/v0.3.2
[0.3.1]: https://github.com/koedame/mermaid-erd-cli/releases/tag/v0.3.1
[0.3.0]: https://github.com/koedame/mermaid-erd-cli/releases/tag/v0.3.0
[0.2.0]: https://github.com/koedame/mermaid-erd-cli/releases/tag/v0.2.0
[0.1.0]: https://github.com/koedame/mermaid-erd-cli/releases/tag/v0.1.0
