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

describe("スキーマが違う同名の表を区別する", () => {
  it("auth.users と public.users があるとき、両方が出て線が正しい表につながること", () => {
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

  it("同名の表が無いとき、スキーマ名を付けないこと", () => {
    expect(build([table("public", "users")]).names).toEqual([["users", "users"]]);
  });

  it("参照先が読んでいないスキーマの表のとき、同名の表につながず本数を警告すること", () => {
    const { lines, warnings } = build([
      table("public", "users"),
      table("public", "posts", [["user_id", "users", "auth"]]),
    ]);
    expect(lines).toEqual([]);
    expect(warnings).toEqual([expect.stringMatching(/^1 foreign key\(s\) refer to a table/)]);
  });

  it("除外した表への参照のとき、線を引かず警告もしないこと", () => {
    const tables = [table(null, "users"), table(null, "posts", [["user_id", "users"]])];
    expect(build(tables, ["^users$"])).toEqual({
      names: [["posts", "posts"]],
      lines: [],
      warnings: [],
    });
  });

  it("スキーマを書かない表を public 付きで参照するとき、線を引くこと", () => {
    const tables = [table(null, "users"), table(null, "posts", [["user_id", "users", "public"]])];
    expect(build(tables).lines).toEqual(["posts>users"]);
  });

  it("スキーマを書かない参照のとき、参照元と同じスキーマの表を選ぶこと", () => {
    const tables = [
      table("app", "users"),
      table("other", "users"),
      table("app", "posts", [["user_id", "users"]]),
    ];
    expect(build(tables).lines).toEqual(["posts>app.users"]);
  });

  it("参照の大文字小文字が定義と違うとき、1 つに決まる表につなぐこと", () => {
    const tables = [table(null, "Users"), table(null, "p", [["uid", "users"]])];
    expect(build(tables).lines).toEqual(["p>Users"]);
  });
});
