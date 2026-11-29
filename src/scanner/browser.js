import { chromium } from 'playwright';
import { config } from '../config.js';

/**
 * Initializes and configures a sandboxed Chromium session with in-memory network
 * and event instrumentation.
 */
export async function createScannerBrowser() {
  const browser = await chromium.launch({
    headless: config.headless,
    args: [
      '--disable-dev-shm-usage',
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled'
    ]
  });

  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 WebMCPScanner/1.0',
    viewport: { width: 1440, height: 900 }
  });

  // Inject in-memory tracer into all pages before page scripts run
  await context.addInitScript(() => {
    window.__webmcp_captured_requests = [];
    window.__webmcp_clicked_elements = [];

    // Intercept fetch
    const originalFetch = window.fetch;
    window.fetch = async function (...args) {
      try {
        const url = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
        const options = args[1] || {};
        const method = (options.method || 'GET').toUpperCase();
        window.__webmcp_captured_requests.push({
          type: 'fetch',
          url,
          method,
          body: options.body ? String(options.body).slice(0, 500) : null,
          timestamp: Date.now()
        });
      } catch (e) {
        // Silent fail inside interception
      }
      return originalFetch.apply(this, args);
    };

    // Intercept XMLHttpRequest
    const originalOpen = XMLHttpRequest.prototype.open;
    const originalSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      this.__webmcp_method = method;
      this.__webmcp_url = url;
      return originalOpen.apply(this, [method, url, ...rest]);
    };
    XMLHttpRequest.prototype.send = function (body) {
      try {
        window.__webmcp_captured_requests.push({
          type: 'xhr',
          url: this.__webmcp_url,
          method: (this.__webmcp_method || 'GET').toUpperCase(),
          body: body ? String(body).slice(0, 500) : null,
          timestamp: Date.now()
        });
      } catch (e) {}
      return originalSend.apply(this, [body]);
    };
  });

  return { browser, context };
}

/**
 * Navigates safely to a URL and waits for network idle or timeout.
 */
export async function navigateToUrl(page, url) {
  try {
    await page.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: config.scanTimeoutMs
    });
    try {
      await page.waitForLoadState('networkidle', { timeout: 3000 });
    } catch (e) {}
    // Give dynamic client-side frameworks a moment to hydrate
    await page.waitForTimeout(1500);
  } catch (error) {
    console.warn(`[Scanner] Warning during navigation to ${url}: ${error.message}`);
    if (/ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_REFUSED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_RESET/i.test(error.message)) {
      throw error;
    }
  }
}
