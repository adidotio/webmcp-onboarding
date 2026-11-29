let currentScanResult = null;
let currentStep = 1;

function goToStep(step) {
  currentStep = step;
  document.querySelectorAll('.step-view').forEach(el => el.classList.add('hidden'));
  const target = document.getElementById(`step-${step}`);
  if (target) target.classList.remove('hidden');

  // Update tabs
  for (let i = 1; i <= 4; i++) {
    const tab = document.getElementById(`step-tab-${i}`);
    if (!tab) continue;
    if (i === step) {
      tab.className = 'step-tab py-2 px-3 rounded-lg bg-indigo-600/20 border border-indigo-500/40 text-indigo-300 font-semibold transition-all';
    } else if (i < step) {
      tab.className = 'step-tab py-2 px-3 rounded-lg bg-slate-900 border border-emerald-500/30 text-emerald-400 font-medium transition-all';
    } else {
      tab.className = 'step-tab py-2 px-3 rounded-lg bg-slate-900 border border-slate-800 text-slate-500 font-medium transition-all';
    }
  }
}

function fillUrl(url, tech = 'auto') {
  document.getElementById('target-url').value = url;
  document.getElementById('tech-select').value = tech;
}

async function startScan() {
  const urlInput = document.getElementById('target-url');
  const techSelect = document.getElementById('tech-select');
  const maxPagesSelect = document.getElementById('max-pages-select');
  const errBox = document.getElementById('step1-error');
  const errMsg = document.getElementById('step1-error-msg');

  const rawUrl = urlInput.value.trim();
  if (!rawUrl) {
    errBox.classList.remove('hidden');
    errMsg.innerText = 'Please enter a website URL or domain.';
    return;
  }
  errBox.classList.add('hidden');

  // Switch to Step 2
  goToStep(2);
  const statusSubtitle = document.getElementById('scan-status-subtitle');
  const currentAction = document.getElementById('current-scan-action');
  const currentTarget = document.getElementById('current-scan-target');
  const techBadge = document.getElementById('tech-badge');
  const routesLog = document.getElementById('routes-log');

  currentTarget.innerText = rawUrl;
  currentAction.innerText = 'Analyzing headers, DNS & framework...';
  routesLog.innerHTML = `<div class="text-indigo-400">⚡ Launching preflight reachability check...</div>`;

  try {
    const res = await fetch('/api/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: rawUrl,
        technology: techSelect.value,
        maxPages: parseInt(maxPagesSelect.value, 10),
        skipVerify: true
      })
    });

    const data = await res.json();
    if (!res.ok || data.error) {
      throw new Error(data.error || 'Failed to complete scan.');
    }

    currentScanResult = data;
    renderScanSuccess(data);
  } catch (err) {
    console.error('Scan error:', err);
    routesLog.innerHTML += `<div class="text-rose-400 mt-2 font-bold">❌ Error: ${err.message}</div>`;
    currentAction.innerText = 'Scan failed.';
    statusSubtitle.innerHTML = `<span class="text-rose-400">${err.message}</span>`;
  }
}

function renderScanSuccess(data) {
  const meta = data.metadata || {};
  const tools = data.tools || [];
  const scannedPages = data.scannedPages || [];

  document.getElementById('tech-badge').innerText = meta.detectedTech?.name || 'Standard Web';

  const routesLog = document.getElementById('routes-log');
  routesLog.innerHTML = '';
  scannedPages.forEach((p, idx) => {
    routesLog.innerHTML += `
      <div class="flex items-center justify-between py-1 border-b border-slate-900 last:border-0">
        <span class="text-slate-300">Route [${idx + 1}]: <strong>${p.pathname}</strong> <span class="text-slate-500 text-[10px]">(${p.title || 'Page'})</span></span>
        <span class="text-emerald-400 font-semibold">${p.toolsDiscovered} candidate(s)</span>
      </div>
    `;
  });

  routesLog.innerHTML += `
    <div class="pt-2 text-indigo-400 font-bold">
      ✓ Crawl complete! Deduplicated to ${data.totalTools} unique WebMCP tools. Ready for approval.
    </div>
  `;

  // Update Step 3 Tools
  renderToolsReview(data);

  // Update Step 4 Snippet
  let safeHost = '';
  try {
    const rawTarget = meta.url || document.getElementById('target-url')?.value || 'site';
    safeHost = new URL(rawTarget).hostname.replace(/^www\./, '');
  } catch (e) {
    safeHost = meta.url || 'site';
  }
  const cdnWorkerUrl = 'https://webmcp-scanner.kss100105.workers.dev';
  const snippetTag = `<script src="${cdnWorkerUrl}/webmcp.js?site=${safeHost}&webmcp_debug=true" async></script>`;
  document.getElementById('snippet-code').innerText = snippetTag;

  // Auto transition to Step 3 after 1 second
  setTimeout(() => {
    goToStep(3);
  }, 1200);
}

