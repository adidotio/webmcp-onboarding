# WebMCP Universal Onboarding & Tool Discovery Engine ⚡

An autonomous, production-ready prototype that demonstrates how **any website on any tech stack** (Shopify, WordPress, WooCommerce, Next.js, Webflow, static HTML, or custom backend) can be onboarded into WebMCP, discovered across its routes, and converted into standardized **Model Context Protocol (MCP)** tools.

---

## 1. What is this Demo?

In traditional SaaS translation/synchronization platforms like **Multilipi**, separate plugins were required for each platform (WordPress plugin, Shopify app, Wix extension, BigCommerce app) because translations often required server-side database hooks.

**WebMCP fundamentally changes this paradigm:**
* WebMCP operates in the **client-side browser context** (`document.modelContext`).
* Regardless of whether a customer uses Next.js, Shopify, or custom PHP, every website renders HTML, interactive forms, buttons, and URLs in the user's browser.
* This demo proves that onboarding can be a **universal, zero-plugin global solution**:
  1. A customer enters their domain.
  2. The autonomous crawler walks their sitemap and internal routes.
  3. Interactive forms, buttons, and structured content are automatically mapped into typed MCP tool schemas (`inputSchema`, natural language descriptions, route bindings).
  4. A single universal script `<script src="https://webmcp-scanner.kss100105.workers.dev/webmcp.js?site=YOUR_DOMAIN" async></script>` embeds the runtime into any site, exposing tools directly to AI agents with zero backend code changes.

---

## 2. End-to-End Workflow Architecture

```mermaid
flowchart TD
    A["1. Domain Ingestion\n(Enter URL & Select Tech)"] --> B["2. Preflight Validation\n(DNS & Server Reachability 8s Timeout)"]
    B --> C["3. Framework Profiling\n(Detect Shopify, WP, Next.js, Webflow)"]
    C --> D["4. Deep Route Crawler\n(Cloudflare Edge / Local Playwright)"]
    D --> E["5. Capability Extraction\n(Forms, Action Buttons, Answer Surfaces)"]
    E --> F["6. Structural Deduplicator\n(Hashed Signatures & Scope Promotion)"]
    F --> G["7. AI Schema Synthesis\n(Gemini 2.5 Flash / Cloudflare Worker)"]
    G --> H["8. Cloudflare KV Sync\n(Stored under site:domain & script:domain)"]
    H --> I["9. Interactive Review Grid\n(Toggle Tools, Inspect JSON Schema)"]
    I --> J["10. Universal CDN Delivery\n(webmcp-scanner.kss100105.workers.dev)"]
    J --> K["11. Live Script Verification\n(Fast HTML Probe + Browser DOM Probe)"]
```

### Stage 1: Domain Ingestion & Preflight
The user enters any public URL or local port. The preflight engine normalizes the URL and fires an 8-second HTTP preflight to verify that the server is online and reachable before spinning up heavier browser processes. It also inspects response headers and HTML metadata to detect the underlying framework.

### Stage 2: Deep Multi-Route Crawl
The scanner launches a sandboxed Chromium session. Based on the detected framework, it seeds high-priority platform routes (e.g., `/collections`, `/cart` for Shopify; `/shop`, `/checkout` for WooCommerce) alongside discovered internal links, prioritizing functional pages (`/pricing`, `/contact`, `/search`).

### Stage 3: Capability Extraction & Structural Deduplication
The crawler evaluates the DOM on each route, categorizing elements into:
* **Declarative Forms**: Contact forms, search inputs, newsletter boxes, filters.
* **Imperative Actions**: Add-to-cart buttons, checkout triggers, demo booking.
* **Answer Surfaces**: FAQs, pricing tables, policies, structured JSON-LD.

Elements that appear on multiple routes (e.g. search bars in headers or newsletters in footers) are deduplicated and promoted to **Site-Wide Scope (`/*`)**, while route-specific forms retain strict path isolation (`foundOnPage: "/contact"`).

### Stage 4: Route-to-MCP Schema Synthesis & KV Persistence
For public domains, the scan automatically synchronizes with the deployed Cloudflare Worker at `https://webmcp-scanner.kss100105.workers.dev/api/scan`:
* Cloudflare Browser Rendering (`MYBROWSER`) and Gemini 3.5 Flash Lite extract the tool specifications.
* The synthesized tool contracts and the precompiled JavaScript runtime are automatically persisted into **Cloudflare Workers KV (`WEBMCP_KV`)** under `site:${domain}` and `script:${domain}`.

