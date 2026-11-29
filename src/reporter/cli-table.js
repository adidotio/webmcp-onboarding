/**
 * Renders high-visibility terminal summary reports.
 */

export function printCliSummary(metadata, toolsWithVerification) {
  const line = '═'.repeat(75);
  const subline = '─'.repeat(75);

  console.log(`\n${line}`);
  console.log(` 🤖 WEBMCP SCANNER REPORT: ${metadata.title || metadata.url}`);
  console.log(` URL: ${metadata.url}`);
  console.log(line);

  let verifiedCount = 0;
  let declarativeCount = 0;
  let imperativeCount = 0;

  let totalPromptTokens = 0;
  let totalCandidatesTokens = 0;
  let totalTokens = 0;
  let totalAiRequests = 0;

  toolsWithVerification.forEach((item, index) => {
    const { tool, verification } = item;
    if (tool.category === 'declarative') declarativeCount++;
    else imperativeCount++;

    if (tool.usage) {
      totalPromptTokens += tool.usage.promptTokens || 0;
      totalCandidatesTokens += tool.usage.candidatesTokens || 0;
      totalTokens += tool.usage.totalTokens || 0;
      if (!tool.usage.isFallback && tool.usage.totalTokens > 0) totalAiRequests++;
    }

    const isVerified = verification?.status === 'VERIFIED';
    if (isVerified) verifiedCount++;

    const statusBadge = isVerified
      ? '✅ VERIFIED'
      : verification?.status === 'PARTIAL'
      ? '⚠️ PARTIAL'
      : '❌ FAILED';

    const categoryBadge = tool.category.toUpperCase();
    const tokenInfo = tool.usage?.totalTokens ? ` [${tool.usage.totalTokens} tokens]` : '';

    console.log(`\n[${index + 1}] ${tool.toolName} (${categoryBadge}) - ${statusBadge}${tokenInfo}`);
    console.log(`    Description : ${tool.description}`);
    console.log(`    Parameters  : ${Object.keys(tool.inputSchema?.properties || {}).join(', ') || 'none'}`);
    if (verification?.logs?.length) {
      console.log(`    Check Log   : ${verification.logs[0]}`);
    }
  });

  const totalCostUsd = ((totalPromptTokens / 1_000_000) * 0.075) + ((totalCandidatesTokens / 1_000_000) * 0.30);

  console.log(`\n${subline}`);
  console.log(` SUMMARY & TOKEN USAGE:`);
  console.log(` • Total Tools Detected: ${toolsWithVerification.length}`);
  console.log(` • Declarative Forms   : ${declarativeCount}`);
  console.log(` • Imperative Actions  : ${imperativeCount}`);
  console.log(` • Verification Rate   : ${verifiedCount}/${toolsWithVerification.length} (${Math.round((verifiedCount / (toolsWithVerification.length || 1)) * 100)}%)`);
  console.log(` • AI Requests Made    : ${totalAiRequests}`);
  console.log(` • Total Tokens Used   : ${totalTokens.toLocaleString()} (${totalPromptTokens.toLocaleString()} in / ${totalCandidatesTokens.toLocaleString()} out)`);
  console.log(` • Estimated Scan Cost : ${totalCostUsd < 0.0001 ? '< $0.0001' : '$' + totalCostUsd.toFixed(4)} USD`);
  console.log(`${line}\n`);
}
