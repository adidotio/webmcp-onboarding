import { createScannerBrowser, navigateToUrl } from './browser.js';
import { preflightUrl } from './preflight.js';
import { extractDeclarativeCandidates } from './declarative.js';
import { extractImperativeCandidates } from './imperative.js';
import { extractAnswerCandidates } from './answer.js';
import { deduplicateCandidates } from './deduplicator.js';

/**
 * High-value URL pattern priority for agentic WebMCP tool discovery.
 */
const HIGH_VALUE_PATTERNS = [
  /pricing|plan/i,
  /contact|reach|support/i,
  /demo|book|meeting|schedule/i,
  /shop|store|product|catalog|cart|checkout/i,
  /feature|solution/i,
  /signup|register|login|auth/i,
  /about|faq/i
];

function prioritizeLinks(links) {
  return [...links].sort((a, b) => {
    const aScore = HIGH_VALUE_PATTERNS.reduce((acc, p) => acc + (p.test(a) ? 10 : 0), 0) - a.length * 0.01;
    const bScore = HIGH_VALUE_PATTERNS.reduce((acc, p) => acc + (p.test(b) ? 10 : 0), 0) - b.length * 0.01;
    return bScore - aScore;
  });
}

/**
 * Platform-specific route seeds to jump-start tool discovery on specific tech stacks.
 */
function getPlatformRouteSeeds(origin, framework = '') {
  const fw = (framework || '').toLowerCase();
  const base = origin.replace(/\/+$/, '');
  if (fw.includes('shopify')) {
    return [`${base}/collections/all`, `${base}/cart`, `${base}/search`, `${base}/pages/contact`];
  }
  if (fw.includes('wordpress') || fw.includes('woocommerce')) {
    return [`${base}/shop`, `${base}/cart`, `${base}/contact`, `${base}/checkout`];
  }
  return [];
}

/**
 * Deep multi-page scanner that crawls up to `maxPages` within the same origin,
 * handles technology-specific route seeding, extraction, and deduplication.
 */
