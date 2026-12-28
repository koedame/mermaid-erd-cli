import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseSqlDdl } from "../src/introspect/dump/sql-ddl.js";

const fixture = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "schema.sql");
const schema = parseSqlDdl(readFileSync(fixture, "utf8"));
const table = (name: string) => schema.tables.find((t) => t.name === name)!;

describe("parseSqlDdl", () => {
  it("parses every CREATE TABLE", () => {
    expect(schema.tables.map((t) => t.name).sort()).toEqual([
      "post_tags",
      "posts",
      "tags",
      "teams",
      "users",
    ]);
  });

  it("detects inline and table-level primary keys", () => {
    expect(table("teams").columns.find((c) => c.name === "id")!.primaryKey).toBe(true);
    const pk = table("post_tags")
      .columns.filter((c) => c.primaryKey)
      .map((c) => c.name);
    expect(pk).toEqual(["post_id", "tag_id"]);
  });

  it("reads NOT NULL", () => {
    expect(table("users").columns.find((c) => c.name === "team_id")!.nullable).toBe(false);
    expect(table("users").columns.find((c) => c.name === "manager_id")!.nullable).toBe(true);
  });

  it("collects inline, table-level, and ALTER TABLE foreign keys", () => {
    expect(table("users").foreignKeys.some((fk) => fk.referencedTable === "teams")).toBe(true);
    expect(table("users").foreignKeys.some((fk) => fk.columns[0] === "manager_id")).toBe(true);
    expect(table("posts").foreignKeys.some((fk) => fk.referencedTable === "users")).toBe(true);
  });

  it("keeps composite foreign keys in the join table", () => {
    expect(table("post_tags").foreignKeys).toHaveLength(2);
  });

  it("does not absorb inline constraints into the column type", () => {
    const t = parseSqlDdl(`CREATE TABLE t (
      id bigint PRIMARY KEY,
      qty integer NOT NULL,
      created timestamp without time zone DEFAULT now(),
      price numeric(10,2) NOT NULL,
      tags text[] NOT NULL
    );`).tables[0];
    const typeOf = (n: string) => t.columns.find((c) => c.name === n)!.type;
    expect(typeOf("id")).toBe("bigint");
    expect(typeOf("qty")).toBe("integer");
    expect(typeOf("created")).toBe("timestamp without time zone");
    expect(typeOf("price")).toBe("numeric(10,2)");
    expect(typeOf("tags")).toBe("text[]");
  });

  it("deduplicates an FK declared both inline and as a table-level clause", () => {
    const t = parseSqlDdl(`CREATE TABLE child (
      parent_id bigint NOT NULL REFERENCES parent (id),
      FOREIGN KEY (parent_id) REFERENCES parent (id)
    );`).tables[0];
    expect(t.foreignKeys).toHaveLength(1);
    expect(t.foreignKeys[0].columns).toEqual(["parent_id"]);
    expect(t.foreignKeys[0].referencedTable).toBe("parent");
  });

  it("extracts clean FK column names from a table-level clause (no trailing paren)", () => {
    const t = parseSqlDdl(`CREATE TABLE child (
      a bigint,
      FOREIGN KEY (a) REFERENCES parent (id)
    );`).tables[0];
    expect(t.foreignKeys[0].columns).toEqual(["a"]);
  });

  it("ignores SQL keywords and commas inside string literals", () => {
    const parsed = parseSqlDdl(`
      CREATE TABLE notes (
        id int PRIMARY KEY,
        body text DEFAULT 'see references manual',
        tags text DEFAULT 'a, b, c',
        flag text DEFAULT 'not null allowed',
        note text COMMENT 'kept'
      );
      CREATE TABLE manual (id int PRIMARY KEY);
    `);
    const notes = parsed.tables.find((t) => t.name === "notes")!;
    // No phantom FK from the word "references" inside a default literal.
    expect(notes.foreignKeys).toEqual([]);
    // The comma inside 'a, b, c' must not split the column list.
    expect(notes.columns.map((c) => c.name)).toEqual(["id", "body", "tags", "flag", "note"]);
    // "not null" inside a literal must not flip nullability.
    expect(notes.columns.find((c) => c.name === "flag")!.nullable).toBe(true);
    // Real inline COMMENT is still read.
    expect(notes.columns.find((c) => c.name === "note")!.comment).toBe("kept");
  });

  it("handles quoted schema-qualified identifiers (pg_dump mixed-case names)", () => {
    const parsed = parseSqlDdl(`
      CREATE TABLE "public"."Order" ( id integer NOT NULL, "userId" integer );
      CREATE TABLE "public"."User" ( id integer PRIMARY KEY );
      ALTER TABLE ONLY "public"."Order"
        ADD CONSTRAINT fk FOREIGN KEY ("userId") REFERENCES "public"."User"(id);
      COMMENT ON COLUMN "public"."Order"."userId" IS 'buyer';
    `);
    expect(parsed.tables.map((t) => t.name).sort()).toEqual(["Order", "User"]);
    const order = parsed.tables.find((t) => t.name === "Order")!;
    expect(order.foreignKeys).toEqual([
      { columns: ["userId"], referencedSchema: "public", referencedTable: "User" },
    ]);
    expect(order.columns.find((c) => c.name === "userId")!.comment).toBe("buyer");
  });

  it("handles identifiers containing an escaped (doubled) delimiter", () => {
    const parsed = parseSqlDdl(`CREATE TABLE "a""b" ( id integer PRIMARY KEY );`);
    expect(parsed.tables.map((t) => t.name)).toEqual(['a"b']);
  });

  it("does not drop tables when a quoted identifier contains an apostrophe or paren", () => {
    const parsed = parseSqlDdl(`
      CREATE TABLE t1 (id integer PRIMARY KEY, "O'Brien" text NOT NULL, email text);
      CREATE TABLE t2 (id int PRIMARY KEY, "a)b" text NOT NULL, c int);
      CREATE TABLE t3 (id int PRIMARY KEY, x text DEFAULT 'hi');
    `);
    expect(parsed.tables.map((t) => t.name)).toEqual(["t1", "t2", "t3"]);
    expect(parsed.tables[0].columns.map((c) => c.name)).toEqual(["id", "O'Brien", "email"]);
    expect(parsed.tables[1].columns.map((c) => c.name)).toEqual(["id", "a)b", "c"]);
  });

  it("resolves a table-level FOREIGN KEY whose quoted column name contains a paren", () => {
    const parsed = parseSqlDdl(`
      CREATE TABLE p (id int PRIMARY KEY);
      CREATE TABLE c (id int PRIMARY KEY, "a)b" int, FOREIGN KEY ("a)b") REFERENCES p (id));
    `);
    const c = parsed.tables.find((t) => t.name === "c")!;
    expect(c.foreignKeys).toEqual([{ columns: ["a)b"], referencedTable: "p" }]);
  });

  it("keeps quoted column names with spaces/commas in key clauses", () => {
    const parsed = parseSqlDdl(`
      CREATE TABLE p (id int PRIMARY KEY);
      CREATE TABLE t (id int, "first name" text, "a,b" int, PRIMARY KEY ("first name", id));
      ALTER TABLE t ADD FOREIGN KEY ("a,b") REFERENCES p (id);
    `);
    const t = parsed.tables.find((x) => x.name === "t")!;
    expect(
      t.columns
        .filter((c) => c.primaryKey)
        .map((c) => c.name)
        .sort(),
    ).toEqual(["first name", "id"]);
    expect(t.foreignKeys).toEqual([{ columns: ["a,b"], referencedTable: "p" }]);
  });

  it("resolves an inline REFERENCES to a quoted/case-sensitive table name", () => {
    const parsed = parseSqlDdl(`
      CREATE TABLE "Order" ( id integer PRIMARY KEY, "userId" integer REFERENCES "public"."User"(id) );
      CREATE TABLE "public"."User" ( id integer PRIMARY KEY );
    `);
    const order = parsed.tables.find((t) => t.name === "Order")!;
    // The quoted referenced name must survive masking (was blanked -> dropped edge).
    expect(order.foreignKeys).toEqual([
      { columns: ["userId"], referencedSchema: "public", referencedTable: "User" },
    ]);
  });

  it("reads pg_dump COMMENT ON TABLE/COLUMN statements", () => {
    const parsed = parseSqlDdl(`CREATE TABLE users (id bigint PRIMARY KEY, email text);
      COMMENT ON TABLE users IS 'app users';
      COMMENT ON COLUMN public.users.email IS 'login address';`);
    const t = parsed.tables[0];
    expect(t.comment).toBe("app users");
    expect(t.columns.find((c) => c.name === "email")!.comment).toBe("login address");
  });

  it("parses a dump with many unclosed table bodies in linear time", () => {
    const started = performance.now();
    const parsed = parseSqlDdl(`${"CREATE TABLE a(".repeat(80_000)}CREATE TABLE b (id int);`);
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(parsed.tables.map((t) => t.name)).toEqual(["b"]);
  });
});

