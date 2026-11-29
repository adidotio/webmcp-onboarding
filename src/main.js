import './style.css';

// =============================================================================
// AgentReady — AI Agent Readiness Scanner
// Main Application Entry Point
// =============================================================================

// -----------------------------------------------------------------------------
// 1. DOM References
// -----------------------------------------------------------------------------

const scannerForm = document.getElementById('scanner-form');
const urlInput = document.getElementById('scanner-input');
const scannerButton = document.getElementById('scanner-btn');
const scanStatus = document.getElementById('scanner-status');
const scanningOverlay = document.getElementById('scanning-overlay');
const reportContainer = document.getElementById('report-container');
const landingPage = document.getElementById('landing-page');
const scanUrlDisplay = document.getElementById('scan-url-display');
const scanPercentEl = document.getElementById('scan-percent');
const emailModal = document.getElementById('email-modal');
const modalCloseBtn = document.getElementById('modal-close');
const emailForm = document.getElementById('email-form');

// -----------------------------------------------------------------------------
// 2. State Management
// -----------------------------------------------------------------------------

const state = {
  currentView: 'landing', // 'landing' | 'scanning' | 'report'
  scanUrl: '',
  scanResults: null,
};

// -----------------------------------------------------------------------------
// 3. URL Validation
// -----------------------------------------------------------------------------

/**
 * Validates whether a string is a well-formed URL.
 * Automatically prepends https:// if no protocol is specified.
 * @param {string} string - The URL candidate to validate.
 * @returns {boolean} True if the string parses as a URL with a dotted hostname.
 */
function isValidUrl(string) {
  try {
    const url = new URL(string.startsWith('http') ? string : `https://${string}`);
    return url.hostname.includes('.');
  } catch {
    return false;
  }
}

// -----------------------------------------------------------------------------
// 4. Scanning Stages
// -----------------------------------------------------------------------------

const SCAN_STAGES = [
  { id: 'dns', label: 'Resolving domain...', duration: 800 },
  { id: 'security', label: 'Checking HTTPS & security headers...', duration: 1200 },
  { id: 'structure', label: 'Analyzing HTML structure & forms...', duration: 1500 },
  { id: 'webmcp', label: 'Detecting WebMCP tool registrations...', duration: 2000 },
  { id: 'structured-data', label: 'Evaluating structured data & meta tags...', duration: 1200 },
  { id: 'score', label: 'Calculating Agent Readiness Score...', duration: 1000 },
];

// -----------------------------------------------------------------------------
// 5. Scan Simulation
// -----------------------------------------------------------------------------

/**
 * Runs a simulated scan through all stages with animated progress.
 * Each stage activates in sequence, respecting its configured duration.
 * @param {string} url - The URL being scanned.
 */
async function runScan(url) {
  // Normalise URL for downstream use
  state.scanUrl = url.startsWith('http') ? url : `https://${url}`;

  // Switch to scanning view
  switchView('scanning');

  // Update the URL display in scanning overlay
  if (scanUrlDisplay) scanUrlDisplay.textContent = state.scanUrl;

  const progressBar = document.getElementById('scan-progress-bar');
  const stageElements = document.querySelectorAll('.scan-stage');

  // Trigger backend scan in parallel with the progress bar animation
  const apiPromise = fetch('/api/scan', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ url: state.scanUrl })
  }).then(async (res) => {
    if (!res.ok) {
      const errorData = await res.json().catch(() => ({}));
      throw new Error(errorData.error || `Server status ${res.status}`);
    }
    return res.json();
  });

  // Iterate through each stage sequentially
  for (let i = 0; i < SCAN_STAGES.length; i++) {
    const stage = SCAN_STAGES[i];
    const stageEl = stageElements[i];

    // Mark current stage as active
    if (stageEl) stageEl.classList.add('active');

    // Update progress bar width and percentage text
    const progressPercent = Math.round(((i + 1) / SCAN_STAGES.length) * 100);
    if (progressBar) progressBar.style.width = `${progressPercent}%`;
    if (scanPercentEl) scanPercentEl.textContent = `${progressPercent}%`;

    // Wait for this stage's configured duration
    await delay(stage.duration);

    // Mark stage complete and remove active state
    if (stageEl) {
      stageEl.classList.remove('active');
      stageEl.classList.add('complete');
      // Update the icon to a checkmark
      const icon = stageEl.querySelector('.stage-icon');
      if (icon) icon.textContent = '✓';
    }
  }

  let report = null;
  try {
    report = await apiPromise;
  } catch (error) {
    console.warn('Backend scan failed. Using simulated scan fallback. Error:', error);
    
    // Generate simulated report as fallback
    report = generateReport(state.scanUrl);
    
    // Inject a warning notification finding in WebMCP category
    if (report.categories && report.categories[0]) {
      report.categories[0].findings.unshift({
        status: 'warn',
        text: 'Scanner running in demo mode (unreachable backend)',
        recommendation: `Note: The live scan failed (${error.message || error}). Showing estimated simulated results.`
      });
    }
  }

  state.scanResults = report;
  renderReport(report);
  switchView('report');
}

