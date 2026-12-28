import { describe, expect, it } from "vitest";
import { buildSchemaData } from "../src/build.js";
import type { RawForeignKey, RawTable } from "../src/types.js";

const table = (
  schema: string | null,
  name: string,
  foreignKeys: Array<[string, string, string?]> = [],
): RawTable => ({
  schema,
  name,
  comment: null,
  columns: ["id", ...foreignKeys.map(([column]) => column)].map((column) => ({
    name: column,
    type: "int",
    nullable: false,
    primaryKey: column === "id",
    comment: null,
  })),
  foreignKeys: foreignKeys.map(
    ([column, referencedTable, referencedSchema]): RawForeignKey => ({
      columns: [column],
      referencedTable,
      referencedSchema,
    }),
  ),
});

const build = (tables: RawTable[], ignoreTables?: string[]) => {
  const warnings: string[] = [];
  const data = buildSchemaData(
    { tables },
    { ignoreTables, onWarning: (message) => warnings.push(message) },
  );
  return {
    names: data.Models.map((m) => [m.TableName, m.ModelName]),
    lines: data.Relations.map((r) => `${r.RightModelName}>${r.LeftModelName}`),
    warnings,
  };
};

describe("same-named tables of different schemas", () => {
  it("shows both auth.users and public.users and links each reference to the right one", () => {
    expect(
      build([
        table("auth", "users"),
        table("public", "users", [["id_in_auth", "users", "auth"]]),
        table("public", "posts", [
          ["user_id", "users", "public"],
          ["login_id", "users", "auth"],
        ]),
      ]),
    ).toEqual({
      names: [
        ["auth.users", "auth.users"],
        ["public.users", "public.users"],
        ["posts", "posts"],
      ],
      lines: ["public.users>auth.users", "posts>public.users", "posts>auth.users"],
      warnings: [],
    });
  });

  it("leaves the schema off a name that is not shared", () => {
    expect(build([table("public", "users")]).names).toEqual([["users", "users"]]);
  });

  it("draws no line to a same-named table and warns when the referenced schema was not read", () => {
    const { lines, warnings } = build([
      table("public", "users"),
      table("public", "posts", [["user_id", "users", "auth"]]),
    ]);
    expect(lines).toEqual([]);
    expect(warnings).toEqual([expect.stringMatching(/^1 foreign key\(s\) refer to a table/)]);
  });

  it("draws no line and does not warn for a reference to an ignored table", () => {
    const tables = [table(null, "users"), table(null, "posts", [["user_id", "users"]])];
    expect(build(tables, ["^users$"])).toEqual({
      names: [["posts", "posts"]],
      lines: [],
      warnings: [],
    });
  });

  it("links a public-qualified reference to a table defined without a schema", () => {
    const tables = [table(null, "users"), table(null, "posts", [["user_id", "users", "public"]])];
    expect(build(tables).lines).toEqual(["posts>users"]);
  });

  it("resolves an unqualified reference within the referring table's schema", () => {
    const tables = [
      table("app", "users"),
      table("other", "users"),
      table("app", "posts", [["user_id", "users"]]),
    ];
    expect(build(tables).lines).toEqual(["posts>app.users"]);
  });

  it("resolves a reference that differs only in case when one table matches", () => {
    const tables = [table(null, "Users"), table(null, "p", [["uid", "users"]])];
    expect(build(tables).lines).toEqual(["p>Users"]);
  });
});
