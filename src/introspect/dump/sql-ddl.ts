import { isDefaultSchema, type TableName, tableLookup } from "../../table-lookup.js";
import type { Introspector, RawColumn, RawForeignKey, RawSchema, RawTable } from "../../types.js";

/**
 * Parses CREATE TABLE / ALTER TABLE DDL across the common dialects (Postgres,
 * MySQL, SQLite). It is intentionally lenient: it recognizes column types,
 * NOT NULL, primary keys (inline and table-level), and foreign keys (inline
 * REFERENCES, table-level FOREIGN KEY, and separate ALTER TABLE statements as
 * emitted by pg_dump). Dialect-specific extras it doesn't understand are
 * skipped rather than treated as errors.
 */
export class SqlDdlIntrospector implements Introspector {
  constructor(private readonly sql: string) {}

  async introspect(): Promise<RawSchema> {
    return parseSqlDdl(this.sql);
  }
}

export function parseSqlDdl(sql: string): RawSchema {
  const { cleaned, masked, unclosed } = scan(sql);
  const tables = new Map<string, TableDefinition>();

  const schemaAt = currentSchemas(sql, cleaned, masked);
  const created = findCreateTables(cleaned, masked, schemaAt);
  for (const { reference, body, maskedBody, comment } of created) {
    const definition = parseTableBody(reference, body, maskedBody);
    definition.table.comment = comment;
    tables.set(tableKey(reference), definition);
  }

  const findTable = definitionLookup([...tables.values()]);
  const lostForeignKeys = applyAlterStatements(cleaned, masked, findTable, schemaAt);
  applyComments(cleaned, masked, findTable, schemaAt);

  for (const definition of tables.values()) resolveKeys(definition, findTable);

  const warnings: string[] = [];
  const unread = (masked.match(CREATE_ANY_TABLE)?.length ?? 0) - created.length;
  if (unread > 0) warnings.push(`${unread} CREATE TABLE statement(s) could not be read.`);
  if (lostForeignKeys > 0) {
    warnings.push(
      `${lostForeignKeys} foreign key(s) are declared on a table that is not in the file.`,
    );
  }
  if (unclosed) {
    warnings.push("a quote is never closed; everything after it was skipped.");
  }

  return { tables: [...tables.values()].map((d) => d.table), warnings };
}

type SchemaAt = (position: number) => string | undefined;