### Stage 5: Universal CDN Embed & Visual Tool Drawer
The engine delivers the universal 1-line script tag:
```html
<script src="https://webmcp-scanner.kss100105.workers.dev/webmcp.js?site=YOUR_DOMAIN" async></script>
```
When inserted on any website:
* It polyfills and registers the tools into `document.modelContext` (official W3C specification).
* It renders a floating **`⚡ WebMCP: X Tools Active`** badge in the bottom-right corner of the website.
* Clicking the badge opens an interactive developer drawer showing all tools with **`▶ Run Test Execution`** buttons.

### Stage 6: Automated Live Script Verification
When the user clicks **"Verify Script Installation on Website"** in the Onboarding Dashboard:
* The dashboard verifies whether the script tag is actually present and active on the customer's live site using a dual-phase detection engine.

---

## 3. Project Directory Structure

```
webmcp-onboarding-demo/
├── package.json               # Node.js dependencies and project scripts
├── .env.example               # Template for configuration & Gemini API key
├── server.js                  # Main Express API and static file server
├── src/
│   ├── config.js              # Environment settings, paths, and timeouts
│   ├── scanner/
│   │   ├── preflight.js       # URL validation, reachability timeout & tech detector
│   │   ├── browser.js         # Playwright Chromium launcher with request tracer
│   │   ├── declarative.js     # HTML forms and search input extractor
│   │   ├── imperative.js      # Dynamic action buttons and cart triggers extractor
│   │   ├── answer.js          # Content, FAQ, and structured data extractor
│   │   ├── deduplicator.js    # Cross-route structural signature deduplicator
│   │   └── index.js           # Deep crawler orchestrator and route manager
│   ├── ai/
│   │   ├── gemini.js          # AI synthesis engine & offline heuristic fallback
│   │   └── prompt.js          # Prompt templates for WebMCP JSON Schema generation
│   ├── verifier/
│   │   └── runner.js          # Sandboxed Playwright test execution runner
│   └── runtime/
│       └── generator.js       # Universal webmcp.js client script generator
├── public/
│   ├── index.html             # Responsive 4-stage onboarding interface
│   ├── app.js                 # Frontend state machine and API bridge
│   └── test-site.html         # Sample instrumented website for live verification testing
└── data/
    └── scans/                 # Local persistence for scan reports and cached tools
```

---

## 4. Detailed File-by-File Reference

| File | Layer | Primary Responsibility |
| :--- | :--- | :--- |
| `server.js` | Backend API | Orchestrates `/api/scan`, connects to Cloudflare Worker, executes `/api/verify-install`, handles `/api/health`, and serves dashboard assets. |
| `src/config.js` | Configuration | Loads `.env`, manages Gemini API keys, headless flags, crawl timeouts, and resolved directory paths. |
| `src/scanner/preflight.js` | Ingestion & Preflight | Sanitizes input URLs, runs 8-second reachability checks, and inspects headers/HTML to detect Shopify, WordPress, Next.js, and Webflow. |
| `src/scanner/browser.js` | Browser Automation | Configures Playwright Chromium with anti-bot bypass flags and injects in-memory `fetch`/`XMLHttpRequest` network instrumentation. |
| `src/scanner/declarative.js` | DOM Extraction | Scans `<form>` elements and standalone search inputs; derives semantic parameter names from labels, placeholders, and ARIA attributes. |
| `src/scanner/imperative.js` | DOM Extraction | Evaluates button text and interactive anchors (`Add to Cart`, `Book Demo`, `Sign In`) to extract action-oriented capabilities. |
| `src/scanner/answer.js` | Content Extraction | Scrapes structured content (pricing plans, FAQ accordions, articles) to synthesize read-only retrieval tools. |
| `src/scanner/deduplicator.js` | Data Hygiene | Uses structural hashing to identify recurring header/footer elements across pages, deduplicating them into global site-wide tools. |
| `src/scanner/index.js` | Crawl Orchestrator | Navigates the internal link graph up to $N$ pages, collects candidates across routes, and triggers deduplication. |
| `src/ai/gemini.js` | Tool Synthesis | Synthesizes extracted DOM candidates into strict JSON Schema tools using Gemini 2.5 Flash, with a complete offline heuristic fallback. |
| `src/ai/prompt.js` | Prompt Engineering | Contains system instructions and parameter guidelines for converting HTML forms into standardized MCP function declarations. |
| `src/verifier/runner.js` | Sandboxed Verifier | Loads the live site in headless Chromium, injects test payloads into DOM elements, and verifies whether forms submit cleanly. |
| `src/runtime/generator.js` | Client Runtime | Compiles the standalone `webmcp.js` script that polyfills `document.modelContext`, updates React input descriptors, and watches client SPA routes. |
| `public/index.html` | Frontend UI | Clean 4-step wizard: Domain Input $\to$ Route Crawl Feed $\to$ Tool Schema Review $\to$ Universal Embed & Verification. |
| `public/app.js` | Frontend Controller | Manages step transitions, calls `/api/scan`, renders interactive tool cards, displays JSON schema previews, and copies embed snippets. |
| `public/test-site.html` | Test Target | Live sample website pre-configured with the WebMCP script tag for immediate testing of the verification and floating drawer features. |