/**
 * Promise-based delay helper.
 * @param {number} ms - Milliseconds to wait.
 * @returns {Promise<void>}
 */
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// -----------------------------------------------------------------------------
// 6. Report Generation
// -----------------------------------------------------------------------------

/**
 * Generates a deterministic simulated report based on the URL hostname.
 * The same URL always yields the same scores so results feel consistent.
 * @param {string} url - The scanned URL.
 * @returns {object} The report object with overallScore, categories, and findings.
 */
function generateReport(url) {
  const hostname = new URL(url.startsWith('http') ? url : `https://${url}`).hostname;

  // Deterministic pseudo-random seeded by hostname character codes
  const seed = hostname.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0);
  const rand = (min, max) =>
    min + ((((seed * 9301 + 49297) % 233280) / 233280) * (max - min));

  const categories = [
    {
      name: 'WebMCP Tool Registration',
      icon: '🔧',
      weight: 30,
      score: Math.round(rand(0, 40)),
      findings: [
        {
          status: 'fail',
          text: 'No WebMCP tools registered via document.modelContext',
          recommendation:
            'Add document.modelContext.registerTool() calls for key actions',
        },
        {
          status: 'fail',
          text: 'No forms with toolname attributes detected',
          recommendation:
            'Add toolname and tooldescription attributes to your HTML forms',
        },
        {
          status: 'warn',
          text: `${Math.round(rand(2, 8))} forms detected that could be exposed as tools`,
          recommendation:
            'Convert existing forms to WebMCP tools for AI agent access',
        },
      ],
    },
    {
      name: 'Structured Data & Schema',
      icon: '📊',
      weight: 20,
      score: Math.round(rand(30, 75)),
      findings: [
        {
          status: rand(0, 1) > 0.5 ? 'pass' : 'warn',
          text:
            'JSON-LD structured data ' +
            (rand(0, 1) > 0.5 ? 'detected' : 'partially present'),
          recommendation:
            'Ensure complete JSON-LD coverage for all page types',
        },
        {
          status: rand(0, 1) > 0.4 ? 'pass' : 'fail',
          text:
            'Open Graph meta tags ' +
            (rand(0, 1) > 0.4 ? 'present' : 'missing'),
          recommendation: 'Add og:title, og:description, og:image meta tags',
        },
        {
          status: rand(0, 1) > 0.6 ? 'pass' : 'warn',
          text: 'Semantic HTML structure',
          recommendation:
            'Use semantic elements (nav, main, article, section) consistently',
        },
      ],
    },
    {
      name: 'Security & HTTPS',
      icon: '🔒',
      weight: 15,
      score: Math.round(rand(60, 95)),
      findings: [
        {
          status: 'pass',
          text: 'HTTPS enabled and properly configured',
          recommendation: '',
        },
        {
          status: rand(0, 1) > 0.5 ? 'pass' : 'warn',
          text:
            'Content Security Policy ' +
            (rand(0, 1) > 0.5 ? 'configured' : 'not configured'),
          recommendation:
            'Add Content-Security-Policy headers to prevent tool injection attacks',
        },
        {
          status: rand(0, 1) > 0.3 ? 'pass' : 'warn',
          text: 'CORS headers configuration',
          recommendation:
            'Ensure proper CORS setup for cross-origin agent interactions',
        },
      ],
    },
    {
      name: 'AI Discoverability',
      icon: '🤖',
      weight: 20,
      score: Math.round(rand(10, 50)),
      findings: [
        {
          status: 'fail',
          text: 'No AI-specific rules in robots.txt',
          recommendation: 'Add agent-specific rules and an /agents endpoint',
        },
        {
          status: 'fail',
          text: 'No /.well-known/ai-plugin.json found',
          recommendation: 'Create an AI plugin manifest for agent discovery',
        },
        {
          status: rand(0, 1) > 0.5 ? 'pass' : 'warn',
          text:
            'Sitemap.xml ' + (rand(0, 1) > 0.5 ? 'present' : 'not found'),
          recommendation: 'Ensure sitemap.xml is accessible and up-to-date',
        },
      ],
    },
    {
      name: 'Form & Input Accessibility',
      icon: '📝',
      weight: 15,
      score: Math.round(rand(40, 80)),
      findings: [
        {
          status: rand(0, 1) > 0.4 ? 'pass' : 'warn',
          text: 'Form labels and ARIA attributes',
          recommendation:
            'Ensure all form inputs have associated labels and ARIA descriptions',
        },
        {
          status: rand(0, 1) > 0.5 ? 'pass' : 'warn',
          text: 'Input type attributes properly set',
          recommendation:
            'Use correct input types (email, tel, date) for better agent understanding',
        },
        {
          status: 'warn',
          text: 'No toolparamdescription attributes on form fields',
          recommendation:
            'Add toolparamdescription to input elements for AI agent clarity',
        },
      ],
    },
  ];

  // Calculate weighted overall score
  const overallScore = Math.round(
    categories.reduce((sum, cat) => sum + (cat.score * cat.weight) / 100, 0)
  );

  return {
    url: hostname,
    overallScore,
    categories,
    scannedAt: new Date().toISOString(),
  };
}

