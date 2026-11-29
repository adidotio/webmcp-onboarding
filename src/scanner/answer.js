/**
 * Scans page DOM for ANSWER / READ tool candidates (Pricing plans, FAQs, Blog post feeds, Article content).
 * These represent information retrieval tools for AI agents to query structured data before taking actions.
 */
export async function extractAnswerCandidates(page) {
  return await page.evaluate(() => {
    const candidates = [];
    const currentUrl = window.location.href;
    const pathname = window.location.pathname.toLowerCase();

    // =========================================================================
    // 1. PRICING PLANS EXTRACTOR (get_pricing_plans)
    // =========================================================================
    const getText = (el) => (el ? (el.innerText || el.textContent || '').trim() : '');

    // Check if the page is a pricing page OR has an in-page pricing section/table (e.g. on homepage)
    const hasPricingElements = Boolean(
      document.querySelector(
        '.pricing-column, [class*="pricing" i], [class*="price-table" i], [class*="plan-list" i], [class*="pricing-column" i], #pricing, section#pricing, div#pricing'
      )
    );
    const isPricingPage =
      /pricing|plan|subscri/i.test(pathname) ||
      /pricing|choose.*plan/i.test(document.title) ||
      hasPricingElements;

    if (isPricingPage) {
      const extractedPlans = [];
      const seenPlanNames = new Set();

      // Strategy A: Direct Pricing Card / Column Elements (e.g. .pricing-column, .pricing-card)
      const allCols = Array.from(
        document.querySelectorAll(
          '.pricing-column, [class*="pricing-column" i], [class*="pricing-card" i], [class*="pricing-box" i], [class*="plan-card" i], [class*="tier-card" i], [class*="package-card" i]'
        )
      );
      // Filter out outer wrappers that contain another pricing column child
      const explicitColumns = allCols.filter(
        c => !c.querySelector('.pricing-column, [class*="pricing-card" i], [class*="plan-card" i]')
      );

      if (explicitColumns.length > 0) {
        explicitColumns.forEach((col, idx) => {
          if (col.offsetParent === null && col.offsetWidth === 0 && col.offsetHeight === 0) return;

          // 1. Plan Name
          const titleEl = col.querySelector(
            '.title-h3, .pricing-title, [class*="plan-title" i], [class*="title" i], [class*="name" i], h2, h3, h4, h5, strong'
          );
          let planName = getText(titleEl).replace(/\n+/g, ' ');
          planName = planName.replace(/\b(HOT!?|POPULAR|BEST VALUE|RECOMMENDED)\b/gi, '').trim() || `Tier ${idx + 1}`;
          const normName = planName.toLowerCase();
          if (seenPlanNames.has(normName)) return;

          // 2. Price (Supports $, ₹, Rs., INR, €, £, ¥, etc.)
          const costEl = col.querySelector('.pricing-cost, [class*="cost" i], [class*="price" i], [class*="amount" i]');
          let price = getText(costEl).replace(/\n+/g, ' ');
          if (!price || price.length > 30) {
            const priceMatch = (col.textContent || '').match(/(?:₹|&#8377;|Rs\.?|INR|\$|€|£|¥)\s*[\d,.]+|\bfree\b|\bcustom\b/i);
            price = priceMatch ? priceMatch[0].replace('&#8377;', '₹').trim() : 'Contact for Pricing';
          }

          // 3. Billing Cycle / Duration
          const cycleEl = col.querySelector('.time, [class*="time" i], [class*="period" i], [class*="duration" i], [class*="cycle" i]');
          let billingCycle = getText(cycleEl).replace(/\n+/g, ' ');
          if (!billingCycle || billingCycle.length > 30) {
            const cycleMatch = (col.textContent || '').match(/(?:\/(?:month|mo|year|yr|quarter)|\bmonthly\b|\bannually\b|\bannual\b|\bquarterly\b|\bsemi-annual\b|monthly avg\.?)/i);
            billingCycle = cycleMatch ? cycleMatch[0].trim() : 'standard';
          }

          // 4. Features list
          const features = Array.from(col.querySelectorAll('.pricing-row, li, [class*="feature" i], p'))
            .map(el => getText(el).replace(/\s+/g, ' '))
            .filter(t => t.length > 5 && !t.includes(price) && !t.includes(planName) && !/HOT!?/i.test(t))
            .slice(0, 8);

          // Skip empty wrappers with no real pricing or features
          if ((!price || price === 'Contact for Pricing') && features.length === 0) return;

          // 5. Checkout or Action link
          const actionLink = col.querySelector('a[href*="add-to-cart"], a[href*="checkout"], a[href*="buy"], a[href*="subscribe"], a.sc-button, a.btn, a.button');
          const orderUrl = actionLink && actionLink.href ? actionLink.href : undefined;

          seenPlanNames.add(normName);
          extractedPlans.push({
            name: planName,
            price: price || 'Contact Sales',
            billingCycle: billingCycle || 'standard',
            features: features.length > 0 ? features : ['Full subscription access'],
            orderUrl
          });
        });
      }

      // Strategy B: Heading & Card Heuristic Fallback (for generic SaaS landing pages)
      if (extractedPlans.length === 0) {
        const knownPlanNames = [
          'free', 'starter', 'business', 'pro', 'basic', 'advanced',
          'extended', 'enterprise', 'team', 'premium', 'growth', 'standard', 'custom',
          'annual', 'yearly', 'semi-annual', 'half-yearly', 'quarterly', 'monthly', 'lifetime',
          'diamond', 'platinum', 'gold', 'silver', 'bronze', 'vip', 'individual', 'agency'
        ];

        const allHeadings = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, [class*="title" i]'));
        const planHeadings = allHeadings.filter(h => {
          const text = getText(h).toLowerCase();
          return knownPlanNames.includes(text) || /\b(plan|tier|edition)\b/i.test(text);
        });

        planHeadings.forEach((heading) => {
          const planName = getText(heading).replace(/\n+/g, ' ');
          const normName = planName.toLowerCase();
          if (seenPlanNames.has(normName) || planName.length > 40) return;

          let container = heading.closest(
            '[class*="card" i], [class*="pricing" i], [class*="tier" i], [class*="plan" i], [class*="rounded" i], div[style*="border"], div[class*="border"]'
          );
          if (!container || container.innerText.length > 1500) {
            container = heading.parentElement;
          }

          const containerText = getText(container);
          const priceMatch = containerText.match(/(?:₹|&#8377;|Rs\.?|INR|\$|€|£|¥)\s*[\d,.]+|\bfree\b|\bcustom\b/i);
          const price = priceMatch ? priceMatch[0].replace('&#8377;', '₹').trim() : 'Contact Sales';

          const cycleMatch = containerText.match(/(?:\/(?:month|mo|year|yr|annum)|\bmonthly\b|\bannually\b|\bannual\b|\bquarterly\b|\bsemi-annual\b)/i);
          const billingCycle = cycleMatch ? cycleMatch[0].trim() : '/month';

          const features = Array.from(container.querySelectorAll('li, [class*="feature" i], p'))
            .map(el => getText(el).replace(/\s+/g, ' '))
            .filter(t => t.length > 2 && t.length < 120 && !t.includes(price) && t !== planName)
            .slice(0, 8);

          seenPlanNames.add(normName);
          extractedPlans.push({
            name: planName,
            price,
            billingCycle,
            features: features.length > 0 ? features : ['Full feature access']
          });
        });
      }

      if (extractedPlans.length > 0) {
        candidates.push({
          id: 'ans_get_pricing_plans',
          category: 'imperative',
          kind: 'answer',
          likelyIntent: 'get_pricing_plans',
          toolName: 'get_pricing_plans',
          title: 'Get Pricing Plans & Tiers',
          description: `Returns all available subscription plans, fees, billing periods, and feature inclusions for ${document.title || 'the website'}.`,
          contextHeading: 'Pricing & Plans',
          selector: 'body',
          extractedData: { plans: extractedPlans },
          sampleCount: extractedPlans.length,
          rawHtmlSnippet: explicitColumns[0]?.outerHTML?.slice(0, 800) || document.body.innerHTML.slice(0, 800)
        });
      }
    }

    // =========================================================================
    // 2. FAQ EXTRACTOR (get_faqs)
    // =========================================================================
    const faqElements = [];

    // Strategy A: <details> and <summary> elements
    document.querySelectorAll('details').forEach(det => {
      const summary = det.querySelector('summary');
      if (summary) {
        const question = summary.innerText.trim();
        const answer = det.innerText.replace(summary.innerText, '').trim();
        if (question.length > 5) {
          faqElements.push({ question, answer: answer || 'Click to expand' });
        }
      }
    });

    // Strategy B: Accordion buttons containing questions
    if (faqElements.length < 2) {
      const allButtons = Array.from(document.querySelectorAll('button, [role="button"]'));
      allButtons.forEach(btn => {
        const text = btn.innerText.trim();
        // Detect question format
        if (text.endsWith('?') || /^(how|what|is|can|do|why|where|when)\b/i.test(text)) {
          // Look for adjacent answer paragraph/container
          let next = btn.nextElementSibling;
          let answerText = '';
          if (next && next.innerText.trim()) {
            answerText = next.innerText.trim();
          } else if (btn.parentElement) {
            const p = btn.parentElement.querySelector('p');
            if (p && p !== btn) answerText = p.innerText.trim();
          }

          faqElements.push({
            question: text,
            answer: answerText || 'Available in accordion panel'
          });
        }
      });
    }

    if (faqElements.length >= 2) {
      candidates.push({
        id: 'ans_get_faqs',
        category: 'imperative',
        kind: 'answer',
        likelyIntent: 'get_faqs',
        toolName: 'get_faqs',
        title: 'Get Frequently Asked Questions',
        description: `Retrieves answers to frequently asked questions about billing, setup, limits, and technical features on ${document.title || 'the website'}.`,
        contextHeading: 'Frequently Asked Questions',
        selector: 'body',
        extractedData: { faqs: faqElements.slice(0, 10) },
        sampleCount: faqElements.length,
        rawHtmlSnippet: document.querySelector('[class*="faq" i], [class*="accordion" i]')?.outerHTML?.slice(0, 800) || document.body.innerHTML.slice(0, 800)
      });
    }

    // =========================================================================
    // 3. BLOG POST FEED EXTRACTOR (list_blog_posts)
    // =========================================================================
    const isBlogListingPage =
      /blog|articles|news|insights|resources/i.test(pathname) &&
      !/blog\/.+/i.test(pathname.replace(/\/+$/, ''));

    if (isBlogListingPage || /blog|articles/i.test(document.title)) {
      // Find article links
      const articleLinks = Array.from(
        document.querySelectorAll('a[href*="/blog/"], a[href*="/article/"], a[href*="/post/"]')
      ).filter(a => {
        const href = a.getAttribute('href') || '';
        const cleanHref = href.replace(/\/+$/, '');
        return cleanHref !== '/blog' && cleanHref !== '/articles' && a.innerText.trim().length > 10;
      });

      const extractedPosts = [];
      const seenUrls = new Set();

      articleLinks.forEach(link => {
        const rawHref = link.getAttribute('href');
        if (seenUrls.has(rawHref)) return;
        seenUrls.add(rawHref);

        const fullUrl = new URL(rawHref, window.location.href).href;
        const textParts = link.innerText.trim().split('\n').map(s => s.trim()).filter(Boolean);
        const title = textParts[0] || link.getAttribute('title') || 'Blog Article';
        const snippet = textParts.slice(1).join(' ').slice(0, 150) || '';

        extractedPosts.push({
          title,
          url: fullUrl,
          snippet
        });
      });

      if (extractedPosts.length >= 2) {
        candidates.push({
          id: 'ans_list_blog_posts',
          category: 'imperative',
          kind: 'answer',
          likelyIntent: 'list_blog_posts',
          toolName: 'list_blog_posts',
          title: 'List Blog Posts & Articles',
          description: `Returns published blog articles, guides, topics, and URLs from ${document.title || 'the blog'}.`,
          contextHeading: 'Blog Feed',
          selector: 'body',
          extractedData: { posts: extractedPosts.slice(0, 8) },
          sampleCount: extractedPosts.length,
          rawHtmlSnippet: articleLinks[0]?.parentElement?.outerHTML?.slice(0, 800) || document.body.innerHTML.slice(0, 800)
        });
      }
    }

    // =========================================================================
    // 4. SINGLE ARTICLE CONTENT EXTRACTOR (read_blog_post)
    // =========================================================================
    // A single article must NOT be homepage, product page, cart, shop, or account page
    const isExcludedFromArticle = /^\/?$|\/cart|\/checkout|\/shop|\/product\/|\/category\/|\/my-account/i.test(pathname);
    const hasArticlePath = /\/(blog|articles?|posts?|news|insights)\/[^/]+/i.test(pathname);
    const isWpSinglePost = Boolean(document.querySelector('article.type-post, body.single-post'));
    const isSingleArticle = !isExcludedFromArticle && (hasArticlePath || (isWpSinglePost && document.querySelector('h1')));

    if (isSingleArticle) {
      const h1 = document.querySelector('h1');
      const articleEl = document.querySelector('article, main, .prose, [class*="content" i]');
      if (h1 && articleEl) {
        const title = h1.innerText.trim();
        const author = document.querySelector('[class*="author" i], [rel="author"]')?.innerText.trim() || 'Author';
        const date = document.querySelector('time, [class*="date" i]')?.innerText.trim() || '';
        const preview = articleEl.innerText.slice(0, 400).replace(/\s+/g, ' ');

        candidates.push({
          id: 'ans_read_blog_post',
          category: 'imperative',
          kind: 'answer',
          likelyIntent: 'read_blog_post',
          toolName: 'read_blog_post',
          scope: '/blog/**',
          isGlobal: false,
          title: 'Read Article Content',
          description: `Extracts the clean article title, publication details, and full body text of "${title}" without UI layout clutter.`,
          contextHeading: 'Article Body',
          selector: 'article, main, .prose',
          extractedData: {
            title,
            author,
            date,
            preview
          },
          sampleCount: 1,
          rawHtmlSnippet: articleEl.outerHTML.slice(0, 800)
        });
      }
    }

    // =========================================================================
    // 5. GLOBAL SITE KNOWLEDGE TOOL (ask_site)
    // =========================================================================
    const isRootOrHomePage = pathname === '/' || pathname === '' || pathname === '/index.html' || pathname === '/home';
    if (isRootOrHomePage) {
      const metaDesc = document.querySelector('meta[name="description"]')?.getAttribute('content') || '';
      const topHeadings = Array.from(document.querySelectorAll('h1, h2, h3'))
        .map(h => h.innerText.trim())
        .filter(t => t.length > 5 && t.length < 80)
        .slice(0, 8);

      const navSections = Array.from(document.querySelectorAll('nav a, header a'))
        .map(a => a.innerText.trim())
        .filter(t => t.length > 2 && t.length < 25)
        .slice(0, 8);

      candidates.push({
        id: 'ans_ask_site',
        category: 'imperative',
        kind: 'answer',
        likelyIntent: 'ask_site',
        toolName: 'ask_site',
        isGlobal: true,
        scope: 'Global (All pages)',
        title: 'Ask Website Knowledge Base',
        description: `Answers natural-language questions about ${document.title || 'the website'}, its core products, features, integrations, and company documentation.`,
        contextHeading: 'Global Site Knowledge',
        selector: 'body',
        extractedData: {
          siteTitle: document.title,
          description: metaDesc,
          keyTopics: topHeadings,
          navigation: Array.from(new Set(navSections))
        },
        sampleCount: 1,
        rawHtmlSnippet: document.querySelector('header, nav, main')?.outerHTML?.slice(0, 800) || document.body.innerHTML.slice(0, 800)
      });
    }

    return candidates;
  });
}
