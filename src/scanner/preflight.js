/**
 * Preflight reachability check, URL normalization, and technology detector.
 */
export async function preflightUrl(rawUrl) {
  let normalized = (rawUrl || '').trim();
  if (!normalized) {
    throw new Error('Please provide a valid website URL or domain.');
  }

  // Ensure protocol
  if (!/^https?:\/\//i.test(normalized)) {
    // If localhost, allow http, otherwise default to https
    if (normalized.startsWith('localhost') || normalized.startsWith('127.0.0.1')) {
      normalized = `http://${normalized}`;
    } else {
      normalized = `https://${normalized}`;
    }
  }

  let parsed;
  try {
    parsed = new URL(normalized);
  } catch (e) {
    throw new Error(`Invalid URL format: "${rawUrl}". Please enter a valid domain like https://example.com`);
  }

  // Normalize path
  if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
    parsed.pathname = parsed.pathname.slice(0, -1);
  }

  const finalUrl = parsed.href;
  const origin = parsed.origin;

  // Reachability check with 8-second timeout
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);

  let detectedTech = {
    framework: 'generic',
    name: 'Standard Web (HTML/JS)',
    confidence: 'medium',
    evidence: []
  };

  try {
    const res = await fetch(finalUrl, {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 WebMCP-Preflight/1.0',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
      },
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    // Read headers for tech signatures
    const serverHeader = (res.headers.get('server') || '').toLowerCase();
    const xPoweredBy = (res.headers.get('x-powered-by') || '').toLowerCase();

    // Read partial HTML body (first 100KB) for meta tags and scripts
    const textChunk = await res.text();

    if (/cdn\.shopify\.com|Shopify\.theme|window\.Shopify/i.test(textChunk)) {
      detectedTech = {
        framework: 'shopify',
        name: 'Shopify Store',
        confidence: 'high',
        evidence: ['cdn.shopify.com script / window.Shopify object detected']
      };
    } else if (/wp-content|wp-includes|wordpress/i.test(textChunk) || /wp-json/i.test(textChunk)) {
      detectedTech = {
        framework: 'wordpress',
        name: 'WordPress / WooCommerce',
        confidence: 'high',
        evidence: ['wp-content or wp-json paths detected in DOM']
      };
    } else if (/__NEXT_DATA__|_next\/static/i.test(textChunk) || xPoweredBy.includes('next.js')) {
      detectedTech = {
        framework: 'nextjs',
        name: 'Next.js (React)',
        confidence: 'high',
        evidence: ['__NEXT_DATA__ hydration bundle detected']
      };
    } else if (/assets\.website-files\.com|data-wf-page/i.test(textChunk)) {
      detectedTech = {
        framework: 'webflow',
        name: 'Webflow',
        confidence: 'high',
        evidence: ['Webflow data attributes detected']
      };
    } else if (/__NUXT__|_nuxt/i.test(textChunk)) {
      detectedTech = {
        framework: 'nuxt',
        name: 'Nuxt / Vue.js',
        confidence: 'high',
        evidence: ['Nuxt.js bundle detected']
      };
    } else if (serverHeader.includes('cloudflare')) {
      detectedTech.evidence.push('Cloudflare Edge CDN detected');
    }

    return {
      success: true,
      url: finalUrl,
      origin,
      hostname: parsed.hostname,
      statusCode: res.status,
      detectedTech
    };
  } catch (err) {
    clearTimeout(timeoutId);
    if (err.name === 'AbortError') {
      throw new Error(`Connection timed out after 8 seconds while trying to reach ${finalUrl}. Please verify the domain is online.`);
    }
    // If fetch failed due to SSL or self-signed cert on localhost or network issue:
    return {
      success: false,
      url: finalUrl,
      origin,
      hostname: parsed.hostname,
      warning: `Preflight check warning: ${err.message}. Proceeding with browser crawler.`,
      detectedTech
    };
  }
}