// -----------------------------------------------------------------------------
// 7. Render Report
// -----------------------------------------------------------------------------

/**
 * Builds the report card HTML and injects it into the report container.
 * @param {object} report - The generated report object.
 */
function renderReport(report) {
  if (!reportContainer) return;

  // Determine the score tier for colouring
  const scoreClass = getScoreClass(report.overallScore);

  // Format scan timestamp
  const scannedDate = new Date(report.scannedAt).toLocaleString();

  reportContainer.innerHTML = `
    <!-- Report Header -->
    <div class="report-header">
      <div class="report-header-top">
        <h2 class="report-title">Agent Readiness Report</h2>
        <button class="btn btn-outline scan-another-btn" id="scan-another-btn">
          ← Scan Another URL
        </button>
      </div>
      <p class="report-url">Results for <strong>${report.url}</strong></p>
      <p class="report-date">Scanned on ${scannedDate}</p>
    </div>

    <!-- Overall Score Circle -->
    <div class="score-overview">
      <div class="score-circle ${scoreClass}" style="--score-percent: ${report.overallScore}">
        <span class="score-value">${report.overallScore}</span>
        <span class="score-label">/ 100</span>
      </div>
      <div class="score-summary">
        <h3 class="score-tier">${getScoreTierLabel(report.overallScore)}</h3>
        <p class="score-description">${getScoreDescription(report.overallScore)}</p>
      </div>
    </div>

    <!-- Category Cards -->
    <div class="category-cards">
      ${report.categories
        .map(
          (cat) => `
        <div class="category-card fade-in">
          <div class="category-header">
            <span class="category-icon">${cat.icon}</span>
            <h3 class="category-name">${cat.name}</h3>
            <span class="category-score ${getScoreClass(cat.score)}">${cat.score}%</span>
          </div>
          <div class="category-bar">
            <div class="category-bar-fill ${getScoreClass(cat.score)}" style="width: ${cat.score}%"></div>
          </div>
          <ul class="findings-list">
            ${cat.findings
              .map(
                (f) => `
              <li class="finding finding-${f.status}">
                <span class="finding-icon">${getStatusIcon(f.status)}</span>
                <div class="finding-content">
                  <span class="finding-text">${f.text}</span>
                  ${f.recommendation ? `<span class="finding-recommendation">${f.recommendation}</span>` : ''}
                </div>
              </li>`
              )
              .join('')}
          </ul>
        </div>`
        )
        .join('')}
    </div>

    <!-- Call-to-Action Section -->
    <div class="report-cta fade-in">
      <h3>Ready to fix these issues?</h3>
      <p>Implement WebMCP tool registration and structured data to make your site AI-agent ready.</p>
      <div class="cta-buttons">
        <a href="https://anthropic.com/research/model-context-protocol" target="_blank" rel="noopener noreferrer" class="btn btn-primary">
          Learn About WebMCP
        </a>
        <button class="btn btn-outline" id="scan-another-btn-bottom">
          Scan Another URL
        </button>
      </div>
    </div>
  `;

  // Attach event listeners for the newly-rendered buttons
  bindReportButtons();

  // Re-observe any new .fade-in elements inside the report
  observeFadeIns();
}

