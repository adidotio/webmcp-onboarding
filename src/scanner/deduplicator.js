/**
 * Structural deduplication engine for WebMCP tool candidates discovered across routes.
 */
export function deduplicateCandidates(candidates = []) {
  const seenSignatures = new Map();
  const result = [];

  for (const candidate of candidates) {
    const signature = generateSignature(candidate);

    if (seenSignatures.has(signature)) {
      const existing = seenSignatures.get(signature);

      // If the candidate was found across multiple pages, upgrade its scope to global/multi-page
      if (candidate.foundOnPage && existing.foundOnPage !== candidate.foundOnPage) {
        existing.allPages = existing.allPages || [existing.foundOnPage];
        if (!existing.allPages.includes(candidate.foundOnPage)) {
          existing.allPages.push(candidate.foundOnPage);
        }
        // If present on 2+ pages (e.g. search or newsletter in header/footer), mark as site-wide
        if (existing.allPages.length >= 2) {
          existing.isSiteWide = true;
          existing.foundOnPageScope = '/* (Site-wide)';
        }
      }

      // If the new candidate has more detailed fields or attributes, merge them
      if ((candidate.fields || []).length > (existing.fields || []).length) {
        existing.fields = candidate.fields;
        existing.selector = candidate.selector;
      }
      continue;
    }

    // First time seeing this tool
    candidate.allPages = [candidate.foundOnPage || '/'];
    candidate.isSiteWide = false;
    candidate.foundOnPageScope = candidate.foundOnPage || '/';
    seenSignatures.set(signature, candidate);
    result.push(candidate);
  }

  return result;
}

function generateSignature(c) {
  // 1. Common canonical intents (add to cart, checkout, newsletter, search)
  const intent = (c.likelyIntent || c.toolName || '').toLowerCase().trim();
  if (['add_to_cart', 'checkout', 'search', 'subscribe', 'open_sign_in', 'open_sign_up'].includes(intent)) {
    return `intent_${intent}`;
  }

  // 2. Forms: signature by sorted field names + method
  if (c.category === 'declarative' && Array.isArray(c.fields) && c.fields.length > 0) {
    const fieldNames = c.fields
      .map(f => (f.name || f.semanticName || f.id || '').toLowerCase().trim())
      .filter(Boolean)
      .sort()
      .join('|');
    if (fieldNames) {
      return `form_${fieldNames}`;
    }
  }

  // 3. Fallback: selector + buttonText or likelyIntent
  const btn = (c.buttonText || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const sel = (c.selector || '').toLowerCase().replace(/[^a-z0-9#._-]/g, '');
  return `cand_${intent}_${btn}_${sel}`;
}