function renderToolsReview(data) {
  const container = document.getElementById('tools-container');
  const summaryText = document.getElementById('tools-summary-text');
  const tools = data.tools || [];

  summaryText.innerText = `Discovered ${tools.length} standardized tools across ${(data.scannedPages || []).length} routes for "${data.metadata?.url}".`;
  container.innerHTML = '';

  if (tools.length === 0) {
    container.innerHTML = `
      <div class="p-8 text-center bg-slate-900 border border-slate-800 rounded-2xl text-slate-400">
        No active forms or buttons were detected on this site.
      </div>
    `;
    return;
  }

  tools.forEach((item, index) => {
    const t = item.tool || item;
    const v = item.verification || {};
    const schema = t.inputSchema || { properties: {} };
    const props = Object.entries(schema.properties || {});

    const isDeclarative = t.category === 'declarative';
    const isAnswer = t.kind === 'answer';
    const categoryBadge = isDeclarative
      ? '<span class="px-2 py-0.5 rounded bg-sky-500/10 text-sky-400 border border-sky-500/20 text-[10px] font-semibold">Declarative Form</span>'
      : isAnswer
      ? '<span class="px-2 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20 text-[10px] font-semibold">Answer / Content</span>'
      : '<span class="px-2 py-0.5 rounded bg-purple-500/10 text-purple-400 border border-purple-500/20 text-[10px] font-semibold">Imperative Action</span>';

    const routeBadge = t.isSiteWide
      ? '<span class="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[10px] font-mono">Site-Wide (/*)</span>'
      : `<span class="px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 text-[10px] font-mono">Route: ${t.foundOnPage || '/'}</span>`;

    const safetyBadge = isAnswer || t.readOnlyHint
      ? '<span class="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[10px]">Autonomous (Safe)</span>'
      : '<span class="px-2 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20 text-[10px]">Guarded (Action)</span>';

    const verifiedBadge = v.status === 'VERIFIED'
      ? `<span class="text-emerald-400 text-xs font-semibold flex items-center space-x-1"><span>✓</span><span>Verified (${v.executionTimeMs}ms)</span></span>`
      : `<span class="text-slate-400 text-xs">Ready for test</span>`;

    container.innerHTML += `
      <div class="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 hover:border-slate-700 transition-all space-y-3" id="tool-card-${index}">
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div class="flex items-center space-x-2">
            <span class="font-mono text-sm font-bold text-white">${t.toolName}</span>
            ${categoryBadge}
            ${routeBadge}
            ${safetyBadge}
          </div>
          <div id="verify-badge-${index}">
            ${verifiedBadge}
          </div>
        </div>

        <p class="text-xs text-slate-400">${t.description}</p>

        <!-- Parameters Pill List -->
        <div class="bg-slate-950 p-3 rounded-xl border border-slate-800/80 text-xs space-y-2">
          <div class="text-[11px] font-semibold text-slate-400 uppercase tracking-wider flex items-center justify-between">
            <span>Input Schema Parameters (${props.length})</span>
            ${t.selector ? `<span class="text-slate-500 font-mono text-[10px]">DOM Target: ${t.selector}</span>` : ''}
          </div>
          <div class="flex flex-wrap gap-1.5">
            ${
              props.length > 0
                ? props.map(([pName, pDef]) => `
                    <span class="px-2 py-1 rounded-md bg-slate-900 border border-slate-800 text-slate-300 font-mono text-[11px]">
                      <strong class="text-indigo-300">${pName}</strong>: <span class="text-slate-400">${pDef.type || 'string'}</span>
                    </span>
                  `).join('')
                : '<span class="text-slate-500 italic text-[11px]">No input arguments required (zero-argument trigger)</span>'
            }
          </div>
        </div>

        <!-- Tool Action Buttons -->
        <div class="flex items-center justify-between pt-1 text-xs">
          <button onclick="toggleSchema(${index})" class="text-indigo-400 hover:text-indigo-300 font-medium">
            Toggle JSON Schema View
          </button>
          <button onclick="testToolExecution(${index})" id="test-btn-${index}" class="px-3 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/40 border border-indigo-500/30 text-indigo-300 font-semibold flex items-center space-x-1.5">
            <span>⚡ Test in Sandbox</span>
          </button>
        </div>

        <!-- Collapsible Schema Block -->
        <pre id="schema-block-${index}" class="hidden p-3 rounded-xl bg-slate-950 border border-slate-800 font-mono text-[11px] text-slate-300 overflow-x-auto custom-scroll">${JSON.stringify(t.inputSchema, null, 2)}</pre>
      </div>
    `;
  });
}

