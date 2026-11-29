import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { config } from './src/config.js';
import { scanWebsite } from './src/scanner/index.js';
import { synthesizeWebMCPTool } from './src/ai/gemini.js';
import { verifyWebMCPTool } from './src/verifier/runner.js';
import { generateWebMCPRuntimeScript } from './src/runtime/generator.js';
import { createScannerBrowser } from './src/scanner/browser.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = config.port || 3000;
const CLOUDFLARE_WORKER_URL = 'https://webmcp-scanner.kss100105.workers.dev';

// Ensure data directories exist
if (!fs.existsSync(config.dataDir)) fs.mkdirSync(config.dataDir, { recursive: true });
if (!fs.existsSync(config.scansDir)) fs.mkdirSync(config.scansDir, { recursive: true });

let latestScanData = null;
try {
  const latestFile = path.join(config.scansDir, 'latest-scan.json');
  if (fs.existsSync(latestFile)) {
    latestScanData = JSON.parse(fs.readFileSync(latestFile, 'utf8'));
  }
} catch (e) {}

// CORS & Private Network Access
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, HEAD');
  res.setHeader('Access-Control-Allow-Headers', '*');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    geminiModel: config.geminiModel,
    geminiConnected: config.hasValidApiKey(),
    headless: config.headless,
    hasLatestScan: Boolean(latestScanData),
    cloudflareWorkerUrl: CLOUDFLARE_WORKER_URL
  });
});

// Full Onboarding Scan API (Uses Cloudflare Worker for public sites to populate KV)
app.post('/api/scan', async (req, res) => {
  const { url, technology = 'auto', maxPages = 3, skipVerify = true } = req.body;

  if (!url || typeof url !== 'string' || !url.trim()) {
    return res.status(400).json({ error: 'A valid website URL or domain is required.' });
  }

  let targetUrl = url.trim();
  if (!/^https?:\/\//i.test(targetUrl)) {
    targetUrl = `https://${targetUrl}`;
  }

  const pageLimit = Math.max(1, Math.min(10, parseInt(maxPages, 10) || 3));
  console.log(`\n======================================================`);
  console.log(`[Onboarding] 🚀 Starting scan for: "${targetUrl}"`);
  console.log(`[Onboarding] Tech Selection: ${technology} | Max Routes: ${pageLimit}`);
  console.log(`======================================================`);

  const isLocalHost = /localhost|127\.0\.0\.1/i.test(targetUrl);

  // Strategy A: If public website, call the deployed Cloudflare Worker so KV is automatically populated!
  if (!isLocalHost) {
    try {
      const cloudMaxPages = Math.min(3, pageLimit);
      console.log(`[Onboarding] 🌐 Triggering Cloudflare Worker edge scan & KV sync at ${CLOUDFLARE_WORKER_URL}/api/scan (pages: ${cloudMaxPages})...`);
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 40000);

      const workerResponse = await fetch(`${CLOUDFLARE_WORKER_URL}/api/scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: targetUrl,
          skipVerify: true,
          maxPages: cloudMaxPages
        }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      if (workerResponse.ok) {
        const workerData = await workerResponse.json();
        console.log(`[Onboarding] ✅ Cloudflare Worker scan completed & stored in WEBMCP_KV! Found ${workerData.totalTools || 0} tools.`);
        latestScanData = workerData;
        try {
          fs.writeFileSync(path.join(config.scansDir, 'latest-scan.json'), JSON.stringify(workerData, null, 2));
        } catch (e) {}
        return res.json(workerData);
      } else {
        const errText = await workerResponse.text();
        console.warn(`[Onboarding] Cloudflare Worker returned ${workerResponse.status} (${errText.slice(0, 100)}). Falling back to local scanner.`);
      }
    } catch (workerErr) {
      console.warn(`[Onboarding] Cloudflare Worker call error (${workerErr.message}). Falling back to local scanner.`);
    }
  }

  // Strategy B: Local multi-route crawler fallback
  try {
    const { metadata, scannedPages, candidates, rawCandidatesCount } = await scanWebsite(targetUrl, {
      technology,
      maxPages: pageLimit
    });

    if (!candidates || candidates.length === 0) {
      return res.json({
        metadata,
        scannedPages: scannedPages || [],
        totalPagesScanned: (scannedPages || []).length,
        overallScore: 20,
        totalTools: 0,
        verifiedCount: 0,
        tools: [],
        message: 'No interactive forms or buttons found.'
      });
    }

    console.log(`[Onboarding] Synthesizing ${candidates.length} deduped candidate(s)...`);
    const synthesizedTools = [];
    for (const candidate of candidates) {
      const tool = await synthesizeWebMCPTool(metadata, candidate);
      synthesizedTools.push(tool);
    }

    const results = synthesizedTools.map(tool => ({
      tool,
      verification: { status: 'READY', executionTimeMs: 0, logs: ['Ready for sandbox execution'] }
    }));

    const totalCount = results.length || 1;
    const overallScore = Math.min(100, 70 + (totalCount * 5));

    const responsePayload = {
      metadata,
      scannedPages: scannedPages || [],
      totalPagesScanned: (scannedPages || []).length,
      rawCandidatesDiscovered: rawCandidatesCount,
      overallScore,
      totalTools: results.length,
      totalActionTools: results.filter(r => r.tool.kind !== 'answer').length,
      totalAnswerTools: results.filter(r => r.tool.kind === 'answer').length,
      verifiedCount: 0,
      geminiModel: config.hasValidApiKey() ? config.geminiModel : 'Heuristic Engine (Local)',
      scannedAt: new Date().toISOString(),
      tools: results
    };

    latestScanData = responsePayload;
    try {
      fs.writeFileSync(path.join(config.scansDir, 'latest-scan.json'), JSON.stringify(responsePayload, null, 2));
    } catch (e) {}

    console.log(`[Onboarding] ✅ Local scan complete for ${targetUrl}. Tools: ${results.length}`);
    res.json(responsePayload);
  } catch (error) {
    console.error(`[Onboarding] ❌ Local scan failed:`, error.message);

    // If local Chromium is missing on Render/serverless, seamlessly fall back to Cloudflare Worker
    if (/Executable doesn't exist|browserType\.launch|playwright install/i.test(error.message)) {
      console.log(`[Onboarding] 🔄 Local Chromium missing in hosting environment. Rescuing via Cloudflare Worker edge scanner...`);
      try {
        const fallbackRes = await fetch(`${CLOUDFLARE_WORKER_URL}/api/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: targetUrl,
            skipVerify: true,
            maxPages: Math.min(2, pageLimit)
          })
        });

        if (fallbackRes.ok) {
          const fallbackData = await fallbackRes.json();
          latestScanData = fallbackData;
          console.log(`[Onboarding] ✅ Rescued scan via Cloudflare Worker! Found ${fallbackData.totalTools || 0} tools.`);
          return res.json(fallbackData);
        }
      } catch (workerErr) {
        console.error(`[Onboarding] Cloudflare Worker fallback also failed:`, workerErr.message);
      }

      return res.status(500).json({
        error: 'Scan failed to complete on the server.',
        details: 'Cloud scanner timed out reaching this domain. Please ensure the website is online and try again with 2 routes.'
      });
    }

    res.status(500).json({
      error: error.message || 'An error occurred during onboarding scan.',
      details: String(error)
    });
  }
});

