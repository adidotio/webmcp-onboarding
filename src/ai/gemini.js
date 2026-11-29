import { GoogleGenAI } from '@google/genai';
import { config } from '../config.js';
import { WEBMCP_SYSTEM_INSTRUCTION, buildSynthesisPrompt } from './prompt.js';

let aiClient = null;

function getAiClient() {
  if (!aiClient && config.hasValidApiKey()) {
    aiClient = new GoogleGenAI({ apiKey: config.geminiApiKey });
  }
  return aiClient;
}

/**
 * Heuristic fallback generator when GEMINI_API_KEY is not yet configured.
 */
function heuristicFallbackSynthesizer(metadata, candidate) {
  const isAnswer = candidate.kind === 'answer';
  const isDeclarative = candidate.category === 'declarative';
  const intent = candidate.likelyIntent || 'action';
  const cleanButton = (candidate.buttonText || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const toolName = candidate.toolName
    || (intent === 'add_to_cart' ? 'add_to_cart' : intent === 'checkout' ? 'checkout' : (cleanButton && cleanButton.length <= 25 && cleanButton.length >= 3 ? cleanButton : intent));

  if (isAnswer) {
    const isAskSite = candidate.likelyIntent === 'ask_site';
    const dataSample = candidate.extractedData || {};
    const description = candidate.description || `Retrieves structured ${intent.replace(/_/g, ' ')} from ${metadata.title}`;
    const testPayload = isAskSite ? { question: 'features and pricing' } : { filter: 'all' };
    const properties = isAskSite ? {
      question: { type: 'string', description: 'Question or search query about the website' }
    } : {
      filter: { type: 'string', description: 'Optional filter or category' }
    };
    const required = isAskSite ? ['question'] : [];

    let implementation = '';
    if (isAskSite) {
      implementation = `// Global WebMCP ask_site Tool Registration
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
}`;
    } else {
      implementation = `// WebMCP Answer/Query Tool Registration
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
      // Returns structured site data directly to agent
      return ${JSON.stringify(dataSample, null, 2)};
    }
  });
}`;
    }

    return {
      id: candidate.id,
      toolName,
      description,
      category: 'imperative',
      kind: 'answer',
      confidenceScore: 0.95,
      inputSchema: {
        type: 'object',
        properties,
        required
      },
      fields: [],
      implementation,
      testPayload,
      extractedData: dataSample,
      foundOnPage: candidate.foundOnPage || '/',
      foundOnPageScope: candidate.foundOnPageScope || candidate.foundOnPage || '/',
      isSiteWide: Boolean(candidate.isSiteWide),
      selector: candidate.selector || '',
      sourcePageUrl: candidate.sourcePageUrl || null,
      allPages: candidate.allPages || [candidate.foundOnPage || '/'],
      usage: {
        promptTokens: 0,
        candidatesTokens: 0,
        totalTokens: 0,
        isFallback: true
      }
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

  const description = candidate.description || (intent === 'add_to_cart'
    ? 'Adds the selected product and quantity to the cart on product pages'
    : `Allows an AI agent to execute ${intent.replace(/_/g, ' ')} on ${candidate.foundOnPageTitle || candidate.foundOnPage || metadata.title}`);

  let implementation = '';
  if (isDeclarative) {
    implementation = `<!-- Declarative WebMCP Form Markup -->
<form action="${candidate.action || '#'}" method="${candidate.method || 'POST'}"
      toolname="${toolName}"
      tooldescription="Trigger ${intent} on ${metadata.title}">
${fields.map((f) => `  <input name="${f.name}" type="${f.type || 'text'}" toolparam="${f.name}" ${f.required ? 'required' : ''} />`).join('\n')}
</form>`;
  } else {
    implementation = `// Imperative WebMCP Tool Registration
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
  }

  return {
    id: candidate.id,
    toolName,
    description,
    category: candidate.category,
    kind: candidate.kind || 'action',
    confidenceScore: 0.82,
    isStandaloneInput: candidate.isStandaloneInput || false,
    inputSchema: {
      type: 'object',
      properties,
      required
    },
    fields,
    implementation,
    testPayload,
    foundOnPage: candidate.foundOnPage || '/',
    foundOnPageScope: candidate.foundOnPageScope || candidate.foundOnPage || '/',
    isSiteWide: Boolean(candidate.isSiteWide),
    selector: candidate.selector || '',
    sourcePageUrl: candidate.sourcePageUrl || null,
    allPages: candidate.allPages || [candidate.foundOnPage || '/'],
    usage: {
      promptTokens: 0,
      candidatesTokens: 0,
      totalTokens: 0,
      isFallback: true
    }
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
    // Attempt to sanitize unescaped newlines/tabs inside string values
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
 * Synthesizes a raw candidate into a typed WebMCP tool using Gemini 3.5 Flash.
 */
export async function synthesizeWebMCPTool(metadata, candidate) {
  if (!config.hasValidApiKey()) {
    console.log(`[AI] GEMINI_API_KEY not provided. Using structured heuristic synthesizer for ${candidate.id}`);
    return heuristicFallbackSynthesizer(metadata, candidate);
  }

  const ai = getAiClient();
  const prompt = buildSynthesisPrompt(metadata, candidate);

  try {
    // 30-second timeout wrapper to allow complex schema synthesis during API latency spikes
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Gemini API call timed out after 30s')), 30000)
    );

    const genConfig = {
      systemInstruction: WEBMCP_SYSTEM_INSTRUCTION,
      responseMimeType: 'application/json',
      temperature: 0.2
    };

    // Google API returns 400 INVALID_ARGUMENT if thinkingConfig is sent to models that do not support thinking (such as -lite models)
    if (!config.geminiModel.includes('lite') && typeof config.thinkingBudget === 'number') {
      genConfig.thinkingConfig = {
        thinkingBudget: config.thinkingBudget
      };
    }

    const apiPromise = ai.models.generateContent({
      model: config.geminiModel,
      contents: prompt,
      config: genConfig
    });

    const response = await Promise.race([apiPromise, timeoutPromise]);
    const text = typeof response.text === 'function' ? response.text() : response.text;
    const rawParsed = cleanAndParseJson(text);
    const parsed = Array.isArray(rawParsed) ? (rawParsed[0] || {}) : (rawParsed || {});
    parsed.id = parsed.id || candidate.id;
    parsed.toolName = parsed.toolName || candidate.likelyIntent || 'action_tool';
    
    // Attach token usage metadata from Gemini response
    parsed.usage = {
      promptTokens: response.usageMetadata?.promptTokenCount || 0,
      candidatesTokens: response.usageMetadata?.candidatesTokenCount || 0,
      totalTokens: response.usageMetadata?.totalTokenCount || 0
    };
    parsed.fields = candidate.fields || candidate.associatedInputs || [];
    parsed.isStandaloneInput = candidate.isStandaloneInput || false;
    parsed.kind = candidate.kind || parsed.kind || 'action';
    parsed.extractedData = candidate.extractedData || {};
    parsed.foundOnPage = candidate.foundOnPage || '/';
    parsed.foundOnPageScope = candidate.foundOnPageScope || candidate.foundOnPage || '/';
    parsed.isSiteWide = Boolean(candidate.isSiteWide);
    parsed.selector = candidate.selector || parsed.selector || '';
    parsed.sourcePageUrl = candidate.sourcePageUrl || null;
    parsed.allPages = candidate.allPages || [candidate.foundOnPage || '/'];
    
    return parsed;
  } catch (error) {
    console.warn(`[AI] Warning: Gemini API (${error.message}). Using structured fallback for ${candidate.id}.`);
    const fallback = heuristicFallbackSynthesizer(metadata, candidate);
    fallback.usage = { promptTokens: 0, candidatesTokens: 0, totalTokens: 0, isFallback: true };
    return fallback;
  }
}
