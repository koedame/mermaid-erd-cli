#!/usr/bin/env bash
# Spin up throwaway Postgres + MySQL containers, seed an identical schema, run
# the CLI against each, and assert the generated Mermaid output is correct.
set -uo pipefail
cd "$(dirname "$0")/.."

PG=merd-verify-pg
MY=merd-verify-mysql
FAIL=0

cleanup() { docker rm -f -v "$PG" "$MY" >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup

check() { # <file> <pattern> <label>
  if [ ! -s "$1" ]; then echo "  MISSING: $3 (no output file $1)"; FAIL=1; return; fi
  if grep -qF "$2" "$1"; then echo "  ok: $3"; else echo "  MISSING: $3 ($2)"; FAIL=1; fi
}

check_absent() { # <file> <pattern> <label>
  if [ ! -s "$1" ]; then echo "  MISSING: $3 (no output file $1)"; FAIL=1; return; fi
  if grep -qF "$2" "$1"; then echo "  UNEXPECTED: $3 ($2)"; FAIL=1; else echo "  ok: $3"; fi
}

check_ignored() { # <file>
  if [ ! -s "$1" ]; then echo "  MISSING: schema_migrations ignored (no output file $1)"; FAIL=1; return; fi
  if grep -q '"schema_migrations" {' "$1"; then echo "  LEAK: schema_migrations not ignored"; FAIL=1; else echo "  ok: schema_migrations ignored"; fi
}

PG_SQL="
CREATE TABLE teams (id bigint primary key, name varchar(255) not null);
COMMENT ON TABLE teams IS 'the teams';
COMMENT ON COLUMN teams.name IS 'display name';
CREATE TABLE users (id bigint primary key, team_id bigint not null references teams(id), manager_id bigint references users(id), email varchar(255) not null);
CREATE TABLE posts (id bigint primary key, user_id bigint not null references users(id), title text);
CREATE TABLE tags (id bigint primary key, name varchar(100));
CREATE TABLE post_tags (post_id bigint not null references posts(id), tag_id bigint not null references tags(id), primary key (post_id, tag_id));
CREATE TABLE schema_migrations (version varchar(255) primary key);
CREATE SCHEMA auth;
CREATE TABLE auth.users (id bigint primary key);
CREATE TABLE logins (id bigint primary key, user_id bigint not null references auth.users(id));
CREATE TABLE events (id bigint, happened_on date not null, user_id bigint not null references users(id),
  primary key (id, happened_on)) PARTITION BY RANGE (happened_on);
CREATE TABLE events_2026 PARTITION OF events FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
CREATE TABLE events_2027 PARTITION OF events FOR VALUES FROM ('2027-01-01') TO ('2028-01-01');
ALTER TABLE events_2026 ADD FOREIGN KEY (user_id) REFERENCES teams(id);
CREATE TABLE event_notes (id bigint primary key, event_id bigint not null, event_on date not null,
  foreign key (event_id, event_on) references events(id, happened_on));
CREATE TABLE event_flags (id bigint primary key, event_id bigint not null, event_on date not null,
  foreign key (event_id, event_on) references events_2026(id, happened_on));
"

MY_SQL="
CREATE TABLE teams (id bigint primary key, name varchar(255) not null comment 'display name') comment='the teams';
CREATE TABLE users (id bigint primary key, team_id bigint not null, manager_id bigint, email varchar(255) not null,
  foreign key (team_id) references teams(id), foreign key (manager_id) references users(id));
CREATE TABLE posts (id bigint primary key, user_id bigint not null, title text, foreign key (user_id) references users(id));
CREATE TABLE tags (id bigint primary key, name varchar(100));
CREATE TABLE post_tags (post_id bigint not null, tag_id bigint not null, primary key (post_id, tag_id),
  foreign key (post_id) references posts(id), foreign key (tag_id) references tags(id));
CREATE TABLE schema_migrations (version varchar(255) primary key);
CREATE DATABASE authdb;
CREATE TABLE authdb.users (id bigint primary key);
CREATE TABLE logins (id bigint primary key, user_id bigint not null, foreign key (user_id) references authdb.users(id));
CREATE TABLE events (id bigint, happened_on date not null, primary key (id, happened_on))
  partition by range (year(happened_on)) (partition p2026 values less than (2027), partition p2027 values less than (2028));
"

echo "== PostgreSQL =="
docker run -d --name "$PG" -e POSTGRES_PASSWORD=pass -e POSTGRES_DB=appdb -p 55432:5432 postgres:16 >/dev/null
until docker exec "$PG" pg_isready -U postgres -d appdb >/dev/null 2>&1; do sleep 2; done
sleep 2
echo "$PG_SQL" | docker exec -i "$PG" psql -U postgres -d appdb >/dev/null
PGMMD=/tmp/merd-pg/erd.mmd
rm -f "$PGMMD"
PGERR=/tmp/merd-pg/stderr.log
mkdir -p /tmp/merd-pg
node dist/cli.js --db "postgres://postgres:pass@localhost:55432/appdb" --format mermaid --out "$PGMMD" 2>"$PGERR"
cat "$PGERR" >&2
check "$PGMMD" '"teams" ||--o{ "users" :' "mandatory FK teams->users"
check "$PGMMD" '"users" |o--o{ "users" :' "optional self-ref users->users"
check "$PGMMD" '"posts" ||--o{ "post_tags" :' "join table FK posts->post_tags"
check "$PGMMD" '"tags" ||--o{ "post_tags" :' "join table FK tags->post_tags"
check "$PGMMD" '%% table comment: the teams' "table comment"
check "$PGMMD" 'post_id PK' "composite PK column"
check_ignored "$PGMMD"
check "$PGMMD" '"users" ||--o{ "events" :' "FK users->partitioned parent"
check "$PGMMD" '"events" ||--o{ "event_notes" :' "FK partitioned parent->event_notes"
check_absent "$PGMMD" 'events_202' "partitions are not drawn"
check_absent "$PGMMD" '"users" ||--o{ "logins"' "no line from public.users for a reference to auth.users"
check "$PGERR" '1 foreign key(s) refer to a table that was not read' "warning for the reference outside the schema"
check "$PGERR" '2 foreign key(s) declared on a partition, or referring to one' "warning for the FKs on and to a partition"

echo "== MySQL =="
docker run -d --name "$MY" -e MYSQL_ROOT_PASSWORD=pass -e MYSQL_DATABASE=appdb -p 33060:3306 mysql:8 >/dev/null
# `mysqladmin ping` over the container socket goes green during the init's
# temporary server, before the real TCP server restarts. Poll over TCP from
# the host with the actual driver so we only seed once the final server is up.
node -e '
const mysql = require("mysql2/promise");
(async () => {
  for (let i = 0; i < 60; i++) {
    try {
      const c = await mysql.createConnection("mysql://root:pass@localhost:33060/appdb?allowPublicKeyRetrieval=true");
      await c.query("SELECT 1");
      await c.end();
      process.exit(0);
    } catch { await new Promise((r) => setTimeout(r, 2000)); }
  }
  console.error("mysql did not become ready"); process.exit(1);
})();
'
echo "$MY_SQL" | docker exec -i "$MY" mysql -uroot -ppass appdb 2>/dev/null
MYMMD=/tmp/merd-my/erd.mmd
rm -f "$MYMMD"
MYERR=/tmp/merd-my/stderr.log
mkdir -p /tmp/merd-my
node dist/cli.js --db "mysql://root:pass@localhost:33060/appdb?allowPublicKeyRetrieval=true" --format mermaid --out "$MYMMD" 2>"$MYERR"
cat "$MYERR" >&2
check "$MYMMD" '"teams" ||--o{ "users" :' "mandatory FK teams->users"
check "$MYMMD" '"users" |o--o{ "users" :' "optional self-ref users->users"
check "$MYMMD" '"posts" ||--o{ "post_tags" :' "join table FK posts->post_tags"
check "$MYMMD" '%% table comment: the teams' "table comment"
check "$MYMMD" 'post_id PK' "composite PK column"
check_ignored "$MYMMD"
check "$MYMMD" '"events" {' "partitioned table drawn once"
check_absent "$MYMMD" 'p2026' "partitions are not drawn"
check_absent "$MYMMD" '"users" ||--o{ "logins"' "no line from appdb.users for a reference to authdb.users"
check "$MYERR" '1 foreign key(s) refer to a table that was not read' "warning for the reference outside the database"

echo "================"
if [ "$FAIL" -eq 0 ]; then echo "DB VERIFY PASS"; else echo "DB VERIFY FAIL"; fi
exit $FAIL
