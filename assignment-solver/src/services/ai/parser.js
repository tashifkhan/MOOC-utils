/**
 * @fileoverview Provider-agnostic JSON response parser.
 */

/**
 * Parse a model's text response into JSON.
 * Handles fenced code blocks, stray prose, and truncated output.
 * @param {Object} options
 * @param {string} options.text - Raw model output
 * @param {string} [options.finishReason] - Normalized finish reason
 * @param {string} [options.providerName] - Provider label for errors
 * @returns {Object} Parsed JSON
 * @throws {Error} If no valid JSON can be recovered
 */
export function parseModelResponse({
  text,
  finishReason = "",
  providerName = "Provider",
}) {
  const normalizedFinish = String(finishReason || "").toUpperCase();
  const isTruncated = normalizedFinish === "MAX_TOKENS";

  if (!text || !text.trim()) {
    if (isTruncated) {
      throw new Error(
        "MAX_TOKENS: model returned no content before hitting its output limit",
      );
    }
    throw new Error(`${providerName} returned an empty response`);
  }

  const trimmed = text.trim();

  // Attempt 1: direct JSON
  try {
    return JSON.parse(trimmed);
  } catch (_) {
    // continue
  }

  // Attempt 2: fenced code block
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fencedMatch) {
    try {
      return JSON.parse(fencedMatch[1].trim());
    } catch (_) {
      // continue
    }
  }

  // Attempt 3: outermost JSON delimiters
  const source = fencedMatch ? fencedMatch[1].trim() : trimmed;
  const firstBrace = source.indexOf("{");
  const lastBrace = source.lastIndexOf("}");
  const firstBracket = source.indexOf("[");
  const lastBracket = source.lastIndexOf("]");

  let jsonSlice = null;
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    jsonSlice = source.slice(firstBrace, lastBrace + 1);
  } else if (firstBracket !== -1 && lastBracket > firstBracket) {
    jsonSlice = source.slice(firstBracket, lastBracket + 1);
  }

  if (jsonSlice) {
    try {
      return JSON.parse(jsonSlice);
    } catch (_) {
      // continue
    }

    // Attempt 4: repair truncated JSON
    if (isTruncated) {
      const repaired = repairTruncatedJson(jsonSlice);
      if (repaired) return repaired;
    }
  }

  if (isTruncated) {
    throw new Error(
      `MAX_TOKENS: output was truncated before valid JSON could be recovered (${trimmed.length} chars)`,
    );
  }

  throw new Error(
    `${providerName} returned output that was not valid JSON (finishReason: ${finishReason || "unknown"}, textLength: ${trimmed.length})`,
  );
}

/**
 * Close open strings/brackets/braces in truncated JSON.
 * @param {string} json - Truncated JSON string
 * @returns {Object|null} Parsed object or null
 */
function repairTruncatedJson(json) {
  try {
    let braces = 0;
    let brackets = 0;
    let inString = false;
    let escape = false;

    for (const ch of json) {
      if (escape) {
        escape = false;
        continue;
      }
      if (ch === "\\") {
        escape = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;

      if (ch === "{") braces++;
      else if (ch === "}") braces--;
      else if (ch === "[") brackets++;
      else if (ch === "]") brackets--;
    }

    let repaired = json;
    if (inString) repaired += '"';
    repaired += "]".repeat(Math.max(0, brackets));
    repaired += "}".repeat(Math.max(0, braces));

    return JSON.parse(repaired);
  } catch (_) {
    return null;
  }
}
