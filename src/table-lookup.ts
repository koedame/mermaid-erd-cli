export interface TableName {
  schema?: string | null;
  name: string;
}

export type TableLookup<T> = (reference: TableName, fromSchema?: string | null) => T | undefined;

const DEFAULT_SCHEMAS = new Set(["public", "dbo"]);

export function isDefaultSchema(schema: string): boolean {
  return DEFAULT_SCHEMAS.has(schema.toLowerCase());
}

export function tableLookup<T extends TableName>(tables: T[]): TableLookup<T> {
  const byName = new Map<string, T[]>();
  for (const table of tables) {
    const key = table.name.toLowerCase();
    const sameName = byName.get(key);
    if (sameName) sameName.push(table);
    else byName.set(key, [table]);
  }

  return (reference, fromSchema) => {
    const sameName = byName.get(reference.name.toLowerCase()) ?? [];
    const match = (spell: (text: string) => string): T | undefined => {
      const named = sameName.filter((t) => spell(t.name) === spell(reference.name));
      const inSchema = (schema: string) =>
        only(named.filter((t) => spell(t.schema ?? "") === spell(schema)));
      const { schema } = reference;
      if (schema) {
        const unqualified = isDefaultSchema(schema) ? inSchema("") : undefined;
        return inSchema(schema) ?? unqualified;
      }
      return (
        inSchema("") ??
        (fromSchema ? inSchema(fromSchema) : undefined) ??
        inSchema("public") ??
        inSchema("dbo") ??
        only(named)
      );
    };
    return match((text) => text) ?? match((text) => text.toLowerCase());
  };
}

function only<T>(items: T[]): T | undefined {
  return items.length === 1 ? items[0] : undefined;
}