const SCHEMA_SWITCH =
  /(?<=^|;)\s*(?:USE\s+(`[^`]*`|\w+)\s*(?=;)|SET\s+(?:(?:SESSION|LOCAL)\s+)?search_path(?:\s*=|\s+TO\b)([^;]*)|RESET\s+(?:search_path|ALL)\b)/dgi;
const BATCH_SEPARATOR_LINE = /^GO[ \t]*\r?$/im;
const LONGEST_SCHEMA_NAME = 128;

function currentSchemas(sql: string, cleaned: string, masked: string): SchemaAt {
  const useNamesDatabase = BATCH_SEPARATOR_LINE.test(sql);
  const switches = [...masked.matchAll(SCHEMA_SWITCH)]
    .filter((match) => !(match[1] && useNamesDatabase))
    .map((match) => {
      const named = match[1]
        ? unwrapQuotes(sliceGroup(cleaned, match, 1))
        : firstSearchPathSchema(sliceGroup(cleaned, match, 2));
      const schema = named && named.length <= LONGEST_SCHEMA_NAME ? named : undefined;
      return { position: match.index, schema };
    });
  return (position) => {
    let low = 0;
    let high = switches.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (switches[middle].position < position) low = middle + 1;
      else high = middle;
    }
    return switches[low - 1]?.schema;
  };
}

function firstSearchPathSchema(list: string): string | undefined {
  const first = list
    .split(",")
    .map((entry) => entry.trim().replace(/^['"]|['"]$/g, ""))
    .find((entry) => entry !== "$user");
  return first && !/^default$/i.test(first) ? first : undefined;
}

interface TableDefinition {
  table: RawTable;
  primaryKey: string[];
}

type FindDefinition = (
  reference: TableName,
  fromSchema?: string | null,
) => TableDefinition | undefined;

function tableKey({ schema, name }: TableName): string {
  return JSON.stringify([schema && !isDefaultSchema(schema) ? schema : "", name]);
}

function definitionLookup(definitions: TableDefinition[]): FindDefinition {
  const definitionOf = new Map(definitions.map((d) => [d.table, d]));
  const findTable = tableLookup([...definitionOf.keys()]);
  return (reference, fromSchema) => {
    const table = findTable(reference, fromSchema);
    return table && definitionOf.get(table);
  };
}

function nameLookup<T>(entries: Iterable<[string, T]>): (name: string) => T | undefined {
  const exact = new Map(entries);
  const folded = new Map<string, T | undefined>();
  for (const [name, value] of exact) {
    const key = name.toLowerCase();
    folded.set(key, folded.has(key) ? undefined : value);
  }
  return (name) => exact.get(name) ?? folded.get(name.toLowerCase());
}

function columnLookup(table: RawTable): (name: string) => RawColumn | undefined {
  return nameLookup(table.columns.map((c): [string, RawColumn] => [c.name, c]));
}

function resolveKeys({ table, primaryKey }: TableDefinition, findTable: FindDefinition): void {
  const findColumn = columnLookup(table);
  for (const name of primaryKey) {
    const column = findColumn(name);
    if (!column) continue;
    column.primaryKey = true;
    column.nullable = false;
  }

  // A column with both an inline `REFERENCES` and a table-level `FOREIGN KEY`
  // (or a separate ALTER) would otherwise emit duplicate edges. Dedupe by
  // (columns, referenced table).
  const seen = new Set<string>();
  table.foreignKeys = table.foreignKeys
    .map((fk) => {
      const written = { schema: fk.referencedSchema, name: fk.referencedTable };
      const target = findTable(written, table.schema)?.table ?? written;
      const columns = fk.columns.map((name) => findColumn(name)?.name ?? name);
      return {
        key: JSON.stringify([[...columns].sort(), target.schema, target.name]),
        foreignKey: {
          columns,
          referencedSchema: target.schema ?? written.schema,
          referencedTable: target.name,
        },
      };
    })
    .filter(({ key }) => {
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map(({ foreignKey }) => foreignKey);
}

/**
 * Split a dotted reference (`schema.table.col`) into unquoted segments,
 * honoring quoted/bracketed segments so a `.` inside `"a.b"` / `[a.b]` is not
 * treated as a separator.
 */
function dottedParts(ref: string): string[] {
  const parts: string[] = [];
  let current = "";
  let close = ""; // closing delimiter expected while inside a quoted segment
  for (const ch of ref.trim()) {
    if (close) {
      current += ch;
      if (ch === close) close = "";
    } else if (ch === '"' || ch === "`") {
      close = ch;
      current += ch;
    } else if (ch === "[") {
      close = "]";
      current += ch;
    } else if (ch === ".") {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current) parts.push(current);
  return parts.map(unwrapQuotes);
}

/** Apply pg_dump-style `COMMENT ON TABLE/COLUMN ... IS '...'` statements. */
function applyComments(
  cleaned: string,
  masked: string,
  findTable: FindDefinition,
  schemaAt: SchemaAt,
): void {
  const re = new RegExp(
    `\\bCOMMENT\\s+ON\\s+(TABLE|COLUMN)\\s+(${ID})\\s+IS\\s+E?('\\s*')`,
    "gidu",
  );
  const columnsOf = new Map<RawTable, (name: string) => RawColumn | undefined>();
  for (const m of masked.matchAll(re)) {
    const parts = dottedParts(sliceGroup(cleaned, m, 2));
    const comment = literalValue(sliceGroup(cleaned, m, 3));
    if (m[1].toUpperCase() === "TABLE") {
      const table = findTable(tableName(parts), schemaAt(m.index))?.table;
      if (table) table.comment = comment;
      continue;
    }
    if (parts.length < 2) continue; // need at least table.column
    const table = findTable(tableName(parts.slice(0, -1)), schemaAt(m.index))?.table;
    if (!table) continue;
    const findColumn = columnsOf.get(table) ?? columnLookup(table);
    columnsOf.set(table, findColumn);
    const column = findColumn(parts[parts.length - 1]);
    if (column) column.comment = comment;
  }
}

