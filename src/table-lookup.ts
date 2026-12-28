export interface TableName {
  schema?: string | null;
  name: string;
}

export type TableLookup<T> = (reference: TableName, fromSchema?: string | null) => T | undefined;

const DEFAULT_SCHEMAS = new Set(["public", "dbo", "main"]);

export function isDefaultSchema(schema: string): boolean {
  return DEFAULT_SCHEMAS.has(schema.toLowerCase());
}

export function tableLookup<T extends TableName>(tables: T[]): TableLookup<T> {
  const exact = tableIndex(tables, (text) => text);
  const folded = tableIndex(tables, (text) => text.toLowerCase());
  return (reference, fromSchema) => exact(reference, fromSchema) ?? folded(reference, fromSchema);
}

function tableIndex<T extends TableName>(
  tables: T[],
  spell: (text: string) => string,
): TableLookup<T> {
  const key = (schema: string, name: string) => JSON.stringify([spell(schema), spell(name)]);
  const byName = new Map<string, T[]>();
  const bySchema = new Map<string, T[]>();
  for (const table of tables) {
    add(byName, spell(table.name), table);
    add(bySchema, key(table.schema ?? "", table.name), table);
  }

  return (reference, fromSchema) => {
    const inSchema = (schema: string) => only(bySchema.get(key(schema, reference.name)));
    const { schema } = reference;
    if (schema) {
      const unqualified = isDefaultSchema(schema) ? inSchema("") : undefined;
      return inSchema(schema) ?? unqualified;
    }
    return (
      (fromSchema ? inSchema(fromSchema) : undefined) ??
      inSchema("") ??
      inSchema("public") ??
      inSchema("dbo") ??
      only(byName.get(spell(reference.name)))
    );
  };
}

function add<T>(map: Map<string, T[]>, key: string, value: T): void {
  const values = map.get(key);
  if (values) values.push(value);
  else map.set(key, [value]);
}

function only<T>(items: T[] = []): T | undefined {
  return items.length === 1 ? items[0] : undefined;
}
