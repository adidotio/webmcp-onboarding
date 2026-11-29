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
  4. A single universal `<script src="webmcp.js">` embeds the runtime into any site, exposing tools directly to AI agents with zero backend code changes.

---

## 2. End-to-End Workflow Architecture

```mermaid
flowchart TD
    A["1. Domain Ingestion\n(Enter URL & Select Tech)"] --> B["2. Preflight Validation\n(DNS & Server Reachability 8s Timeout)"]
    B --> C["3. Framework Profiling\n(Detect Shopify, WP, Next.js, Webflow)"]
    C --> D["4. Deep Route Crawler\n(Playwright Headless Chromium)"]
    D --> E["5. Capability Extraction\n(Forms, Action Buttons, Answer Surfaces)"]
    E --> F["6. Structural Deduplicator\n(Hashed Signatures & Scope Promotion)"]
    F --> G["7. AI Schema Synthesis\n(Gemini 2.5 Flash / Structured Heuristics)"]
    G --> H["8. Interactive Review Grid\n(Toggle Tools, Inspect JSON Schema)"]
    H --> I["9. Universal Runtime Delivery\n(webmcp.js with document.modelContext)"]
    I --> J["10. Sandboxed Verification\n(Live DOM execution test)"]
```

### Stage 1: Domain Ingestion & Preflight
The user enters any public URL or local port. The preflight engine normalizes the URL and fires a 8-second HTTP preflight to verify that the server is online and reachable before spinning up heavier browser processes. It also inspects response headers and HTML metadata to detect the underlying framework.

### Stage 2: Intelligent Multi-Route Crawl
Playwright launches a sandboxed Chromium session. Based on the detected framework, it seeds high-priority platform routes (e.g., `/collections`, `/cart` for Shopify; `/shop`, `/checkout` for WooCommerce) alongside discovered internal links, prioritizing functional pages (`/pricing`, `/contact`, `/search`).

### Stage 3: Capability Extraction & Structural Deduplication
The crawler evaluates the DOM on each route, categorizing elements into:
* **Declarative Forms**: Contact forms, search inputs, newsletter boxes, filters.
* **Imperative Actions**: Add-to-cart buttons, checkout triggers, demo booking.
* **Answer Surfaces**: FAQs, pricing tables, policies, structured JSON-LD.

Elements that appear on multiple routes (e.g. search bars in headers or newsletters in footers) are deduplicated and promoted to **Site-Wide Scope (`/*`)**, while route-specific forms retain strict path isolation (`foundOnPage: "/contact"`).

### Stage 4: Route-to-MCP Schema Synthesis
Gemini 2.5 Flash (or the built-in heuristic compiler when offline) translates extracted elements into standard Model Context Protocol schemas:
* Validated parameter types (`string`, `integer`, `boolean`, `email`).
* Natural language descriptions optimized for LLM function calling.
* Safety classification: **Autonomous (Read-Only)** vs **Guarded (Consequential Action)**.

### Stage 5: Universal Embed & Sandboxed Verification
The engine generates the universal 1-line script tag. The runtime automatically hooks into `document.modelContext` and ensures React/Vue input state setters fire correctly. An in-page sandbox test invokes the tool against live DOM to verify execution before activation.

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
│   └── app.js                 # Frontend state machine and API bridge
└── data/
    └── scans/                 # Local persistence for scan reports and cached tools
```

---

## 4. Detailed File-by-File Reference

| File | Layer | Primary Responsibility |
| :--- | :--- | :--- |
| `server.js` | Backend API | Orchestrates API routes (`/api/scan`, `/api/verify-tool`, `/api/health`, `/api/latest`), serves `/webmcp.js`, and serves the frontend dashboard. |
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

---

## 5. Comprehensive Edge Cases Catalog

| Category | Edge Case | How the Engine Handles It |
| :--- | :--- | :--- |
| **URL & Reachability** | Missing protocols or trailing slashes | `preflightUrl` auto-prefixes `https://` (or `http://` for `localhost`), normalizes paths, and handles `www` vs apex domains. |
| **URL & Reachability** | Unreachable hosts / DNS failures | Fast 8-second fetch timeout fails immediately with an actionable error rather than hanging Playwright processes indefinitely. |
| **Architecture** | Single-Page Apps (SPA) vs Multi-Page (MPA) | Next.js and React SPAs rely on client hydration. The crawler listens for `domcontentloaded`, waits for `networkidle`, and pauses 1500ms for state hydration. |
| **Data Hygiene** | Header/Footer elements repeated across routes | A search bar in a global navbar appears on every page. `deduplicateCandidates` hashes the input signature; if seen on 2+ routes, it promotes it to `/* (Site-wide)`. |
| **State Preservation** | React & Vue controlled inputs dropping values | Standard JavaScript `input.value = "text"` does not trigger React's synthetic event handler. The runtime uses `Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set` followed by an `input` event dispatch. |
| **Route Isolation** | Agent invoking tool on the wrong page | If a tool belongs to `/contact`, but the agent calls it while on `/products`, the runtime checks `normPath(window.location.pathname)` and responds with `{ success: false, wrongPage: true, requiredPath: "/contact" }`. |
| **Security & Forms** | Hidden CSRF tokens & anti-forgery keys | The declarative extractor preserves hidden `<input>` tokens (`_csrf`, `nonce`, `form_key`) in the DOM so they submit natively without requiring the AI agent to supply them. |
| **Content Sites** | Zero interactive forms detected | If a site is purely informational (blogs, documentation), the engine does not report a failure; it extracts structured headings and text to create `ask_site` and knowledge retrieval tools. |
| **API Availability** | Offline operation / Missing Gemini API key | When `GEMINI_API_KEY` is omitted, the engine automatically switches to the built-in **Heuristic Compiler**, generating clean snake_case tool contracts offline. |
| **W3C Standards** | Changing WebMCP browser specifications | Implements both the official W3C Community Draft (`document.modelContext` with `AbortSignal`) and legacy Chrome flags (`navigator.modelContext`). |

---

## 6. How to Run & Test the Demo

### Prerequisites
* Node.js v18+ (tested on Node v22)
* npm v9+

### 1. Installation
From this directory:
```bash
npm install
npx playwright install chromium
```

### 2. (Optional) Configure Gemini API Key
To enable full AI semantic reasoning instead of the offline heuristic compiler, create a `.env` file:
```env
PORT=3000
GEMINI_API_KEY=AIzaSy...your_actual_key_here
GEMINI_MODEL=gemini-2.5-flash
HEADLESS=true
SCAN_TIMEOUT_MS=30000
```
*(Note: If no API key is provided, the engine runs in Heuristic Mode with zero external API calls).*

### 3. Start the Server
```bash
node server.js
```
The server will start at: **http://localhost:3000**

### 4. Running a Test Onboarding
1. Open [http://localhost:3000](http://localhost:3000) in your browser.
2. Enter a target URL:
   * E-Commerce: `https://books.toscrape.com`
   * Minimal: `https://example.com`
   * Or any live public website of your choice.
3. Select the number of crawl routes (2–5) and click **Start Autonomous Route Scan**.
4. Review the discovered routes and synthesized MCP tools.
5. Click **⚡ Test in Sandbox** on any tool to watch live Playwright verification.
6. Copy the universal snippet from Step 4.
