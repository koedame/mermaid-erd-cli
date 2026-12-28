[English](./README.md) | [日本語](./README.ja.md) | [简体中文](./README.zh.md) | [한국어](./README.ko.md) | [Español](./README.es.md) | [Français](./README.fr.md) | [Deutsch](./README.de.md) | [Português](./README.pt.md) | [Русский](./README.ru.md)

<div align="center">

# mermaid-erd-cli

**실제 데이터베이스나 스키마 덤프로부터 [Mermaid](https://mermaid.js.org/) ER 다이어그램을 생성합니다. ORM이나 프레임워크가 필요 없습니다.**

<a href="https://koedame.github.io/mermaid-erd-cli/#eyJzZWxlY3RNb2RlbHMiOlsidGVhbXMiLCJ1c2VycyIsInBvc3RzIiwiY29tbWVudHMiLCJ0YWdzIiwicG9zdF90YWdzIl0sImlzUHJldmlld1JlbGF0aW9ucyI6ZmFsc2UsImlzU2hvd1JlbGF0aW9uQ29tbWVudCI6ZmFsc2UsImlzU2hvd0tleSI6dHJ1ZSwiaXNTaG93Q29tbWVudCI6ZmFsc2UsImlzSGlkZUNvbHVtbnMiOmZhbHNlfQ=="><img alt="예제 블로그 스키마의 테이블 6개와 외래 키 관계를 보여 주는 mermaid-erd-cli HTML 뷰어" src="https://raw.githubusercontent.com/koedame/mermaid-erd-cli/main/docs/images/hero.png" width="800"></a>

[![CI](https://github.com/koedame/mermaid-erd-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/koedame/mermaid-erd-cli/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/mermaid-erd-cli?color=336699)](https://www.npmjs.com/package/mermaid-erd-cli)
![Node.js 22.12+](https://img.shields.io/badge/node-%E2%89%A522.12-336699)
[![License: MIT](https://img.shields.io/badge/license-MIT-336699)](./LICENSE)

[라이브 데모](https://koedame.github.io/mermaid-erd-cli/#eyJzZWxlY3RNb2RlbHMiOlsidGVhbXMiLCJ1c2VycyIsInBvc3RzIiwiY29tbWVudHMiLCJ0YWdzIiwicG9zdF90YWdzIl0sImlzUHJldmlld1JlbGF0aW9ucyI6ZmFsc2UsImlzU2hvd1JlbGF0aW9uQ29tbWVudCI6ZmFsc2UsImlzU2hvd0tleSI6dHJ1ZSwiaXNTaG93Q29tbWVudCI6ZmFsc2UsImlzSGlkZUNvbHVtbnMiOmZhbHNlfQ==) · [빠른 시작](#빠른-시작) · [사용법](#사용법) · [Docker](#docker) · [옵션](#옵션)

</div>

스키마(테이블, 컬럼, 기본 키, 외래 키, 주석)를 내성(introspect)하여 다음 중 하나를 출력할 수 있습니다.

- 단일 자체 완결형 **HTML 뷰어**(Mermaid, Vue, Tailwind를 인라인으로 번들링, 오프라인 동작 가능). 테이블을 선택하고 SVG/PNG로 내보낼 수 있습니다.
- 원시 **Mermaid** 텍스트 / **JSON**을 **표준 출력**으로. 다른 도구와 조합하기 좋습니다.

관계는 외래 키에서 도출됩니다. 참조되는 테이블이 "1" 측, 외래 키를 가진 테이블이 "다" 측입니다. `NOT NULL` 외래 키는 필수 관계(`||--o{`)로, nullable 외래 키는 선택 관계(`|o--o{`)로 렌더링됩니다.

## 주요 특징

- **실제 데이터베이스 3종과 덤프 2종 지원.** PostgreSQL, MySQL, SQLite에 직접 연결할 수 있고, Rails `schema.rb`와 SQL DDL 파일은 데이터베이스 연결도 드라이버도 필요 없습니다.
- **자체 완결형 HTML 파일 하나.** Mermaid, Vue, Tailwind가 인라인으로 번들되어 오프라인에서 동작하며, 테이블을 고른 뒤 SVG나 PNG로 내보낼 수 있습니다.
- **어떤 도구와도 파이프로 연결.** `--format mermaid`와 `--format json`은 표준 출력으로 내보냅니다.
- **컨테이너로 실행.** 드라이버 3종을 모두 포함한 distroless Docker 이미지를 GHCR과 Docker Hub에서 제공합니다.
- **뷰어는 9개 언어 지원.** English, 日本語, 简体中文, 한국어, Español, Français, Deutsch, Português, Русский.

## 빠른 시작

Node.js 22.12 이상이 필요합니다. `npx`가 CLI를 받아 오므로 먼저 설치할 것은 없습니다.

```bash
npx mermaid-erd-cli --schema ./db/schema.rb
```

`erd/index.html`이 만들어집니다. 브라우저에서 열고 사이드바에서 테이블을 골라 SVG나 PNG로 내보내세요. 실제 데이터베이스를 읽으려면 `--db "postgres://user:pass@localhost:5432/mydb"`(또는 SQLite 파일 경로)를 넘기면 됩니다. 더 많은 예시는 [사용법](#사용법)에 있습니다.

## 사용법

```bash
# 인터랙티브 HTML 뷰어 (기본값 → erd/index.html)
npx mermaid-erd-cli --db "postgres://user:pass@localhost:5432/mydb"
npx mermaid-erd-cli --db ./dev.sqlite3
npx mermaid-erd-cli --db ./dev.sqlite3 --serve        # HTTP로 제공 (임의 포트)
npx mermaid-erd-cli --db ./dev.sqlite3 --serve --port 5173   # 고정 포트로 제공

# 스키마 덤프 — 데이터베이스 연결 불필요
npx mermaid-erd-cli --schema ./db/schema.rb           # Rails schema.rb
npx mermaid-erd-cli --schema ./dump.sql               # SQL DDL (CREATE TABLE ...)

# Mermaid / JSON을 표준 출력으로 (어디로든 파이프 가능)
npx mermaid-erd-cli --db ./dev.sqlite3 --format mermaid           # erDiagram 텍스트
npx mermaid-erd-cli --db ./dev.sqlite3 --format mermaid > er.mmd
npx mermaid-erd-cli --schema schema.rb --format mermaid | mmdc -i - -o er.svg
npx mermaid-erd-cli --db ./dev.sqlite3 --format json | jq '.Models[].TableName'
```

`--out -`를 사용하면 모든 형식(HTML 포함)을 표준 출력으로 보낼 수 있습니다.

생성된 HTML과 `--format json`, `--format mermaid`의 출력에는 테이블 및 컬럼 이름, 타입, 코멘트, 관계를 포함한 데이터베이스 스키마가 그대로 들어 있습니다. 스키마 자체를 공유해도 되는 범위에서만 공유하거나 호스팅하세요.

### 지원 데이터베이스

데이터베이스 드라이버는 필요할 때만 로드되므로, 사용하는 것 하나만 설치하면 됩니다.

| 소스 | 드라이버 패키지 |
| --- | --- |
| PostgreSQL | `pg` |
| MySQL | `mysql2` |
| SQLite | `better-sqlite3` |

스키마 덤프 파싱(`--schema`)은 드라이버가 전혀 필요 없습니다.

### MySQL 8에 연결하기

MySQL 8은 `caching_sha2_password`로 로그인합니다. TLS가 없는 연결에서는 네트워크 경로 상의 누군가가 자기 키로 바꿔치기해 비밀번호를 알아낼 수 있으므로, `mysql2` 드라이버는 서버 공개 키 가져오기를 거부합니다. 그러면 `Server requested authentication using caching_sha2_password ... allowPublicKeyRetrieval` 오류로 연결에 실패합니다. 다음 중 하나를 선택하세요.

- **TLS 사용(권장).** URL에 `ssl`을 추가합니다. `?ssl=%7B%7D`(곧 `{}`)는 TLS를 켜고 시스템이 신뢰하는 CA로 서버 인증서를 검증합니다. 자체 서명 인증서를 쓰는 서버(MySQL 기본값)는 이 검증을 통과하지 못합니다. `?ssl={"rejectUnauthorized":false}`는 연결을 암호화하지만 상대가 진짜인지는 확인하지 않습니다.
- **공개 키 가져오기 허용.** `?allowPublicKeyRetrieval=true`를 추가하되, 신뢰할 수 있는 네트워크의 일회용 데이터베이스(예: 로컬 개발 컨테이너)에만 사용하세요. 신뢰할 수 없는 네트워크에서는 경로 상의 공격자가 비밀번호를 알아낼 수 있습니다.

```bash
npx mermaid-erd-cli --db "mysql://user:pass@db.example.com:3306/mydb?ssl=%7B%7D"
npx mermaid-erd-cli --db 'mysql://user:pass@localhost:3306/mydb?ssl={"rejectUnauthorized":false}'
```

## Docker

사전 빌드된 이미지는 각 릴리스마다 GitHub Container Registry와
Docker Hub에 게시됩니다. 런타임은 최소한의 distroless 이미지로, 세 가지
데이터베이스 드라이버가 모두 포함되어 있어 라이브 introspection도
추가 설치 없이 동작합니다.

```bash
docker pull ghcr.io/koedame/mermaid-erd-cli   # 또는: docker pull koedame/mermaid-erd-cli
```

컨테이너의 작업 디렉터리는 `/work`입니다. 읽고 쓸 디렉터리를 여기에 마운트하세요.
아래 예시는 GHCR 이미지를 사용합니다. Docker Hub를 사용하려면
`ghcr.io/koedame/mermaid-erd-cli`를 `koedame/mermaid-erd-cli`로 바꾸세요.

```bash
# 현재 디렉터리의 스키마 덤프 -> 같은 위치에 erd/index.html 생성
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:/work" \
  ghcr.io/koedame/mermaid-erd-cli --schema schema.rb

# Mermaid / JSON을 표준 출력으로
docker run --rm -v "$PWD:/work" ghcr.io/koedame/mermaid-erd-cli --schema dump.sql --format mermaid

# 라이브 SQLite 파일
docker run --rm -v "$PWD:/work" ghcr.io/koedame/mermaid-erd-cli --db /work/dev.sqlite3 --format mermaid
```

이미지는 비 root 사용자로 실행됩니다. 소유한 호스트 디렉터리에 쓸 때는
(첫 번째 예시처럼) `-u "$(id -u):$(id -g)"`를 추가하세요. 표준 출력만 사용하는
명령에는 필요하지 않습니다.

호스트에서 실행 중인 데이터베이스에 연결할 때는, 컨테이너 내부의 `localhost`가
컨테이너 자신을 가리킨다는 점에 유의하세요. `host.docker.internal`(Docker Desktop)
또는 `--network host`(Linux)를 사용합니다.

```bash
docker run --rm --network host ghcr.io/koedame/mermaid-erd-cli \
  --db "postgres://user:pass@localhost:5432/mydb" --format mermaid
```

뷰어를 제공할 때는 컨테이너 내부에서 `0.0.0.0`에 바인딩하고 포트를 게시합니다.
게시한 포트를 통해서만 접근할 수 있습니다.

```bash
docker run --rm -p 8080:8080 -v "$PWD:/work" ghcr.io/koedame/mermaid-erd-cli \
  --db /work/dev.sqlite3 --serve --host 0.0.0.0 --port 8080
# 그런 다음 http://localhost:8080 을 엽니다
```

이미지를 직접 빌드하려면:

```bash
docker build -t mermaid-erd-cli .
docker run --rm -v "$PWD:/work" mermaid-erd-cli --schema schema.rb
```

### 이미지에 포함된 오픈 소스

이 이미지는 Debian 12 distroless(`gcr.io/distroless/nodejs22-debian12`)를 기반으로 하므로, 이 프로젝트의 MIT 라이선스 대상이 아닌 Debian 패키지를 포함합니다. glibc(LGPL-2.1+)와 libstdc++, libgcc, libgomp(GPL-3+ 및 GCC Runtime Library Exception)입니다. 각 패키지의 라이선스 전문은 이미지 안의 `/usr/share/doc/<패키지 이름>/copyright`에 있습니다(Node.js의 라이선스는 `/nodejs/LICENSE`). 해당 소스는 Debian 소스 패키지(`glibc`, `gcc-12` 등)로 <https://sources.debian.org/> 와 <https://snapshot.debian.org/> 에서 받을 수 있습니다. 이미지별 패키지 버전은 `/var/lib/dpkg/status.d/`의 기록으로 확인할 수 있습니다.

## 옵션

| 옵션 | 설명 | 기본값 |
| --- | --- | --- |
| `--db <url>` | 연결 URL 또는 SQLite 경로 | — |
| `--schema <path>` | 스키마 덤프(`.rb`는 Rails schema, `.sql`은 DDL) | — |
| `--pg-schema <name>` | 내성할 PostgreSQL 스키마 | `public` |
| `--format <html\|mermaid\|json>` | 출력 형식(`mmd`는 `mermaid`의 별칭) | `html` |
| `--out <path>` | 출력 경로. `-`는 표준 출력 | `erd/index.html`(html) / 표준 출력(mermaid·json) |
| `--serve` | HTML을 렌더링하여 HTTP로 제공 | 끔 |
| `--port <number>` | `--serve` 에서 수신할 포트 | 임의 |
| `--host <address>` | `--serve` 에서 바인딩할 주소. `0.0.0.0` 은 모든 네트워크 인터페이스에 전체 스키마를 노출합니다 — 신뢰할 수 있는 네트워크에서만 사용하세요 | `127.0.0.1` |
| `--ignore-tables <patterns>` | 제외할 테이블의 정규식(쉼표 구분) | `^schema_migrations$,^ar_internal_metadata$` |
| `--config <path>` | 설정 파일 경로 | `mermaid-erd.yml` |
| `--title <name>` | HTML 뷰어에 표시할 제목 | `Database` |

제외 패턴은 `mermaid-erd.yml`에 둘 수도 있습니다.

```yaml
ignore_tables:
  - "^schema_migrations$"
  - "_old$"
```

## 개발

```bash
npm install
npm run build      # TypeScript를 dist/로 컴파일
npm test           # 단위 + 통합 테스트(vitest)
npm run e2e        # 생성된 뷰어의 헤드리스 브라우저 검사
```

## 감사의 글

HTML 뷰어와 내장 프런트엔드 라이브러리는 [rails-mermaid_erd](https://github.com/koedame/rails-mermaid_erd)(MIT, [LICENSE](./assets/LICENSE.rails-mermaid_erd))에서 파생되었습니다. 이 프로젝트는 동일한 뷰어와 `SCHEMA_DATA` 계약을 유지하면서, Rails/ActiveRecord 기반 추출을 직접적인 데이터베이스 내성과 스키마 덤프 파싱으로 대체했습니다. 내장된 Mermaid와 Vue 빌드, 그리고 Tailwind CSS로 생성한 스타일시트는 각자의 라이선스(MIT, ISC, BSD-3-Clause, Apache-2.0 등)로 재배포됩니다. 저작권 표시와 라이선스 본문은 [`assets/vendor/LICENSES.md`](./assets/vendor/LICENSES.md)와 생성되는 모든 HTML 파일의 맨 앞에 있습니다.

## 상표

이 프로젝트는 Mermaid 프로젝트, Mermaid Chart Inc.와 제휴 관계가 없으며, 이들의 승인이나 후원을 받지 않았습니다. Mermaid Chart Inc.는 미국에서 MERMAID CHART와 MERMAID 상표를 등록했거나 출원했습니다. PostgreSQL, MySQL, SQLite, Docker 및 그 밖의 상표는 각 권리자의 자산입니다.

## 라이선스

MIT — [LICENSE](./LICENSE)를 참조하세요.
