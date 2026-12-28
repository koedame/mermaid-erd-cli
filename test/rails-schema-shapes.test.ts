import { describe, expect, it } from "vitest";
import { buildSchemaData } from "../src/build.js";
import { parseRailsSchema } from "../src/introspect/dump/rails-schema.js";

const dump = (body: string) => `ActiveRecord::Schema[7.1].define(version: 1) do\n${body}\nend\n`;

const referencing = (child: string, parent: string, column: string) =>
  dump(`
  create_table "${parent}" do |t|
  end

  create_table "${child}" do |t|
    t.bigint "${column}", null: false
  end

  add_foreign_key "${child}", "${parent}"`);

const columnsOf = (source: string, name: string) =>
  parseRailsSchema(source)
    .tables.find((t) => t.name === name)!
    .columns.map((c) => [c.name, c.type, c.primaryKey]);

describe("parseRailsSchema が schema.rb の形を読む", () => {
  it.each([
    ["purchases", "courses", "course_id", "course"],
    ["answers", "responses", "response_id", "response"],
    ["refunds", "purchases", "purchase_id", "purchase"],
    ["rooms", "houses", "house_id", "house"],
    ["orders", "statuses", "status_id", "status"],
    ["pets", "people", "person_id", "person"],
    ["toys", "children", "child_id", "child"],
    ["docks", "shelves", "shelf_id", "shelf"],
    ["reports", "analyses", "analysis_id", "analysis"],
    ["posts", "auth.users", "user_id", "user"],
  ])(
    "%s から %s への add_foreign_key に column が無いとき、実在する %s に FK が付き線が必須になること",
    (child, parent, column, association) => {
      const schema = parseRailsSchema(referencing(child, parent, column));
      expect(schema.warnings).toEqual([]);
      const data = buildSchemaData(schema);
      const columns = data.Models.find((m) => m.TableName === child)!.Columns;
      expect(columns.find((c) => c.name === column)!.key).toBe("FK");
      expect(data.Relations).toHaveLength(1);
      expect(data.Relations[0].LeftValue).toBe("||");
      expect(data.Relations[0].Comment).toBe(`has_many: ${child}, belongs_to: ${association}`);
    },
  );

  it("add_foreign_key に合う列がどこにも無いとき、列を足さずに警告すること", () => {
    const source = referencing("pets", "people", "owner_id");
    expect(parseRailsSchema(source).warnings).toEqual([
      'the foreign key from "pets" to "people" matches no column (expected person_id).',
    ]);
    expect(columnsOf(source, "pets").map((c) => c[0])).toEqual(["id", "owner_id"]);
  });

  it("primary_key が配列のとき、id を足さず書かれた列を主キーにすること", () => {
    const source = dump(`
  create_table "line_items", primary_key: ["shop_id", "id"] do |t|
    t.bigint "shop_id", null: false
    t.bigint "id", null: false
    t.string "title"
  end`);
    expect(columnsOf(source, "line_items")).toEqual([
      ["shop_id", "bigint", true],
      ["id", "bigint", true],
      ["title", "string", false],
    ]);
  });

  it("複合の外部キーに column が無いとき、主キーの並びに合う列を選ぶこと", () => {
    const [notes] = parseRailsSchema(
      dump(`
  create_table "notes" do |t|
    t.bigint "line_item_shop_id", null: false
    t.bigint "line_item_id", null: false
  end

  add_foreign_key "notes", "line_items", primary_key: ["shop_id", "id"]`),
    ).tables;
    expect(notes.foreignKeys).toEqual([
      { columns: ["line_item_shop_id", "line_item_id"], referencedTable: "line_items" },
    ]);
  });

  it("t.unique_constraint と t.exclusion_constraint があるとき、列にしないこと", () => {
    const source = dump(`
  create_table "shops" do |t|
    t.unique_constraint ["shop_id", "id"], name: "uniq"
    t.exclusion_constraint "tsrange(a, b) WITH &&", using: :gist
    t.check_constraint "a > 0"
  end`);
    expect(columnsOf(source, "shops")).toEqual([["id", "bigint", true]]);
  });

  it("コメントにアポストロフィや引用符があるとき、最後まで読むこと", () => {
    const [users] = parseRailsSchema(
      dump(`
  create_table "users", comment: "the \\"main\\" users' table" do |t|
    t.string "name", default: "x, comment: no", comment: "User's name"
  end`),
    ).tables;
    expect(users.comment).toBe('the "main" users\' table');
    expect(users.columns[1].comment).toBe("User's name");
  });

  it("id がハッシュのとき、その型とコメントを読み、表のコメントと取り違えないこと", () => {
    const [users] = parseRailsSchema(
      dump(`
  create_table "users", id: { type: :string, limit: 36, comment: "ulid" }, comment: "members" do |t|
  end`),
    ).tables;
    expect(users.columns).toEqual([
      { name: "id", type: "string", nullable: false, primaryKey: true, comment: "ulid" },
    ]);
    expect(users.comment).toBe("members");
  });

  it("t.references の参照先が不規則な複数形のとき、実在する表につなぐこと", () => {
    const tables = parseRailsSchema(
      dump(`
  create_table "people" do |t|
  end

  create_table "pets" do |t|
    t.references :person, foreign_key: true
  end`),
    ).tables;
    expect(tables[1].foreignKeys).toEqual([{ columns: ["person_id"], referencedTable: "people" }]);
  });

  it("同じ列に t.references と add_foreign_key があるとき、add_foreign_key の参照先を使うこと", () => {
    const tables = parseRailsSchema(
      dump(`
  create_table "books" do |t|
    t.references :author, foreign_key: true
  end

  create_table "people" do |t|
  end

  add_foreign_key "books", "people", column: "author_id"`),
    ).tables;
    expect(tables[0].foreignKeys).toEqual([{ columns: ["author_id"], referencedTable: "people" }]);
  });

  it("古い :key => value の書き方のとき、id の列を足さないこと", () => {
    const source = dump(`
  create_table "links", :id => false, :force => true do |t|
    t.string "url", :null => false
    t.foreign_key "pages"
  end`);
    expect(columnsOf(source, "links")).toEqual([["url", "string", false]]);
  });
});
