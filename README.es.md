[English](./README.md) | [日本語](./README.ja.md) | [简体中文](./README.zh.md) | [한국어](./README.ko.md) | [Español](./README.es.md) | [Français](./README.fr.md) | [Deutsch](./README.de.md) | [Português](./README.pt.md) | [Русский](./README.ru.md)

<div align="center">

# mermaid-erd-cli

**Genera un diagrama ER de [Mermaid](https://mermaid.js.org/) a partir de una base de datos en vivo o un volcado de esquema, sin necesidad de ORM ni framework.**

<a href="https://koedame.github.io/mermaid-erd-cli/#eyJzZWxlY3RNb2RlbHMiOlsidGVhbXMiLCJ1c2VycyIsInBvc3RzIiwiY29tbWVudHMiLCJ0YWdzIiwicG9zdF90YWdzIl0sImlzUHJldmlld1JlbGF0aW9ucyI6ZmFsc2UsImlzU2hvd1JlbGF0aW9uQ29tbWVudCI6ZmFsc2UsImlzU2hvd0tleSI6dHJ1ZSwiaXNTaG93Q29tbWVudCI6ZmFsc2UsImlzSGlkZUNvbHVtbnMiOmZhbHNlfQ=="><img alt="El visor HTML de mermaid-erd-cli mostrando seis tablas de un esquema de blog de ejemplo y las relaciones de clave foránea entre ellas" src="https://raw.githubusercontent.com/koedame/mermaid-erd-cli/main/docs/images/hero.png" width="800"></a>

[![CI](https://github.com/koedame/mermaid-erd-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/koedame/mermaid-erd-cli/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/mermaid-erd-cli?color=336699)](https://www.npmjs.com/package/mermaid-erd-cli)
![Node.js 22.12+](https://img.shields.io/badge/node-%E2%89%A522.12-336699)
[![License: MIT](https://img.shields.io/badge/license-MIT-336699)](./LICENSE)

[Demo en vivo](https://koedame.github.io/mermaid-erd-cli/#eyJzZWxlY3RNb2RlbHMiOlsidGVhbXMiLCJ1c2VycyIsInBvc3RzIiwiY29tbWVudHMiLCJ0YWdzIiwicG9zdF90YWdzIl0sImlzUHJldmlld1JlbGF0aW9ucyI6ZmFsc2UsImlzU2hvd1JlbGF0aW9uQ29tbWVudCI6ZmFsc2UsImlzU2hvd0tleSI6dHJ1ZSwiaXNTaG93Q29tbWVudCI6ZmFsc2UsImlzSGlkZUNvbHVtbnMiOmZhbHNlfQ==) · [Inicio rápido](#inicio-rápido) · [Uso](#uso) · [Docker](#docker) · [Opciones](#opciones)

</div>

Inspecciona tu esquema (tablas, columnas, claves primarias, claves foráneas, comentarios) y puede generar:

- un único **visor HTML** autocontenido (con Mermaid, Vue y Tailwind incluidos en línea, utilizable sin conexión) donde eliges las tablas y exportas a SVG/PNG, o
- texto **Mermaid** / **JSON** sin procesar a la **salida estándar**, para componerlo con otras herramientas.

Las relaciones se derivan de las claves foráneas: la tabla referenciada es el lado «uno» y la tabla que contiene la clave foránea es el lado «muchos». Una clave foránea `NOT NULL` se representa como una relación obligatoria (`||--o{`); una que admite nulos, como opcional (`|o--o{`).

## Características

- **Tres bases de datos en vivo y dos formatos de volcado.** PostgreSQL, MySQL y SQLite directamente; `schema.rb` de Rails y archivos SQL DDL sin conexión a una base de datos ni controlador.
- **Un único archivo HTML autocontenido.** Mermaid, Vue y Tailwind van incluidos en línea, así que el visor funciona sin conexión: elige tablas y exporta a SVG o PNG.
- **Se conecta con cualquier herramienta mediante tuberías.** `--format mermaid` y `--format json` escriben en la salida estándar.
- **Se ejecuta desde un contenedor.** Una imagen Docker distroless incluye los tres controladores (GHCR y Docker Hub).
- **Visor en 9 idiomas.** English, 日本語, 简体中文, 한국어, Español, Français, Deutsch, Português y Русский.

## Inicio rápido

Requiere Node.js 22.12 o posterior. `npx` descarga la CLI, así que no hay que instalar nada antes:

```bash
npx mermaid-erd-cli --schema ./db/schema.rb
```

Esto escribe `erd/index.html`: ábrelo en un navegador, elige tablas en la barra lateral y exporta a SVG o PNG. Para leer una base de datos en vivo, pasa en su lugar `--db "postgres://user:pass@localhost:5432/mydb"` (o la ruta de un archivo SQLite). Hay más ejemplos en [Uso](#uso).

## Uso

```bash
# Visor HTML interactivo (por defecto → erd/index.html)
npx mermaid-erd-cli --db "postgres://user:pass@localhost:5432/mydb"
npx mermaid-erd-cli --db ./dev.sqlite3
npx mermaid-erd-cli --db ./dev.sqlite3 --serve        # servir por HTTP (puerto aleatorio)
npx mermaid-erd-cli --db ./dev.sqlite3 --serve --port 5173   # servir en un puerto fijo

# Volcados de esquema — sin conexión a la base de datos
npx mermaid-erd-cli --schema ./db/schema.rb           # Rails schema.rb
npx mermaid-erd-cli --schema ./dump.sql               # DDL SQL (CREATE TABLE ...)

# Enviar Mermaid / JSON a la salida estándar (canalizable a cualquier cosa)
npx mermaid-erd-cli --db ./dev.sqlite3 --format mermaid           # texto erDiagram
npx mermaid-erd-cli --db ./dev.sqlite3 --format mermaid > er.mmd
npx mermaid-erd-cli --schema schema.rb --format mermaid | mmdc -i - -o er.svg
npx mermaid-erd-cli --db ./dev.sqlite3 --format json | jq '.Models[].TableName'
```

Usa `--out -` para forzar cualquier formato (incluido HTML) a la salida estándar.

El HTML generado y la salida de `--format json` y `--format mermaid` contienen el esquema de su base de datos: nombres y tipos de tablas y columnas, comentarios y relaciones. Compártalos o alójelos solo con el mismo alcance con el que compartiría el propio esquema.

### Bases de datos compatibles

El controlador de tu base de datos solo se carga cuando se necesita, así que instala únicamente el que uses:

| Origen | Paquete del controlador |
| --- | --- |
| PostgreSQL | `pg` |
| MySQL | `mysql2` |
| SQLite | `better-sqlite3` |

El análisis de volcados de esquema (`--schema`) no requiere ningún controlador.

### Conexión a MySQL 8

MySQL 8 inicia sesión con `caching_sha2_password`. En una conexión sin TLS, el controlador `mysql2` se niega a obtener la clave pública del servidor, porque cualquiera en la ruta de red podría sustituirla por la suya y recuperar la contraseña. La conexión falla entonces con `Server requested authentication using caching_sha2_password ... allowPublicKeyRetrieval`. Elige una de estas opciones:

- **Usar TLS (recomendado).** Añade `ssl` a la URL. `?ssl=%7B%7D` (es decir, `{}`) activa TLS y comprueba el certificado del servidor con las CA en las que confía tu sistema. Un servidor con certificado autofirmado (el valor por defecto de MySQL) no pasa esa comprobación; `?ssl={"rejectUnauthorized":false}` cifra la conexión, pero no verifica quién responde.
- **Permitir la obtención de la clave pública.** Añade `?allowPublicKeyRetrieval=true`, solo para una base de datos desechable en una red de confianza, como un contenedor de desarrollo local. En una red no fiable, un atacante en la ruta puede recuperar la contraseña.

```bash
npx mermaid-erd-cli --db "mysql://user:pass@db.example.com:3306/mydb?ssl=%7B%7D"
npx mermaid-erd-cli --db 'mysql://user:pass@localhost:3306/mydb?ssl={"rejectUnauthorized":false}'
```

## Docker

Las imágenes precompiladas se publican en cada lanzamiento en GitHub Container
Registry y Docker Hub. El entorno de ejecución es una imagen distroless mínima
que incluye los tres controladores de base de datos, por lo que la introspección
en vivo funciona sin instalar nada más.

```bash
docker pull ghcr.io/koedame/mermaid-erd-cli   # o: docker pull koedame/mermaid-erd-cli
```

El contenedor trabaja en `/work`; monta ahí el directorio que quieras leer y
escribir. Los ejemplos usan la imagen de GHCR — sustituye
`ghcr.io/koedame/mermaid-erd-cli` por `koedame/mermaid-erd-cli` para Docker Hub.

```bash
# Volcado de esquema en el directorio actual -> erd/index.html junto a él
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:/work" \
  ghcr.io/koedame/mermaid-erd-cli --schema schema.rb

# Mermaid / JSON a la salida estándar
docker run --rm -v "$PWD:/work" ghcr.io/koedame/mermaid-erd-cli --schema dump.sql --format mermaid

# Archivo SQLite en vivo
docker run --rm -v "$PWD:/work" ghcr.io/koedame/mermaid-erd-cli --db /work/dev.sqlite3 --format mermaid
```

La imagen se ejecuta como usuario no root, así que añade `-u "$(id -u):$(id -g)"`
cuando escriba en un directorio del host que te pertenece (como en el primer
ejemplo); los comandos que solo usan la salida estándar no lo necesitan.

Para conectarte a una base de datos que corre en el host, recuerda que
`localhost` dentro del contenedor es el propio contenedor. Usa
`host.docker.internal` (Docker Desktop) o `--network host` (Linux):

```bash
docker run --rm --network host ghcr.io/koedame/mermaid-erd-cli \
  --db "postgres://user:pass@localhost:5432/mydb" --format mermaid
```

Para servir el visor, enlaza a `0.0.0.0` dentro del contenedor y publica el
puerto: solo será accesible a través del puerto que publiques.

```bash
docker run --rm -p 8080:8080 -v "$PWD:/work" ghcr.io/koedame/mermaid-erd-cli \
  --db /work/dev.sqlite3 --serve --host 0.0.0.0 --port 8080
# luego abre http://localhost:8080
```

Para construir la imagen tú mismo en lugar de descargarla:

```bash
docker build -t mermaid-erd-cli .
docker run --rm -v "$PWD:/work" mermaid-erd-cli --schema schema.rb
```

### Componentes de código abierto en la imagen

La imagen se basa en Debian 12 distroless (`gcr.io/distroless/nodejs22-debian12`) y por eso incluye paquetes de Debian que no están cubiertos por la licencia MIT de este proyecto: glibc (LGPL-2.1+) y libstdc++, libgcc y libgomp (GPL-3+ con la GCC Runtime Library Exception). El texto completo de la licencia de cada paquete está en la imagen, en `/usr/share/doc/<paquete>/copyright` (la licencia de Node.js, en `/nodejs/LICENSE`). El código fuente correspondiente está disponible como paquetes fuente de Debian (`glibc`, `gcc-12` y otros) en <https://sources.debian.org/> y <https://snapshot.debian.org/>. Las versiones exactas de los paquetes de cada imagen constan en `/var/lib/dpkg/status.d/`.

## Opciones

| Opción | Descripción | Por defecto |
| --- | --- | --- |
| `--db <url>` | URL de conexión o ruta de SQLite | — |
| `--schema <path>` | Volcado de esquema (`.rb` esquema de Rails, `.sql` DDL) | — |
| `--pg-schema <name>` | Esquema de PostgreSQL a inspeccionar | `public` |
| `--format <html\|mermaid\|json>` | Formato de salida (`mmd` es un alias de `mermaid`) | `html` |
| `--out <path>` | Ruta de salida; `-` significa salida estándar | `erd/index.html` (html); salida estándar (mermaid/json) |
| `--serve` | Renderizar el HTML y servirlo por HTTP | desactivado |
| `--port <number>` | Puerto en el que escuchar con `--serve` | aleatorio |
| `--host <address>` | Dirección a enlazar con `--serve`. `0.0.0.0` expone el esquema completo en todas las interfaces de red — úselo solo en redes de confianza | `127.0.0.1` |
| `--ignore-tables <patterns>` | Patrones regex separados por comas para excluir | `^schema_migrations$,^ar_internal_metadata$` |
| `--config <path>` | Ruta del archivo de configuración | `mermaid-erd.yml` |
| `--title <name>` | Título mostrado en el visor HTML | `Database` |

También puedes mantener los patrones de exclusión en un `mermaid-erd.yml`:

```yaml
ignore_tables:
  - "^schema_migrations$"
  - "_old$"
```

## Desarrollo

```bash
npm install
npm run build      # compilar TypeScript a dist/
npm test           # pruebas unitarias y de integración (vitest)
npm run e2e        # comprobación del visor generado en un navegador headless
```

## Agradecimientos

El visor HTML y las bibliotecas de frontend incluidas derivan de [rails-mermaid_erd](https://github.com/koedame/rails-mermaid_erd) (MIT, [LICENSE](./assets/LICENSE.rails-mermaid_erd)). Este proyecto conserva el mismo visor y el contrato `SCHEMA_DATA`, sustituyendo la extracción de Rails/ActiveRecord por la inspección directa de la base de datos y el análisis de volcados de esquema. Las versiones incluidas de Mermaid y Vue y la hoja de estilos generada con Tailwind CSS se redistribuyen bajo sus propias licencias (MIT, ISC, BSD-3-Clause, Apache-2.0 y algunas más). Sus avisos de copyright y los textos de licencia están en [`assets/vendor/LICENSES.md`](./assets/vendor/LICENSES.md) y al principio de cada archivo HTML generado.

## Marcas registradas

Este proyecto no está afiliado al proyecto Mermaid ni a Mermaid Chart Inc., y no cuenta con su respaldo ni patrocinio. Mermaid Chart Inc. ha registrado o solicitado las marcas MERMAID CHART y MERMAID en Estados Unidos. PostgreSQL, MySQL, SQLite, Docker y las demás marcas son propiedad de sus respectivos titulares.

## Licencia

MIT — consulta [LICENSE](./LICENSE).
