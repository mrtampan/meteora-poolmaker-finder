// src/ui.js
import Table from 'cli-table3';
import pc from 'picocolors';

/**
 * Print welcome banner for interactive command mode
 */
export function printWelcomeBanner(botUsername = null) {
  console.log('\n' + pc.bold(pc.cyan('='.repeat(72))));
  console.log(pc.bold(pc.cyan('  🚀 SOLANA POOL FIRST TRANSACTION EXPLORER')));
  console.log(pc.bold(pc.cyan('='.repeat(72))));
  if (botUsername) {
    console.log(`  ${pc.bold('Telegram Console :')} ${pc.green(`Active (@${botUsername})`)}`);
  } else {
    console.log(`  ${pc.bold('Telegram Console :')} ${pc.dim('Disabled (Set TELEGRAM_TOKEN in .env to enable)')}`);
  }
  console.log(pc.cyan('-'.repeat(72)));
  console.log(pc.white('  Type a command in terminal or Telegram:'));
  console.log(`    ${pc.bold(pc.green('/scan <tokenaddress>'))}  ${pc.white('- Scan Meteora pools for a token (or GMGN URL) & list creators')}`);
  console.log(`    ${pc.bold(pc.cyan('/pool <pooladdress>'))}   ${pc.white('- Scan initial genesis transaction & pool creator')}`);
  console.log(`    ${pc.bold(pc.blue('<tokenaddress|gmgn_url>'))}  ${pc.white('- Paste directly (no command): default token scan')}`);
  console.log(`    ${pc.bold(pc.blue('/help'))}                 ${pc.dim('- Show command guide')}`);
  console.log(`    ${pc.bold(pc.magenta('/clear'))}                ${pc.dim('- Clear terminal screen')}`);
  console.log(`    ${pc.bold(pc.red('/exit'))}                 ${pc.dim('- Exit application')}`);
  console.log(pc.cyan('-'.repeat(72)) + '\n');
}

/**
 * Print command guide / help
 */
export function printHelp() {
  console.log('\n' + pc.bold(pc.cyan('Command Guide:')));
  console.log(`  ${pc.bold(pc.green('/scan <tokenaddress|gmgn_url>'))}`);
  console.log(`      Fetch all Meteora pools for a token mint address (or GMGN URL) and list their creators.`);
  console.log(`      Optional minimum TVL filter: ${pc.bold('--tvl=<usd>')} or ${pc.bold('tvl <usd>')} (supports k/m/b suffix).`);
  console.log(`      Default min TVL is ${pc.bold('$10K')}; use ${pc.bold('--tvl 0')} to scan all pools.`);
  console.log(`      Valid genesis results are saved to ${pc.bold('state-data.json')}.`);
  console.log(`      Example: ${pc.dim('/scan JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN --tvl 1k')}\n`);
  console.log(`  ${pc.bold(pc.cyan('/pool <pooladdress>'))}`);
  console.log(`      Scan a single Solana pool address to find its genesis transaction and creator.`);
  console.log(`      Scan results are automatically saved to ${pc.bold('state-data.json')}.`);
  console.log(`      Example: ${pc.dim('/pool xg71xrhn7MEj5akrZGteuYeiTLbBzyNCpBn69bRYd5a')}\n`);
  console.log(`  ${pc.bold(pc.blue('<tokenaddress|gmgn_url>'))}`);
  console.log(`      Paste a token address or GMGN URL directly (without /scan or /pool).`);
  console.log(`      Defaults to a Meteora token pool scan. Optional ${pc.bold('--tvl <usd>')} filter is supported.`);
  console.log(`      Example: ${pc.dim('JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN --tvl 1k')}\n`);
  console.log(`  ${pc.bold(pc.magenta('/clear'))}`);
  console.log(`      Clear terminal screen.\n`);
  console.log(`  ${pc.bold(pc.red('/exit'))} or ${pc.bold(pc.red('/quit'))}`);
  console.log(`      Exit application.\n`);
}

/**
 * Print decorative pool header
 */
export function printPoolHeader(poolInfo, rpcEndpoint) {
  console.log('\n' + pc.bold(pc.cyan('='.repeat(72))));
  console.log(pc.bold(pc.cyan(`  SOLANA POOL FIRST TRANSACTION EXPLORER`)));
  console.log(pc.bold(pc.cyan('='.repeat(72))));

  console.log(`  ${pc.bold('Pool Address :')} ${pc.yellow(poolInfo.address)}`);
  console.log(`  ${pc.bold('Pair / Token :')} ${pc.green(pc.bold(poolInfo.pairName))} (${pc.magenta(poolInfo.dex)})`);
  console.log(`  ${pc.bold('Explorer URL :')} ${pc.blue(poolInfo.url)}`);
  console.log(`  ${pc.bold('RPC Endpoint :')} ${pc.dim(rpcEndpoint)}`);
  console.log(pc.cyan('-'.repeat(72)) + '\n');
}

/**
 * Render clean result table containing:
 * - Signature
 * - Address By
 * - Pair / Token
 * - Status
 * - Time Formatted
 */