function literalValue(literal: string): string {
  return literal.slice(1, -1).replace(/''/g, "'");
}

/** Opening delimiter -> closing delimiter for the maskable quoted spans. */
const QUOTE_CLOSE: Record<string, string> = { "'": "'", '"': '"', "`": "`", "[": "]" };

const MYSQL_DUMP =
  /^-- (?:MySQL|MariaDB) dump|^-- phpMyAdmin|\)\s*ENGINE\s*=\s*(?:InnoDB|MyISAM|MEMORY|Aria)\b|^\)\s*DEFAULT\s+(?:CHARSET|CHARACTER\s+SET)\b/im;
const FIRST_DATA_STATEMENT = /^[ \t]*(?:INSERT|REPLACE|UPDATE|MERGE|COPY)\s/im;
const BACKTICK_STATEMENT = /^[ \t]*(?:CREATE|ALTER)\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`/im;
const MYSQL_ONLY_SYNTAX = /\bAUTO_INCREMENT\b|\p{L}\\'\p{L}/iu;
const BACKSLASH_ESCAPES: Record<string, string> = {
  n: "\n",
  r: "\r",
  t: "\t",
  "0": "\0",
  "%": "\\%",
  _: "\\_",
};

const COPY_LINE = /COPY[ \t](?:"[^"\n]*"|[^;\n"])*;/iy;
const DOLLAR_TAG = /\$(?:[A-Za-z_]\w*)?\$/y;
const EVERY_DOLLAR_TAG = /(?=(\$(?:[A-Za-z_]\w*)?\$))/g;
const DO_BLOCK_OPENING = /(?:^|[;\s])DO\s+(?:LANGUAGE\s+\w+\s+)?$/i;
const PLAIN_TEXT = /[^-#/$'"`[\n]+/y;
const QUOTED_TEXT: Record<string, RegExp> = {
  "'": /[^'\\]+/y,
  '"': /[^"\\]+/y,
  "`": /[^`\\]+/y,
  "]": /[^\]\\]+/y,
};
const GO_LINE = /GO[ \t]*(?=\r?\n|$)/iy;

interface ScannedSql {
  cleaned: string;
  masked: string;
  unclosed: boolean;
}

function dollarTagFinder(sql: string): (tag: string, from: number) => number {
  const positions = new Map<string, number[]>();
  for (const match of sql.matchAll(EVERY_DOLLAR_TAG)) {
    const list = positions.get(match[1]);
    if (list) list.push(match.index);
    else positions.set(match[1], [match.index]);
  }
  for (const list of positions.values()) list.reverse();
  return (tag, from) => {
    const list = positions.get(tag) ?? [];
    while (list.length && list[list.length - 1] < from) list.pop();
    return list[list.length - 1] ?? -1;
  };
}

function isMysql(sql: string): boolean {
  const firstData = sql.search(FIRST_DATA_STATEMENT);
  const schema = firstData === -1 ? sql : sql.slice(0, firstData);
  return (
    MYSQL_DUMP.test(schema) || (BACKTICK_STATEMENT.test(schema) && MYSQL_ONLY_SYNTAX.test(schema))
  );
}

function scan(sql: string): ScannedSql {
  const mysql = isMysql(sql);
  const findDollarTag = dollarTagFinder(sql);
  let doBlockTag: string | undefined;
  let noCommentEnd = false;
  let cleaned = "";
  let masked = "";
  let unclosed = false;
  let i = 0;
  const matchAt = (re: RegExp): string | undefined => {
    re.lastIndex = i;
    return re.exec(sql)?.[0];
  };
  const emit = (text: string) => {
    cleaned += text;
    masked += text;
  };
  const skipTo = (end: number) => {
    emit(" ");
    i = end === -1 ? sql.length : end;
  };

  while (i < sql.length) {
    const ch = sql[i];

    const lineStart = i === 0 || sql[i - 1] === "\n";

    if ((ch === "-" && sql[i + 1] === "-") || (ch === "#" && (mysql || lineStart))) {
      skipTo(sql.indexOf("\n", i));
      continue;
    }
    if (ch === "/" && sql[i + 1] === "*" && !noCommentEnd) {
      const end = sql.indexOf("*/", i + 2);
      if (end !== -1) {
        skipTo(end + 2);
        continue;
      }
      noCommentEnd = true;
    }
    if (lineStart) {
      const copy = matchAt(COPY_LINE);
      if (copy && /\sFROM\s+stdin\b/i.test(copy)) {
        const end = sql.indexOf("\n\\.", i + copy.length);
        skipTo(end === -1 ? -1 : end + 3);
        continue;
      }
      const go = matchAt(GO_LINE);
      if (go) {
        emit(";");
        i += go.length;
        continue;
      }
    }
    if (ch === "$" && !mysql) {
      const tag = matchAt(DOLLAR_TAG);
      if (tag && tag === doBlockTag) {
        doBlockTag = undefined;
        skipTo(i + tag.length);
        continue;
      }
      if (tag && !/[\p{L}\p{N}_$]/u.test(sql[i - 1] ?? "")) {
        const end = findDollarTag(tag, i + tag.length);
        if (end !== -1) {
          const opensDoBlock =
            !doBlockTag && DO_BLOCK_OPENING.test(sql.slice(Math.max(0, i - 40), i));
          if (opensDoBlock) doBlockTag = tag;
          skipTo((opensDoBlock ? i : end) + tag.length);
          continue;
        }
      }
    }

    const plain = matchAt(PLAIN_TEXT) ?? ch;
    emit(plain);
    i += plain.length;
    const close = QUOTE_CLOSE[ch];
    if (!close || (ch === "[" && /[\w\]]/.test(sql[i - 2] ?? ""))) continue;

    const backslash =
      (mysql && (ch === "'" || ch === '"')) ||
      (ch === "'" && /(?:^|\W)E$/i.test(sql.slice(Math.max(0, i - 3), i - 1)));
    unclosed = true;
    while (i < sql.length) {
      let text = sql[i];
      if (text === close) {
        if (sql[i + 1] !== close) {
          emit(close);
          i++;
          unclosed = false;
          break;
        }
        text = close + close; // doubled-delimiter escape -> content
        i += 2;
      } else if (text === "\\" && backslash && i + 1 < sql.length) {
        const escaped = sql[i + 1];
        text = escaped === close ? close + close : (BACKSLASH_ESCAPES[escaped] ?? escaped);
        i += 2;
      } else {
        text = matchAt(QUOTED_TEXT[close]) ?? text;
        i += text.length;
      }
      cleaned += text;
      masked += " ".repeat(text.length);
    }
  }
  return { cleaned, masked, unclosed };
}

/** Strip surrounding quotes/brackets from a segment, collapsing doubled escapes. */
function unwrapQuotes(segment: string): string {
  const s = segment.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"'))
    return s.slice(1, -1).replace(/""/g, '"');
  if (s.length >= 2 && s.startsWith("`") && s.endsWith("`"))
    return s.slice(1, -1).replace(/``/g, "`");
  if (s.length >= 2 && s.startsWith("[") && s.endsWith("]"))
    return s.slice(1, -1).replace(/\]\]/g, "]");
  return s;
}

function tableName(parts: string[]): TableName {
  return { schema: parts[parts.length - 2] || undefined, name: parts[parts.length - 1] ?? "" };
}

/** Resolve an identifier to its final segment, unquoted (`public."Order"` -> `Order`). */
function unquote(identifier: string): string {
  const parts = dottedParts(identifier);
  return parts.length ? parts[parts.length - 1] : "";
}

/**
 * Slice capture group `n` from `source` using the match's `d`-flag indices.
 * Matches run against the masked copy, so the real text is sliced from the
 * aligned original rather than read from the (blanked) masked capture.
 */
function sliceGroup(source: string, match: RegExpExecArray, n: number): string {
  const span = match.indices?.[n];
  return span ? source.slice(span[0], span[1]) : (match[n] ?? "");
}

// A single identifier segment, then a dotted chain of segments. Supports
// quoted/bracketed, mixed-case, and schema-qualified names from any dialect.
const SEG = `(?:"(?:[^"]|"")+"|\`(?:[^\`]|\`\`)+\`|\\[(?:[^\\]]|\\]\\])+\\]|[\\p{L}\\p{M}\\p{N}_$]+)`;
const ID = `${SEG}(?:\\.${SEG})*`;

/** First column-constraint keyword; everything before it is the column type. */
const COLUMN_CONSTRAINT_KEYWORD =
  /\b(NOT\s+NULL|NULL|PRIMARY\s+KEY|UNIQUE|REFERENCES|DEFAULT|CHECK|GENERATED|COLLATE|COMMENT|CONSTRAINT|AUTO_INCREMENT|AUTOINCREMENT|ON\s+UPDATE|ON\s+DELETE|IDENTITY)\b/i;

const CREATE_ANY_TABLE =
  /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:GLOBAL|LOCAL)\s+)?(?:\w+\s+)?TABLE\b/gi;