// -----------------------------------------------------------------------------
// Report Helper Utilities
// -----------------------------------------------------------------------------

/**
 * Returns the CSS class for a given score value.
 * @param {number} score
 * @returns {string}
 */
function getScoreClass(score) {
  if (score >= 80) return 'score-excellent';
  if (score >= 60) return 'score-good';
  if (score >= 40) return 'score-warning';
  return 'score-poor';
}

/**
 * Returns a human-readable tier label for the overall score.
 * @param {number} score
 * @returns {string}
 */
function getScoreTierLabel(score) {
  if (score >= 80) return 'Excellent';
  if (score >= 60) return 'Good';
  if (score >= 40) return 'Needs Improvement';
  return 'Not Agent-Ready';
}

/**
 * Returns a description paragraph for the overall score tier.
 * @param {number} score
 * @returns {string}
 */
function getScoreDescription(score) {
  if (score >= 80)
    return 'Your site is well-prepared for AI agent interactions. Keep up the great work!';
  if (score >= 60)
    return 'Good foundation, but there are key improvements that would significantly boost agent compatibility.';
  if (score >= 40)
    return 'Several areas need attention before AI agents can effectively interact with your site.';
  return 'Your site is not yet ready for AI agent interactions. Significant changes are recommended.';
}

/**
 * Maps a finding status to its display icon.
 * @param {string} status - 'pass' | 'warn' | 'fail'
 * @returns {string}
 */
function getStatusIcon(status) {
  const icons = { pass: '✅', warn: '⚠️', fail: '❌' };
  return icons[status] || '❔';
}

// -----------------------------------------------------------------------------
// 8. View Switching
// -----------------------------------------------------------------------------

/**
 * Transitions between the three application views with a fade animation.
 * @param {'landing' | 'scanning' | 'report'} view - The target view.
 */
function switchView(view) {
  state.currentView = view;

  // Map view names to their DOM containers
  const views = {
    landing: landingPage,
    scanning: scanningOverlay,
    report: reportContainer,
  };

  // Hide all views, then show the target
  Object.entries(views).forEach(([key, el]) => {
    if (!el) return;
    if (key === view) {
      el.classList.remove('hidden');
      el.classList.add('view-active');
      // Trigger reflow to restart fade-in animation
      void el.offsetWidth;
      el.classList.add('fade-in-active');
    } else {
      el.classList.add('hidden');
      el.classList.remove('view-active', 'fade-in-active');
    }
  });
}

// -----------------------------------------------------------------------------
// 9. Event Listeners
// -----------------------------------------------------------------------------

/**
 * Handles the scanner form submission.
 * @param {SubmitEvent} e
 */
function handleScanSubmit(e) {
  e.preventDefault();

  const url = urlInput?.value.trim();
  if (!url) {
    shakeInput();
    return;
  }

  if (!isValidUrl(url)) {
    shakeInput();
    showInputError('Please enter a valid URL');
    return;
  }

  clearInputError();
  runScan(url);
}

/**
 * Adds a brief shake animation to the URL input to signal invalid input.
 */
function shakeInput() {
  urlInput?.classList.add('shake');
  setTimeout(() => urlInput?.classList.remove('shake'), 500);
}

/**
 * Displays an inline error message beneath the URL input.
 * @param {string} message
 */
function showInputError(message) {
  let errorEl = document.getElementById('input-error');
  if (!errorEl) {
    errorEl = document.createElement('p');
    errorEl.id = 'input-error';
    errorEl.className = 'input-error';
    scannerForm?.appendChild(errorEl);
  }
  errorEl.textContent = message;
}