export function renderTable(transactions, poolInfo = null) {
  const table = new Table({
    head: [
      pc.bold(pc.white('#')),
      pc.bold(pc.white('Signature')),
      pc.bold(pc.white('Address By')),
      pc.bold(pc.white('Pair / Token')),
      pc.bold(pc.white('Status')),
      pc.bold(pc.white('Time Formatted'))
    ],
    colWidths: [5, 46, 46, 22, 12, 20],
    style: {
      head: [],
      border: ['gray']
    }
  });

  const list = Array.isArray(transactions) ? transactions : [transactions];
  const defaultPair = poolInfo?.pairName || 'Unknown';
  const defaultToken = poolInfo?.baseToken?.name || poolInfo?.baseToken?.symbol || '';

  list.forEach((tx, i) => {
    const num = pc.dim(String(i + 1));
    const sig = pc.cyan(tx.signature);
    const addr = pc.yellow(tx.address_by || tx.signer || 'Unknown');
    const pair = pc.green(tx.pair_name || defaultPair);
    const token = (tx.token_name || defaultToken) ? pc.dim(` (${tx.token_name || defaultToken})`) : '';
    const status = (tx.status === 'SUCCESS' || tx.success) ? pc.green('✓ SUCCESS') : pc.red('✗ FAILED');
    const time = pc.white(tx.timeFormatted || tx.timeformatted || 'N/A');
    table.push([num, sig, addr, `${pair}${token}`, status, time]);
  });

  return table.toString();
}

/**
 * Formats a USD value in compact notation (e.g. $1.2K, $45.6K, $3.1M).
 */
export function formatUsd(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'N/A';
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(2)}`;
}

/**
 * Print header for token scan results
 */
export function printTokenScanHeader(tokenAddress, poolCount, rpcEndpoint, tvlFilter = null) {
  console.log('\n' + pc.bold(pc.cyan('='.repeat(72))));
  console.log(pc.bold(pc.cyan('  METEORA TOKEN POOLS & CREATORS EXPLORER')));
  console.log(pc.bold(pc.cyan('='.repeat(72))));
  console.log(`  ${pc.bold('Token Address :')} ${pc.yellow(tokenAddress)}`);
  console.log(`  ${pc.bold('Pools Found   :')} ${pc.green(pc.bold(String(poolCount)))}`);
  if (tvlFilter?.minTvl != null) {
    const skipped = tvlFilter.skipped > 0 ? pc.dim(` (${tvlFilter.skipped} skipped, total found ${tvlFilter.totalFound})`) : '';
    console.log(`  ${pc.bold('Min TVL Filter:')} ${pc.green(`>= ${formatUsd(tvlFilter.minTvl)}`)}${skipped}`);
  }
  console.log(`  ${pc.bold('RPC Endpoint  :')} ${pc.dim(rpcEndpoint)}`);
  console.log(pc.cyan('-'.repeat(72)) + '\n');
}

/**
 * Render table of Meteora pools and their creator addresses
 */
export function renderTokenScanTable(entries) {
  const table = new Table({
    head: [
      pc.bold(pc.white('#')),
      pc.bold(pc.white('Pool Address')),
      pc.bold(pc.white('DEX')),
      pc.bold(pc.white('Pair')),
      pc.bold(pc.white('TVL')),
      pc.bold(pc.white('Creator (Address By)')),
      pc.bold(pc.white('Status'))
    ],
    colWidths: [5, 46, 18, 20, 10, 46, 12],
    style: {
      head: [],
      border: ['gray']
    }
  });

  entries.forEach((entry, i) => {
    const num = pc.dim(String(i + 1));
    const poolAddr = pc.cyan(entry.poolAddress);
    const dex = pc.magenta(entry.dex || 'Meteora');
    const pair = pc.green(entry.pairName || 'Unknown');
    const tvl = pc.white(formatUsd(entry.tvl));
    const creator = entry.resultItem?.address_by || 'Unknown';
    const creatorCell = creator === 'Unknown' || creator === 'Not Found'
      ? pc.red(creator)
      : pc.yellow(creator);
    const status = entry.resultItem?.status === 'SUCCESS'
      ? pc.green('✓ SUCCESS')
      : pc.red('✗ FAILED');

    table.push([num, poolAddr, dex, pair, tvl, creatorCell, status]);
  });

  return table.toString();
}

/**
 * Print deduplicated list of pool creator addresses
 */
export function printCreatorSummary(creators) {
  console.log('\n' + pc.bold(pc.cyan(`Unique Pool Creators (${creators.length}):`)));
  if (creators.length === 0) {
    console.log(pc.yellow('  No creator addresses could be resolved.\n'));
    return;
  }

  creators.forEach((creator, idx) => {
    const poolLabel = creator.count === 1 ? 'pool' : 'pools';
    console.log(
      `  ${pc.dim(`${idx + 1}.`)} ${pc.yellow(pc.bold(creator.address))} ${pc.dim(`(${creator.count} ${poolLabel})`)}`
    );
  });
  console.log('');
}