const CREATE_TABLE = new RegExp(
  `\\bCREATE\\s+(?:UNLOGGED\\s+)?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${ID})\\s*\\(`,
  "gidu",
);

const TABLE_COMMENT = /[^;(]*?\bCOMMENT(?:\s*=\s*|\s+)('\s*')/diy;

interface CreatedTable {
  reference: TableName;
  body: string;
  maskedBody: string;
  comment: string | null;
}

function findCreateTables(cleaned: string, masked: string, schemaAt: SchemaAt): CreatedTable[] {
  const out: CreatedTable[] = [];
  // Match on `masked` so parens inside a literal/identifier can't be mistaken
  // for the table body; slice the real name and bodies from the same indices.
  const closeOf = matchingParens(masked);
  for (const match of masked.matchAll(CREATE_TABLE)) {
    const openParen = (match.index ?? 0) + match[0].length - 1;
    const closeParen = closeOf.get(openParen);
    if (closeParen === undefined) continue;
    TABLE_COMMENT.lastIndex = closeParen + 1;
    const comment = TABLE_COMMENT.exec(masked);
    const { schema, name } = tableName(dottedParts(sliceGroup(cleaned, match, 1)));
    out.push({
      reference: { schema: schema ?? schemaAt(match.index), name },
      body: cleaned.slice(openParen + 1, closeParen),
      maskedBody: masked.slice(openParen + 1, closeParen),
      comment: comment ? literalValue(sliceGroup(cleaned, comment, 1)) : null,
    });
  }
  return out;
}

/**
 * The index of the `)` that closes each `(` in `sql`, found in one pass so a
 * dump full of unclosed bodies is not rescanned to its end once per table.
 * Unclosed parens have no entry.
 */
function matchingParens(sql: string): Map<number, number> {
  const closeOf = new Map<number, number>();
  const open: number[] = [];
  for (let i = 0; i < sql.length; i++) {
    if (sql[i] === "(") open.push(i);
    else if (sql[i] === ")") {
      const start = open.pop();
      if (start !== undefined) closeOf.set(start, i);
    }
  }
  return closeOf;
}

/** Given the index of an opening `(`, return [innerStart, innerEnd) indices. */
function balancedSpan(sql: string, openIndex: number): [number, number] | null {
  let depth = 0;
  for (let i = openIndex; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return [openIndex + 1, i];
    }
  }
  return null;
}