function toggleSchema(index) {
  const el = document.getElementById(`schema-block-${index}`);
  if (el) el.classList.toggle('hidden');
}

async function testToolExecution(index) {
  if (!currentScanResult || !currentScanResult.tools[index]) return;
  const item = currentScanResult.tools[index];
  const t = item.tool || item;
  const btn = document.getElementById(`test-btn-${index}`);
  const badge = document.getElementById(`verify-badge-${index}`);

  btn.innerText = 'Testing...';
  btn.disabled = true;

  try {
    const res = await fetch('/api/verify-tool', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: currentScanResult.metadata?.url || 'https://example.com',
        tool: t
      })
    });
    const result = await res.json();
    if (result.status === 'VERIFIED') {
      badge.innerHTML = `<span class="text-emerald-400 text-xs font-semibold flex items-center space-x-1"><span>✓</span><span>Verified (${result.executionTimeMs}ms)</span></span>`;
    } else {
      badge.innerHTML = `<span class="text-amber-400 text-xs font-semibold">⚠️ ${result.status}</span>`;
    }
  } catch (e) {
    badge.innerHTML = `<span class="text-rose-400 text-xs">Test error</span>`;
  } finally {
    btn.innerText = '⚡ Test in Sandbox';
    btn.disabled = false;
  }
}

function copySnippet() {
  const code = document.getElementById('snippet-code').innerText;
  navigator.clipboard.writeText(code).then(() => {
    const btn = document.getElementById('copy-btn');
    btn.innerHTML = `<span class="text-emerald-400">✓ Copied!</span>`;
    setTimeout(() => {
      btn.innerHTML = `<span>📋 Copy Snippet</span>`;
    }, 2000);
  });
}

async function runLiveVerification() {
  const resultBox = document.getElementById('verify-result-box');
  const title = document.getElementById('verify-status-title');
  const details = document.getElementById('verify-status-details');
  const btn = document.getElementById('verify-site-btn');

  const targetUrl = currentScanResult?.metadata?.url || document.getElementById('target-url')?.value?.trim();
  if (!targetUrl) {
    alert('Please enter a website URL or complete a scan first.');
    return;
  }

  resultBox.classList.remove('hidden');
  btn.disabled = true;
  title.innerHTML = `<span class="animate-pulse flex items-center space-x-2"><span>🔄</span><span>Scanning live site for WebMCP script tag...</span></span>`;
  details.innerHTML = `<span class="text-slate-400">Inspecting DOM on <strong>${targetUrl}</strong> for Cloudflare Worker script tag...</span>`;

  try {
    const res = await fetch('/api/verify-install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: targetUrl })
    });
    const data = await res.json();

    if (data.verified) {
      title.innerHTML = `<span class="text-emerald-400 font-bold flex items-center space-x-2"><span>✓</span><span>Script Successfully Detected & Active!</span></span>`;
      details.innerHTML = `
        <div class="space-y-1.5 pt-1">
          <div class="text-slate-200"><strong>Script Found:</strong> <code class="text-emerald-300 font-mono text-[11px]">${data.detectedScript}</code></div>
          <div class="text-slate-300"><strong>Detection Method:</strong> ${data.method === 'html_static_probe' ? 'Live HTML Static Probe' : 'Browser DOM Probe'}</div>
          <div class="text-emerald-400 font-medium">✨ The floating <strong>⚡ WebMCP: Tools Active</strong> pill and developer drawer is now active on your website.</div>
        </div>
      `;
    } else {
      title.innerHTML = `<span class="text-amber-400 font-bold flex items-center space-x-2"><span>⚠️</span><span>Script Tag Not Detected Yet</span></span>`;
      details.innerHTML = `
        <div class="space-y-1.5 pt-1">
          <div class="text-slate-300">${data.message || 'Could not find the script tag on the live page.'}</div>
          <div class="text-slate-400 text-[11px]">Tip: Make sure you added the snippet to your <code>&lt;head&gt;</code> or footer, published your changes, and cleared any CDN cache.</div>
        </div>
      `;
    }
  } catch (err) {
    title.innerHTML = `<span class="text-rose-400 font-bold">Verification Error</span>`;
    details.innerText = `Could not reach target site: ${err.message}`;
  } finally {
    btn.disabled = false;
    btn.innerText = 'Re-check Verification';
  }
}

// Fetch health on load
window.addEventListener('DOMContentLoaded', async () => {
  try {
    const res = await fetch('/api/health');
    const health = await res.json();
    const badge = document.getElementById('ai-engine-badge');
    if (health.geminiConnected) {
      badge.innerText = `Gemini (${health.geminiModel})`;
      badge.className = 'text-emerald-300';
    } else {
      badge.innerText = `Heuristic Compiler (Local)`;
      badge.className = 'text-sky-300';
    }
  } catch (e) {}
});
