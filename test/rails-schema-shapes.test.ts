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

describe("parseRailsSchema reads the shapes schema.rb uses", () => {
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
    "add_foreign_key from %s to %s without column: marks the existing %s",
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

  it("warns and adds no column when no column matches add_foreign_key", () => {
    const source = referencing("pets", "people", "owner_id");
    expect(parseRailsSchema(source).warnings).toEqual([
      'the foreign key from "pets" to "people" matches no column (expected person_id).',
    ]);
    expect(columnsOf(source, "pets").map((c) => c[0])).toEqual(["id", "owner_id"]);
  });

  it("uses the listed columns as the key, without adding id, for an array primary_key", () => {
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

  it("picks the columns matching a composite primary_key when column: is absent", () => {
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

  it("does not turn t.*_constraint lines into columns", () => {
    const source = dump(`
  create_table "shops" do |t|
    t.unique_constraint ["shop_id", "id"], name: "uniq"
    t.exclusion_constraint "tsrange(a, b) WITH &&", using: :gist
    t.check_constraint "a > 0"
  end`);
    expect(columnsOf(source, "shops")).toEqual([["id", "bigint", true]]);
  });

  it("reads a comment with apostrophes and quotes to its end", () => {
    const [users] = parseRailsSchema(
      dump(`
  create_table "users", comment: "the \\"main\\" users' table" do |t|
    t.string "name", default: "x, comment: no", comment: "User's name"
  end`),
    ).tables;
    expect(users.comment).toBe('the "main" users\' table');
    expect(users.columns[1].comment).toBe("User's name");
  });

  it("takes the type and comment of an id: hash without confusing them with the table's", () => {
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

  it("points t.references at the existing table when its plural is irregular", () => {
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

  it("prefers add_foreign_key over t.references on the same column", () => {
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

  it("adds no id column for the older :key => value syntax", () => {
    const source = dump(`
  create_table "links", :id => false, :force => true do |t|
    t.string "url", :null => false
    t.foreign_key "pages"
  end`);
    expect(columnsOf(source, "links")).toEqual([["url", "string", false]]);
  });
});