export async function scanWebsite(rawStartUrl, options = {}) {
  const maxPages = Math.max(1, Math.min(10, parseInt(options.maxPages || '3', 10)));
  const onProgress = options.onProgress || (() => {});

  // 1. Run Preflight Check & Tech Detection
  onProgress({ status: 'preflight', message: `Checking reachability & detecting framework for ${rawStartUrl}...` });
  const preflight = await preflightUrl(rawStartUrl);
  const targetUrl = preflight.url;
  const origin = preflight.origin;
  const detectedTech = preflight.detectedTech || { framework: 'generic', name: 'Standard Web' };
  const userTech = options.technology || 'auto';

  console.log(`[Scanner] Target: ${targetUrl} | Tech Detected: ${detectedTech.name} | User Selected: ${userTech}`);
  onProgress({ status: 'preflight_done', preflight, message: `Connected to ${preflight.hostname} (${detectedTech.name})` });

  const { browser, context } = await createScannerBrowser();
  const page = await context.newPage();

  const visitedUrls = new Set();
  const queue = [targetUrl];

  // Seed technology routes if applicable
  const platformSeeds = getPlatformRouteSeeds(origin, userTech === 'auto' ? detectedTech.framework : userTech);
  for (const seed of platformSeeds) {
    if (!queue.includes(seed)) queue.push(seed);
  }

  const rawCandidates = [];
  const scannedPages = [];
  let siteMetadata = null;

  try {
    while (queue.length > 0 && visitedUrls.size < maxPages) {
      const currentUrl = queue.shift();
      const normalizedCurrent = currentUrl.replace(/\/+$/, '');

      if (visitedUrls.has(normalizedCurrent)) continue;
      visitedUrls.add(normalizedCurrent);

      onProgress({
        status: 'crawling_page',
        pageNumber: visitedUrls.size,
        maxPages,
        currentUrl,
        message: `Crawling route [${visitedUrls.size}/${maxPages}]: ${currentUrl}`
      });

      console.log(`\n[Scanner] 📄 Crawling route [${visitedUrls.size}/${maxPages}]: ${currentUrl}`);
      try {
        await navigateToUrl(page, currentUrl);
      } catch (navErr) {
        console.warn(`[Scanner] Skipping unreachable page ${currentUrl}: ${navErr.message}`);
        continue;
      }

      // Extract metadata on the page with retry for hydration
      let pageMeta = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          pageMeta = await page.evaluate(() => ({
            title: document.title || '',
            metaDesc: document.querySelector('meta[name="description"]')?.getAttribute('content') || '',
            url: window.location.href,
            origin: window.location.origin,
            pathname: window.location.pathname
          }));
          break;
        } catch (evalErr) {
          if (attempt === 0) await page.waitForTimeout(1000);
          else throw evalErr;
        }
      }

      if (!siteMetadata) {
        siteMetadata = { ...pageMeta, detectedTech };
      }

      // Discover candidate tools on current page (Forms, Buttons, Content)
      const declCandidates = await extractDeclarativeCandidates(page);
      const impCandidates = await extractImperativeCandidates(page);
      const ansCandidates = await extractAnswerCandidates(page);

      const pageFound = [...declCandidates, ...impCandidates, ...ansCandidates];
      for (const cand of pageFound) {
        cand.sourcePageUrl = currentUrl;
        cand.foundOnPage = pageMeta.pathname || currentUrl;
        cand.foundOnPageTitle = pageMeta.title || pageMeta.pathname;
        rawCandidates.push(cand);
      }

      scannedPages.push({
        url: currentUrl,
        pathname: pageMeta.pathname || '/',
        title: pageMeta.title || pageMeta.pathname,
        toolsDiscovered: pageFound.length
      });

      onProgress({
        status: 'page_scanned',
        pathname: pageMeta.pathname || '/',
        newToolsCount: pageFound.length,
        message: `Found ${pageFound.length} capability candidate(s) on ${pageMeta.pathname || '/'}`
      });

      // If we haven't reached maxPages limit, discover next links to crawl
      if (visitedUrls.size < maxPages && pageMeta.origin && pageMeta.origin.startsWith('http')) {
        const discoveredLinks = await page.evaluate((allowedOrigin) => {
          const IGNORED_EXTS = /\.(pdf|png|jpg|jpeg|svg|gif|webp|zip|tar|gz|mp4|mp3|css|js|woff|woff2)$/i;
          const links = [];
          for (const a of document.querySelectorAll('a[href]')) {
            try {
              const u = new URL(a.href, window.location.href);
              if (u.origin !== allowedOrigin) continue;
              if (IGNORED_EXTS.test(u.pathname)) continue;
              if (/logout|signout|delete|exit/i.test(u.pathname)) continue;

              const clean = u.origin + u.pathname.replace(/\/+$/, '');
              if (clean) links.push(clean);
            } catch (e) {}
          }
          return Array.from(new Set(links));
        }, pageMeta.origin);

        const prioritized = prioritizeLinks(discoveredLinks);
        for (const link of prioritized) {
          const norm = link.replace(/\/+$/, '');
          if (!visitedUrls.has(norm) && !queue.includes(link)) {
            queue.push(link);
          }
        }
      }
    }

    // Deduplicate candidates discovered across routes
    const deduplicatedTools = deduplicateCandidates(rawCandidates);

    console.log(
      `\n[Scanner] Crawl finished: Visited ${scannedPages.length} route(s). Deduped ${rawCandidates.length} raw candidates down to ${deduplicatedTools.length} unique WebMCP tools.`
    );

    return {
      metadata: siteMetadata || { title: targetUrl, url: targetUrl, detectedTech },
      scannedPages,
      candidates: deduplicatedTools,
      rawCandidatesCount: rawCandidates.length
    };
  } finally {
    await browser.close();
  }
}