// Real Script Installation Verification Endpoint
app.post('/api/verify-install', async (req, res) => {
  const { url } = req.body;
  if (!url || typeof url !== 'string' || !url.trim()) {
    return res.status(400).json({ error: 'Target URL is required for verification.' });
  }

  let targetUrl = url.trim();
  if (!/^https?:\/\//i.test(targetUrl)) {
    targetUrl = `https://${targetUrl}`;
  }

  let host = '';
  try {
    host = new URL(targetUrl).hostname.replace(/^www\./, '');
  } catch (e) {
    host = targetUrl;
  }

  console.log(`\n======================================================`);
  console.log(`[Verification] 🔍 Verifying WebMCP script tag on: ${targetUrl}`);
  console.log(`======================================================`);

  // Phase 1: Fast HTTP GET check for <script src="...webmcp...">
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7000);
    const resp = await fetch(targetUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 WebMCP-Verifier/1.0'
      }
    });
    clearTimeout(timeout);
    const html = await resp.text();

    const matchesWorkerCdn = /webmcp-scanner\.kss100105\.workers\.dev\/webmcp\.js/i.test(html);
    const matchesGenericWebmcp = /src=["'][^"']*webmcp\.js(?:\?[^"']*)?["']/i.test(html);

    if (matchesWorkerCdn || matchesGenericWebmcp) {
      console.log(`[Verification] ✅ WebMCP script tag found in static HTML for ${targetUrl}`);
      return res.json({
        verified: true,
        method: 'html_static_probe',
        detectedScript: matchesWorkerCdn
          ? `${CLOUDFLARE_WORKER_URL}/webmcp.js?site=${host}`
          : 'webmcp.js',
        targetUrl,
        host,
        timestamp: new Date().toISOString()
      });
    }
  } catch (err) {
    console.warn(`[Verification] Static probe warning: ${err.message}. Running browser DOM probe...`);
  }

  // Phase 2: Headless Browser DOM check (for SPAs, Next.js, GTM injected scripts)
  try {
    const { browser, context } = await createScannerBrowser();
    const page = await context.newPage();
    try {
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 6000 });
      await page.waitForTimeout(800); // Give GTM or React hydration time to inject

      const domCheck = await page.evaluate(() => {
        const scriptElements = Array.from(document.querySelectorAll('script[src]')).map(s => s.src);
        const hasWorkerScript = scriptElements.some(src =>
          src.includes('webmcp-scanner.kss100105.workers.dev') || src.includes('webmcp.js')
        );
        const hasWebmcpGlobal = typeof window.__webmcp !== 'undefined';
        const hasModelContext = typeof document.modelContext !== 'undefined' || typeof navigator.modelContext !== 'undefined';
        const activeTools = window.__webmcp?.getTools ? window.__webmcp.getTools().length : 0;
        return {
          hasWorkerScript,
          hasWebmcpGlobal,
          hasModelContext,
          activeTools,
          matchedScript: scriptElements.find(src => src.includes('webmcp')) || null
        };
      });

      await browser.close();

      if (domCheck.hasWorkerScript || domCheck.hasWebmcpGlobal) {
        console.log(`[Verification] ✅ WebMCP runtime verified in live DOM for ${targetUrl}`);
        return res.json({
          verified: true,
          method: 'browser_dom_probe',
          activeToolsCount: domCheck.activeTools,
          detectedScript: domCheck.matchedScript || `${CLOUDFLARE_WORKER_URL}/webmcp.js?site=${host}`,
          targetUrl,
          host,
          timestamp: new Date().toISOString()
        });
      }
    } finally {
      try { await browser.close(); } catch (e) {}
    }
  } catch (browserErr) {
    console.warn(`[Verification] DOM probe error: ${browserErr.message}`);
  }

  // If not detected:
  console.log(`[Verification] ⚠️ Script tag not detected on ${targetUrl}`);
  return res.json({
    verified: false,
    targetUrl,
    host,
    message: `WebMCP script tag was not detected on "${targetUrl}". Please ensure the <script src="${CLOUDFLARE_WORKER_URL}/webmcp.js?site=${host}" async></script> tag is added into your site's <head> or footer and that changes are published.`
  });
});

