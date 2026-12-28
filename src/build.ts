import { tableLookup } from "./table-lookup.js";
import type {
  RawSchema,
  RawTable,
  SchemaColumn,
  SchemaData,
  SchemaModel,
  SchemaRelation,
} from "./types.js";

export interface BuildOptions {
  /** Regex source strings; a table is dropped if any matches its name. */
  ignoreTables?: string[];
  onWarning?: (message: string) => void;
}

function sanitizeType(type: string): string {
  const word = type
    .replace(/["'`]/g, "")
    .trim()
    .replace(/\s*,\s*/g, ",")
    .replace(/\s+/g, "_")
    .replace(/[^A-Za-z0-9_()[\],]/g, "_");
  return attributeWord(word || "unknown");
}

function sharedNames(tables: RawTable[]): Set<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const { name } of tables) {
    if (seen.has(name)) shared.add(name);
    seen.add(name);
  }
  return shared;
}

function entityNames(tables: RawTable[], shared: Set<string>): Map<RawTable, string> {
  const safe = (name: string) => name.replace(/[^\p{L}\p{M}\p{N}_-]/gu, "_") || "_";
  const entries = tables.map((table) => {
    const qualifier = shared.has(table.name) ? table.schema : null;
    const parts = qualifier ? [qualifier, table.name] : [table.name];
    return { table, written: parts.join("."), id: parts.map(safe).join(".") };
  });
  const taken = new Set(entries.filter((e) => e.id === e.written).map((e) => e.id));
  const names = new Map<RawTable, string>();
  for (const { table, written, id } of entries) {
    let unique = id;
    if (id !== written) {
      for (let n = 2; taken.has(unique); n++) unique = `${id}_${n}`;
      taken.add(unique);
    }
    names.set(table, unique);
  }
  return names;
}

function attributeChars(name: string): string {
  return name.replace(/[^\p{L}\p{M}\p{N}_]|[\u0080-\u00bf]/gu, "_") || "_";
}

function attributeWord(word: string): string {
  return /^(?:[\d()[\],]|(?:pk|fk|uk)\b)/i.test(word) ? `_${word}` : word;
}

/**
 * Comments and labels are emitted inside Mermaid double-quoted strings and
 * `%%` comment lines. Strip the characters that would break out of those
 * contexts (double quotes and newlines); collapse whitespace runs. `%%` has a
 * meaning of its own in Mermaid source, so a run of `%` is collapsed to one and
 * the text never contains `%%`.
 */
function sanitizeText(text: string): string {
  return text
    .replace(/["\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/%+/g, "%")
    .trim();
}

/**
 * Convert a normalized schema into the front-end's `SCHEMA_DATA`. Relations
 * are derived purely from foreign keys: the referenced table is the "one"
 * side, the table holding the FK is the "many" side. A FK whose columns are
 * all NOT NULL renders as mandatory (`||`), otherwise optional (`|o`).
 */
export function buildSchemaData(schema: RawSchema, options: BuildOptions = {}): SchemaData {
  const patterns = (options.ignoreTables ?? []).map((p) => {
    try {
      return new RegExp(p);
    } catch (err) {
      throw new Error(
        `Invalid ignore-tables pattern ${JSON.stringify(p)}: ${(err as Error).message}`,
      );
    }
  });
  const isIgnored = (name: string) => patterns.some((re) => re.test(name));

  const tables = schema.tables.filter((t) => !isIgnored(t.name));
  const shared = sharedNames(tables);
  const names = entityNames(tables, shared);
  const displayName = (table: RawTable) =>
    table.schema && shared.has(table.name) ? `${table.schema}.${table.name}` : table.name;

  const models: SchemaModel[] = tables.map((table) => ({
    TableName: sanitizeText(displayName(table)),
    TableComment: sanitizeText(table.comment ?? ""),
    ModelName: names.get(table) ?? table.name,
    IsModelExist: true,
    Columns: buildColumns(table),
  }));

  const findTable = tableLookup(schema.tables);
  const relations: SchemaRelation[] = [];
  let outside = 0;
  for (const table of tables) {
    for (const fk of table.foreignKeys) {
      // Skip edges that would dangle: the referenced table was filtered out
      // (or never introspected), so the diagram would show an orphan node.
      const target = findTable(
        { schema: fk.referencedSchema, name: fk.referencedTable },
        table.schema,
      );
      if (!target) outside++;
      const referenced = target && names.get(target);
      const referencing = names.get(table);
      if (referenced === undefined || referencing === undefined) continue;

      const fkColumns = new Set(fk.columns);
      const cols = table.columns.filter((c) => fkColumns.has(c.name));
      // A FK is mandatory only when its columns are present and all NOT NULL.
      // An empty match (parse gap / column not found) must not vacuously read
      // as mandatory, so default to optional.
      const mandatory = cols.length > 0 && cols.every((c) => !c.nullable);

      relations.push({
        LeftModelName: referenced,
        LeftValue: mandatory ? "||" : "|o",
        Line: "--",
        RightModelName: referencing,
        RightValue: "o{",
        Comment: sanitizeText(relationComment(displayName(table), fk.columns)),
      });
    }
  }
  if (outside > 0) {
    options.onWarning?.(
      `${outside} foreign key(s) refer to a table that was not read (another schema, or missing from the source); no line is drawn for them.`,
    );
  }

  return { Models: models, Relations: relations };
}

/**
 * Describe a foreign key as the association it implies: the referenced (left)
 * table `has_many` of the child, and the child `belongs_to` the parent. The
 * belongs_to name is derived from the foreign key column (`team_id` -> `team`),
 * which is usually the association name; composite keys are joined with `+`.
 */
function relationComment(childTable: string, fkColumns: string[]): string {
  const belongsTo = fkColumns.length === 1 ? fkColumns[0].replace(/_id$/, "") : fkColumns.join("+");
  return `has_many: ${childTable}, belongs_to: ${belongsTo}`;
}

function buildColumns(table: RawTable): SchemaColumn[] {
  const fkColumns = new Set(table.foreignKeys.flatMap((fk) => fk.columns));
  return table.columns.map((column) => {
    let key: SchemaColumn["key"] = "";
    if (column.primaryKey) key = "PK";
    else if (fkColumns.has(column.name)) key = "FK";
    const chars = attributeChars(column.name);
    const name = attributeWord(chars);
    const renamed = name !== chars;
    const comment = [renamed ? `(${column.name})` : "", column.comment ?? ""].join(" ");
    return {
      name,
      type: sanitizeType(column.type),
      key,
      comment: sanitizeText(comment),
    };
  });
}
