import { launch } from '@cloudflare/playwright';
import { extractDeclarativeCandidates } from './scanner/declarative.js';
import { extractImperativeCandidates } from './scanner/imperative.js';
import { extractAnswerCandidates } from './scanner/answer.js';
import { synthesizeToolWithGemini } from './worker-gemini.js';
import { generateWebMCPRuntimeScript } from './runtime/generator.js';

const HIGH_VALUE_PATTERNS = [
  /pricing|plan/i,
  /contact|reach|support/i,
  /demo|book|meeting|schedule/i,
  /shop|store|product|catalog|cart|checkout/i,
  /feature|solution/i,
  /signup|register|login|auth/i,
  /about/i
];

function prioritizeLinks(links) {
  return [...links].sort((a, b) => {
    const aScore =
      HIGH_VALUE_PATTERNS.reduce((acc, p) => acc + (p.test(a) ? 10 : 0), 0) -
      a.length * 0.01;
    const bScore =
      HIGH_VALUE_PATTERNS.reduce((acc, p) => acc + (p.test(b) ? 10 : 0), 0) -
      b.length * 0.01;
    return bScore - aScore;
  });
}

async function safeNavigate(page, url, timeoutMs = 20000) {
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    try {
      await page.waitForLoadState('networkidle', { timeout: 2500 });
    } catch (e) {}
    await page.waitForTimeout(900);
  } catch (error) {
    console.warn(`[Worker Scanner] Navigation warning for ${url}: ${error.message}`);
    if (
      /ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_REFUSED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_RESET/i.test(
        error.message
      )
    ) {
      throw error;
    }
  }
}

/**
 * Verifies all tools belonging to a single URL in ONE page load by injecting
 * the actual compiled W3C WebMCP polyfill runtime (`webmcp.js`) and executing
 * each tool via `document.modelContext.executeTool(..., { _dryRun: true })`.
 */
