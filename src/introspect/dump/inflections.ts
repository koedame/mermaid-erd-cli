const IRREGULAR: Array<[singular: string, plural: string]> = [
  ["person", "people"],
  ["man", "men"],
  ["child", "children"],
  ["mouse", "mice"],
  ["louse", "lice"],
  ["ox", "oxen"],
  ["quiz", "quizzes"],
  ["matrix", "matrices"],
  ["vertex", "vertices"],
  ["index", "indices"],
  ["datum", "data"],
  ["medium", "media"],
  ["criterion", "criteria"],
];

type Rule = [suffix: RegExp, replacement: string];

const SINGULAR: Rule[] = [
  [/((?:ss|x|z|ch|sh|status|[^aeou]us|alias))es$/, "$1"],
  [/ies$/, "y"],
  [/s$/, ""],
  [/es$/, ""],
  [/ies$/, "ie"],
  [/ves$/, "f"],
  [/ves$/, "fe"],
  [/ses$/, "sis"],
];

const PLURAL: Rule[] = [
  [/([^aeiou])y$/, "$1ies"],
  [/(s|x|z|ch|sh)$/, "$1es"],
  [/$/, "s"],
  [/$/, "es"],
  [/is$/, "es"],
  [/fe?$/, "ves"],
];

function candidates(word: string, irregular: Array<[string, string]>, rules: Rule[]): string[] {
  const spellings = [...irregular.map(([from, to]): Rule => [new RegExp(`${from}$`), to]), ...rules]
    .filter(([suffix]) => suffix.test(word))
    .map(([suffix, replacement]) => word.replace(suffix, replacement));
  return [...new Set([...spellings, word])];
}

export function singularCandidates(word: string): string[] {
  const irregular = IRREGULAR.map(([singular, plural]): [string, string] => [plural, singular]);
  return candidates(word, irregular, SINGULAR);
}

export function pluralCandidates(word: string): string[] {
  return candidates(word, IRREGULAR, PLURAL);
}
