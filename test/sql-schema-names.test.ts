import { describe, expect, it } from "vitest";
import { buildSchemaData } from "../src/build.js";
import { parseSqlDdl } from "../src/introspect/dump/sql-ddl.js";

const draw = (sql: string) => {
  const warnings: string[] = [];
  const onWarning = (message: string) => warnings.push(message);
  const raw = parseSqlDdl(sql);
  const data = buildSchemaData(raw, { onWarning });
  return {
    names: data.Models.map((m) => m.TableName),
    lines: data.Relations.map((r) => `${r.RightModelName}>${r.LeftModelName}`),
    warnings: [...(raw.warnings ?? []), ...warnings],
  };
};

const columnsOf = (sql: string) =>
  parseSqlDdl(sql).tables.map((t) => [
    t.schema ?? "",
    t.name,
    t.columns.map((c) => (c.primaryKey ? `${c.name}*` : c.name)).join(","),
    t.comment ?? "",
  ]);

describe("parseSqlDdl with same-named tables of different schemas", () => {
  it("keeps both auth.users and public.users and links each reference to the right one", () => {
    expect(
      draw(`
        CREATE TABLE auth.users (id uuid PRIMARY KEY);
        CREATE TABLE public.users (id uuid PRIMARY KEY, auth_id uuid REFERENCES auth.users(id));
        CREATE TABLE public.posts (user_id uuid, login_id uuid);
        ALTER TABLE ONLY public.posts
          ADD CONSTRAINT a FOREIGN KEY (user_id) REFERENCES public.users(id),
          ADD CONSTRAINT b FOREIGN KEY (login_id) REFERENCES auth.users(id);
      `),
    ).toEqual({
      names: ["auth.users", "public.users", "posts"],
      lines: ["public.users>auth.users", "posts>public.users", "posts>auth.users"],
      warnings: [],
    });
  });

  it("applies ALTER TABLE and COMMENT ON to the table of the named schema", () => {
    expect(
      columnsOf(`
        CREATE TABLE auth.users (id uuid);
        CREATE TABLE public.users (id uuid);
        ALTER TABLE ONLY auth.users ADD CONSTRAINT p PRIMARY KEY (id);
        ALTER TABLE public.users ADD COLUMN name text;
        COMMENT ON TABLE auth.users IS 'logins';
        COMMENT ON TABLE users IS 'profiles';
      `),
    ).toEqual([
      ["auth", "users", "id*", "logins"],
      ["public", "users", "id,name", "profiles"],
    ]);
  });

  it("applies COMMENT ON COLUMN to the table of the named schema", () => {
    const { tables } = parseSqlDdl(`
      CREATE TABLE auth.users (id uuid);
      CREATE TABLE public.users (id uuid);
      COMMENT ON COLUMN auth.users.id IS 'login id';
    `);
    expect(tables.map((t) => t.columns[0].comment ?? "")).toEqual(["login id", ""]);
  });

  it("draws no line to a same-named table and warns when the referenced schema is not in the file", () => {
    const { lines, warnings } = draw(`
      CREATE TABLE public.users (id uuid PRIMARY KEY);
      CREATE TABLE public.profiles (id uuid REFERENCES auth.users(id));
    `);
    expect(lines).toEqual([]);
    expect(warnings).toEqual([expect.stringMatching(/^1 foreign key\(s\) refer to a table/)]);
  });

  it("reads a table written with and without the default schema as one table", () => {
    expect(
      draw(`
        CREATE TABLE users (id int PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS public.users (id int PRIMARY KEY);
        CREATE TABLE posts (user_id int REFERENCES users);
        ALTER TABLE posts ADD FOREIGN KEY (user_id) REFERENCES public.users(id);
      `),
    ).toEqual({ names: ["users", "posts"], lines: ["posts>users"], warnings: [] });
  });

  it("tells apart the tables of different databases in bracketed and backquoted names", () => {
    const { names, lines } = draw(`
      CREATE TABLE [shop].[dbo].[users] ([id] int PRIMARY KEY);
      CREATE TABLE [shop].[audit].[users] ([id] int PRIMARY KEY);
      CREATE TABLE \`billing\`.\`orders\` (\`user_id\` int REFERENCES [audit].[users]);
    `);
    expect(names).toEqual(["dbo.users", "audit.users", "orders"]);
    expect(lines).toEqual(["orders>audit.users"]);
  });
});