// Single Tool Live Verification Test
app.post('/api/verify-tool', async (req, res) => {
  const { url, tool } = req.body;
  if (!url || !tool) return res.status(400).json({ error: 'url and tool definition are required.' });

  try {
    let testUrl = url;
    if (tool.sourcePageUrl && tool.sourcePageUrl.startsWith('http')) {
      testUrl = tool.sourcePageUrl;
    } else if (tool.foundOnPage && tool.foundOnPage.startsWith('/') && !tool.foundOnPage.includes('*')) {
      testUrl = new URL(tool.foundOnPage, url).href;
    }
    const verification = await verifyWebMCPTool(testUrl, tool);
    res.json(verification);
  } catch (err) {
    res.status(500).json({ status: 'FAILED', error: err.message });
  }
});

// Dynamic WebMCP Runtime Script (local fallback if worker unreachable)
app.get('/webmcp.js', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 'no-cache');
  res.type('application/javascript');

  let scanData = latestScanData;
  if (!scanData) {
    return res.send('console.warn("[WebMCP] No scan data found. Run an onboarding scan first.");');
  }
  const js = generateWebMCPRuntimeScript(scanData, false);
  res.send(js);
});

// Latest scan data retrieval
app.get('/api/latest', (req, res) => {
  if (!latestScanData) {
    return res.status(404).json({ error: 'No scan has been completed yet.' });
  }
  res.json(latestScanData);
});

app.listen(PORT, () => {
  console.log(`\n=========================================================`);
  console.log(`⚡ WebMCP Onboarding Demo running at: http://localhost:${PORT}`);
  console.log(`🌐 Cloudflare CDN Worker: ${CLOUDFLARE_WORKER_URL}`);
  console.log(`🤖 AI Engine: ${config.hasValidApiKey() ? config.geminiModel : 'Cloudflare Edge / Heuristics'}`);
  console.log(`=========================================================\n`);
});
