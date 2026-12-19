// Token counting. Two encodings from js-tiktoken (MIT), loaded locally; no network.
import { Tiktoken } from "js-tiktoken/lite";
import cl100k from "js-tiktoken/ranks/cl100k_base";
import o200k from "js-tiktoken/ranks/o200k_base";

export type EncodingName = "cl100k_base" | "o200k_base";
export const ENCODINGS: EncodingName[] = ["cl100k_base", "o200k_base"];

const cache = new Map<EncodingName, Tiktoken>();

function encoder(enc: EncodingName): Tiktoken {
  let e = cache.get(enc);
  if (!e) {
    e = new Tiktoken(enc === "o200k_base" ? o200k : cl100k);
    cache.set(enc, e);
  }
  return e;
}

export function parseEncoding(name: string | undefined): EncodingName {
  if (name === undefined) return "cl100k_base";
  if ((ENCODINGS as string[]).includes(name)) return name as EncodingName;
  throw new Error(`Unknown encoding "${name}". Use one of: ${ENCODINGS.join(", ")}`);
}

/** Exact BPE token count for the chosen encoding. Special-token strings are counted as plain text. */
export function countTokens(text: string, enc: EncodingName = "cl100k_base"): number {
  if (!text) return 0;
  return encoder(enc).encode(text, [], []).length;
}

export function tokenizerLabel(enc: EncodingName): string {
  return `js-tiktoken ${enc} (exact BPE for this encoding)`;
}
