import type { Introspector, RawColumn, RawSchema, RawTable } from "../../types.js";
import { pluralCandidates, singularCandidates } from "./inflections.js";
import { parseRubyArguments, type RubyOptions, type RubyValue } from "./ruby-args.js";

/**
 * Parses a Rails `db/schema.rb`. Handles `create_table` blocks (implicit `id`
 * primary key, `t.<type>` columns, `t.references`/`t.belongs_to`,
 * `t.timestamps`) and `add_foreign_key` statements. Foreign keys come from
 * both `add_foreign_key` (authoritative) and `foreign_key: true` references,
 * deduplicated by table + columns.
 */
export class RailsSchemaIntrospector implements Introspector {
  constructor(private readonly source: string) {}

  async introspect(): Promise<RawSchema> {
    return parseRailsSchema(this.source);
  }
}

interface DeclaredForeignKey {
  from: string;
  to: string;
  options: RubyOptions;
}

interface ReferenceForeignKey {
  table: RawTable;
  column: string;
  association: string;
  toTable: string | null;
}

interface Declarations {
  declared: DeclaredForeignKey[];
  references: ReferenceForeignKey[];
}

function asString(value: RubyValue): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function asStrings(value: RubyValue): string[] {
  const values = Array.isArray(value) ? value : [value];
  return values.map(asString).filter((v) => v !== null);
}

export function parseRailsSchema(source: string): RawSchema {
  const lines = source.split("\n");
  const tables = new Map<string, RawTable>();
  const compositeKeys = new Map<RawTable, string[]>();
  const found: Declarations = { declared: [], references: [] };

  const declare = (from: string, args: RubyValue[], options: RubyOptions) => {
    const to = asString(args[0]);
    if (to) found.declared.push({ from, to, options });
  };

  let current: RawTable | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();

    const createMatch = /^create_table\b(.*)\sdo\s*\|/.exec(line);
    if (createMatch) {
      const { positional, options } = parseRubyArguments(createMatch[1]);
      const name = asString(positional[0]);
      if (!name) continue;
      current = { name, comment: asString(options.get("comment")), columns: [], foreignKeys: [] };
      tables.set(name, current);

      const id = options.get("id");
      const primaryKey = options.get("primary_key");
      if (Array.isArray(primaryKey)) {
        compositeKeys.set(current, asStrings(primaryKey));
      } else if (id !== false) {
        const idOptions: RubyOptions = id instanceof Map ? id : new Map();
        current.columns.push({
          name: asString(primaryKey) ?? "id",
          type: asString(id) ?? asString(idOptions.get("type")) ?? "bigint",
          nullable: false,
          primaryKey: true,
          comment: asString(idOptions.get("comment")),
        });
      }
      continue;
    }

    if (line === "end" && current) {
      current = null;
      continue;
    }

    if (current && line.startsWith("t.")) {
      parseColumnLine(line, current, found, declare);
      continue;
    }

    const fkMatch = /^add_foreign_key\b(.*)$/.exec(line);
    if (fkMatch) {
      const { positional, options } = parseRubyArguments(fkMatch[1]);
      const from = asString(positional[0]);
      if (from) declare(from, positional.slice(1), options);
    }
  }

  for (const [table, names] of compositeKeys) {
    for (const column of table.columns) {
      if (!names.includes(column.name)) continue;
      column.primaryKey = true;
      column.nullable = false;
    }
  }

  return { tables: [...tables.values()], warnings: resolveForeignKeys(tables, found) };
}

function resolveForeignKeys(
  tables: Map<string, RawTable>,
  { declared, references }: Declarations,
): string[] {
  const warnings: string[] = [];
  const seen = new Set<string>();
  const add = (table: RawTable, columns: string[], referencedTable: string) => {
    const key = `${table.name}|${[...columns].sort().join(",")}`;
    if (seen.has(key)) return;
    seen.add(key);
    table.foreignKeys.push({ columns, referencedTable });
  };

  for (const { from, to, options } of declared) {
    const table = tables.get(from);
    if (!table) {
      warnings.push(
        `a foreign key from "${from}" to "${to}" is skipped: "${from}" is not in the file.`,
      );
      continue;
    }
    let columns = asStrings(options.get("column"));
    if (columns.length === 0) {
      columns = defaultColumns(table, to, options.get("primary_key"), warnings);
    }
    add(table, columns, to);
  }

  for (const { table, column, association, toTable } of references) {
    const candidates = pluralCandidates(association);
    add(table, [column], toTable ?? candidates.find((c) => tables.has(c)) ?? candidates[0]);
  }

  return warnings;
}

function defaultColumns(
  table: RawTable,
  referencedTable: string,
  primaryKey: RubyValue,
  warnings: string[],
): string[] {
  const unqualified = referencedTable.slice(referencedTable.lastIndexOf(".") + 1);
  const stems = singularCandidates(unqualified);
  const keys = Array.isArray(primaryKey) ? asStrings(primaryKey) : ["id"];
  return keys.map((key) => {
    const names = stems.map((stem) => `${stem}_${key}`);
    const column = names.find((name) => table.columns.some((c) => c.name === name));
    if (column) return column;
    warnings.push(
      `the foreign key from "${table.name}" to "${referencedTable}" matches no column (expected ${names[0]}).`,
    );
    return names[0];
  });
}

function parseColumnLine(
  line: string,
  table: RawTable,
  found: Declarations,
  declare: (from: string, args: RubyValue[], options: RubyOptions) => void,
): void {
  const typeMatch = /^t\.(\w+)\b(.*)$/.exec(line);
  if (!typeMatch) return;
  let type = typeMatch[1];

  if (type === "index" || type.endsWith("_constraint")) return;

  const { positional, options } = parseRubyArguments(typeMatch[2]);

  if (type === "foreign_key") {
    declare(table.name, positional, options);
    return;
  }

  if (type === "timestamps") {
    for (const name of ["created_at", "updated_at"]) {
      table.columns.push({
        name,
        type: "datetime",
        nullable: false,
        primaryKey: false,
        comment: null,
      });
    }
    return;
  }

  const name = asString(positional[0]);
  if (!name) return;
  if (type === "column") type = asString(positional[1]) ?? type;
  const nullable = options.get("null") !== false;
  const comment = asString(options.get("comment"));

  if (type === "references" || type === "belongs_to") {
    const refType = asString(options.get("type")) ?? "bigint";
    table.columns.push({ name: `${name}_id`, type: refType, nullable, primaryKey: false, comment });
    const foreignKey = options.get("foreign_key");
    if (options.get("polymorphic")) {
      table.columns.push({
        name: `${name}_type`,
        type: "string",
        nullable,
        primaryKey: false,
        comment: null,
      });
    } else if (foreignKey) {
      const toTable = foreignKey instanceof Map ? asString(foreignKey.get("to_table")) : null;
      found.references.push({ table, column: `${name}_id`, association: name, toTable });
    }
    return;
  }

  const column: RawColumn = { name, type, nullable, primaryKey: false, comment };
  table.columns.push(column);
}
