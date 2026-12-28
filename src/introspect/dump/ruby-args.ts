export type RubyValue = string | boolean | RubyValue[] | RubyOptions | undefined;

export type RubyOptions = Map<string, RubyValue>;

export interface RubyArguments {
  positional: RubyValue[];
  options: RubyOptions;
}

const KEY = /\s*(?:(\w+)|"(\w+)"|'(\w+)'):(?!:)\s*/y;
const SYMBOL = /:(\w+)/y;
const KEYWORD = /(true|false)\b/y;
const SPACE = /\s*/y;
const ROCKET = /\s*=>\s*/y;
const ESCAPE = /\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|([\s\S]))/g;
const CONTROL: Record<string, string> = { n: "\n", r: "\r", t: "\t" };

export function parseRubyArguments(source: string): RubyArguments {
  let i = 0;

  const match = (re: RegExp): RegExpExecArray | null => {
    re.lastIndex = i;
    const found = re.exec(source);
    if (found) i = re.lastIndex;
    return found;
  };

  const string = (): string => {
    const quote = source[i];
    let end = i + 1;
    while (end < source.length && source[end] !== quote) end += source[end] === "\\" ? 2 : 1;
    const raw = source.slice(i + 1, end);
    i = end + 1;
    if (quote === "'") return raw.replace(/\\(['\\])/g, "$1");
    return raw.replace(ESCAPE, (_all, braced, hex, ch) =>
      ch === undefined
        ? String.fromCodePoint(Number.parseInt(braced ?? hex, 16))
        : (CONTROL[ch] ?? ch),
    );
  };

  const skipExpression = (): void => {
    let depth = 0;
    while (i < source.length) {
      const ch = source[i];
      if (ch === '"' || ch === "'") {
        string();
        continue;
      }
      if (depth === 0 && (ch === "," || ch === ")" || ch === "]" || ch === "}" || ch === "#"))
        return;
      if (depth === 0 && source.startsWith("=>", i)) return;
      if (ch === "(" || ch === "[" || ch === "{") depth++;
      else if (ch === ")" || ch === "]" || ch === "}") depth--;
      i++;
    }
  };

  const value = (): RubyValue => {
    match(SPACE);
    const ch = source[i];
    let result: RubyValue;
    if (ch === '"' || ch === "'") {
      result = string();
    } else if (ch === "[") {
      i++;
      result = items("]").positional;
    } else if (ch === "{") {
      i++;
      result = items("}").options;
    } else if (ch === ":" && (source[i + 1] === '"' || source[i + 1] === "'")) {
      i++;
      result = string();
    } else {
      const symbol = match(SYMBOL);
      const keyword = symbol ? null : match(KEYWORD);
      result = symbol ? symbol[1] : keyword ? keyword[1] === "true" : undefined;
    }
    skipExpression();
    return result;
  };

  const items = (close: string): RubyArguments => {
    const found: RubyArguments = { positional: [], options: new Map() };
    while (i < source.length) {
      match(SPACE);
      if (source[i] === close || source[i] === "#") break;
      const key = match(KEY);
      if (key) {
        found.options.set(key[1] ?? key[2] ?? key[3], value());
      } else {
        const first = value();
        if (match(ROCKET) && typeof first === "string") found.options.set(first, value());
        else found.positional.push(first);
      }
      if (source[i] !== ",") break;
      i++;
    }
    if (source[i] === close) i++;
    return found;
  };

  match(SPACE);
  if (source[i] !== "(") return items("");
  i++;
  return items(")");
}
