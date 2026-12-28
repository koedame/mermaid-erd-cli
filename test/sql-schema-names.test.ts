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
