export function collapseWhitespace(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

export function stripMarkdownFormatting(value) {
  let cleaned = collapseWhitespace(value);
  let previousValue;

  do {
    previousValue = cleaned;
    cleaned = cleaned
      .replace(/^#{1,6}\s+/, '')
      .replace(/^>\s+/, '')
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*\*([^*]+)\*\*\*/g, '$1')
      .replace(/___([^_]+)___/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/~~([^~]+)~~/g, '$1')
      .replace(/(^|[\s(>])\*([^*]+)\*(?=[\s),.!?:;]|$)/g, '$1$2')
      .replace(/(^|[\s(>])_([^_]+)_(?=[\s),.!?:;]|$)/g, '$1$2')
      .replace(/<\/?(?:strong|em|b|i|code|span)[^>]*>/gi, '')
      .trim();
  } while (cleaned !== previousValue);

  return collapseWhitespace(cleaned);
}

const TRACEABILITY_CODE_PATTERN = String.raw`(?:H\d+(?:\s*\/\s*T\d+(?:\.\d+)?)?(?:\s*,\s*T\d+(?:\.\d+)?)*)|(?:T\d+(?:\.\d+)?(?:\s*,\s*T\d+(?:\.\d+)?)*)`;
const TRACEABILITY_LABEL_PATTERN = String.raw`(?:rastreabilidade|traceabilidade|traceability|hist[oó]ria\s+(?:po|funcional|base)|historia\s+(?:po|funcional|base)|demanda\.md)(?:\s*\/\s*[^+.,;:]+)?(?:\s*\([^)]*\))?`;
const TRACEABILITY_CHAIN_PATTERN = String.raw`(?:${TRACEABILITY_CODE_PATTERN}|${TRACEABILITY_LABEL_PATTERN})(?:\s*(?:\+|e)\s*(?:${TRACEABILITY_CODE_PATTERN}|${TRACEABILITY_LABEL_PATTERN}))*`;

function isTraceabilitySegment(value) {
  const normalized = collapseWhitespace(
    String(value ?? '')
      .replace(/^[\[\]()]+|[\[\]()]+$/g, '')
      .replace(/^[`"']+|[`"']+$/g, '')
  );

  if (!normalized) {
    return false;
  }

  return new RegExp(`(?:^|[\\s;,+-])(?:${TRACEABILITY_CODE_PATTERN})(?=$|[\\s;,+-])`, 'iu').test(normalized)
    || /\b(?:rastreabilidade|traceabilidade|traceability|hist[oó]ria\s+(?:po|funcional|base)|historia\s+(?:po|funcional|base)|demanda\.md)\b/iu.test(normalized);
}

export function sanitizeTaskTitle(value) {
  let cleaned = stripMarkdownFormatting(value);

  while (/^\[[^\]]+\]\s*/.test(cleaned)) {
    cleaned = cleaned.replace(/^\[[^\]]+\]\s*/, '');
  }

  cleaned = cleaned
    .replace(/^Hist[oó]ria\s+base\s*\/\s*[^:]+:\s*/iu, '')
    .replace(/^(?:H\d+(?:\s*\/\s*T\d+(?:\.\d+)?)?(?:\s*,\s*T\d+(?:\.\d+)?)*)\s*[:\-]\s*/i, '')
    .replace(/^(?:T\d+(?:\.\d+)?(?:\s*,\s*T\d+(?:\.\d+)?)*)\s*[:\-]\s*/i, '')
    .replace(new RegExp(`^(?:${TRACEABILITY_CODE_PATTERN})[\\s.:\\-]+(?=[A-Za-zÀ-ÖØ-öø-ÿ"'])`, 'iu'), '')
    .replace(/^:\s*/, '');

  let previousValue;

  do {
    previousValue = cleaned;

    const trailingWrapperMatch = cleaned.match(/\s*(\[[^\[\]]+\]|\([^()]+\))\s*$/);

    if (trailingWrapperMatch && isTraceabilitySegment(trailingWrapperMatch[1])) {
      cleaned = cleaned.slice(0, cleaned.length - trailingWrapperMatch[0].length).trim();
      continue;
    }

    cleaned = cleaned
      .replace(new RegExp(`([.;:])\\s*(?:${TRACEABILITY_CHAIN_PATTERN})\\.?$`, 'iu'), '$1')
      .replace(new RegExp(`\\s+(?:${TRACEABILITY_CHAIN_PATTERN})\\.?$`, 'iu'), '')
      .replace(/\s+(?:Rastreabilidade|Traceabilidade|Traceability):\s*.*$/i, '')
      .trim();
  } while (cleaned !== previousValue);

  return collapseWhitespace(cleaned);
}

export function normalizeComparableText(value) {
  return collapseWhitespace(value).toLocaleLowerCase('pt-BR');
}

export function stripWrappingQuotes(value) {
  return collapseWhitespace(String(value ?? '').replace(/^[`"']+|[`"']+$/g, ''));
}

export function uniqueValues(values) {
  return [...new Set(values)];
}