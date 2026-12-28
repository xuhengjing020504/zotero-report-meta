/**
 * Extracts and parses JSON from potentially noisy LLM/VLM text output.
 * Supports raw JSON, markdown code fences, leading/trailing prose,
 * and minor trailing comma repair.
 */
export function extractJsonFromText(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("LLM returned an empty response; expected JSON.");
  }

  // 1. Direct parse
  const direct = tryParseJson(trimmed);
  if (direct.ok) {
    return direct.value;
  }

  // 2. Markdown code fences (```json ... ``` or ``` ... ```)
  const fenceRegex = /```(?:json|JSON)?\s*\r?\n?([\s\S]*?)```/g;
  let fenceMatch: RegExpExecArray | null;
  while ((fenceMatch = fenceRegex.exec(trimmed)) !== null) {
    const candidate = fenceMatch[1]?.trim();
    if (!candidate) continue;
    const parsed = tryParseWithRepair(candidate);
    if (parsed.ok) {
      return parsed.value;
    }
  }

  // 3. Balanced {...} or [...] block extraction (respecting JSON strings/escapes)
  const candidates = extractBalancedJsonBlocks(trimmed);
  for (const candidate of candidates) {
    const parsed = tryParseWithRepair(candidate);
    if (parsed.ok) {
      return parsed.value;
    }
  }

  // 4. Last-resort trailing comma repair on full trimmed text
  const repairedWhole = tryParseWithRepair(trimmed);
  if (repairedWhole.ok) {
    return repairedWhole.value;
  }

  const preview = trimmed.length > 200 ? `${trimmed.slice(0, 200)}...` : trimmed;
  throw new Error(`Failed to parse JSON from LLM output. Preview: ${preview}`);
}

type ParseResult = { ok: true; value: unknown } | { ok: false };

function tryParseJson(text: string): ParseResult {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

function tryParseWithRepair(text: string): ParseResult {
  const direct = tryParseJson(text);
  if (direct.ok) {
    return direct;
  }
  const repaired = stripTrailingCommasOutsideStrings(text);
  if (repaired !== text) {
    return tryParseJson(repaired);
  }
  return { ok: false };
}

function stripTrailingCommasOutsideStrings(text: string): string {
  let out = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charAt(i);
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === "\"") {
        inString = false;
      }
      continue;
    }

    if (ch === "\"") {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === ",") {
      // Look ahead past whitespace for closing } or ]
      let j = i + 1;
      while (j < text.length && /\s/.test(text.charAt(j))) {
        j += 1;
      }
      const next = text.charAt(j);
      if (next === "}" || next === "]") {
        continue;
      }
    }

    out += ch;
  }

  return out;
}

function extractBalancedJsonBlocks(text: string): string[] {
  const results: string[] = [];
  let inString = false;
  let escaped = false;
  const stack: string[] = [];
  let startIndex = -1;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charAt(i);

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === "\"") {
        inString = false;
      }
      continue;
    }

    if (ch === "\"") {
      inString = true;
      continue;
    }

    if (ch === "{" || ch === "[") {
      if (stack.length === 0) {
        startIndex = i;
      }
      stack.push(ch);
    } else if (ch === "}" || ch === "]") {
      if (stack.length === 0) {
        continue;
      }
      const top = stack[stack.length - 1];
      const matches = (top === "{" && ch === "}") || (top === "[" && ch === "]");
      if (!matches) {
        // Unbalanced mismatch; reset scan from here
        stack.length = 0;
        startIndex = -1;
        continue;
      }
      stack.pop();
      if (stack.length === 0 && startIndex !== -1) {
        results.push(text.slice(startIndex, i + 1));
        startIndex = -1;
      }
    }
  }

  // Prefer objects over top-level arrays if both appear, and longer blocks first
  results.sort((a, b) => {
    const aObj = a.startsWith("{") ? 0 : 1;
    const bObj = b.startsWith("{") ? 0 : 1;
    if (aObj !== bObj) return aObj - bObj;
    return b.length - a.length;
  });

  return results;
}
