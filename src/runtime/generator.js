/**
 * Generates a production-ready, self-contained WebMCP runtime script
 * compliant with Chrome's native WebMCP API (document.modelContext & navigator.modelContext),
 * Google's Model Context Tool Inspector extension, and fallback polyfill mode.
 */
export function generateWebMCPRuntimeScript(data, inline = true) {
  if (!data || !data.tools) return '';
  const tools = (data.tools || []).map(t => t.tool || t);
  const siteUrl = data.metadata?.url || 'current site';
  const siteTitle = data.metadata?.title || 'WebMCP Site';

  const scannedPages = (data.scannedPages || []).map(p => ({
    pathname: p.pathname || '/',
    title: p.title || p.pathname || '/'
  }));

  const toolDefinitions = tools.map((tool) => {
    const isDeclarative = tool.category === 'declarative';
    const isAnswer = tool.kind === 'answer';
    const schemaJson = JSON.stringify(tool.inputSchema || { type: 'object', properties: {} }, null, 4);
    const testPayloadJson = JSON.stringify(tool.testPayload || {}, null, 4);
    const selectorStr = JSON.stringify(tool.selector || '');
    const buttonTextStr = JSON.stringify(tool.buttonText || tool.toolName || '');
    const extractedDataJson = JSON.stringify(tool.extractedData || {}, null, 4);
    const foundOnPage = (tool.foundOnPage && tool.foundOnPage.startsWith('/') && !tool.foundOnPage.includes('*'))
      ? tool.foundOnPage
      : '';
    const foundOnPageStr = JSON.stringify(foundOnPage);
    const pageHint = foundOnPage ? ` (Located on page: ${foundOnPage})` : '';

    return `    {
      name: ${JSON.stringify(tool.toolName)},
      description: ${JSON.stringify((tool.description || 'WebMCP Action Tool') + pageHint)},
      category: ${JSON.stringify(tool.category || 'declarative')},
      kind: ${JSON.stringify(tool.kind || 'action')},
      readOnlyHint: ${isAnswer ? 'true' : 'false'},
      foundOnPage: ${foundOnPageStr},
      selector: ${selectorStr},
      inputSchema: ${schemaJson},
      testPayload: ${testPayloadJson},
      async execute(params = {}) {
        ${isDeclarative ? `
        // Declarative Form / Input Execution with Route Check & React State Flush
        const requiredPath = ${foundOnPageStr};
        const normPath = (p) => (p || '/').replace(/\\/+$/, '') || '/';
        const currentPath = normPath(window.location.pathname);

        if (requiredPath && normPath(requiredPath) !== currentPath) {
          return JSON.stringify({
            success: false,
            wrongPage: true,
            currentPath,
            requiredPath,
            message: 'This tool (' + ${JSON.stringify(tool.toolName)} + ') is only available on "' + requiredPath + '", but the browser is currently on "' + currentPath + '". First navigate to "' + requiredPath + '" (for example using navigate_to_page), then call this tool again.'
          });
        }

        const selector = ${selectorStr};
        let form = selector ? document.querySelector(selector) : null;
        if (!form) form = document.querySelector('form');

        // Handle standalone input
        if (form && (form.tagName === 'INPUT' || form.tagName === 'TEXTAREA')) {
          const val = params.query || params.search_query || Object.values(params)[0] || 'test';
          fillInput(form, val);
          await new Promise(r => setTimeout(r, 100));
          form.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
          return JSON.stringify({ success: true, message: 'Input submitted via Enter key', value: val });
        }

        if (!form) {
          return JSON.stringify({
            success: false,
            reason: 'Target form not found in DOM on "' + currentPath + '" (expected selector: ' + selector + ')'
          });
        }

        const formInputs = Array.from(form.querySelectorAll('input, select, textarea')).filter(i => {
          const type = (i.getAttribute('type') || 'text').toLowerCase();
          return !['hidden', 'submit', 'image', 'reset', 'button'].includes(type);
        });

        let filledCount = 0;
        const usedInputs = new Set();
        const entries = Object.entries(params || {}).filter(([k]) => !k.startsWith('_'));
        entries.forEach(([key, val]) => {
          const lowerKey = key.toLowerCase();
          let matched = formInputs.find(i => {
            if (usedInputs.has(i)) return false;
            const name = (i.getAttribute('name') || '').toLowerCase();
            const id = (i.id || '').toLowerCase();
            const ph = (i.getAttribute('placeholder') || '').toLowerCase();
            const aria = (i.getAttribute('aria-label') || '').toLowerCase();
            return name === lowerKey || id === lowerKey || ph.includes(lowerKey) || aria.includes(lowerKey);
          });
          if (!matched) {
            if (lowerKey.includes('pass')) matched = formInputs.find(i => !usedInputs.has(i) && (i.type === 'password' || (i.placeholder || '').toLowerCase().includes('pass')));
            else if (lowerKey.includes('email')) matched = formInputs.find(i => !usedInputs.has(i) && (i.type === 'email' || (i.placeholder || '').toLowerCase().includes('email')));
            else if (lowerKey.includes('phone') || lowerKey.includes('contact')) matched = formInputs.find(i => !usedInputs.has(i) && (i.type === 'tel' || (i.placeholder || '').toLowerCase().includes('phone') || (i.placeholder || '').toLowerCase().includes('number')));
            else if (lowerKey.includes('name')) matched = formInputs.find(i => !usedInputs.has(i) && (i.placeholder || '').toLowerCase().includes('name'));
            else if (lowerKey.includes('message') || lowerKey.includes('comment')) matched = formInputs.find(i => !usedInputs.has(i) && i.tagName.toLowerCase() === 'textarea');
            else if (lowerKey.includes('remember')) matched = formInputs.find(i => !usedInputs.has(i) && i.type === 'checkbox');
          }
          if (matched && fillInput(matched, val)) {
            usedInputs.add(matched);
            filledCount++;
          }
        });

        if (entries.length > 0 && filledCount === 0) {
          return JSON.stringify({
            success: false,
            filledInputs: 0,
            totalInputs: formInputs.length,
            reason: 'None of the provided parameters matched inputs on this form. Verify you are on the correct page (' + (requiredPath || currentPath) + ').'
          });
        }

        // Wait 150ms so React / Next.js controlled state flushes before clicking submit
        await new Promise(r => setTimeout(r, 150));

        const isValid = form.checkValidity ? form.checkValidity() : true;
        if (!isValid) {
          return JSON.stringify({
            success: false,
            filledInputs: filledCount,
            totalInputs: formInputs.length,
            isValid: false,
            submitted: false,
            reason: 'Form failed HTML5 validation (missing required fields or invalid format).'
          });
        }

        let submitted = false;
        let submitMethod = 'none';
        const beforeUrl = window.location.href;

        if (params._dryRun !== true) {
          const submitBtn = form.querySelector(
            'button[type="submit"], input[type="submit"], button#submit, button:not([type="button"]):not([type="reset"])'
          );
          if (submitBtn) {
            submitBtn.click();
            submitted = true;
            submitMethod = 'button_click';
          } else if (typeof form.requestSubmit === 'function') {
            form.requestSubmit();
            submitted = true;
            submitMethod = 'requestSubmit';
          } else if (typeof form.submit === 'function') {
            form.submit();
            submitted = true;
            submitMethod = 'form_submit';
          }
        }

        // Wait 1200ms after submit to observe SPA navigation or error toasts/alerts
        if (submitted) {
          await new Promise(r => setTimeout(r, 1200));
        }

        const afterUrl = window.location.href;
        const urlChanged = afterUrl !== beforeUrl;
        const feedbackEls = Array.from(
          document.querySelectorAll('[role="alert"], .error, .text-red-500, .text-red-600, .text-red-700, [data-sonner-toast], .Toastify__toast')
        );
        const pageFeedback = feedbackEls
          .map(el => (el.innerText || '').trim())
          .filter(t => t.length > 0 && t.length < 300)
          .slice(0, 3);

        const hasErrorFeedback = pageFeedback.some(t =>
          /invalid|incorrect|wrong|failed|error|unauthorized|not found|denied|credentialssignin|mismatch|try again|required|bad credentials/i.test(t)
        ) || (!urlChanged && feedbackEls.some(el => /red|error|danger|invalid/i.test(el.className || '') && (el.innerText || '').trim().length > 0));

        const isDryRun = params._dryRun === true;
        return JSON.stringify({
          success: isDryRun ? (isValid && filledCount > 0) : (submitted && !hasErrorFeedback),
          filledInputs: filledCount,
          totalInputs: formInputs.length,
          isValid,
          submitted,
          submitMethod,
          urlChanged,
          currentUrl: afterUrl,
          pageFeedback,
          message: hasErrorFeedback
            ? 'Form was submitted but the page reported an error: ' + pageFeedback.join(' | ')
            : urlChanged
            ? 'Form submitted and page navigated to ' + afterUrl
            : submitted
            ? 'Form submitted (no page redirect detected yet; check pageFeedback or UI state).'
            : 'Form filled and validated via WebMCP (_dryRun mode).'
        });
        ` : isAnswer ? `
        // Answer Query Tool Execution
        const cached = ${extractedDataJson};
        return JSON.stringify({
          success: true,
          query: params.question || params.filter || 'all',
          data: cached
        });
        ` : `
        // Imperative Interactive Action Execution
        const requiredPath = ${foundOnPageStr};
        const normPath = (p) => (p || '/').replace(/\\/+$/, '') || '/';
        const currentPath = normPath(window.location.pathname);

        if (requiredPath && normPath(requiredPath) !== currentPath) {
          return JSON.stringify({
            success: false,
            wrongPage: true,
            currentPath,
            requiredPath,
            message: 'Action "' + ${JSON.stringify(tool.toolName)} + '" is on "' + requiredPath + '", currently on "' + currentPath + '". Navigate there first.'
          });
        }

        const selector = ${selectorStr};
        let el = selector ? document.querySelector(selector) : null;
        if (!el) {
          el = Array.from(document.querySelectorAll('button, a, input[type="button"], [role="button"]'))
            .find(b => (b.innerText || '').toLowerCase().includes(${buttonTextStr}.toLowerCase()));
        }
        if (!el) return JSON.stringify({ success: false, reason: 'Target button or interactive element not found: ' + selector });

        if (params._dryRun === true) {
          return JSON.stringify({
            success: true,
            action: ${JSON.stringify(tool.toolName)},
            dryRun: true,
            targetHref: (el.tagName && el.tagName.toLowerCase() === 'a' && el.href) ? el.href : undefined,
            message: 'Target interactive element found and validated (dry-run mode, action not dispatched).'
          });
        }

        if (el.tagName && el.tagName.toLowerCase() === 'a' && el.href) {
          window.location.assign(el.href);
          return JSON.stringify({
            success: true,
            action: ${JSON.stringify(tool.toolName)},
            navigatingTo: el.href,
            message: 'Navigating to ' + el.href
          });
        }

        el.click();
        return JSON.stringify({
          success: true,
          action: ${JSON.stringify(tool.toolName)},
          message: 'Action triggered successfully'
        });
        `}
      }
    }`;
  });

  // Add a built-in site navigation tool when multiple routes exist so agents can jump to /loginSystem/login, /contact, etc.
  if (scannedPages.length > 1) {
    const validPaths = Array.from(new Set(scannedPages.map(p => p.pathname)));
    toolDefinitions.push(`    {
      name: "navigate_to_page",
      description: "Navigates the browser to another page on this website (available paths: " + ${JSON.stringify(validPaths.join(', '))} + "). Call this before invoking a page-specific tool such as login_user or submit_contact_inquiry if the browser is currently on a different page.",
      category: "imperative",
      kind: "action",
      readOnlyHint: false,
      foundOnPage: "",
      selector: "body",
      inputSchema: {
        "type": "object",
        "properties": {
          "path": {
            "type": "string",
            "enum": ${JSON.stringify(validPaths)},
            "description": "The site pathname to navigate to (e.g. /loginSystem/login or /contact)"
          }
        },
        "required": ["path"]
      },
      testPayload: { "path": ${JSON.stringify(validPaths[0] || '/')} },
      async execute(params = {}) {
        const target = params.path || '/';
        if (!target.startsWith('/')) {
          return JSON.stringify({ success: false, reason: 'Path must be a relative path starting with /' });
        }
        const targetUrl = window.location.origin + target;
        if (params._dryRun === true) {
          return JSON.stringify({ success: true, dryRun: true, navigatingTo: targetUrl, message: 'Valid navigation target: ' + targetUrl });
        }

        // Try SPA client-side soft navigation first if a matching link is in the DOM
        // This avoids a full page reload and keeps WebMCP tools alive in memory!
        const norm = (s) => (s && s.endsWith('/') && s.length > 1 ? s.slice(0, -1) : (s || ''));
        const matchingLink = Array.from(document.querySelectorAll('a[href]')).find(a => {
          const raw = (a.getAttribute('href') || '').trim();
          return raw === target || norm(raw) === norm(target);
        });

        if (matchingLink) {
          matchingLink.click();
          await new Promise(r => setTimeout(r, 600));
          return JSON.stringify({
            success: true,
            method: 'spa_soft_navigation',
            currentPath: window.location.pathname,
            message: 'Navigated to ' + window.location.pathname + ' via client-side routing. WebMCP tools remain active.'
          });
        }

        // Fallback to full page reload if no matching link exists in the active DOM
        window.location.assign(targetUrl);
        return JSON.stringify({
          success: true,
          navigatingTo: targetUrl,
          message: 'Navigating browser to ' + targetUrl + '. Wait for the page to finish loading before calling tools on that page.'
        });
      }
    }`);
  }

  const toolDefinitionsJoined = toolDefinitions.join(',\n');

  const jsContent = `/**
 * WebMCP (Web Model Context Protocol) W3C Spec-Aligned Runtime & Tools
 * Site: ${siteTitle} (${siteUrl})
 * Generated: ${new Date().toISOString()}
 * Compatible with: W3C WebMCP Draft (document.modelContext + AbortSignal),
 *                  @w3c/webmcp-polyfill, Chrome Native WebMCP, and Model Context Tool Inspector.
 */
(function() {
  'use strict';
  if (typeof window === 'undefined') return;

  // 1. Detect Native Chrome WebMCP or Pre-installed @w3c/webmcp-polyfill
  const nativeDocMC = typeof document !== 'undefined' && document.modelContext && typeof document.modelContext.registerTool === 'function' ? document.modelContext : null;
  const nativeNavMC = typeof navigator !== 'undefined' && navigator.modelContext && typeof navigator.modelContext.registerTool === 'function' ? navigator.modelContext : null;
  const isNativeWebMCP = Boolean(nativeDocMC || nativeNavMC);

  // Local active-route registry for debugging & optional UI drawer
  const _localRegistry = new Map();
  const _activeNativeNames = new Set();
  const normPath = (p) => (p || '/').replace(/\\/+$/, '') || '/';

  window.__webmcp = {
    isNative: isNativeWebMCP,
    nativeTarget: nativeDocMC ? 'document.modelContext' : (nativeNavMC ? 'navigator.modelContext' : 'document.modelContext (polyfill)'),
    getTools() {
      return Array.from(_localRegistry.values());
    },
    async executeTool(toolOrName, params = {}) {
      const name = typeof toolOrName === 'string' ? toolOrName : (toolOrName && toolOrName.name);
      const tool = _localRegistry.get(name);
      if (!tool) throw new Error('[WebMCP] Tool "' + name + '" is not registered on this route (' + normPath(window.location.pathname) + ').');
      let parsedParams = params;
      if (typeof params === 'string') {
        try { parsedParams = JSON.parse(params); } catch (e) { parsedParams = {}; }
      }
      console.log('%c[WebMCP] Executing: ' + name, 'color: #10b981; font-weight: bold;', parsedParams);
      const raw = await tool.execute(parsedParams || {});
      try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return raw; }
    }
  };

  // W3C @w3c/webmcp-polyfill compatible fallback on document.modelContext (+ legacy navigator.modelContext alias)
  if (!isNativeWebMCP) {
    const polyfillMC = {
      async registerTool(tool, options = {}) {
        if (!tool || !tool.name) throw new TypeError('WebMCP tool must include a valid name.');
        if (options && options.signal && options.signal.aborted) return;
        _localRegistry.set(tool.name, tool);
        window.dispatchEvent(new CustomEvent('webmcp:tool-registered', { detail: tool }));
        if (options && options.signal && typeof options.signal.addEventListener === 'function') {
          options.signal.addEventListener('abort', () => {
            if (_localRegistry.get(tool.name) === tool) {
              _localRegistry.delete(tool.name);
              window.dispatchEvent(new CustomEvent('webmcp:tool-unregistered', { detail: { name: tool.name } }));
            }
          }, { once: true });
        }
      },
      async getTools() {
        return Array.from(_localRegistry.values()).map(t => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: t.annotations || { readOnlyHint: Boolean(t.readOnlyHint) }
        }));
      },
      async executeTool(toolOrName, input = {}) {
        return await window.__webmcp.executeTool(toolOrName, input);
      }
    };

    if (typeof document !== 'undefined' && !document.modelContext) {
      try {
        Object.defineProperty(document, 'modelContext', {
          value: polyfillMC,
          configurable: true,
          writable: false
        });
      } catch (e) {
        document.modelContext = polyfillMC;
      }
    }
    if (typeof navigator !== 'undefined' && !navigator.modelContext) {
      try {
        Object.defineProperty(navigator, 'modelContext', {
          value: polyfillMC,
          configurable: true,
          writable: false
        });
      } catch (e) {
        navigator.modelContext = polyfillMC;
      }
    }
  }

  // 2. Safe React / Next.js / Vue / Vanilla input value setter
  function fillInput(input, val) {
    if (!input) return false;
    const tag = input.tagName.toLowerCase();
    const type = (input.getAttribute('type') || tag).toLowerCase();
    if (type === 'checkbox' || type === 'radio') {
      input.checked = Boolean(val);
    } else if (tag === 'select') {
      const opt = Array.from(input.options).find(o => o.value === String(val) || o.text === String(val));
      let nextVal = null;
      if (opt && opt.value) {
        nextVal = opt.value;
      } else {
        const validOpt = Array.from(input.options).find(o => o.value && o.value.trim() !== '');
        if (validOpt) nextVal = validOpt.value;
      }
      if (nextVal !== null) {
        const selectDesc = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value');
        if (selectDesc && selectDesc.set) selectDesc.set.call(input, nextVal);
        else input.value = nextVal;
      } else if (input.options.length > 0) {
        input.selectedIndex = 0;
      }
    } else {
      if (type === 'email' && (!val || !String(val).includes('@'))) val = 'test@example.com';
      const proto = tag === 'textarea' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) {
        desc.set.call(input, String(val));
      } else {
        input.value = String(val);
      }
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new Event('blur', { bubbles: true }));
    return true;
  }

  // 3. Tool Definitions
  const allTools = [
${toolDefinitionsJoined}
  ];

  // Dynamic SPA Route-Aware Registration using W3C AbortController / AbortSignal
  let routeAbortController = null;
  let lastSyncedPath = null;

  async function syncRouteTools(force = false) {
    const currentPath = normPath(window.location.pathname);
    if (!force && currentPath === lastSyncedPath) return;
    lastSyncedPath = currentPath;

    const mc = nativeDocMC || nativeNavMC || (typeof document !== 'undefined' ? document.modelContext : null) || (typeof navigator !== 'undefined' ? navigator.modelContext : null);

    // 1. Cleanly unregister previous route's tools via AbortSignal (+ legacy unregisterTool fallback)
    if (routeAbortController) {
      routeAbortController.abort();
    }
    if (isNativeWebMCP && mc && typeof mc.unregisterTool === 'function') {
      for (const prevName of Array.from(_activeNativeNames)) {
        try { await mc.unregisterTool(prevName); } catch (e) {}
      }
    }
    _activeNativeNames.clear();
    _localRegistry.clear();

    routeAbortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const signal = routeAbortController ? routeAbortController.signal : undefined;

    // 2. Register only tools valid on the current route (plus global tools like ask_site & navigate_to_page)
    const routeTools = allTools.filter(t => !t.foundOnPage || normPath(t.foundOnPage) === currentPath);

    for (const t of routeTools) {
      _localRegistry.set(t.name, t);

      const specTool = {
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        annotations: { readOnlyHint: Boolean(t.readOnlyHint) },
        execute: t.execute
      };

      try {
        if (mc && typeof mc.registerTool === 'function') {
          try {
            await mc.registerTool(specTool, signal ? { signal } : undefined);
          } catch (sigErr) {
            // Fallback for older browser previews that don't accept options arg
            await mc.registerTool(specTool);
          }
          _activeNativeNames.add(t.name);
        }
        console.log('%c[WebMCP] Registered on ' + currentPath + ' (' + window.__webmcp.nativeTarget + '): ' + t.name, 'color: #6366f1; font-weight: bold;');
      } catch (err) {
        console.warn('[WebMCP] Registration warning for ' + t.name + ':', err.message);
      }
    }

    // Refresh optional debug drawer if requested
    const existingBadge = document.getElementById('__webmcp_tester_badge');
    if (existingBadge) {
      existingBadge.remove();
    }
    if (shouldShowUI) {
      initTesterUI();
    }

    console.log('%c[WebMCP] Ready on ' + currentPath + '! ' + routeTools.length + ' active tool(s) via ' + window.__webmcp.nativeTarget + '.', 'color: #10b981; font-weight: bold;');
  }

  // Watch SPA route changes (Next.js / React Router / Vue Router pushState, replaceState, popstate)
  function installSpaRouteWatcher() {
    if (window.__webmcp_spa_hooked) return;
    window.__webmcp_spa_hooked = true;

    const onRouteChange = () => {
      setTimeout(() => syncRouteTools(false), 60);
    };

    window.addEventListener('popstate', onRouteChange);
    window.addEventListener('hashchange', onRouteChange);

    if (typeof history !== 'undefined') {
      const origPush = history.pushState;
      const origReplace = history.replaceState;
      if (typeof origPush === 'function') {
        history.pushState = function(...args) {
          const ret = origPush.apply(this, args);
          onRouteChange();
          return ret;
        };
      }
      if (typeof origReplace === 'function') {
        history.replaceState = function(...args) {
          const ret = origReplace.apply(this, args);
          onRouteChange();
          return ret;
        };
      }
    }
  }

  // 4. Optional In-Page Floating Tester Pill (shown when injected or with debug flag)
  const currentScriptSrc = typeof document !== 'undefined' && document.currentScript ? document.currentScript.src : '';
  const isDebugRequested =
    (typeof location !== 'undefined' && /[?&]webmcp_debug=(1|true)/i.test(location.search)) ||
    /[?&]webmcp_debug=(1|true)/i.test(currentScriptSrc) ||
    (typeof document !== 'undefined' && !!document.getElementById('__webmcp_injected_script'));

  const shouldShowUI = window.__WEBMCP_SHOW_UI !== false && (Boolean(window.__WEBMCP_SHOW_UI) || isDebugRequested);

  function initTesterUI() {
    if (!shouldShowUI || window.__WEBMCP_NO_UI || document.getElementById('__webmcp_tester_badge')) return;
    if (!document.body) {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initTesterUI);
      } else {
        setTimeout(initTesterUI, 50);
      }
      return;
    }
    const registered = window.__webmcp.getTools();
    if (registered.length === 0) return;

    const modeBadge = isNativeWebMCP
      ? '<span style="font-size:9px;padding:2px 6px;border-radius:9999px;background:#064e3b;color:#34d399;border:1px solid #059669;">Native Chrome WebMCP</span>'
      : '<span style="font-size:9px;padding:2px 6px;border-radius:9999px;background:#334155;color:#cbd5e1;">Polyfill Mode</span>';

    const host = document.createElement('div');
    host.id = '__webmcp_tester_badge';
    host.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:999999;font-family:system-ui,-apple-system,sans-serif;font-size:12px;';

    host.innerHTML = \`
      <div id="__webmcp_pill" style="display:flex;align-items:center;gap:8px;background:#0f172a;color:#f8fafc;padding:8px 14px;border-radius:9999px;box-shadow:0 10px 25px -5px rgba(0,0,0,0.3);cursor:pointer;border:1px solid #334155;user-select:none;transition:transform 0.2s;">
        <span style="display:inline-block;width:8px;height:8px;background:#10b981;border-radius:50%;box-shadow:0 0 8px #10b981;"></span>
        <strong>⚡ WebMCP:</strong> \${registered.length} Tools Active
      </div>
      <div id="__webmcp_drawer" style="display:none;position:absolute;bottom:46px;right:0;width:350px;max-height:500px;background:#0f172a;color:#f8fafc;border-radius:16px;box-shadow:0 20px 40px rgba(0,0,0,0.4);border:1px solid #334155;overflow:hidden;flex-direction:column;">
        <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid #1e293b;background:#1e293b;">
          <div style="font-weight:700;font-size:13px;display:flex;align-items:center;gap:6px;">
            <span>🤖</span> WebMCP Validator \${modeBadge}
          </div>
          <button id="__webmcp_close" style="background:transparent;border:none;color:#94a3b8;cursor:pointer;font-size:16px;">✕</button>
        </div>
        <div style="overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:10px;max-height:360px;">
          \${registered.map(t => \`
            <div style="background:#1e293b;border:1px solid #334155;border-radius:10px;padding:10px;">
              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;">
                <code style="color:#818cf8;font-weight:700;font-size:11px;">\${t.name}</code>
                <span style="font-size:9px;text-transform:uppercase;padding:2px 6px;border-radius:4px;background:#312e81;color:#c7d2fe;">\${t.category || 'tool'}</span>
              </div>
              <p style="margin:0 0 8px 0;font-size:11px;color:#94a3b8;line-height:1.3;">\${(t.description || '').slice(0, 90)}...</p>
              <button class="__webmcp_test_btn" data-tool="\${t.name}" style="width:100%;background:#4f46e5;color:white;border:none;padding:6px 10px;border-radius:6px;font-size:11px;font-weight:600;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:6px;">
                ▶ Run Test Execution
              </button>
              <div id="__webmcp_res_\${t.name}" style="display:none;margin-top:6px;padding:6px;border-radius:6px;background:#090d16;font-family:monospace;font-size:10px;color:#34d399;white-space:pre-wrap;max-height:100px;overflow-y:auto;"></div>
            </div>
          \`).join('')}
        </div>
        <div style="padding:8px 12px;border-top:1px solid #1e293b;background:#090d16;font-size:10px;color:#64748b;text-align:center;">
          Console: <code>window.__webmcp.getTools()</code> • Mode: <strong>\${window.__webmcp.nativeTarget}</strong>
        </div>
      </div>
    \`;

    document.body.appendChild(host);

    const pill = document.getElementById('__webmcp_pill');
    const drawer = document.getElementById('__webmcp_drawer');
    const closeBtn = document.getElementById('__webmcp_close');

    pill.onclick = () => {
      const isHidden = drawer.style.display === 'none';
      drawer.style.display = isHidden ? 'flex' : 'none';
    };
    closeBtn.onclick = (e) => {
      e.stopPropagation();
      drawer.style.display = 'none';
    };

    host.querySelectorAll('.__webmcp_test_btn').forEach(btn => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const toolName = btn.getAttribute('data-tool');
        const resEl = document.getElementById('__webmcp_res_' + toolName);
        btn.textContent = '⏳ Executing...';
        btn.disabled = true;
        try {
          const tool = registered.find(t => t.name === toolName);
          const payload = tool.testPayload || {};
          const result = await window.__webmcp.executeTool(toolName, payload);
          resEl.style.display = 'block';
          resEl.style.color = '#34d399';
          resEl.textContent = '✓ Success:\\n' + JSON.stringify(result, null, 2);
        } catch (err) {
          resEl.style.display = 'block';
          resEl.style.color = '#f87171';
          resEl.textContent = '✕ Error: ' + err.message;
        } finally {
          btn.textContent = '▶ Run Test Execution';
          btn.disabled = false;
        }
      };
    });
  }

  installSpaRouteWatcher();
  syncRouteTools(true).then(() => {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initTesterUI);
    } else {
      initTesterUI();
    }
  });
})();`;

  return inline ? `<script>\n${jsContent}\n<\/script>` : jsContent;
}