/** Clears any inline input error message. */
function clearInputError() {
  const errorEl = document.getElementById('input-error');
  if (errorEl) errorEl.remove();
}

/**
 * Binds click handlers for the "Scan Another URL" buttons inside the report.
 */
function bindReportButtons() {
  const scanAnotherBtn = document.getElementById('scan-another-btn');
  const scanAnotherBtnBottom = document.getElementById('scan-another-btn-bottom');

  const handleScanAnother = () => {
    switchView('landing');
    if (urlInput) urlInput.value = '';
    urlInput?.focus();
  };

  scanAnotherBtn?.addEventListener('click', handleScanAnother);
  scanAnotherBtnBottom?.addEventListener('click', handleScanAnother);
}

/**
 * Sets up smooth scrolling for all in-page anchor links.
 */
function setupSmoothScroll() {
  document.querySelectorAll('a[href^="#"]').forEach((anchor) => {
    anchor.addEventListener('click', (e) => {
      const targetId = anchor.getAttribute('href');
      if (!targetId || targetId === '#') return;

      const target = document.querySelector(targetId);
      if (target) {
        e.preventDefault();
        target.scrollIntoView({ behavior: 'smooth' });
      }
    });
  });
}

// -----------------------------------------------------------------------------
// 10. Intersection Observer for Fade-In Animations
// -----------------------------------------------------------------------------

/** @type {IntersectionObserver | null} */
let fadeObserver = null;

/**
 * Creates (once) and returns the IntersectionObserver that triggers
 * the `.visible` class on `.fade-in` elements when they scroll into view.
 * @returns {IntersectionObserver}
 */
function getFadeObserver() {
  if (!fadeObserver) {
    fadeObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('visible');
            fadeObserver.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.1 }
    );
  }
  return fadeObserver;
}

/**
 * Observes all current `.fade-in` elements that haven't been observed yet.
 */
function observeFadeIns() {
  const observer = getFadeObserver();
  document.querySelectorAll('.fade-in:not(.visible)').forEach((el) => {
    observer.observe(el);
  });
}

// -----------------------------------------------------------------------------
// 11. Scroll-Based Navbar Enhancement
// -----------------------------------------------------------------------------

/**
 * Adds/removes a `scrolled` class on the navbar when the page is scrolled
 * past a threshold, enabling a visual background change.
 */
function setupNavbarScroll() {
  const navbar = document.querySelector('.navbar');
  if (!navbar) return;

  const SCROLL_THRESHOLD = 50;

  const onScroll = () => {
    if (window.scrollY > SCROLL_THRESHOLD) {
      navbar.classList.add('scrolled');
    } else {
      navbar.classList.remove('scrolled');
    }
  };

  // Use passive listener for better scroll performance
  window.addEventListener('scroll', onScroll, { passive: true });

  // Run once on load in case the page is already scrolled
  onScroll();
}

// -----------------------------------------------------------------------------
// 12. Initialisation
// -----------------------------------------------------------------------------

/**
 * Bootstraps the application: wires up all event listeners,
 * initialises observers, and sets the default view.
 */
function init() {
  // Form submission
  scannerForm?.addEventListener('submit', handleScanSubmit);

  // Clear errors on input change
  urlInput?.addEventListener('input', clearInputError);

  // Smooth scrolling for anchor links
  setupSmoothScroll();

  // Navbar scroll effect
  setupNavbarScroll();

  // Observe any initial .fade-in elements
  observeFadeIns();

  // Email modal handlers
  modalCloseBtn?.addEventListener('click', () => {
    emailModal?.classList.add('hidden');
  });

  emailModal?.addEventListener('click', (e) => {
    if (e.target === emailModal) emailModal.classList.add('hidden');
  });

  emailForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const emailInput = document.getElementById('email-input');
    if (emailInput?.value) {
      emailModal?.classList.add('hidden');
      // Show a brief success message
      const btn = e.target.querySelector('.modal-btn');
      if (btn) {
        btn.textContent = '✓ Sent!';
        btn.disabled = true;
      }
    }
  });

  // Ensure landing is the default view
  switchView('landing');
}

// Kick everything off once the DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