describe("parseSqlDdl on the output of common tools", () => {
  const shape = (sql: string) => {
    const { tables, warnings } = parseSqlDdl(sql);
    return {
      tables: Object.fromEntries(
        tables.map((t) => [
          t.name,
          {
            columns: t.columns.map((c) => c.name),
            pk: t.columns.filter((c) => c.primaryKey).map((c) => c.name),
            fk: t.foreignKeys.map((fk) => `${fk.columns.join("+")}>${fk.referencedTable}`),
          },
        ]),
      ),
      warnings,
    };
  };

  it("mysqldump のデータ込みダンプを読むとき、表・主キー・外部キーが実物と一致すること", () => {
    const sql = String.raw`-- MySQL dump 10.13  Distrib 8.4.0, for Linux (x86_64)
/*!40101 SET NAMES utf8mb4 */;
DROP TABLE IF EXISTS ${"`users`"};
CREATE TABLE ${"`users`"} (
  ${"`id`"} int NOT NULL AUTO_INCREMENT,
  ${"`bio`"} text COMMENT 'it\'s -- "free"',
  PRIMARY KEY (${"`id`"}),
  FULLTEXT KEY ${"`ft_bio`"} (${"`bio`"})
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT INTO ${"`users`"} VALUES (1,'it\'s; a \\'),(2,'-- CREATE TABLE x (');
CREATE TABLE ${"`orders`"} (
  ${"`id`"} int NOT NULL,
  ${"`user_id`"} int NOT NULL,
  ${"`payer_id`"} int DEFAULT NULL,
  PRIMARY KEY (${"`id`"}),
  KEY ${"`k_user`"} (${"`user_id`"}),
  CONSTRAINT ${"`fk_orders_user`"} FOREIGN KEY (${"`user_id`"}) REFERENCES ${"`users`"} (${"`id`"}) ON DELETE CASCADE,
  CONSTRAINT ${"`fk_orders_payer`"} FOREIGN KEY (${"`payer_id`"}) REFERENCES ${"`users`"} (${"`id`"})
) ENGINE=InnoDB;
`;
    expect(shape(sql)).toEqual({
      tables: {
        users: { columns: ["id", "bio"], pk: ["id"], fk: [] },
        orders: {
          columns: ["id", "user_id", "payer_id"],
          pk: ["id"],
          fk: ["user_id>users", "payer_id>users"],
        },
      },
      warnings: [],
    });
    expect(parseSqlDdl(sql).tables[0].columns[1].comment).toBe(`it's -- "free"`);
  });

  it("Prisma の migration.sql を読むとき、主キーと外部キーが付き CONSTRAINT という列が出ないこと", () => {
    expect(
      shape(`-- CreateTable
CREATE TABLE "User" (
    "id" SERIAL NOT NULL,
    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "Post" (
    "id" SERIAL NOT NULL,
    "authorId" INTEGER NOT NULL,
    CONSTRAINT "Post_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Post_authorId_idx" ON "Post"("authorId");
-- AddForeignKey
ALTER TABLE "Post" ADD CONSTRAINT "Post_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
`),
    ).toEqual({
      tables: {
        User: { columns: ["id"], pk: ["id"], fk: [] },
        Post: { columns: ["id", "authorId"], pk: ["id"], fk: ["authorId>User"] },
      },
      warnings: [],
    });
  });

  it("SQL Server のスクリプトを読むとき、GO で区切られた制約と角括弧の型を読むこと", () => {
    const sql = `CREATE TABLE [dbo].[Users](
	[Id] [int] IDENTITY(1,1) NOT NULL,
	[Name] [nvarchar](50) NULL,
 CONSTRAINT [PK_Users] PRIMARY KEY CLUSTERED 
(
	[Id] ASC
)WITH (PAD_INDEX = OFF) ON [PRIMARY]
) ON [PRIMARY]
GO
CREATE TABLE [dbo].[Posts](
	[Id] [int] NOT NULL,
	[UserId] [int] NOT NULL,
	[EditorId] [int] NULL,
 CONSTRAINT [PK_Posts] PRIMARY KEY CLUSTERED ([Id] ASC)
) ON [PRIMARY]
GO
ALTER TABLE [dbo].[Posts]  WITH CHECK ADD  CONSTRAINT [FK_Posts_Users] FOREIGN KEY([UserId])
REFERENCES [dbo].[Users] ([Id])
GO
ALTER TABLE [dbo].[Posts] CHECK CONSTRAINT [FK_Posts_Users]
GO
ALTER TABLE [dbo].[Posts] ADD CONSTRAINT [FK_a] FOREIGN KEY ([EditorId]) REFERENCES [dbo].[Users] ([Id]),
  CONSTRAINT [CK_b] CHECK ([Id] > 0)
GO
`;
    expect(shape(sql)).toEqual({
      tables: {
        Users: { columns: ["Id", "Name"], pk: ["Id"], fk: [] },
        Posts: {
          columns: ["Id", "UserId", "EditorId"],
          pk: ["Id"],
          fk: ["UserId>Users", "EditorId>Users"],
        },
      },
      warnings: [],
    });
    expect(parseSqlDdl(sql).tables[0].columns.map((c) => c.type)).toEqual(["int", "nvarchar(50)"]);
  });

  it("phpMyAdmin の 1 つの ALTER TABLE に ADD が複数あるとき、全部の主キーと外部キーを読むこと", () => {
    expect(
      shape(`-- phpMyAdmin SQL Dump
CREATE TABLE \`users\` (\`id\` int(11) NOT NULL) ENGINE=InnoDB;
CREATE TABLE \`items\` (\`id\` int(11) NOT NULL) ENGINE=InnoDB;
CREATE TABLE \`orders\` (\`id\` int(11) NOT NULL, \`user_id\` int(11) NOT NULL, \`item_id\` int(11) NOT NULL) ENGINE=InnoDB;
ALTER TABLE \`orders\`
  ADD PRIMARY KEY (\`id\`),
  ADD KEY \`user_id\` (\`user_id\`);
ALTER TABLE \`orders\`
  MODIFY \`id\` int(11) NOT NULL AUTO_INCREMENT;
ALTER TABLE \`orders\`
  ADD CONSTRAINT \`orders_ibfk_1\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\` (\`id\`),
  ADD CONSTRAINT \`orders_ibfk_2\` FOREIGN KEY (\`item_id\`) REFERENCES \`items\` (\`id\`);
`),
    ).toEqual({
      tables: {
        users: { columns: ["id"], pk: [], fk: [] },
        items: { columns: ["id"], pk: [], fk: [] },
        orders: {
          columns: ["id", "user_id", "item_id"],
          pk: ["id"],
          fk: ["user_id>users", "item_id>items"],
        },
      },
      warnings: [],
    });
  });

  it("データ込みの pg_dump を読むとき、COPY の行と関数の本体に引用符があっても後ろの表を読むこと", () => {
    expect(
      shape(`CREATE FUNCTION public.f() RETURNS trigger LANGUAGE plpgsql AS $_$
BEGIN RAISE NOTICE 'it''s'; -- don't
END $_$;
CREATE TABLE public.a (
    id integer NOT NULL,
    path text DEFAULT 'C:\\'::text,
    sep text DEFAULT '--'::text
);
COPY public.a (id, path, sep) FROM stdin;
1	it's	CREATE TABLE x (
\\.

CREATE TABLE public.b (
    id integer NOT NULL,
    a_id integer NOT NULL
);
ALTER TABLE ONLY public.a
    ADD CONSTRAINT a_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.b
    ADD CONSTRAINT "b_A_fkey" FOREIGN KEY (a_id) REFERENCES public.a(id) ON DELETE CASCADE;
`),
    ).toEqual({
      tables: {
        a: { columns: ["id", "path", "sep"], pk: ["id"], fk: [] },
        b: { columns: ["id", "a_id"], pk: [], fk: ["a_id>a"] },
      },
      warnings: [],
    });
  });

  it("主キーの列に NOT NULL が書いていないとき、NULL を許さない列として読むこと", () => {
    const { tables } = parseSqlDdl(
      "CREATE TABLE ur (user_id int REFERENCES u(id), role_id int, PRIMARY KEY (user_id, role_id));",
    );
    expect(tables[0].columns.map((c) => c.nullable)).toEqual([false, false]);
  });

  it("参照の表名の大文字小文字が定義と違うとき、定義の名前につなぎ、完全一致を優先すること", () => {
    expect(
      shape("CREATE TABLE Users (id int); CREATE TABLE p (uid int REFERENCES users(id));").tables.p
        .fk,
    ).toEqual(["uid>Users"]);
    expect(
      shape(
        'CREATE TABLE "User" (id int); CREATE TABLE "user" (id int); CREATE TABLE p (uid int REFERENCES "user"(id));',
      ).tables.p.fk,
    ).toEqual(["uid>user"]);
  });

  it("引用符の無い日本語の表名を読むとき、表と外部キーを読むこと", () => {
    expect(
      shape(
        "CREATE TABLE 顧客 (番号 int PRIMARY KEY); CREATE TABLE 注文 (顧客番号 int REFERENCES 顧客(番号));",
      ).tables,
    ).toEqual({
      顧客: { columns: ["番号"], pk: ["番号"], fk: [] },
      注文: { columns: ["顧客番号"], pk: [], fk: ["顧客番号>顧客"] },
    });
  });

  it("読めない表・相手の無い外部キー・閉じない引用符があるとき、それぞれ警告を返すこと", () => {
    const warnings = (sql: string) => parseSqlDdl(sql).warnings;
    expect(warnings("CREATE TABLE a (id int); CREATE TABLE b AS SELECT 1;")).toHaveLength(1);
    expect(warnings("ALTER TABLE gone ADD FOREIGN KEY (x) REFERENCES a(id);")).toHaveLength(1);
    expect(
      warnings("CREATE TABLE a (id int); SELECT 'oops; CREATE TABLE b (id int);"),
    ).toHaveLength(1);
    expect(warnings("CREATE TABLE a (id int);")).toEqual([]);
  });

  it("配列の角括弧が入れ子のとき、後ろの表も列も消えないこと", () => {
    expect(
      shape(`CREATE TABLE public.a (
    grid integer[] DEFAULT ARRAY[ARRAY[1, 2], ARRAY[3, 4]],
    tags text[] DEFAULT ARRAY['x]'::text, 'y'::text],
    id integer
);
CREATE TABLE public.b (id integer);
`),
    ).toEqual({
      tables: {
        a: { columns: ["grid", "tags", "id"], pk: [], fk: [] },
        b: { columns: ["id"], pk: [], fk: [] },
      },
      warnings: [],
    });
  });

  it("読めない形の CREATE TABLE に修飾語が 2 つあるときも、警告を返すこと", () => {
    expect(parseSqlDdl("CREATE OR REPLACE TABLE a (id int);").warnings).toHaveLength(1);
  });

  it("引用符の無い key・index という列があるとき、索引の定義と読み違えないこと", () => {
    expect(
      shape(`CREATE TABLE t (
    key text,
    index integer,
    exclude character varying(10),
    KEY k_name (key(10)),
    INDEX (index),
    KEY k2 USING BTREE (exclude),
    EXCLUDE USING gist (key WITH =)
);`).tables.t.columns,
    ).toEqual(["key", "index", "exclude"]);
  });

  it("CREATE UNLOGGED TABLE を読むとき、表を読むこと", () => {
    expect(shape("CREATE UNLOGGED TABLE public.a (id int);")).toEqual({
      tables: { a: { columns: ["id"], pk: [], fk: [] } },
      warnings: [],
    });
  });

  it("MySQL の表の後ろに COMMENT があるとき、表のコメントとして読むこと", () => {
    const { tables } = parseSqlDdl(
      "CREATE TABLE `a` (`id` int) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='it\\'s';\nCREATE TABLE `b` (`id` int) ENGINE=InnoDB;\nCREATE TABLE `c` (`id` int COMMENT 'column');",
    );
    expect(tables.map((t) => t.comment)).toEqual(["it's", null, null]);
  });

  it("; の無い ALTER TABLE が大量にあるとき、線形の時間で終わること", () => {
    const started = performance.now();
    parseSqlDdl("ALTER TABLE a ADD PRIMARY KEY (id)\n".repeat(40_000));
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("DO ブロックの中に表と外部キーがあるとき、読むこと", () => {
    expect(
      shape(`CREATE TABLE a (id int);
DO $EF$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "h" WHERE "m" = '1') THEN
    CREATE TABLE b (a_id int);
  END IF;
END $EF$;
DO $$ BEGIN
  ALTER TABLE "b" ADD CONSTRAINT "fk" FOREIGN KEY ("a_id") REFERENCES "public"."a"("id");
EXCEPTION WHEN duplicate_object THEN null;
END $$;
DO $$ BEGIN CREATE TABLE c (id int); END $$;
CREATE TABLE d (id int);`),
    ).toEqual({
      tables: {
        a: { columns: ["id"], pk: [], fk: [] },
        b: { columns: ["a_id"], pk: [], fk: ["a_id>a"] },
        c: { columns: ["id"], pk: [], fk: [] },
        d: { columns: ["id"], pk: [], fk: [] },
      },
      warnings: [],
    });
  });

  it("関数の本体に CREATE TABLE があり、識別子に $ があるとき、本体だけを飛ばすこと", () => {
    expect(
      shape(`CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$
BEGIN CREATE TEMP TABLE scratch (id int); END $$;
CREATE TABLE a (v$x$ int);
CREATE TABLE b (id int);
CREATE TABLE c (w$x$ int);`).tables,
    ).toEqual({
      a: { columns: ["v$x$"], pk: [], fk: [] },
      b: { columns: ["id"], pk: [], fk: [] },
      c: { columns: ["w$x$"], pk: [], fk: [] },
    });
  });

  it("MySQL ではないバッククォートの SQL に \\ で終わる文字列があるとき、後ろの表も読むこと", () => {
    expect(
      shape(`CREATE TABLE \`files\` (
  \`id\` integer PRIMARY KEY NOT NULL,
  \`sep\` text DEFAULT '\\' NOT NULL
);
CREATE TABLE \`b\` (
  \`file_id\` integer,
  FOREIGN KEY (\`file_id\`) REFERENCES \`files\`(\`id\`)
);`),
    ).toEqual({
      tables: {
        files: { columns: ["id", "sep"], pk: ["id"], fk: [] },
        b: { columns: ["file_id"], pk: [], fk: ["file_id>files"] },
      },
      warnings: [],
    });
  });

  it("pg_dump のデータに engine= という文字があるとき、MySQL と読み違えないこと", () => {
    expect(
      shape(`CREATE TABLE a (sep text DEFAULT '\\'::text, note text);
COPY a (sep, note) FROM stdin;
\\\\	diesel (V8) engine=ok
\\.
CREATE TABLE b (id int);`),
    ).toEqual({
      tables: {
        a: { columns: ["sep", "note"], pk: [], fk: [] },
        b: { columns: ["id"], pk: [], fk: [] },
      },
      warnings: [],
    });
  });

  it("pg_dump の行データに MySQL の表の書き方と同じ値があるとき、PostgreSQL として読むこと", () => {
    expect(
      shape(`--
-- PostgreSQL database dump
--
CREATE TABLE a (note text, sep text DEFAULT '\\'::text);
COPY a (note) FROM stdin;
(v8) ENGINE=InnoDB
\\.
CREATE TABLE b (id int);`),
    ).toEqual({
      tables: {
        a: { columns: ["note", "sep"], pk: [], fk: [] },
        b: { columns: ["id"], pk: [], fk: [] },
      },
      warnings: [],
    });
  });

  it.each([
    "INSERT INTO t VALUES",
    "INSERT [dbo].[t] ([v]) VALUES",
    "REPLACE t VALUES",
    "UPDATE t SET v =",
  ])("%s の値に MySQL の書き方と同じ文字があるとき、値の中身を表として読まないこと", (write) => {
    expect(
      shape(`CREATE TABLE users (id int);
CREATE TABLE t (v text);
${write}(') ENGINE=InnoDB');
${write}('x\\');
${write}('CREATE TABLE users (fake int); -- ');`),
    ).toEqual({
      tables: {
        users: { columns: ["id"], pk: [], fk: [] },
        t: { columns: ["v"], pk: [], fk: [] },
      },
      warnings: [],
    });
  });

  it("SQL Server の表の中に INDEX があるとき、列にしないこと", () => {
    expect(
      shape(
        "CREATE TABLE [dbo].[T]([Id] [int] NOT NULL, [A] [int] NULL, INDEX [IX_A] NONCLUSTERED ([A] ASC), INDEX ix2 UNIQUE CLUSTERED (Id))",
      ).tables.T.columns,
    ).toEqual(["Id", "A"]);
  });

  it("MySQL の列コメントに \\r\\n があるとき、改行文字として読むこと", () => {
    const [table] = parseSqlDdl(
      "-- MySQL dump\nCREATE TABLE `a` (`id` int COMMENT 'x\\r\\ny\\t100\\%');",
    ).tables;
    expect(table.columns[0].comment).toBe("x\r\ny\t100\\%");
  });

  it("ADD COLUMN があるとき、列と REFERENCES の線を足すこと", () => {
    expect(
      shape(`CREATE TABLE "a" (id int);
CREATE TABLE "b" (id int);
ALTER TABLE "b" ADD COLUMN "a_id" bigint NULL CONSTRAINT "fk" REFERENCES "a"("id") DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "b" ADD COLUMN IF NOT EXISTS "id" int, ADD COLUMN note text NOT NULL;`).tables.b,
    ).toEqual({ columns: ["id", "a_id", "note"], pk: [], fk: ["a_id>a"] });
  });

  it.each([
    ["閉じない /*", () => "/* "],
    ["名前がすべて違う閉じないドル引用", (i: number) => `$a${i}$ `],
    ["; の無い COPY の行", () => "COPY a FROM stdin\n"],
  ])("%s が大量にあるとき、線形の時間で終わること", (_, unit) => {
    const sql = Array.from({ length: 40_000 }, (_, i) => unit(i)).join("");
    const started = performance.now();
    parseSqlDdl(sql);
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("COMMENT ON COLUMN が列の数だけあるとき、線形の時間で終わること", () => {
    const names = Array.from({ length: 10_000 }, (_, i) => `c${i}`);
    const sql = `CREATE TABLE a (${names.map((n) => `${n} int`).join(", ")});\n${names
      .map((n) => `COMMENT ON COLUMN a.${n} IS 'x';`)
      .join("\n")}`;
    const started = performance.now();
    parseSqlDdl(sql);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