---

## 5. Live Cloudflare Worker CDN Integration

The demo integrates directly with the deployed Cloudflare Worker:
**`https://webmcp-scanner.kss100105.workers.dev/`**

### Why No Worker Redeployment Was Required:
1. **Existing Edge API (`POST /api/scan`)**: The worker already accepts `{ url, maxPages, skipVerify }`, runs edge Browser Rendering, and compiles the tools.
2. **Automatic KV Storage**: The worker automatically stores the compiled script in Cloudflare Workers KV (`WEBMCP_KV`) under:
   * `site:${domain}`
   * `script:${domain}`
   * `latest:scan` & `latest:script`
3. **Edge Script Serving (`GET /webmcp.js?site=${domain}`)**: The worker serves the customized JavaScript bundle globally in <15ms.
4. **Interactive Floating UI Included**: When the script runs on any website, it automatically mounts a floating drawer:
   ```html
   <!-- Rendered automatically by webmcp.js on any website -->
   <div id="__webmcp_pill">⚡ WebMCP: X Tools Active</div>
   ```
   Users and developers can click this badge to inspect parameters and click **"▶ Run Test Execution"** directly on the live page!

---

## 6. How Script Verification Works (`POST /api/verify-install`)

When the user clicks **"Verify Script Installation on Website"** in Step 4, the dashboard runs a dual-phase detection:

### Phase 1: High-Speed Static HTML Probe (<500ms)
* Fires an HTTP GET request to the target site.
* Checks if the raw HTML contains:
  `webmcp-scanner.kss100105.workers.dev/webmcp.js` or `webmcp.js`.
* If found $\implies$ Returns `verified: true` immediately without launching a browser.

### Phase 2: Headless Browser DOM Probe (For SPAs & Tag Managers)
* If the script was injected dynamically (via Google Tag Manager, Shopify Theme App Extensions, Next.js `next/script`, or React `useEffect`), it won't appear in raw HTML.
* The engine launches a sandboxed browser instance, waits for hydration, and checks:
  1. `Array.from(document.querySelectorAll('script[src]'))` for the worker URL.
  2. `typeof window.__webmcp !== 'undefined'`.
  3. `document.modelContext.getTools()`.
* If detected $\implies$ Returns `verified: true` with the count of active tools!
* If not detected $\implies$ Returns `verified: false` with actionable instructions.

---

## 7. How to Run & Test the Demo End-to-End

### 1. Start the Server
```bash
Set-Location "C:\Users\adity\OneDrive\Desktop\Internship\MULTILIPI\WebMCP\webmcp-onboarding-demo"
node server.js
```
The server will start at: **http://localhost:3000**

### 2. Test Onboarding with a Public Site
1. Open [http://localhost:3000](http://localhost:3000) in your browser.
2. Under **Target Website URL**, enter a domain (e.g. `books.toscrape.com` or `example.com`).
3. Click **Start Autonomous Route Scan**:
   * It scans the site and syncs tool definitions with Cloudflare Workers KV.
4. Review the synthesized tools in Step 3.
5. In Step 4, copy the universal Cloudflare script snippet:
   ```html
   <script src="https://webmcp-scanner.kss100105.workers.dev/webmcp.js?site=YOUR_DOMAIN" async></script>
   ```

### 3. Test Script Installation & Verification
A pre-configured test site is included in the project:
1. Open [http://localhost:3000/test-site.html](http://localhost:3000/test-site.html) in your browser:
   * Notice the floating **`⚡ WebMCP: 1 Tools Active`** pill in the bottom-right corner.
   * Click it to expand the drawer and test tool execution.
2. Go back to Onboarding Step 4:
   * Enter `http://localhost:3000/test-site.html` (or your instrumented site) as the target.
   * Click **Verify Script Installation on Website**.
   * Observe the dashboard immediately return:
     **"✓ Script Successfully Detected & Active!"**
