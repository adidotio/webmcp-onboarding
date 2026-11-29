import { WEBMCP_SYSTEM_INSTRUCTION, buildSynthesisPrompt } from './ai/prompt.js';

function heuristicFallbackSynthesizer(metadata, candidate) {
  const isAnswer = candidate.kind === 'answer';
  const isDeclarative = candidate.category === 'declarative';
  const intent = candidate.likelyIntent || 'action';
  const cleanButton = (candidate.buttonText || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const toolName =
    candidate.toolName ||
    (intent === 'add_to_cart'
      ? 'add_to_cart'
      : intent === 'checkout'
      ? 'checkout'
      : intent === 'open_sign_in'
      ? 'open_sign_in'
      : intent === 'open_sign_up'
      ? 'open_sign_up'
      : intent === 'get_started'
      ? 'get_started'
      : intent === 'open_dashboard'
      ? 'open_dashboard'
      : cleanButton && cleanButton.length <= 25 && cleanButton.length >= 3
      ? cleanButton
      : intent);

  if (isAnswer) {
    const isAskSite = candidate.likelyIntent === 'ask_site';
    const dataSample = candidate.extractedData || {};
    const description =
      candidate.description ||
      `Retrieves structured ${intent.replace(/_/g, ' ')} from ${metadata.title}`;
    const testPayload = isAskSite
      ? { question: 'features and pricing' }
      : { filter: 'all' };
    const properties = isAskSite
      ? {
          question: {
            type: 'string',
            description: 'Question or search query about the website'
          }
        }
      : {
          filter: {
            type: 'string',
            description: 'Optional filter or category'
          }
        };
    const required = isAskSite ? ['question'] : [];

    const implementation = isAskSite
      ? `// Global WebMCP ask_site Tool Registration
if ("modelContext" in navigator) {
  navigator.modelContext.registerTool({
    name: ${JSON.stringify(toolName)},
    description: ${JSON.stringify(description)},
    inputSchema: {
      type: "object",
      properties: ${JSON.stringify(properties, null, 2)},
      required: ${JSON.stringify(required)}
    },
    async execute(params) {
      const q = (params?.question || '').toLowerCase().trim();
      const content = Array.from(document.querySelectorAll('h1, h2, h3, h4, p, li'))
        .map(el => el.innerText.trim())
        .filter(t => t.length > 20);
      const keywords = q.split(/\\s+/).filter(w => w.length > 2);
      const matches = content.filter(t => keywords.some(k => t.toLowerCase().includes(k))).slice(0, 4);
      return {
        query: params?.question || '',
        matches: matches.length > 0 ? matches : content.slice(0, 3),
        siteOverview: ${JSON.stringify(dataSample, null, 2)}
      };
    }
  });
}`
      : `// WebMCP Answer/Query Tool Registration
if ("modelContext" in navigator) {
  navigator.modelContext.registerTool({
    name: ${JSON.stringify(toolName)},
    description: ${JSON.stringify(description)},
    inputSchema: {
      type: "object",
      properties: {
        filter: { type: "string", description: "Optional filter keyword or category" }
      },
      required: []
    },
    async execute(params) {
      return ${JSON.stringify(dataSample, null, 2)};
    }
  });
}`;

    return {
      id: candidate.id,
      toolName,
      description,
      category: 'imperative',
      kind: 'answer',
      confidenceScore: 0.95,
      inputSchema: { type: 'object', properties, required },
      fields: [],
      implementation,
      testPayload,
      extractedData: dataSample,
      usage: { promptTokens: 0, candidatesTokens: 0, totalTokens: 0, isFallback: true }
    };
  }

  const properties = {};
  const required = [];
  const testPayload = {};
  const fields = candidate.fields || candidate.associatedInputs || [];

  fields.forEach((f) => {
    const fieldName = f.name || 'query';
    const fieldType = f.type === 'number' || f.type === 'integer' ? 'integer' : 'string';
    properties[fieldName] = {
      type: fieldType,
      description: f.labelText || f.placeholder || fieldName
    };
    if (f.required) required.push(fieldName);
    if (/email/i.test(fieldName) || f.type === 'email') {
      testPayload[fieldName] = 'agent-test@example.com';
    } else if (/url|website/i.test(fieldName) || f.type === 'url') {
      testPayload[fieldName] = 'https://example.com';
    } else if (fieldType === 'integer') {
      testPayload[fieldName] = 1;
    } else {
      testPayload[fieldName] = 'test_value';
    }
  });

  if (intent === 'add_to_cart') {
    if (!properties['quantity']) {
      properties['quantity'] = { type: 'integer', description: 'Quantity of items to add to cart' };
      testPayload['quantity'] = 1;
    }
  } else if (Object.keys(properties).length === 0) {
    properties['action'] = { type: 'string', description: 'Trigger action parameter' };
    testPayload['action'] = 'trigger';
  }

  const description =
    candidate.description ||
    (intent === 'add_to_cart'
      ? 'Adds the selected product and quantity to the cart on product pages'
      : intent === 'open_sign_in'
      ? `Navigates to the sign in / login portal on ${candidate.foundOnPageTitle || metadata.title}`
      : intent === 'open_sign_up'
      ? `Navigates to the sign up / registration portal on ${candidate.foundOnPageTitle || metadata.title}`
      : intent === 'get_started'
      ? `Navigates to the get started / onboarding page on ${candidate.foundOnPageTitle || metadata.title}`
      : intent === 'open_dashboard'
      ? `Navigates to the application dashboard portal on ${candidate.foundOnPageTitle || metadata.title}`
      : `Allows an AI agent to execute ${intent.replace(/_/g, ' ')} on ${candidate.foundOnPageTitle || candidate.foundOnPage || metadata.title}`);

  const implementation = isDeclarative
    ? `<!-- Declarative WebMCP Form Markup -->
<form action="${candidate.action || '#'}" method="${candidate.method || 'POST'}"
      toolname="${toolName}"
      tooldescription="Trigger ${intent} on ${metadata.title}">
${fields.map((f) => `  <input name="${f.name}" type="${f.type || 'text'}" toolparam="${f.name}" ${f.required ? 'required' : ''} />`).join('\n')}
</form>`
    : `// Imperative WebMCP Tool Registration
if ("modelContext" in navigator) {
  navigator.modelContext.registerTool({
    name: "${toolName}",
    description: "Executes ${intent} on ${metadata.title}",
    inputSchema: ${JSON.stringify({ type: 'object', properties, required }, null, 2)},
    async execute(params) {
      let el = document.querySelector(${JSON.stringify(candidate.selector)});
      if (!el) {
        el = Array.from(document.querySelectorAll('button, a, input[type="button"]'))
          .find(b => b.innerText && b.innerText.trim().includes(${JSON.stringify(candidate.buttonText || '')}));
      }
      if (el) {
        el.click();
        return { content: [{ type: "text", text: "Successfully triggered ${toolName}" }] };
      }
      throw new Error("Target element not found in active DOM");
    }
  });
}`;

  return {
    id: candidate.id,
    toolName,
    description,
    category: candidate.category,
    kind: candidate.kind || 'action',
    confidenceScore: 0.82,
    isStandaloneInput: candidate.isStandaloneInput || false,
    inputSchema: { type: 'object', properties, required },
    fields,
    implementation,
    testPayload,
    usage: { promptTokens: 0, candidatesTokens: 0, totalTokens: 0, isFallback: true }
  };
}

function cleanAndParseJson(rawText) {
  let text = (rawText || '').trim();
  if (text.startsWith('```')) {
    text = text.replace(/^```(?:json)?\s*\n?/, '').replace(/\n?```\s*$/, '');
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    try {
      const sanitized = text.replace(/:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/gs, (match, content) => {
        const escaped = content
          .replace(/\n/g, '\\n')
          .replace(/\r/g, '\\r')
          .replace(/\t/g, '\\t');
        return `: "${escaped}"`;
      });
      return JSON.parse(sanitized);
    } catch (err2) {
      throw err;
    }
  }
}

/**
 * Worker-compatible Gemini REST API synthesizer (zero Node SDK dependency).
 */
export async function synthesizeToolWithGemini(metadata, candidate, env = {}) {
  const apiKey = (env.GEMINI_API_KEY || '').trim();
  const model = (env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
  const thinkingBudget =
    env.THINKING_BUDGET !== undefined ? parseInt(env.THINKING_BUDGET, 10) : 0;

  if (!apiKey || apiKey === 'your_gemini_api_key_here' || apiKey.length <= 10) {
    return heuristicFallbackSynthesizer(metadata, candidate);
  }

  const prompt = buildSynthesisPrompt(metadata, candidate);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const generationConfig = {
    responseMimeType: 'application/json',
    temperature: 0.2
  };

  if (!model.includes('lite') && !Number.isNaN(thinkingBudget)) {
    generationConfig.thinkingConfig = { thinkingBudget };
  }

  const body = {
    systemInstruction: {
      parts: [{ text: WEBMCP_SYSTEM_INSTRUCTION }]
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: prompt }]
      }
    ],
    generationConfig
  };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 25000);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`HTTP ${res.status}: ${errText.slice(0, 200)}`);
    }

    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const rawParsed = cleanAndParseJson(rawText);
    const parsed = Array.isArray(rawParsed) ? rawParsed[0] || {} : rawParsed || {};

    parsed.id = parsed.id || candidate.id;
    parsed.toolName = parsed.toolName || candidate.likelyIntent || 'action_tool';
    parsed.usage = {
      promptTokens: data?.usageMetadata?.promptTokenCount || 0,
      candidatesTokens: data?.usageMetadata?.candidatesTokenCount || 0,
      totalTokens: data?.usageMetadata?.totalTokenCount || 0
    };
    parsed.fields = candidate.fields || candidate.associatedInputs || [];
    parsed.isStandaloneInput = candidate.isStandaloneInput || false;
    parsed.kind = candidate.kind || parsed.kind || 'action';
    parsed.extractedData = candidate.extractedData || {};

    return parsed;
  } catch (error) {
    clearTimeout(timeoutId);
    console.warn(`[Worker AI] Gemini API fallback for ${candidate.id}: ${error.message}`);
    const fallback = heuristicFallbackSynthesizer(metadata, candidate);
    fallback.usage = { promptTokens: 0, candidatesTokens: 0, totalTokens: 0, isFallback: true };
    return fallback;
  }
}
