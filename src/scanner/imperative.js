/**
 * Scans page DOM for imperative tool candidates (action buttons, dynamic SPAs, API triggers).
 */
export async function extractImperativeCandidates(page) {
  return await page.evaluate(() => {
    const candidates = [];

    // Keywords that indicate high-value imperative agent actions
    const ACTION_KEYWORDS = [
      { pattern: /sign\s*in|log\s*in|login/i, intent: 'open_sign_in' },
      { pattern: /sign\s*up|register|create\s+(an?\s+)?account/i, intent: 'open_sign_up' },
      { pattern: /get\s+started|start\s+(free|now|trial)|try\s+(free|now|for\s+free)/i, intent: 'get_started' },
      { pattern: /dashboard|portal|launch\s+app|open\s+app/i, intent: 'open_dashboard' },
      { pattern: /\border(\s+now)?\b|choose\s+plan|select\s+plan|buy\s+now|checkout/i, intent: 'checkout' },
      { pattern: /add\s+to\s+(cart|bag|basket)/i, intent: 'add_to_cart' },
      { pattern: /contact\s+sales/i, intent: 'contact_sales' },
      { pattern: /request\s+(a\s*)?demo|book\s+(now|a?\s*demo|meeting|call)/i, intent: 'book_demo' },
      { pattern: /schedule/i, intent: 'schedule_meeting' },
      { pattern: /request\s+quote|get\s+quote/i, intent: 'request_quote' },
      { pattern: /contact(\s+us)?|get\s+in\s+touch/i, intent: 'contact_us' },
      { pattern: /live\s+chat|chat|support|help\s*desk/i, intent: 'open_support' },
      { pattern: /apply\s+(filter|coupon|code)/i, intent: 'apply_action' },
      { pattern: /quick\s+view/i, intent: 'quick_view' },
      { pattern: /wishlist|favorite/i, intent: 'save_to_wishlist' },
      { pattern: /subscribe/i, intent: 'subscribe' }
    ];

    // Find interactive buttons, role="button", and navigation action links (including Tailwind/styled anchors)
    const elements = Array.from(
      document.querySelectorAll(
        'button, [role="button"], a.btn, a.button, a.sc-button, input[type="button"], nav a, header a, a[href*="add-to-cart"], a[href*="dashboard"], a[href*="login"], a[href*="signin"], a[href*="signup"], a[href*="auth"], a[href*="app."], a[class*="btn"], a[class*="button"], a[class*="rounded"]'
      )
    );

    // Keep track of processed texts to prevent duplicate identical card buttons
    const seenSignatures = new Set();

    // Check if current page is an e-commerce product page
    const isProductPage = /\/(product|products|item)\//i.test(window.location.pathname);

    elements.forEach((el, index) => {
      // Ignore hidden or disabled elements
      if (el.offsetParent === null && el.offsetWidth === 0 && el.offsetHeight === 0) return;
      if (el.hasAttribute('disabled')) return;

      // On product pages, ignore secondary related product loops and sticky bar clones
      if (isProductPage) {
        if (el.closest('.related, .upsells, .cross-sells, .products-grid, .products-loop, .widget, .wd-sticky-btn, .sticky-toolbar, .sticky-add-to-cart')) {
          return;
        }
      }

      const text = (el.innerText || el.textContent || el.getAttribute('aria-label') || el.getAttribute('title') || '').trim();
      if (!text || text.length > 50) return;

      // Check if button text matches high-value action patterns
      let matchedIntent = null;
      for (const { pattern, intent } of ACTION_KEYWORDS) {
        if (pattern.test(text)) {
          matchedIntent = intent;
          break;
        }
      }

      const href = el.getAttribute('href') || '';
      if (!matchedIntent && /add-to-cart/i.test(href)) {
        matchedIntent = 'add_to_cart';
      }

      // Check data attributes like data-action, data-test, data-testid
      const dataAttr = el.getAttribute('data-action') || el.getAttribute('data-testid') || '';
      if (!matchedIntent && dataAttr) {
        for (const { pattern, intent } of ACTION_KEYWORDS) {
          if (pattern.test(dataAttr)) {
            matchedIntent = intent;
            break;
          }
        }
      }

      if (!matchedIntent) return;

      // Deduplicate: On product pages, capture only ONE canonical add_to_cart action
      const signature = matchedIntent === 'add_to_cart'
        ? 'action_add_to_cart'
        : `${matchedIntent}_${text.toLowerCase()}`;
      if (seenSignatures.has(signature)) return;
      seenSignatures.add(signature);

      // Inspect surrounding container for parameters (e.g. quantity input, variant selectors)
      const container = el.closest('[data-product-id], .product-form, .product-single, article, section') || el.parentElement;
      const associatedInputs = [];

      if (container) {
        const inputs = Array.from(container.querySelectorAll('input, select'));
        inputs.forEach((input) => {
          const type = (input.getAttribute('type') || input.tagName.toLowerCase()).toLowerCase();
          if (['hidden', 'submit', 'button'].includes(type)) return;

          const name = input.getAttribute('name') || input.id || 'option';
          const label = input.getAttribute('aria-label') || input.placeholder || name;
          associatedInputs.push({
            name,
            type: type === 'number' ? 'integer' : 'string',
            label,
            defaultValue: input.value || (type === 'number' ? 1 : '')
          });
        });
      }

      // Build unique valid CSS selector
      let selector = '';
      if (el.id) {
        selector = `#${CSS.escape(el.id)}`;
      } else if (el.getAttribute('data-testid')) {
        selector = `[data-testid="${CSS.escape(el.getAttribute('data-testid'))}"]`;
      } else if (el.tagName.toLowerCase() === 'a' && el.getAttribute('href') && !el.getAttribute('href').startsWith('#')) {
        const rawHref = el.getAttribute('href');
        try {
          selector = `a[href="${CSS.escape(rawHref)}"]`;
        } catch (e) {
          selector = `a[href*="${rawHref.replace(/["\\]/g, '')}"]`;
        }
      } else if (el.className && typeof el.className === 'string' && el.className.trim()) {
        const classNames = el.className.trim().split(/\s+/).filter(c => !c.includes(':')).slice(0, 2);
        selector = `${el.tagName.toLowerCase()}${classNames.map(c => `.${CSS.escape(c)}`).join('')}`;
      } else {
        selector = el.tagName.toLowerCase();
      }

      // Check recent network requests to see if any API calls look relevant
      const recentRequests = (window.__webmcp_captured_requests || []).slice(-5);

      candidates.push({
        id: `imp_${matchedIntent}_${index}`,
        category: 'imperative',
        kind: 'action',
        likelyIntent: matchedIntent,
        buttonText: text,
        selector,
        targetHref: (el.tagName.toLowerCase() === 'a' && el.href) ? el.href : undefined,
        associatedInputs,
        relatedRequests: recentRequests,
        rawHtmlSnippet: el.outerHTML.slice(0, 400)
      });
    });

    return candidates;
  });
}
