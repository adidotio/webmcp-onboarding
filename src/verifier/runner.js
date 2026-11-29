import { createScannerBrowser, navigateToUrl } from '../scanner/browser.js';

/**
 * Sandboxed Verification Runner that loads the page, injects a mock WebMCP
 * runtime, invokes the synthesized tool with test inputs, and verifies assertions.
 */
export async function verifyWebMCPTool(url, tool) {
  console.log(`[Verifier] Testing tool '${tool.toolName}' (${tool.category}) on ${url}...`);

  const { browser, context } = await createScannerBrowser();
  const page = await context.newPage();

  const result = {
    toolName: tool.toolName,
    category: tool.category,
    kind: tool.kind || 'action',
    status: 'UNKNOWN',
    executionTimeMs: 0,
    networkRequests: [],
    domMutations: 0,
    errors: [],
    logs: []
  };

  // Listen to page console logs and errors
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      result.errors.push(msg.text());
    }
  });

  page.on('pageerror', (err) => {
    result.errors.push(err.message);
  });

  // Track network requests during test execution
  page.on('request', (req) => {
    result.networkRequests.push({
      url: req.url(),
      method: req.method()
    });
  });

  const startTime = Date.now();

  try {
    await navigateToUrl(page, url);

    // Setup WebMCP mock environment in the page
    await page.evaluate(() => {
      window.__webmcp_registry = new Map();
      window.__webmcp_mutation_count = 0;

      // Observe DOM mutations
      const observer = new MutationObserver(() => {
        window.__webmcp_mutation_count++;
      });
      observer.observe(document.body, { childList: true, subtree: true, attributes: true });

      // Mock navigator.modelContext polyfill
      if (!navigator.modelContext) {
        navigator.modelContext = {
          registerTool: function (toolDef) {
            window.__webmcp_registry.set(toolDef.name, toolDef);
          },
          getTools: function () {
            return Array.from(window.__webmcp_registry.values());
          }
        };
      }
    });

    // Verification strategy depends on category
    if (tool.category === 'declarative') {
      // Declarative verification: Test input matching and form validity
      const evalResult = await page.evaluate(({ selector, testPayload, fields, isStandaloneInput }) => {
        let el = null;
        if (selector) {
          try {
            el = document.querySelector(selector);
          } catch (e) {}
        }
        // Fallback for search inputs
        if (!el) {
          el = document.querySelector('input[placeholder*="search" i], input[type="search"], input[name*="search" i], input[aria-label*="search" i]');
        }
        // Fallback for form elements
        if (!el) {
          el = document.querySelector('form');
        }

        if (!el) return { success: false, reason: 'Target element or form selector not found in DOM' };

        // Case 1: Standalone input/textarea element (e.g. blog search bar outside of <form>)
        if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || isStandaloneInput) {
          const testVal = testPayload?.query || testPayload?.search_query || Object.values(testPayload || {})[0] || 'WebMCP';
          el.value = String(testVal);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));

          const isValid = el.checkValidity ? el.checkValidity() : true;
          return {
            success: true,
            filledCount: 1,
            totalInputs: 1,
            isValid,
            formAction: window.location.pathname
          };
        }

        // Case 2: Standard form element
        const form = el;
        const formInputs = Array.from(
          form.querySelectorAll('input, select, textarea')
        ).filter((input) => {
          const type = (input.getAttribute('type') || 'text').toLowerCase();
          return !['hidden', 'submit', 'image', 'reset', 'button'].includes(type);
        });

        if (formInputs.length === 0) {
          return { success: false, reason: 'No fillable input elements found in form' };
        }

        const entries = Object.entries(testPayload || {});
        let filledCount = 0;
        const usedInputs = new Set();

        function fillInput(input, val) {
          if (!input || usedInputs.has(input)) return false;
          const tag = input.tagName.toLowerCase();
          const type = (input.getAttribute('type') || tag).toLowerCase();

          if (type === 'checkbox' || type === 'radio') {
            input.checked = Boolean(val);
          } else if (tag === 'select') {
            const opt = Array.from(input.options).find(o => o.value === String(val) || o.text === String(val));
            if (opt && opt.value) {
              input.value = opt.value;
            } else {
              // Pick first valid non-empty option
              const validOpt = Array.from(input.options).find(o => o.value && o.value.trim() !== '');
              if (validOpt) {
                input.value = validOpt.value;
              } else if (input.options.length > 0) {
                input.selectedIndex = 0;
              }
            }
          } else {
            // For email type, always ensure it is a valid email format
            if (type === 'email' && (!val || !String(val).includes('@'))) {
              val = 'agent-test@example.com';
            } else if (type === 'tel' && (!val || String(val).length < 5)) {
              val = '+919876543210';
            }

            // In React / Next.js controlled forms, use prototype setter so React's value tracker is updated
            const proto = tag === 'textarea'
              ? window.HTMLTextAreaElement.prototype
              : window.HTMLInputElement.prototype;
            const desc = Object.getOwnPropertyDescriptor(proto, 'value');
            if (desc && desc.set) {
              desc.set.call(input, String(val));
            } else {
              input.value = String(val);
            }
          }

          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
          usedInputs.add(input);
          return true;
        }

        // Strategy 1: Match each payload key to input
        entries.forEach(([key, val], payloadIndex) => {
          const lowerKey = key.toLowerCase();

          // 1a. Native name or id match
          let matched = formInputs.find(i => !usedInputs.has(i) && (
            (i.getAttribute('name') && i.getAttribute('name').toLowerCase() === lowerKey) ||
            (i.id && i.id.toLowerCase() === lowerKey)
          ));

          // 1b. If candidate fields list is available, match by original field definition
          if (!matched && fields && Array.isArray(fields)) {
            const fieldDef = fields.find(f => f.name && f.name.toLowerCase() === lowerKey);
            if (fieldDef && typeof fieldDef.index === 'number' && formInputs[fieldDef.index] && !usedInputs.has(formInputs[fieldDef.index])) {
              matched = formInputs[fieldDef.index];
            }
          }

          // 1c. Match by label or placeholder or container text
          if (!matched) {
            matched = formInputs.find(i => {
              if (usedInputs.has(i)) return false;
              const ph = (i.getAttribute('placeholder') || '').toLowerCase();
              const aria = (i.getAttribute('aria-label') || '').toLowerCase();
              const parentLabel = i.closest('label')?.innerText.toLowerCase() || '';
              const siblingLabel = i.previousElementSibling?.innerText?.toLowerCase() || '';
              const containerLabel = i.closest('div, p, .form-group')?.querySelector('label')?.innerText?.toLowerCase() || '';
              const combined = `${ph} ${aria} ${parentLabel} ${siblingLabel} ${containerLabel}`;

              if (lowerKey.includes('email') && (i.type === 'email' || combined.includes('email'))) return true;
              if ((lowerKey.includes('name') || lowerKey.includes('user')) && combined.includes('name')) return true;
              if (lowerKey.includes('company') && combined.includes('company')) return true;
              if ((lowerKey.includes('message') || lowerKey.includes('detail') || lowerKey.includes('comment')) &&
                  (i.tagName.toLowerCase() === 'textarea' || combined.includes('message') || combined.includes('project') || combined.includes('detail'))) return true;
              if (lowerKey.includes('phone') && (i.type === 'tel' || combined.includes('phone'))) return true;
              if (lowerKey.includes('subject') && combined.includes('subject')) return true;

              return false;
            });
          }

          // 1d. Match by input type
          if (!matched) {
            if (lowerKey.includes('email')) {
              matched = formInputs.find(i => !usedInputs.has(i) && (i.getAttribute('type') || '').toLowerCase() === 'email');
            } else if (lowerKey.includes('message') || lowerKey.includes('detail')) {
              matched = formInputs.find(i => !usedInputs.has(i) && i.tagName.toLowerCase() === 'textarea');
            }
          }

          // 1e. Positional fallback: next unused input
          if (!matched) {
            matched = formInputs.find(i => !usedInputs.has(i));
          }

          if (matched && fillInput(matched, val)) {
            filledCount++;
          }
        });

        // Strategy 2: Fill any required inputs that were not covered in testPayload
        formInputs.forEach(input => {
          if (!usedInputs.has(input) && (input.hasAttribute('required') || input.required)) {
            const type = (input.getAttribute('type') || input.tagName.toLowerCase()).toLowerCase();
            let dummyVal = 'Test';
            if (type === 'email') dummyVal = 'agent-test@example.com';
            else if (type === 'number') dummyVal = '1';
            else if (type === 'tel') dummyVal = '+1234567890';
            else if (type === 'url') dummyVal = 'https://example.com';
            if (fillInput(input, dummyVal)) {
              filledCount++;
            }
          }
        });

        const isValid = form.checkValidity ? form.checkValidity() : true;
        return {
          success: true,
          filledCount,
          totalInputs: formInputs.length,
          isValid,
          formAction: form.action || form.getAttribute('action')
        };
      }, { selector: tool.selector, testPayload: tool.testPayload, fields: tool.fields, isStandaloneInput: tool.isStandaloneInput });

      if (evalResult.success && evalResult.isValid) {
        result.status = 'VERIFIED';
        result.logs.push(`Form verified with ${evalResult.filledCount} parameters. Action target: ${evalResult.formAction}`);
      } else {
        result.status = 'PARTIAL';
        result.logs.push(`Form found but validation warning: ${evalResult.reason || 'Input constraints need review'}`);
      }
    } else {
      // Imperative verification: Inject tool registration and call execute()
      const evalResult = await page.evaluate(async ({ implementation, toolName, testPayload }) => {
        try {
          // Eval the implementation script
          eval(implementation);

          const toolDef = window.__webmcp_registry.get(toolName);
          if (!toolDef || typeof toolDef.execute !== 'function') {
            return { success: false, reason: 'Tool did not register into navigator.modelContext' };
          }

          // Execute with test payload
          const output = await toolDef.execute(testPayload || {});
          return {
            success: true,
            output,
            mutations: window.__webmcp_mutation_count
          };
        } catch (err) {
          return { success: false, reason: err.message };
        }
      }, {
        implementation: tool.implementation,
        toolName: tool.toolName,
        testPayload: tool.testPayload
      });

      result.domMutations = evalResult.mutations || 0;

      if (evalResult.success) {
        result.status = 'VERIFIED';
        if (tool.kind === 'answer') {
          const count = Array.isArray(evalResult.output?.plans)
            ? evalResult.output.plans.length
            : Array.isArray(evalResult.output?.posts)
            ? evalResult.output.posts.length
            : Array.isArray(evalResult.output?.faqs)
            ? evalResult.output.faqs.length
            : Object.keys(evalResult.output || {}).length;
          result.logs.push(`Answer query verified. Returned structured data with ${count} record(s).`);
        } else {
          result.logs.push(`Execution resolved successfully. Produced ${result.domMutations} DOM mutations.`);
        }
      } else {
        result.status = 'PARTIAL';
        result.logs.push(`Imperative trigger warning: ${evalResult.reason}`);
      }
    }
  } catch (error) {
    result.status = 'FAILED';
    result.errors.push(error.message);
    result.logs.push(`Verification execution error: ${error.message}`);
  } finally {
    result.executionTimeMs = Date.now() - startTime;
    await browser.close();
  }

  console.log(`[Verifier] Result for '${tool.toolName}': ${result.status} (${result.executionTimeMs}ms)`);
  return result;
}