/** Top-level comma-separated item spans, ignoring commas inside brackets. */
function topLevelSpans(body: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (ch === "," && depth === 0) {
      spans.push([start, i]);
      start = i + 1;
    }
  }
  spans.push([start, body.length]);
  return spans.filter(([a, b]) => body.slice(a, b).trim() !== "");
}

/**
 * The leading identifier of a column-list item, dropping any trailing sort or
 * length modifier (`ASC`, `(10)`, ...). Matched on the masked copy so a quoted
 * name containing spaces/commas stays a single token, then sliced from the
 * real text by the aligned offset.
 */
function firstIdentifier(real: string, masked: string): string {
  const m = new RegExp(`^\\s*(${ID})`, "u").exec(masked);
  if (!m) return "";
  const end = m[0].length;
  return unquote(real.slice(end - m[1].length, end));
}

/** Split a column-list body into identifier names, quote/space/comma-safe. */
function splitColumnNames(real: string, masked: string): string[] {
  return topLevelSpans(masked)
    .map(([s, e]) => firstIdentifier(real.slice(s, e), masked.slice(s, e)))
    .filter(Boolean);
}

const CONSTRAINT_PREFIX = new RegExp(
  `^CONSTRAINT\\s+(?:${SEG}\\s+)?(?=(?:PRIMARY\\s+KEY|FOREIGN\\s+KEY|UNIQUE|CHECK|EXCLUDE)\\b)`,
  "iu",
);

