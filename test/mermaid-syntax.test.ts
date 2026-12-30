import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { buildSchemaData } from "../src/build.js";
import { renderMermaid } from "../src/render.js";
import type { RawTable } from "../src/types.js";

interface Mermaid {
  parse(source: string): Promise<unknown>;
}

function loadBundledMermaid(): Mermaid {
  const file = new URL("../assets/vendor/mermaid.min.js", import.meta.url);
  const context: Record<string, unknown> = { console, setTimeout, clearTimeout, structuredClone };
  context.window = context;
  context.self = context;
  createContext(context);
  runInContext(readFileSync(file, "utf8"), context);
  return context.mermaid as Mermaid;
}

const mermaid = loadBundledMermaid();

const table = (name: string, columns: Array<[string, string]>, references?: string): RawTable => ({
  name,
  comment: null,
  columns: columns.map(([column, type]) => ({
    name: column,
    type,
    nullable: false,
    primaryKey: false,
    comment: null,
  })),
  foreignKeys: references ? [{ columns: [columns[0][0]], referencedTable: references }] : [],
});

describe("出力した erDiagram を同梱の Mermaid で読む", () => {
  it("日本語の表が 3 つあるとき、3 つの別の箱になり線が正しい表をつなぐこと", async () => {
    const data = buildSchemaData({
      tables: [
        table("顧客", [["番号", "int"]]),
        table("商品", [["番号", "int"]]),
        table("注文", [["顧客番号", "int"]], "顧客"),
      ],
    });
    expect(data.Models.map((m) => m.ModelName)).toEqual(["顧客", "商品", "注文"]);
    expect(data.Relations.map((r) => [r.LeftModelName, r.RightModelName])).toEqual([
      ["顧客", "注文"],
    ]);
    const source = renderMermaid(data);
    expect(source).toContain('"顧客" ||--o{ "注文"');
    await expect(mermaid.parse(source)).resolves.toBeTruthy();
  });

  it("記号だけが違う表名があるとき、別々の名前になること", () => {
    const { Models } = buildSchemaData({
      tables: ["a b", "a.b", "a_b", "a-b"].map((name) => table(name, [])),
    });
    expect(Models.map((m) => m.ModelName)).toEqual(["a_b_2", "a_b_3", "a_b", "a-b"]);
  });

  it.each([
    "class",
    "style",
    "Style",
    "end",
    "one",
    "many",
    "to",
    "subgraph",
    "2fa_tokens",
    "",
    'a"b%\\c\n',
    "__proto__",
    "constructor",
  ])("表名が %j のとき、線を引いても構文エラーにならないこと", async (name) => {
    const source = renderMermaid(
      buildSchemaData({ tables: [table(name, [["id", "int"]]), table("x", [["a", "int"]], name)] }),
    );
    await expect(mermaid.parse(source)).resolves.toBeTruthy();
  });

  it.each([
    "2fa_secret",
    "1st_name",
    "pk",
    "FK",
    "uk",
    "a b",
    "a-b",
    "$x",
    "ª",
    "µ",
    "氏名",
    "٣",
    "",
    "end",
    "class",
    "pk客",
    "uk\u0301",
    "𠮷",
  ])("列名が %j のとき、構文エラーにならないこと", async (name) => {
    const source = renderMermaid(buildSchemaData({ tables: [table("t", [[name, "int"]])] }));
    await expect(mermaid.parse(source)).resolves.toBeTruthy();
  });

  it("列名の前に _ を付けたとき、元の名前がコメント欄に残ること", () => {
    const { Models } = buildSchemaData({
      tables: [
        table("t", [
          ["2fa_secret", "int"],
          ["pk", "int"],
          ["fk番号", "int"],
          ["pk_id", "int"],
          ["2fa-secret", "int"],
          ["first name", "int"],
          ["name", "int"],
        ]),
      ],
    });
    expect(Models[0].Columns.map((c) => [c.name, c.comment])).toEqual([
      ["_2fa_secret", "(2fa_secret)"],
      ["_pk", "(pk)"],
      ["_fk番号", "(fk番号)"],
      ["pk_id", ""],
      ["_2fa_secret", "(2fa-secret)"],
      ["first_name", ""],
      ["name", ""],
    ]);
  });

  it.each([
    ["numeric(10,2)", "numeric(10,2)"],
    ["decimal(10, 2)[]", "decimal(10,2)[]"],
    ["enum('a','b')", "enum(a,b)"],
    ["enum('in progress','done')", "enum(in_progress,done)"],
    ['"UserRole"', "UserRole"],
    ['public."UserRole"', "public_UserRole"],
    ["`2d`", "_2d"],
    ["character varying(255)", "character_varying(255)"],
    ["[int]", "_[int]"],
    ["2d", "_2d"],
    ["uk", "_uk"],
    ["pk(1)", "_pk(1)"],
    ["decimal(10,2) unsigned", "decimal(10,2)_unsigned"],
    ["", "unknown"],
  ])("型が %j のとき、%j と出て構文エラーにならないこと", async (type, expected) => {
    const data = buildSchemaData({ tables: [table("t", [["c", type]])] });
    expect(data.Models[0].Columns[0].type).toBe(expected);
    await expect(mermaid.parse(renderMermaid(data))).resolves.toBeTruthy();
  });

  it.each([
    ["受付 1~10, 20~30", "受付 1#126;10, 20#126;30"],
    ["~~", "#126;#126;"],
    ["およそ~10", "およそ~10"],
  ])("列コメントが %j のとき、%j と出て構文エラーにならないこと", async (comment, expected) => {
    const users = table("t", [["c", "int"]]);
    users.columns[0].comment = comment;
    const data = buildSchemaData({ tables: [users] });
    expect(data.Models[0].Columns[0].comment).toBe(comment);
    const source = renderMermaid(data);
    expect(source).toContain(`"${expected}"`);
    await expect(mermaid.parse(source)).resolves.toBeTruthy();
  });

  it("線のラベルに入る列名に ~ が 2 つあるとき、列コメントと同じ書き方で出て構文エラーにならないこと", async () => {
    const data = buildSchemaData({
      tables: [table("p", []), table("c", [["a~1~id", "int"]], "p")],
    });
    const label = data.Relations[0].Comment;
    expect(label).toBe("has_many: c, belongs_to: a~1~id");
    data.Models[1].Columns[0].comment = label;
    const source = renderMermaid(data);
    const [asColumnComment, asRelationLabel] = [...source.matchAll(/"(has_many: [^"]*)"/g)].map(
      (match) => match[1],
    );
    expect(asRelationLabel).toBe(asColumnComment);
    expect(asRelationLabel).not.toContain("~");
    await expect(mermaid.parse(source)).resolves.toBeTruthy();
  });
});
