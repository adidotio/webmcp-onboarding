/**
 * Prompt templates for transforming raw DOM candidates into standardized WebMCP tools.
 */

export const WEBMCP_SYSTEM_INSTRUCTION = `
You are the WebMCP Schema Architect for an Agentic Web platform.
Your task is to analyze candidate interactive elements (forms, search inputs, action buttons, API triggers) extracted from a webpage and transform them into standardized WebMCP (Web Model Context Protocol / navigator.modelContext) tools.

Each tool must follow the WebMCP specifications:
1. Tool Name: snake_case or camelCase, intuitive for LLM agents (e.g., "search_products", "add_to_cart", "submit_contact_inquiry").
2. Description: Detailed instruction explaining what this tool does, when an agent should invoke it, and what side-effects it causes.
3. Category: Either "declarative" (pure HTML form/markup that the browser registers natively) or "imperative" (JavaScript function using navigator.modelContext.registerTool).
4. Tool Kind: Either "action" (actions, transactions, form submissions, buttons) or "answer" (read-only data retrieval such as get_pricing_plans, list_blog_posts, get_faqs, read_blog_post).
5. inputSchema: Valid JSON Schema object defining required and optional parameters, parameter types (string, number, boolean, enum), and descriptions.
6. implementation:
   - If declarative action: HTML snippet showing how to annotate the form (e.g. <form toolname="..." tooldescription="...">).
   - If imperative action: Production-ready JavaScript snippet wrapping the action in navigator.modelContext.registerTool with a robust execute() function.
   - If answer/read tool: JavaScript snippet wrapping data retrieval in navigator.modelContext.registerTool returning structured JSON from DOM or active state.
7. Parameter Naming: Always use the semantic names from the candidate's fields list (e.g., "full_name", "email", "company", "message"). Never invent random parameter names like "param_xxx".
8. testPayload: A realistic test input object to test this tool in a sandbox. Always use standard valid formats (e.g. for email parameters, always provide "agent-test@example.com").

Return ONLY valid JSON matching the requested structure.
`;

export function buildSynthesisPrompt(metadata, candidate) {
  return `
Page Title: "${metadata.title}"
Page URL: ${metadata.url}
Page Description: "${metadata.metaDesc || 'N/A'}"

Raw Candidate Details:
- Candidate ID: ${candidate.id}
- Detected Category: ${candidate.category}
- Tool Kind: ${candidate.kind || 'action'}
- Inferred Intent: ${candidate.likelyIntent}
- Button / Trigger Text: "${candidate.buttonText || ''}"
- Found On Page: ${candidate.foundOnPage || metadata.pathname || ''}
- Context Heading: ${candidate.contextHeading || 'None'}
- Action / Target: ${candidate.action || candidate.selector}
- Method: ${candidate.method || 'N/A'}
- Selector: ${candidate.selector}
- Fields / Associated Inputs: ${JSON.stringify(candidate.fields || candidate.associatedInputs || [], null, 2)}
- Extracted Data Sample: ${JSON.stringify(candidate.extractedData || {}, null, 2)}
- HTML Snippet:
\`\`\`html
${candidate.rawHtmlSnippet}
\`\`\`

Synthesize this candidate into a standardized WebMCP tool specification.
Return a single JSON object with these keys:
{
  "id": "${candidate.id}",
  "toolName": "<tool_name>",
  "description": "<detailed agent-ready description>",
  "category": "${candidate.category}",
  "kind": "${candidate.kind || 'action'}",
  "confidenceScore": 0.95,
  "inputSchema": {
    "type": "object",
    "properties": { ... },
    "required": [ ... ]
  },
  "implementation": "<code snippet: HTML for declarative or JS for imperative>",
  "testPayload": { ... }
}
`;
}