const INDEX_DEFINITION = new RegExp(
  `^(?:(?:FULLTEXT|SPATIAL)\\s+(?:KEY|INDEX)|KEY|INDEX|EXCLUDE)\\b` +
    `(?:\\s+(?!USING\\b)${SEG})?(?:\\s+(?:UNIQUE|CLUSTERED|NONCLUSTERED))*` +
    `(?:\\s+USING\\s+\\w+)?\\s*\\((?!\\s*[\\d'])`,
  "iu",
);

function emptyTable(reference: TableName): RawTable {
  return { ...reference, comment: null, columns: [], foreignKeys: [] };
}

function parseTableBody(reference: TableName, body: string, maskedBody: string): TableDefinition {
  const table = emptyTable(reference);
  const definition: TableDefinition = { table, primaryKey: [] };

  // Iterate spans computed from the masked body (literal commas are inert),
  // slicing the real and masked text at the same offsets.
  for (const [s, e] of topLevelSpans(maskedBody)) {
    const item = body.slice(s, e).trim();
    const maskedItem = maskedBody.slice(s, e).trim();
    if (applyTableConstraint(definition, item, maskedItem)) continue;

    const column = parseColumnDefinition(item, maskedItem);
    if (column) {
      table.columns.push(column.column);
      if (column.primaryKey) definition.primaryKey.push(column.column.name);
      if (column.foreignKey) table.foreignKeys.push(column.foreignKey);
    }
  }
  return definition;
}

function applyTableConstraint(
  { table, primaryKey }: TableDefinition,
  item: string,
  maskedItem: string,
): boolean {
  const prefix = CONSTRAINT_PREFIX.exec(maskedItem)?.[0].length ?? 0;
  const clause = item.slice(prefix);
  const maskedClause = maskedItem.slice(prefix);

  if (/^PRIMARY\s+KEY/i.test(maskedClause)) {
    primaryKey.push(...columnList(clause, maskedClause));
    return true;
  }
  if (/^FOREIGN\s+KEY/i.test(maskedClause)) {
    const fk = parseTableForeignKey(clause, maskedClause);
    if (fk) table.foreignKeys.push(fk);
    return true;
  }
  return /^(?:UNIQUE|CHECK|PRIMARY)\b/i.test(maskedClause) || INDEX_DEFINITION.test(maskedClause);
}

function columnList(clause: string, maskedClause: string): string[] {
  const start = maskedClause.indexOf("(");
  if (start === -1) return [];
  // Use the FIRST balanced group on the masked clause (so a `)` inside a quoted
  // column name doesn't close it early), then slice the real names by index.
  const span = balancedSpan(maskedClause, start);
  if (span === null) return [];
  return splitColumnNames(clause.slice(span[0], span[1]), maskedClause.slice(span[0], span[1]));
}

function parseTableForeignKey(clause: string, maskedClause: string): RawForeignKey | null {
  const cols = columnList(clause, maskedClause);
  // Match REFERENCES on the masked clause so a column literally named
  // "REFERENCES" can't be mistaken for the keyword; slice the real target name.
  const ref = new RegExp(`REFERENCES\\s+(${ID})`, "idu").exec(maskedClause);
  if (!cols.length || !ref) return null;
  return foreignKeyTo(cols, sliceGroup(clause, ref, 1));
}

function foreignKeyTo(columns: string[], identifier: string): RawForeignKey {
  const { schema, name } = tableName(dottedParts(identifier));
  return { columns, referencedSchema: schema, referencedTable: name };
}

interface ParsedColumn {
  column: RawColumn;
  primaryKey: boolean;
  foreignKey: RawForeignKey | null;
}