async function verifyPageToolsWithRuntime(context, compiledRuntimeJs, pageUrl, toolEntries) {
  const page = await context.newPage();
  const pageErrors = [];
  const pageRequests = [];
  const verificationMap = new Map();

  page.on('console', (msg) => {
    if (msg.type() === 'error') pageErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('request', (req) => {
    pageRequests.push({ url: req.url(), method: req.method() });
  });

  // Run read-only answer tools first, dry-run form tools second, imperative clicks last
  const orderedEntries = [...toolEntries].sort((a, b) => {
    const rank = (t) => (t.kind === 'answer' ? 0 : t.category === 'declarative' ? 1 : 2);
    return rank(a.tool) - rank(b.tool);
  });

  try {
    // Prevent an already-deployed older webmcp.js on the live site from colliding with the freshly compiled build
    await page.route('**/webmcp.js*', (route) => route.abort());
    await safeNavigate(page, pageUrl, 20000);

    // Setup DOM mutation tracker
    await page.evaluate(() => {
      try { delete window.__webmcp_spa_hooked; } catch (e) {}
      window.__webmcp_mutation_count = 0;
      if (document.body) {
        const observer = new MutationObserver(() => {
          window.__webmcp_mutation_count++;
        });
        observer.observe(document.body, { childList: true, subtree: true, attributes: true });
      }
    });

    // Inject the exact production W3C document.modelContext runtime script
    await page.addScriptTag({ content: compiledRuntimeJs });
    await page.waitForFunction(
      () => typeof document !== 'undefined' && !!document.modelContext && typeof document.modelContext.getTools === 'function',
      { timeout: 8000 }
    );
    await page.waitForTimeout(200);

    const registeredNames = await page.evaluate(async () => {
      const tools = await document.modelContext.getTools();
      return tools.map((t) => t.name);
    });

    for (const { tool, idx } of orderedEntries) {
      const startTime = Date.now();
      const result = {
        toolName: tool.toolName,
        category: tool.category,
        kind: tool.kind || 'action',
        status: 'UNKNOWN',
        executionTimeMs: 0,
        networkRequests: [],
        domMutations: 0,
        errors: [],
        logs: []
      };

      const reqStartIdx = pageRequests.length;
      const errStartIdx = pageErrors.length;

      try {
        if (!registeredNames.includes(tool.toolName)) {
          result.status = 'PARTIAL';
          result.logs.push(
            `Tool '${tool.toolName}' was not active on route ${new URL(pageUrl).pathname} in document.modelContext (active: ${registeredNames.join(', ') || 'none'}).`
          );
          result.executionTimeMs = Date.now() - startTime;
          verificationMap.set(idx, result);
          continue;
        }

        const payload = { ...(tool.testPayload || {}), _dryRun: true };

        const evalRes = await page.evaluate(
          async ({ name, args }) => {
            const beforeMutations = window.__webmcp_mutation_count || 0;
            try {
              const allReg = await document.modelContext.getTools();
              const regTool = allReg.find((t) => t.name === name);
              if (!regTool) {
                return { ok: false, reason: 'RegisteredTool object not found in document.modelContext.getTools()', mutations: 0 };
              }
              const output = await document.modelContext.executeTool(regTool, JSON.stringify(args || {}));
              const parsed = typeof output === 'string' ? JSON.parse(output) : output;
              return {
                ok: true,
                output: parsed,
                mutations: (window.__webmcp_mutation_count || 0) - beforeMutations
              };
            } catch (err) {
              return { ok: false, reason: err.message, mutations: 0 };
            }
          },
          { name: tool.toolName, args: payload }
        );

        result.domMutations = Math.max(0, evalRes.mutations || 0);
        result.networkRequests = pageRequests.slice(reqStartIdx);
        result.errors = pageErrors.slice(errStartIdx);

        if (evalRes.ok && evalRes.output && evalRes.output.success) {
          result.status = 'VERIFIED';
          if (tool.kind === 'answer') {
            const dataObj = evalRes.output.data || evalRes.output;
            const count = Array.isArray(dataObj?.plans)
              ? dataObj.plans.length
              : Array.isArray(dataObj?.posts)
              ? dataObj.posts.length
              : Array.isArray(dataObj?.faqs)
              ? dataObj.faqs.length
              : Object.keys(dataObj || {}).length;
            result.logs.push(
              `Verified via W3C document.modelContext polyfill. Returned structured answer data (${count} record(s)).`
            );
          } else if (tool.category === 'declarative') {
            result.logs.push(
              `Verified via W3C document.modelContext polyfill. Filled ${evalRes.output.filledInputs}/${evalRes.output.totalInputs} inputs (valid: ${evalRes.output.isValid}, dry-run).`
            );
          } else {
            result.logs.push(
              `Verified via W3C document.modelContext polyfill. Action verified (${result.domMutations} DOM mutations${evalRes.output?.dryRun ? ', dry-run' : ''}).`
            );
          }
        } else {
          result.status = 'PARTIAL';
          const reason =
            evalRes.reason ||
            evalRes.output?.reason ||
            evalRes.output?.message ||
            'Tool execution returned unsuccessful status';
          result.logs.push(`W3C runtime validation warning: ${reason}`);
        }
      } catch (err) {
        result.status = 'FAILED';
        result.errors.push(err.message);
        result.logs.push(`Runtime verification error: ${err.message}`);
      } finally {
        result.executionTimeMs = Date.now() - startTime;
        verificationMap.set(idx, result);
      }
    }
  } catch (pageErr) {
    for (const { tool, idx } of orderedEntries) {
      if (!verificationMap.has(idx)) {
        verificationMap.set(idx, {
          toolName: tool.toolName,
          category: tool.category,
          kind: tool.kind || 'action',
          status: 'FAILED',
          executionTimeMs: 0,
          networkRequests: [],
          domMutations: 0,
          errors: [pageErr.message],
          logs: [`Page verification error on ${pageUrl}: ${pageErr.message}`]
        });
      }
    }
  } finally {
    try {
      await page.close();
    } catch (e) {}
  }

  return verificationMap;
}

/**
 * Full single-session Cloudflare Browser Rendering scan + Gemini synthesis + W3C polyfill verification pipeline.
 */
export async function runCloudflareScan(targetUrl, options, env) {
  const maxPages = Math.max(1, Math.min(5, parseInt(options.maxPages || '3', 10)));
  const skipVerify = Boolean(options.skipVerify);
  const geminiModel = (env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();

  if (!env.MYBROWSER) {
    throw new Error('Cloudflare Browser Rendering binding (MYBROWSER) is not configured.');
  }

  const browser = await launch(env.MYBROWSER);
  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 WebMCPScanner/1.0',
    viewport: { width: 1440, height: 900 }
  });

  await context.addInitScript(() => {
    window.__webmcp_captured_requests = [];
    window.__webmcp_clicked_elements = [];
  });

  const visitedUrls = new Set();
  const queue = [targetUrl];
  const allCandidates = [];
  const scannedPages = [];
  const seenToolSignatures = new Set();
  let siteMetadata = null;

  try {
    // Step 1: Deep crawl pages within a single browser tab
    const crawlPage = await context.newPage();
    try {
      while (queue.length > 0 && visitedUrls.size < maxPages) {
        const currentUrl = queue.shift();
        const normalizedCurrent = currentUrl.replace(/\/+$/, '');
        if (visitedUrls.has(normalizedCurrent)) continue;
        visitedUrls.add(normalizedCurrent);

        try {
          await safeNavigate(crawlPage, currentUrl, 20000);
        } catch (navErr) {
          continue;
        }

        const pageMeta = await crawlPage.evaluate(() => ({
          title: document.title || '',
          metaDesc:
            document.querySelector('meta[name="description"]')?.getAttribute('content') || '',
          url: window.location.href,
          origin: window.location.origin,
          pathname: window.location.pathname
        }));

        if (!siteMetadata) siteMetadata = pageMeta;

        const declCandidates = await extractDeclarativeCandidates(crawlPage);
        const impCandidates = await extractImperativeCandidates(crawlPage);
        const ansCandidates = await extractAnswerCandidates(crawlPage);

        let pageNewTools = 0;
        for (const cand of [...declCandidates, ...impCandidates, ...ansCandidates]) {
          let signature;
          if (cand.likelyIntent === 'add_to_cart') {
            signature = 'canonical_action_add_to_cart';
            cand.scope = /\/product/i.test(pageMeta.pathname || '') ? '/product/**' : (pageMeta.pathname || '/');
            cand.toolName = 'add_to_cart';
          } else if (cand.likelyIntent === 'checkout') {
            signature = 'canonical_action_checkout';
            cand.scope = pageMeta.pathname || '/';
            cand.toolName = cand.toolName || 'checkout';
          } else if (cand.isGlobal || cand.scope === 'Global (All pages)') {
            signature = `global_${cand.kind || 'action'}_${cand.likelyIntent}`;
          } else {
            signature = `${cand.kind || 'action'}_${cand.likelyIntent}_${cand.action || cand.selector}`;
          }

          if (!seenToolSignatures.has(signature)) {
            seenToolSignatures.add(signature);
            cand.sourcePageUrl = currentUrl;
            cand.foundOnPage =
              cand.isGlobal || cand.scope
                ? cand.scope || 'Global (All pages)'
                : pageMeta.pathname || currentUrl;
            cand.foundOnPageTitle =
              cand.isGlobal || cand.scope ? 'Global Domain Scope' : pageMeta.title;
            allCandidates.push(cand);
            pageNewTools++;
          }
        }

        scannedPages.push({
          url: currentUrl,
          pathname: pageMeta.pathname || '/',
          title: pageMeta.title,
          toolsDiscovered: pageNewTools
        });

        if (visitedUrls.size < maxPages && pageMeta.origin && pageMeta.origin.startsWith('http')) {
          const discoveredLinks = await crawlPage.evaluate((origin) => {
            const IGNORED_EXTS =
              /\.(pdf|png|jpg|jpeg|svg|gif|webp|zip|tar|gz|mp4|mp3|css|js|woff|woff2)$/i;
            const links = [];
            for (const a of document.querySelectorAll('a[href]')) {
              try {
                const u = new URL(a.href, window.location.href);
                if (u.origin !== origin) continue;
                if (IGNORED_EXTS.test(u.pathname)) continue;
                if (/logout|signout|delete|exit/i.test(u.pathname)) continue;
                const clean = u.origin + u.pathname.replace(/\/+$/, '');
                if (clean) links.push(clean);
              } catch (e) {}
            }
            return Array.from(new Set(links));
          }, pageMeta.origin);

          for (const link of prioritizeLinks(discoveredLinks)) {
            const norm = link.replace(/\/+$/, '');
            if (!visitedUrls.has(norm) && !queue.includes(link)) {
              queue.push(link);
            }
          }
        }
      }
    } finally {
      try {
        await crawlPage.close();
      } catch (e) {}
    }

    const metadata = siteMetadata || { title: targetUrl, url: targetUrl };

    if (allCandidates.length === 0) {
      return {
        metadata,
        scannedPages,
        totalPagesScanned: scannedPages.length,
        overallScore: 0,
        totalTools: 0,
        totalActionTools: 0,
        totalAnswerTools: 0,
        verifiedCount: 0,
        geminiModel,
        scannedAt: new Date().toISOString(),
        usage: {
          totalAiRequests: 0,
          totalCandidatesScanned: 0,
          promptTokens: 0,
          candidatesTokens: 0,
          totalTokens: 0,
          estimatedCostUsd: '< $0.0001',
          avgTokensPerTool: 0
        },
        tools: [],
        message: 'No candidate WebMCP forms or interactive tools detected across scanned pages.'
      };
    }

    // Step 2: Synthesize tools with Gemini (parallel batches of 3 for speed)
    const synthesizedTools = [];
    const batchSize = 3;
    for (let i = 0; i < allCandidates.length; i += batchSize) {
      const batch = allCandidates.slice(i, i + batchSize);
      const batchResults = await Promise.all(
        batch.map(async (candidate) => {
          const tool = await synthesizeToolWithGemini(metadata, candidate, env);
          tool.selector = candidate.selector;
          tool.foundOnPage = candidate.foundOnPage;
          tool.foundOnPageTitle = candidate.foundOnPageTitle;
          tool.fields = candidate.fields || candidate.associatedInputs || [];
          tool.isStandaloneInput = candidate.isStandaloneInput || false;
          tool.kind = candidate.kind || tool.kind || 'action';
          tool.extractedData = candidate.extractedData || tool.extractedData || {};
          tool.sourcePageUrl = candidate.sourcePageUrl || null;
          tool.buttonText = candidate.buttonText || '';
          return tool;
        })
      );
      synthesizedTools.push(...batchResults);
    }

    // Step 3: Verify tools by grouping by URL & injecting the real compiled W3C WebMCP runtime ONCE per page
    const results = new Array(synthesizedTools.length);
    let verifiedCount = 0;

    if (!skipVerify) {
      const compiledRuntimeJs = generateWebMCPRuntimeScript(
        { metadata, scannedPages, tools: synthesizedTools },
        false
      );

      // Group tools by target verification URL so each page is only loaded ONCE
      const toolsByUrl = new Map();
      synthesizedTools.forEach((tool, idx) => {
        let testPageUrl = targetUrl;
        try {
          if (tool.sourcePageUrl && tool.sourcePageUrl.startsWith('http')) {
            testPageUrl = tool.sourcePageUrl;
          } else if (tool.foundOnPage && tool.foundOnPage.startsWith('http')) {
            testPageUrl = tool.foundOnPage;
          } else if (
            tool.foundOnPage &&
            tool.foundOnPage.startsWith('/') &&
            !tool.foundOnPage.includes('*')
          ) {
            testPageUrl = new URL(tool.foundOnPage, targetUrl).href;
          }
        } catch (e) {}

        if (!toolsByUrl.has(testPageUrl)) toolsByUrl.set(testPageUrl, []);
        toolsByUrl.get(testPageUrl).push({ tool, idx });
      });

      for (const [pageUrl, entries] of toolsByUrl.entries()) {
        const verifMap = await verifyPageToolsWithRuntime(
          context,
          compiledRuntimeJs,
          pageUrl,
          entries
        );
        for (const { tool, idx } of entries) {
          const verification = verifMap.get(idx) || {
            toolName: tool.toolName,
            category: tool.category,
            kind: tool.kind || 'action',
            status: 'FAILED',
            executionTimeMs: 0,
            logs: ['Verification result missing']
          };
          if (verification.status === 'VERIFIED') verifiedCount++;
          results[idx] = { tool, verification };
        }
      }
    } else {
      synthesizedTools.forEach((tool, idx) => {
        results[idx] = {
          tool,
          verification: {
            status: 'SKIPPED',
            executionTimeMs: 0,
            logs: ['Verification skipped']
          }
        };
      });
    }

    const totalCount = results.length || 1;
    const overallScore = Math.min(
      100,
      Math.round((verifiedCount / totalCount) * 80 + (totalCount > 2 ? 20 : 10))
    );

    let totalPromptTokens = 0;
    let totalCandidatesTokens = 0;
    let totalTokens = 0;
    let totalAiCalls = 0;
    for (const item of results) {
      if (item.tool.usage) {
        totalPromptTokens += item.tool.usage.promptTokens || 0;
        totalCandidatesTokens += item.tool.usage.candidatesTokens || 0;
        totalTokens += item.tool.usage.totalTokens || 0;
        if (!item.tool.usage.isFallback && item.tool.usage.totalTokens > 0) totalAiCalls++;
      }
    }

    const inputCost = (totalPromptTokens / 1_000_000) * 0.075;
    const outputCost = (totalCandidatesTokens / 1_000_000) * 0.3;
    const totalCostUsd = inputCost + outputCost;

    const totalActionTools = results.filter((r) => r.tool.kind !== 'answer').length;
    const totalAnswerTools = results.filter((r) => r.tool.kind === 'answer').length;

    return {
      metadata,
      scannedPages,
      totalPagesScanned: scannedPages.length,
      overallScore,
      totalTools: results.length,
      totalActionTools,
      totalAnswerTools,
      verifiedCount,
      geminiModel,
      scannedAt: new Date().toISOString(),
      usage: {
        totalAiRequests: totalAiCalls,
        totalCandidatesScanned: allCandidates.length,
        promptTokens: totalPromptTokens,
        candidatesTokens: totalCandidatesTokens,
        totalTokens,
        estimatedCostUsd: totalCostUsd < 0.0001 ? '< $0.0001' : `$${totalCostUsd.toFixed(4)}`,
        avgTokensPerTool: results.length ? Math.round(totalTokens / results.length) : 0
      },
      tools: results
    };
  } finally {
    try {
      await browser.close();
    } catch (e) {}
  }
}
