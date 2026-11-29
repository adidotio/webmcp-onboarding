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

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = config.port || 3000;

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
    hasLatestScan: Boolean(latestScanData)
  });
});

// Full Onboarding Scan API
app.post('/api/scan', async (req, res) => {
  const { url, technology = 'auto', maxPages = 3, skipVerify = false } = req.body;

  if (!url || typeof url !== 'string' || !url.trim()) {
    return res.status(400).json({ error: 'A valid website URL or domain is required.' });
  }

  const targetUrl = url.trim();
  const pageLimit = Math.max(1, Math.min(10, parseInt(maxPages, 10) || 3));
  console.log(`\n======================================================`);
  console.log(`[Onboarding] 🚀 Starting scan for: "${targetUrl}"`);
  console.log(`[Onboarding] Tech Selection: ${technology} | Max Routes: ${pageLimit}`);
  console.log(`======================================================`);

  try {
    // Step 1 & 2: Preflight check & Multi-route crawling with deduplication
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
        message: 'No interactive forms or buttons found. Synthetic content tools can be generated.'
      });
    }

    // Step 3: AI Schema Synthesis (Route -> MCP JSON Schema)
    console.log(`[Onboarding] Synthesizing ${candidates.length} deduped candidate(s) via ${config.hasValidApiKey() ? config.geminiModel : 'Heuristic Compiler'}...`);
    const synthesizedTools = [];
    for (const candidate of candidates) {
      const tool = await synthesizeWebMCPTool(metadata, candidate);
      synthesizedTools.push(tool);
      // Small pause if calling live API to avoid rate limits
      if (config.hasValidApiKey()) await new Promise(r => setTimeout(r, 600));
    }

    // Step 4: Verification
    console.log(`[Onboarding] Running sandboxed execution verifier...`);
    const results = [];
    let verifiedCount = 0;

    for (const tool of synthesizedTools) {
      if (!skipVerify) {
        let testPageUrl = targetUrl;
        try {
          if (tool.sourcePageUrl && tool.sourcePageUrl.startsWith('http')) {
            testPageUrl = tool.sourcePageUrl;
          } else if (tool.foundOnPage && tool.foundOnPage.startsWith('http')) {
            testPageUrl = tool.foundOnPage;
          } else if (tool.foundOnPage && tool.foundOnPage.startsWith('/') && !tool.foundOnPage.includes('*')) {
            testPageUrl = new URL(tool.foundOnPage, targetUrl).href;
          }
        } catch (e) {}

        const verification = await verifyWebMCPTool(testPageUrl, tool);
        if (verification.status === 'VERIFIED') verifiedCount++;
        results.push({ tool, verification });
      } else {
        results.push({
          tool,
          verification: { status: 'READY', executionTimeMs: 0, logs: ['Ready for sandbox execution'] }
        });
      }
    }

    const totalCount = results.length || 1;
    const overallScore = skipVerify
      ? Math.min(100, 70 + (totalCount * 5))
      : Math.min(100, Math.round((verifiedCount / totalCount) * 80 + (totalCount > 2 ? 20 : 10)));

    const totalActionTools = results.filter(r => r.tool.kind !== 'answer').length;
    const totalAnswerTools = results.filter(r => r.tool.kind === 'answer').length;

    const responsePayload = {
      metadata,
      scannedPages: scannedPages || [],
      totalPagesScanned: (scannedPages || []).length,
      rawCandidatesDiscovered: rawCandidatesCount,
      overallScore,
      totalTools: results.length,
      totalActionTools,
      totalAnswerTools,
      verifiedCount,
      geminiModel: config.hasValidApiKey() ? config.geminiModel : 'Heuristic Engine (Local)',
      scannedAt: new Date().toISOString(),
      tools: results
    };

    latestScanData = responsePayload;
    try {
      fs.writeFileSync(path.join(config.scansDir, 'latest-scan.json'), JSON.stringify(responsePayload, null, 2));
      let safeDomain = 'site';
      try { safeDomain = new URL(targetUrl).hostname.replace(/[^a-z0-9]/gi, '_'); } catch (e) {}
      fs.writeFileSync(path.join(config.scansDir, `scan-${safeDomain}.json`), JSON.stringify(responsePayload, null, 2));
    } catch (e) {
      console.warn('[Onboarding] Could not save scan cache:', e.message);
    }

    console.log(`[Onboarding] ✅ Scan complete for ${targetUrl}. Score: ${overallScore}/100, Tools: ${results.length}`);
    res.json(responsePayload);
  } catch (error) {
    console.error(`[Onboarding] ❌ Scan failed:`, error);
    res.status(500).json({
      error: error.message || 'An error occurred during onboarding scan.',
      details: String(error)
    });
  }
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

// Dynamic WebMCP Runtime Script
app.get('/webmcp.js', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 'no-cache');
  res.type('application/javascript');

  let scanData = latestScanData;
  const siteQuery = req.query.site || req.query.url;
  if (siteQuery && fs.existsSync(config.scansDir)) {
    try {
      const files = fs.readdirSync(config.scansDir).filter(f => f.startsWith('scan-') && f.endsWith('.json'));
      for (const f of files) {
        const content = JSON.parse(fs.readFileSync(path.join(config.scansDir, f), 'utf8'));
        if (content.metadata?.url && content.metadata.url.includes(siteQuery)) {
          scanData = content;
          break;
        }
      }
    } catch (e) {}
  }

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
  console.log(`🤖 AI Engine: ${config.hasValidApiKey() ? config.geminiModel : 'Heuristic Mode (No API key needed)'}`);
  console.log(`=========================================================\n`);
});