function parseColumnDefinition(item: string, maskedItem: string): ParsedColumn | null {
  const nameMatch = new RegExp(`^(${ID})\\s+(.*)$`, "isu").exec(item);
  if (!nameMatch) return null;
  const name = unquote(nameMatch[1]);
  const rest = nameMatch[2];
  // Same offset in the masked item: the name is an identifier, so it is
  // byte-identical in both copies. Scan keywords on the masked rest so
  // keywords inside a literal (e.g. `DEFAULT 'not null'`) are ignored.
  const maskedRest = maskedItem.slice(item.length - rest.length);

  // Type is everything before the first column-constraint keyword. Stopping at
  // the keyword (rather than greedily consuming words) keeps multi-word types
  // like `timestamp without time zone` / `double precision` intact while not
  // absorbing `NOT NULL` / `PRIMARY KEY` / `REFERENCES ...` into the type.
  const kw = COLUMN_CONSTRAINT_KEYWORD.exec(maskedRest);
  const type = (
    (kw ? rest.slice(0, kw.index) : rest).trim() || rest.trim().split(/\s+/)[0]
  ).replace(/^\[([^\]]+)\]/, "$1");

  const nullable = !/\bNOT\s+NULL\b/i.test(maskedRest);
  const primaryKey = /\bPRIMARY\s+KEY\b/i.test(maskedRest);

  // Comment value is read from the real text (the literal content matters here).
  const commentMatch = /\bCOMMENT\s+('\s*')/di.exec(maskedRest);
  const comment = commentMatch ? literalValue(sliceGroup(rest, commentMatch, 1)) : null;

  let foreignKey: RawForeignKey | null = null;
  // Match on the masked rest (so `references` inside a literal is inert) but
  // slice the real referenced name from `rest` by index — a quoted/bracketed
  // table name is blanked in the masked copy, so reading the capture directly
  // would yield whitespace.
  const refMatch = new RegExp(`\\bREFERENCES\\s+(${ID})`, "idu").exec(maskedRest);
  if (refMatch) {
    foreignKey = foreignKeyTo([name], sliceGroup(rest, refMatch, 1));
  }

  return {
    column: { name, type, nullable, primaryKey, comment },
    primaryKey,
    foreignKey,
  };
}

function applyAlterStatements(
  cleaned: string,
  masked: string,
  findTable: FindDefinition,
  schemaAt: SchemaAt,
): number {
  const re = new RegExp(
    `\\bALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?(${ID})(?=\\s)`,
    "gidu",
  );
  const statements = [...masked.matchAll(re)];
  const columnNames = new Map<RawTable, Set<string>>();
  const addColumn = (target: TableDefinition, item: string, maskedItem: string) => {
    const added = parseColumnDefinition(item, maskedItem);
    if (!added) return;
    const { table, primaryKey } = target;
    const names = columnNames.get(table) ?? new Set(table.columns.map((c) => c.name));
    columnNames.set(table, names);
    if (!names.has(added.column.name)) {
      names.add(added.column.name);
      table.columns.push(added.column);
    }
    if (added.primaryKey) primaryKey.push(added.column.name);
    if (added.foreignKey) table.foreignKeys.push(added.foreignKey);
  };
  let lost = 0;
  statements.forEach((match, n) => {
    const reference = tableName(dottedParts(sliceGroup(cleaned, match, 1)));
    const start = match.index + match[0].length;
    const maskedRest = masked.slice(start, statements[n + 1]?.index).split(";", 1)[0];
    const rest = cleaned.slice(start, start + maskedRest.length);

    const found = findTable(reference, schemaAt(match.index));
    const target = found ?? { table: emptyTable(reference), primaryKey: [] };
    let adding = false;
    for (const [s, e] of topLevelSpans(maskedRest)) {
      const item = rest.slice(s, e).trim();
      const maskedItem = maskedRest.slice(s, e).trim();
      const add = /^(?:WITH\s+(?:NO)?CHECK\s+)?ADD\s+/i.exec(maskedItem)?.[0].length;
      adding =
        add !== undefined || (adding && /^(?:CONSTRAINT|PRIMARY|FOREIGN)\b/i.test(maskedItem));
      if (!adding) continue;
      const clause = item.slice(add ?? 0);
      const maskedClause = maskedItem.slice(add ?? 0);
      if (applyTableConstraint(target, clause, maskedClause)) continue;
      const column = /^COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?/i.exec(maskedClause)?.[0].length;
      if (column) addColumn(target, clause.slice(column), maskedClause.slice(column));
    }
    if (!found) lost += target.table.foreignKeys.length;
  });
  return lost;
}