describe("parseSqlDdl on a file that switches the current schema", () => {
  it("keeps the same-named tables of a mysqldump of two databases apart", () => {
    expect(
      draw(`
        USE \`shop\`;
        CREATE TABLE \`users\` (\`id\` int);
        CREATE TABLE \`orders\` (\`user_id\` int, FOREIGN KEY (\`user_id\`) REFERENCES \`users\` (\`id\`));
        ALTER TABLE \`users\` ADD PRIMARY KEY (\`id\`);
        USE \`blog\`;
        CREATE TABLE \`users\` (\`id\` int);
        CREATE TABLE \`posts\` (\`user_id\` int REFERENCES \`users\` (\`id\`), \`buyer\` int REFERENCES \`shop\`.\`users\` (\`id\`));
      `),
    ).toEqual({
      names: ["shop.users", "orders", "blog.users", "posts"],
      lines: ["orders>shop.users", "posts>blog.users", "posts>shop.users"],
      warnings: [],
    });
  });

  it("applies the unqualified statements of an older pg_dump to the schema of its search_path", () => {
    const sql = `
      SET search_path = auth, pg_catalog;
      CREATE TABLE users (id int);
      SET search_path = public, pg_catalog;
      CREATE TABLE users (id int);
      CREATE TABLE posts (user_id int, login_id int);
      SET search_path = auth, pg_catalog;
      ALTER TABLE ONLY users ADD CONSTRAINT p PRIMARY KEY (id);
      COMMENT ON TABLE users IS 'logins';
      SET search_path = public, pg_catalog;
      ALTER TABLE ONLY posts
        ADD CONSTRAINT a FOREIGN KEY (user_id) REFERENCES users(id),
        ADD CONSTRAINT b FOREIGN KEY (login_id) REFERENCES auth.users(id);
    `;
    expect(columnsOf(sql).slice(0, 2)).toEqual([
      ["auth", "users", "id*", "logins"],
      ["public", "users", "id", ""],
    ]);
    expect(draw(sql).lines).toEqual(["posts>public.users", "posts>auth.users"]);
  });

  it.each([
    "SET search_path TO app;",
    'SET search_path = "$user", app, public;',
    "SET LOCAL search_path TO 'app';",
    "USE app;",
  ])("finds a table by the current schema's name after %s", (statement) => {
    const sql = `
      ${statement}
      CREATE TABLE users (id int);
      CREATE TABLE posts (user_id int);
      ALTER TABLE app.users ADD PRIMARY KEY (id);
      ALTER TABLE app.posts ADD FOREIGN KEY (user_id) REFERENCES app.users(id);
    `;
    expect(columnsOf(sql).map(([schema, name, columns]) => [schema, name, columns])).toEqual([
      ["app", "users", "id*"],
      ["app", "posts", "user_id"],
    ]);
    expect(draw(sql)).toEqual({ names: ["users", "posts"], lines: ["posts>users"], warnings: [] });
  });

  it("reads SQLite's main database as the unnamed one", () => {
    const sql = `
      CREATE TABLE users (id int PRIMARY KEY);
      ALTER TABLE main.users ADD COLUMN age int;
    `;
    expect(columnsOf(sql)).toEqual([["", "users", "id*,age", ""]]);
  });

  it("does not take the database named by a SQL Server USE for a schema", () => {
    const sql = `USE [shop]
GO
CREATE TABLE users (id int PRIMARY KEY);
CREATE TABLE posts (user_id int REFERENCES dbo.users(id));`;
    expect(draw(sql)).toEqual({ names: ["users", "posts"], lines: ["posts>users"], warnings: [] });
  });

  it("does not take an unbracketed SQL Server USE for a schema either", () => {
    const sql = `USE shop
GO
CREATE TABLE users (id int)
GO
CREATE TABLE posts (user_id int REFERENCES dbo.users(id))
GO
ALTER TABLE dbo.users ADD PRIMARY KEY (id)
GO`;
    expect(draw(sql)).toEqual({ names: ["users", "posts"], lines: ["posts>users"], warnings: [] });
    expect(columnsOf(sql)[0]).toEqual(["", "users", "id*", ""]);
  });

  it("prefers the current schema to a table read before the schema was set", () => {
    const sql = `
      CREATE TABLE users (id int);
      SET search_path TO app;
      CREATE TABLE users (id int);
      CREATE TABLE posts (user_id int REFERENCES users);
      ALTER TABLE users ADD PRIMARY KEY (id);
    `;
    expect(columnsOf(sql).map(([schema, name, columns]) => [schema, name, columns])).toEqual([
      ["", "users", "id"],
      ["app", "users", "id*"],
      ["app", "posts", "user_id"],
    ]);
    expect(draw(sql).lines).toEqual(["posts>app.users"]);
  });

  it("keeps a public reference on the table without a schema", () => {
    const { lines } = draw(`
      CREATE TABLE users (id int);
      SET search_path TO app;
      CREATE TABLE users (id int);
      CREATE TABLE posts (user_id int REFERENCES public.users);
    `);
    expect(lines).toEqual(["posts>users"]);
  });

  it.each(["RESET search_path;", "RESET ALL;", "SET search_path TO DEFAULT;"])(
    "leaves the schema behind after %s",
    (statement) => {
      const sql = `
        SET search_path TO app;
        CREATE TABLE a (id int);
        ${statement}
        CREATE TABLE users (id int);
        CREATE TABLE posts (user_id int REFERENCES public.users);
      `;
      expect(draw(sql).lines).toEqual(["posts>users"]);
    },
  );

  it("ignores a schema name longer than any database allows", () => {
    const sql = `SET search_path TO ${"a".repeat(200)}; CREATE TABLE users (id int);`;
    expect(columnsOf(sql)).toEqual([["", "users", "id", ""]]);
  });

  it("parses one schema per tenant in linear time", () => {
    const sql = Array.from(
      { length: 16_000 },
      (_, i) => `CREATE TABLE t${i}.users (id int);
        ALTER TABLE t${i}.users ADD PRIMARY KEY (id);
        COMMENT ON TABLE t${i}.users IS 'x';`,
    ).join("\n");
    const started = performance.now();
    expect(parseSqlDdl(sql).tables).toHaveLength(16_000);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
