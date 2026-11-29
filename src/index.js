#!/usr/bin/env node

import path from 'path';
import { fileURLToPath } from 'url';
import { config } from './config.js';
import { scanWebsite } from './scanner/index.js';
import { synthesizeWebMCPTool } from './ai/gemini.js';
import { verifyWebMCPTool } from './verifier/runner.js';
import { printCliSummary } from './reporter/cli-table.js';
import { generateHtmlReport } from './reporter/html-report.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function main() {
  const args = process.argv.slice(2);
  const targetUrl = args.find((a) => a.startsWith('http://') || a.startsWith('https://') || a.startsWith('file://'));

  if (!targetUrl) {
    console.log(`
⚡ WebMCP Scanner - Autonomous Tool & Schema Discovery for Web Agents

Usage:
  node src/index.js <URL> [options]

Examples:
  node src/index.js https://books.toscrape.com
  node src/index.js https://example.com

Options:
  --no-verify     Skip sandbox execution verification
  --output <dir>  Custom output directory (default: ./output)
`);
    process.exit(1);
  }

  const skipVerify = args.includes('--no-verify');
  const maxPagesIdx = args.indexOf('--max-pages');
  const maxPages = maxPagesIdx !== -1 && args[maxPagesIdx + 1] ? parseInt(args[maxPagesIdx + 1], 10) : 3;
  const outputDirIndex = args.indexOf('--output');
  const outputDir = outputDirIndex !== -1 && args[outputDirIndex + 1]
    ? path.resolve(process.cwd(), args[outputDirIndex + 1])
    : path.join(config.rootDir, 'output');

  console.log(`\n═══════════════════════════════════════════════════════════════════════`);
  console.log(` 🚀 STARTING WEBMCP SCAN: ${targetUrl}`);
  console.log(` • Max Pages to Crawl: ${maxPages}`);
  console.log(` • Gemini API Status : ${config.hasValidApiKey() ? '✅ Connected (' + config.geminiModel + ')' : '⚠️ Key not set (Using heuristic fallback)'}`);
  console.log(` • Verification Mode : ${skipVerify ? 'Disabled' : 'Enabled (Sandboxed Chromium)'}`);
  console.log(`═══════════════════════════════════════════════════════════════════════\n`);

  // Step 1: Scan and extract candidate elements
  const scanResult = await scanWebsite(targetUrl, { maxPages });
  const { metadata, candidates } = scanResult;

  if (candidates.length === 0) {
    console.log(`[Scanner] No candidate tools detected on this page.`);
    process.exit(0);
  }

  // Step 2: AI / Heuristic Schema Synthesis
  console.log(`\n[AI Synthesis] Transforming ${candidates.length} candidates into WebMCP tool specifications...`);
  const synthesizedTools = [];
  for (const candidate of candidates) {
    console.log(` • Synthesizing [${candidate.category}]: ${candidate.likelyIntent} (${candidate.id})...`);
    const tool = await synthesizeWebMCPTool(metadata, candidate);
    // Preserve selector for verification
    tool.selector = candidate.selector;
    synthesizedTools.push(tool);
    // Brief 1s delay to respect rate limits
    await new Promise((r) => setTimeout(r, 1000));
  }

  // Step 3: Verification Sandbox
  const verifiedResults = [];
  if (!skipVerify) {
    console.log(`\n[Verification] Launching sandbox test runs for each tool...`);
    for (const tool of synthesizedTools) {
      const verification = await verifyWebMCPTool(targetUrl, tool);
      verifiedResults.push({ tool, verification });
    }
  } else {
    synthesizedTools.forEach((tool) => {
      verifiedResults.push({ tool, verification: { status: 'SKIPPED', executionTimeMs: 0, logs: ['Verification skipped by flag'] } });
    });
  }

  // Step 4: Output Reports
  printCliSummary(metadata, verifiedResults);

  const { reportPath, jsonPath } = generateHtmlReport(metadata, verifiedResults, outputDir);
  console.log(`📄 Visual Dashboard Report generated: file://${reportPath}`);
  console.log(`📦 Machine-readable JSON generated:  file://${jsonPath}\n`);
}

main().catch((err) => {
  console.error(`\n❌ Fatal Error during scan:`, err);
  process.exit(1);
});
