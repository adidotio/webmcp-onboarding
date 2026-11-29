/**
 * Scans page DOM for declarative tool candidates (HTML forms, search bars, inputs).
 */
export async function extractDeclarativeCandidates(page) {
  return await page.evaluate(() => {
    const candidates = [];

    // Helper: Find nearby heading or contextual label
    function findContextHeading(el) {
      let current = el;
      for (let i = 0; i < 4 && current; i++) {
        const prev = current.previousElementSibling;
        if (prev && /^H[1-6]$/.test(prev.tagName)) {
          return prev.innerText.trim();
        }
        current = current.parentElement;
      }
      return null;
    }

    // Helper: Find label text for an input element using multiple DOM heuristics
    function findInputLabel(input, id) {
      if (id) {
        try {
          const label = document.querySelector(`label[for="${CSS.escape(id)}"]`);
          if (label && label.innerText.trim()) return label.innerText.trim();
        } catch (e) {}
      }

      // Check parent or ancestor label
      const parentLabel = input.closest('label');
      if (parentLabel && parentLabel.innerText.trim()) return parentLabel.innerText.trim();

      // Check previous siblings
      let prev = input.previousElementSibling;
      while (prev) {
        if (prev.tagName === 'LABEL' && prev.innerText.trim()) {
          return prev.innerText.trim();
        }
        const innerLabel = prev.querySelector('label');
        if (innerLabel && innerLabel.innerText.trim()) {
          return innerLabel.innerText.trim();
        }
        prev = prev.previousElementSibling;
      }

      // Check parent container's label (e.g. <div><label>Name</label><input /></div>)
      const container = input.closest('.form-group, .form-field, div, p');
      if (container) {
        const containerLabel = container.querySelector('label');
        if (containerLabel && containerLabel.innerText.trim()) {
          return containerLabel.innerText.trim();
        }
      }

      // Check aria-labelledby
      const ariaLabelledby = input.getAttribute('aria-labelledby');
      if (ariaLabelledby) {
        const el = document.getElementById(ariaLabelledby);
        if (el && el.innerText.trim()) return el.innerText.trim();
      }

      // Check aria-label
      const ariaLabel = input.getAttribute('aria-label');
      if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();

      // Check placeholder
      const placeholder = input.getAttribute('placeholder');
      if (placeholder && placeholder.trim()) return placeholder.trim();

      return '';
    }

    // Helper: Derive clean, semantic snake_case parameter name for WebMCP schema
    function deriveSemanticName(input, labelText, placeholder, fieldIndex) {
      // 1. If native name attribute exists and is meaningful, use it
      const nativeName = input.getAttribute('name');
      if (nativeName && nativeName.trim() && !nativeName.startsWith('param_')) {
        return nativeName.trim();
      }

      // 2. If ID exists and is meaningful, use it
      if (input.id && input.id.trim()) {
        const cleanId = input.id.trim().replace(/^[^a-zA-Z]+/, '');
        if (cleanId.length > 1 && !cleanId.startsWith('param_')) {
          return cleanId.toLowerCase().replace(/[^a-z0-9_]/g, '_');
        }
      }

      // 3. Derive from labelText or placeholder
      const textToUse = (labelText || placeholder || '').trim();
      const lower = textToUse.toLowerCase();
      const inputType = (input.getAttribute('type') || input.tagName.toLowerCase()).toLowerCase();

      // Common semantic patterns
      if (/email|e-mail/i.test(lower) || inputType === 'email') return 'email';
      if (/phone|telephone|mobile|tel\b/i.test(lower) || inputType === 'tel') return 'phone';
      if (/\b(full\s*name|first\s*name|last\s*name|your\s*name|name)\b/i.test(lower)) return 'full_name';
      if (/company|organization|org\b/i.test(lower)) return 'company';
      if (/project|detail|message|inquiry|comment|description/i.test(lower) || input.tagName === 'TEXTAREA') return 'message';
      if (/subject|topic/i.test(lower)) return 'subject';
      if (/website|url/i.test(lower) || inputType === 'url') return 'website';
      if (/search|query|find/i.test(lower) || inputType === 'search') return 'search_query';
      if (/city|location|address/i.test(lower)) return 'location';
      if (/budget/i.test(lower)) return 'budget';

      // General slug from label if clean
      if (textToUse && textToUse.length <= 25) {
        const slug = textToUse.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
        if (slug && slug.length >= 2) return slug;
      }

      // Positional fallback
      return `field_${fieldIndex + 1}`;
    }

    // 1. Process all standard <form> elements
    const forms = Array.from(document.querySelectorAll('form'));
    forms.forEach((form, index) => {
      const inputs = Array.from(
        form.querySelectorAll('input, select, textarea')
      ).filter((input) => {
        const type = (input.getAttribute('type') || 'text').toLowerCase();
        return !['hidden', 'submit', 'image', 'reset', 'button'].includes(type);
      });

      if (inputs.length === 0) return;

      const submitBtn = form.querySelector('button[type="submit"], input[type="submit"], button:not([type])');
      const action = form.getAttribute('action') || window.location.pathname;
      const method = (form.getAttribute('method') || 'GET').toUpperCase();
      const formId = form.id || form.getAttribute('name') || `form_${index}`;
      const contextHeading = findContextHeading(form);

      const fieldDefinitions = inputs.map((input, fieldIndex) => {
        const id = input.id || '';
        const type = (input.getAttribute('type') || input.tagName.toLowerCase()).toLowerCase();
        const placeholder = input.getAttribute('placeholder') || '';
        const required = input.hasAttribute('required') || input.getAttribute('aria-required') === 'true';

        // Check for linked <label> using heuristics
        const labelText = findInputLabel(input, id) || placeholder;

        // Derive semantic parameter name
        const name = deriveSemanticName(input, labelText, placeholder, fieldIndex);

        // For select inputs, extract options
        let options = [];
        if (input.tagName.toLowerCase() === 'select') {
          options = Array.from(input.querySelectorAll('option'))
            .map((opt) => opt.value || opt.innerText.trim())
            .filter(Boolean);
        }

        return {
          name,
          type,
          labelText: labelText || name,
          placeholder,
          required,
          options,
          index: fieldIndex
        };
      });

      // Classify likely intent based on keywords and input structure
      const formText = (form.innerText + ' ' + (form.getAttribute('aria-label') || '') + ' ' + action + ' ' + window.location.pathname).toLowerCase();
      const hasMessageField = fieldDefinitions.some(f => f.type === 'textarea' || /message|comment|inquiry|requirement/i.test(f.name));
      const hasEmailField = fieldDefinitions.some(f => f.type === 'email' || /email/i.test(f.name));
      const hasPhoneField = fieldDefinitions.some(f => f.type === 'tel' || /phone|contact/i.test(f.name));

      let likelyIntent = 'form_submission';
      if (/contact|support|touch|reach|enquiry|inquiry/.test(formText) || (hasMessageField && (hasEmailField || hasPhoneField))) {
        likelyIntent = 'contact';
      } else if (/login|signin|auth|password/.test(formText)) {
        likelyIntent = 'login';
      } else if (/cart|checkout|order|buy/.test(formText)) {
        likelyIntent = 'cart';
      } else if (/search|find/.test(formText) && !hasMessageField) {
        likelyIntent = 'search';
      } else if (/newsletter|subscribe/.test(formText) && !hasMessageField) {
        likelyIntent = 'newsletter';
      }

      candidates.push({
        id: `decl_${formId}`,
        category: 'declarative',
        kind: 'action',
        likelyIntent,
        contextHeading,
        action,
        method,
        selector: form.id ? `#${form.id}` : `form:nth-of-type(${index + 1})`,
        submitButtonText: submitBtn ? submitBtn.innerText.trim() : 'Submit',
        fields: fieldDefinitions,
        rawHtmlSnippet: form.outerHTML.slice(0, 800)
      });
    });

    // 2. Look for standalone search inputs outside of forms
    const standaloneSearch = Array.from(
      document.querySelectorAll('input[type="search"], input[name*="search" i], input[placeholder*="search" i]')
    ).filter((input) => !input.closest('form'));

    standaloneSearch.forEach((input, index) => {
      let selector = '';
      if (input.id) {
        try {
          selector = `#${CSS.escape(input.id)}`;
        } catch (e) {
          selector = `#${input.id}`;
        }
      } else if (input.getAttribute('name')) {
        selector = `input[name="${input.getAttribute('name')}"]`;
      } else if (input.getAttribute('placeholder')) {
        selector = `input[placeholder="${input.getAttribute('placeholder')}"]`;
      } else if (input.getAttribute('type') === 'search') {
        selector = `input[type="search"]`;
      } else {
        selector = `input[placeholder*="search" i], input[type="search"]`;
      }

      candidates.push({
        id: `decl_standalone_search_${index}`,
        category: 'declarative',
        kind: 'action',
        likelyIntent: 'search',
        contextHeading: 'Site Search',
        action: window.location.pathname,
        method: 'GET',
        selector,
        isStandaloneInput: true,
        submitButtonText: 'Search',
        fields: [
          {
            name: input.getAttribute('name') || 'query',
            type: 'text',
            labelText: input.getAttribute('aria-label') || input.placeholder || 'Search query',
            placeholder: input.placeholder || 'Search...',
            required: true,
            options: []
          }
        ],
        rawHtmlSnippet: input.outerHTML.slice(0, 400)
      });
    });

    return candidates;
  });
}
