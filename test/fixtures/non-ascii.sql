CREATE TABLE "顧客" (id bigint PRIMARY KEY, "氏名" text NOT NULL, "2fa_secret" text, "pk" int);
CREATE TABLE "商品" (id bigint PRIMARY KEY, "価格" numeric(10,2) NOT NULL, "区分" text);
CREATE TABLE "注文" (
  id bigint PRIMARY KEY,
  "顧客id" bigint NOT NULL REFERENCES "顧客" (id),
  "商品id" bigint NOT NULL REFERENCES "商品" (id),
  "担当~1~id" bigint REFERENCES "顧客" (id)
);
CREATE TABLE "class" (id bigint PRIMARY KEY, "uk" text);
CREATE TABLE user_logs (id bigint PRIMARY KEY);
CREATE TABLE "user-logs" (id bigint PRIMARY KEY);
COMMENT ON COLUMN "商品"."区分" IS '受付 1~10, 20~30';
