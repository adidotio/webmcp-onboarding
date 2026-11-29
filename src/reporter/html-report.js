import fs from 'fs';
import path from 'path';

/**
 * Generates an interactive visual HTML dashboard report for the scan.
 */
export function generateHtmlReport(metadata, toolsWithVerification, outputDir) {
  const verifiedCount = toolsWithVerification.filter((t) => t.verification?.status === 'VERIFIED').length;
  const totalCount = toolsWithVerification.length || 1;
  const readinessScore = Math.min(100, Math.round((verifiedCount / totalCount) * 80 + (totalCount > 2 ? 20 : 10)));

  const reportData = {
    metadata,
    scannedAt: new Date().toISOString(),
    readinessScore,
    tools: toolsWithVerification
  };

  const html = `<!DOCTYPE html>
<html lang="en" class="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>WebMCP Scan Report - ${escapeHtml(metadata.title || metadata.url)}</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <script>
    tailwind.config = {
      darkMode: 'class',
      theme: {
        extend: {
          colors: {
            brand: { 50: '#eef2ff', 500: '#6366f1', 600: '#4f46e5', 700: '#4338ca', 900: '#1e1b4b' }
          }
        }
      }
    }
  </script>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/atom-one-dark.min.css">
  <script src="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/highlight.min.js"></script>
  <script>hljs.highlightAll();</script>
</head>
<body class="bg-slate-950 text-slate-100 min-h-screen font-sans antialiased">
  <!-- Header -->
  <header class="border-b border-slate-800 bg-slate-900/60 backdrop-blur sticky top-0 z-50">
    <div class="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between">
      <div class="flex items-center space-x-3">
        <div class="h-9 w-9 rounded-lg bg-indigo-600 flex items-center justify-center font-bold text-lg shadow-lg shadow-indigo-500/20">
          ⚡
        </div>
        <div>
          <h1 class="text-lg font-bold tracking-tight">WebMCP Scanner</h1>
          <p class="text-xs text-slate-400">Agentic Web Platform</p>
        </div>
      </div>
      <div class="flex items-center space-x-4">
        <span class="text-xs bg-slate-800 text-slate-300 px-3 py-1.5 rounded-full border border-slate-700">
          Target: <strong class="text-indigo-400">${escapeHtml(metadata.url)}</strong>
        </span>
      </div>
    </div>
  </header>

  <main class="max-w-7xl mx-auto px-6 py-8 space-y-8">
    <!-- Hero / Summary Stats -->
    <div class="grid grid-cols-1 lg:grid-cols-4 gap-6">
      <!-- Readiness Score -->
      <div class="bg-gradient-to-br from-indigo-950/60 to-slate-900 border border-indigo-500/30 rounded-2xl p-6 flex flex-col justify-between shadow-xl">
        <div class="flex justify-between items-start">
          <span class="text-xs font-semibold uppercase tracking-wider text-indigo-300">Agent Readiness</span>
          <span class="text-2xl">🤖</span>
        </div>
        <div class="my-4">
          <div class="text-5xl font-extrabold text-white tracking-tight">${readinessScore}<span class="text-2xl text-indigo-400">/100</span></div>
          <p class="text-xs text-slate-400 mt-1">Based on tool availability & verification</p>
        </div>
        <div class="w-full bg-slate-800 rounded-full h-2 overflow-hidden">
          <div class="bg-indigo-500 h-2 rounded-full" style="width: ${readinessScore}%"></div>
        </div>
      </div>

      <!-- Total Tools -->
      <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-6 flex flex-col justify-between">
        <div class="text-xs font-semibold uppercase tracking-wider text-slate-400">Total Tools Found</div>
        <div class="text-4xl font-extrabold text-white my-3">${toolsWithVerification.length}</div>
        <div class="text-xs text-emerald-400">Exposable to AI browser agents</div>
      </div>

      <!-- Declarative Tools -->
      <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-6 flex flex-col justify-between">
        <div class="text-xs font-semibold uppercase tracking-wider text-slate-400">Declarative Forms</div>
        <div class="text-4xl font-extrabold text-indigo-400 my-3">
          ${toolsWithVerification.filter((t) => t.tool.category === 'declarative').length}
        </div>
        <div class="text-xs text-slate-400">Standard HTML markup tools</div>
      </div>

      <!-- Imperative Actions -->
      <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-6 flex flex-col justify-between">
        <div class="text-xs font-semibold uppercase tracking-wider text-slate-400">Imperative Actions</div>
        <div class="text-4xl font-extrabold text-purple-400 my-3">
          ${toolsWithVerification.filter((t) => t.tool.category === 'imperative').length}
        </div>
        <div class="text-xs text-slate-400">JavaScript / API workflows</div>
      </div>
    </div>

    <!-- Quick Embed Script Section -->
    <div class="bg-slate-900 border border-slate-800 rounded-2xl p-6">
      <div class="flex items-center justify-between mb-3">
        <div>
          <h2 class="text-base font-bold text-white">🚀 1-Line WebMCP Embed Script (Tag Manager Mode)</h2>
          <p class="text-xs text-slate-400">Add this script to your site's <code class="text-indigo-300">&lt;head&gt;</code> to auto-register all discovered tools in browser WebMCP.</p>
        </div>
        <button onclick="navigator.clipboard.writeText(document.getElementById('embed-snippet').innerText); alert('Copied to clipboard!')" class="px-3 py-1.5 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 rounded-lg text-white transition">
          Copy Tag
        </button>
      </div>
      <pre class="bg-slate-950 p-4 rounded-xl border border-slate-800 text-xs overflow-x-auto"><code id="embed-snippet" class="language-html">&lt;!-- WebMCP Agent Runtime --&gt;
&lt;script src="https://cdn.webmcp.io/v1/runtime.js" data-site-url="${metadata.url}" async&gt;&lt;/script&gt;</code></pre>
    </div>

    <!-- Discovered Tools List -->
    <div class="space-y-6">
      <div class="flex items-center justify-between">
        <h2 class="text-xl font-bold tracking-tight text-white">Discovered WebMCP Tools (${toolsWithVerification.length})</h2>
      </div>

      <div class="space-y-4">
        ${toolsWithVerification
          .map((item, index) => {
            const { tool, verification } = item;
            const isVerified = verification?.status === 'VERIFIED';
            const badgeClass = isVerified
              ? 'bg-emerald-950/60 text-emerald-400 border-emerald-800'
              : verification?.status === 'PARTIAL'
              ? 'bg-amber-950/60 text-amber-400 border-amber-800'
              : 'bg-rose-950/60 text-rose-400 border-rose-800';

            const catClass = tool.category === 'declarative'
              ? 'bg-indigo-950/60 text-indigo-400 border-indigo-800'
              : 'bg-purple-950/60 text-purple-400 border-purple-800';

            return `
            <div class="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4 hover:border-slate-700 transition">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="flex items-center space-x-3">
                  <span class="text-sm font-mono text-slate-500">#${index + 1}</span>
                  <h3 class="text-lg font-bold text-white font-mono">${escapeHtml(tool.toolName)}</h3>
                  <span class="text-xs px-2.5 py-0.5 rounded-full border ${catClass} uppercase tracking-wider font-semibold">
                    ${tool.category}
                  </span>
                  <span class="text-xs px-2.5 py-0.5 rounded-full border ${badgeClass} font-semibold">
                    ${verification?.status || 'UNVERIFIED'}
                  </span>
                </div>
                <div class="text-xs text-slate-400">
                  Execution Test: <span class="text-slate-200">${verification?.executionTimeMs || 0}ms</span>
                </div>
              </div>

              <p class="text-sm text-slate-300 leading-relaxed">${escapeHtml(tool.description)}</p>

              <!-- Parameters Table -->
              <div class="border border-slate-800 rounded-xl overflow-hidden">
                <div class="bg-slate-950 px-4 py-2 border-b border-slate-800 text-xs font-semibold uppercase text-slate-400">
                  Tool Parameters (Input Schema)
                </div>
                <div class="divide-y divide-slate-800/60 text-xs font-mono">
                  ${Object.entries(tool.inputSchema?.properties || {})
                    .map(([propName, propDef]) => `
                    <div class="px-4 py-2 flex items-center justify-between bg-slate-900/40">
                      <div>
                        <span class="text-indigo-400 font-bold">${escapeHtml(propName)}</span>
                        <span class="text-slate-500 ml-2">(${escapeHtml(propDef.type || 'string')})</span>
                        ${tool.inputSchema?.required?.includes(propName) ? '<span class="text-rose-400 text-[10px] ml-1 uppercase">Required</span>' : ''}
                      </div>
                      <div class="text-slate-400 font-sans text-xs">${escapeHtml(propDef.description || '')}</div>
                    </div>
                  `).join('') || '<div class="p-3 text-slate-500">No input parameters required</div>'}
                </div>
              </div>

              <!-- Implementation Code Tabs -->
              <div>
                <div class="text-xs font-semibold text-slate-400 mb-2">WebMCP Implementation Code</div>
                <pre class="bg-slate-950 p-4 rounded-xl border border-slate-800 text-xs overflow-x-auto"><code class="${tool.category === 'declarative' ? 'language-html' : 'language-javascript'}">${escapeHtml(tool.implementation)}</code></pre>
              </div>

              ${verification?.logs?.length ? `
              <div class="text-xs text-slate-400 bg-slate-950/60 border border-slate-800/80 rounded-xl p-3">
                <strong>Verification Log:</strong> ${escapeHtml(verification.logs[0])}
              </div>` : ''}
            </div>
            `;
          }).join('')}
      </div>
    </div>
  </main>
</body>
</html>`;

  const reportPath = path.join(outputDir, 'latest-report.html');
  const timestampPath = path.join(outputDir, `scan-report-${Date.now()}.html`);
  const jsonPath = path.join(outputDir, 'scan-report.json');

  try {
    fs.mkdirSync(outputDir, { recursive: true });
    fs.writeFileSync(reportPath, html, 'utf-8');
    fs.writeFileSync(timestampPath, html, 'utf-8');
    fs.writeFileSync(jsonPath, JSON.stringify(reportData, null, 2), 'utf-8');
  } catch (err) {
    console.warn(`[Reporter] Warning: Could not write disk report files (${err.message})`);
  }

  return { reportPath, jsonPath };
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
