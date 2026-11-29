import { runCloudflareScan } from './worker-engine.js';
import { generateWebMCPRuntimeScript } from './runtime/generator.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS, HEAD',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS
    }
  });
}

function normalizeHost(input) {
  if (!input) return '';
  const trimmed = String(input).trim().toLowerCase();
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    return new URL(withProto).hostname.replace(/^www\./, '');
  } catch (e) {
    return trimmed.replace(/^https?:\/\//i, '').replace(/^www\./, '').split('/')[0];
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;

    // Handle CORS preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    // 1. Health Check Endpoint
    if (pathname === '/api/health' && request.method === 'GET') {
      const geminiModel = (env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
      const thinkingBudget =
        env.THINKING_BUDGET !== undefined ? parseInt(env.THINKING_BUDGET, 10) : 0;
      const apiKey = (env.GEMINI_API_KEY || '').trim();
      const geminiConnected = Boolean(
        apiKey && apiKey !== 'your_gemini_api_key_here' && apiKey.length > 10
      );

      return jsonResponse({
        status: 'ok',
        platform: 'Cloudflare Workers + Browser Rendering',
        geminiModel,
        mode: thinkingBudget === 0 ? 'Normal (Fast)' : 'Thinking',
        thinkingBudget,
        geminiConnected,
        browserBound: Boolean(env.MYBROWSER),
        kvBound: Boolean(env.WEBMCP_KV),
        headless: true
      });
    }

    // 2. Full WebMCP Scan Endpoint (Cloudflare Browser Rendering)
    if (pathname === '/api/scan' && request.method === 'POST') {
      try {
        const body = await request.json();
        const targetUrl = (body?.url || '').trim();
        const skipVerify = Boolean(body?.skipVerify);
        const maxPages = Math.max(1, Math.min(5, parseInt(body?.maxPages || '3', 10)));

        if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
          return jsonResponse(
            { error: 'A valid http:// or https:// URL is required on Cloudflare Workers.' },
            400
          );
        }

        const scanResult = await runCloudflareScan(targetUrl, { skipVerify, maxPages }, env);

        // Persist scan result & pre-compiled runtime script to Workers KV
        if (env.WEBMCP_KV) {
          const host = normalizeHost(targetUrl);
          const compiledJs = generateWebMCPRuntimeScript(scanResult, false);
          const jsonStr = JSON.stringify(scanResult);

          const writes = [
            env.WEBMCP_KV.put('latest:scan', jsonStr),
            env.WEBMCP_KV.put('latest:script', compiledJs)
          ];
          if (host) {
            writes.push(
              env.WEBMCP_KV.put(`site:${host}`, jsonStr),
              env.WEBMCP_KV.put(`script:${host}`, compiledJs)
            );
          }
          ctx.waitUntil(Promise.all(writes));
        }

        return jsonResponse(scanResult);
      } catch (error) {
        console.error('[Worker] Scan failed:', error);
        return jsonResponse(
          {
            error: error.message || 'An unexpected error occurred during scan.',
            details: String(error)
          },
          500
        );
      }
    }

    // 3. Dynamic WebMCP Runtime Script CDN Endpoint (/webmcp.js or /webmcp.js?site=doctunes.io)
    if (pathname === '/webmcp.js' && (request.method === 'GET' || request.method === 'HEAD')) {
      const siteParam = url.searchParams.get('site') || url.searchParams.get('url');
      const refererHost = request.headers.get('referer')
        ? normalizeHost(request.headers.get('referer'))
        : '';
      const requestedHost = siteParam ? normalizeHost(siteParam) : refererHost;

      let scriptJs = null;

      if (env.WEBMCP_KV) {
        // Priority 1: Compile fresh runtime script from site JSON (ensures latest WebMCP spec compliance)
        let rawJson = requestedHost ? await env.WEBMCP_KV.get(`site:${requestedHost}`) : null;
        if (!rawJson) {
          rawJson = await env.WEBMCP_KV.get('latest:scan');
        }
        if (rawJson) {
          scriptJs = generateWebMCPRuntimeScript(JSON.parse(rawJson), false);
        } else if (requestedHost) {
          scriptJs = await env.WEBMCP_KV.get(`script:${requestedHost}`);
        }
      }

      if (!scriptJs) {
        scriptJs = `console.warn("[WebMCP] No scanned tools found for '${requestedHost || 'this site'}'. Run a scan on ${url.origin} first.");`;
      }

      return new Response(request.method === 'HEAD' ? null : scriptJs, {
        status: 200,
        headers: {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          ...CORS_HEADERS
        }
      });
    }

    // 4. Retrieve Latest Scan JSON (or by ?site=...)
    if (pathname === '/api/latest-scan' && request.method === 'GET') {
      if (!env.WEBMCP_KV) {
        return jsonResponse({ error: 'KV storage is not bound.' }, 404);
      }
      const siteParam = url.searchParams.get('site');
      const key = siteParam ? `site:${normalizeHost(siteParam)}` : 'latest:scan';
      const stored = await env.WEBMCP_KV.get(key);
      if (!stored) {
        return jsonResponse({ error: 'No scan data available yet.' }, 404);
      }
      return new Response(stored, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          ...CORS_HEADERS
        }
      });
    }

    // 5. List Cached Sites in KV
    if (pathname === '/api/sites' && request.method === 'GET') {
      if (!env.WEBMCP_KV) return jsonResponse({ sites: [] });
      const list = await env.WEBMCP_KV.list({ prefix: 'site:' });
      const sites = list.keys.map((k) => k.name.replace(/^site:/, ''));
      return jsonResponse({ sites });
    }

    // 6. Serve Dashboard Static Assets (index.html, favicon.svg, icons.svg)
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('WebMCP Cloudflare Worker is active. Visit /api/health', {
      status: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', ...CORS_HEADERS }
    });
  }
};
