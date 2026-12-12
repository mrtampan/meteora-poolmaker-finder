// src/prompt.js
import * as readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { PublicKey } from '@solana/web3.js';
import pc from 'picocolors';
import { printWelcomeBanner, printHelp } from './ui.js';

/**
 * Validates whether a string is a valid Solana Base58 public key.
 */
export function isValidSolanaAddress(address) {
  if (!address || typeof address !== 'string') return false;
  try {
    new PublicKey(address.trim());
    return true;
  } catch {
    return false;
  }
}

/**
 * Decodes a GMGN Solana token URL and extracts only the Solana token address.
 * Supports formats like:
 * - https://gmgn.ai/sol/token/<address>?ref=...
 * - https://gmgn.ai/sol/token/<ref>_<address>
 * - gmgn.ai/sol/token/<address>
 * Returns the valid Solana address string, or null if not a valid GMGN Solana token URL.
 */
export function decodeGmgnUrl(input) {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  let urlString = trimmed;
  if (/^(www\.)?gmgn\.ai\//i.test(urlString)) {
    urlString = `https://${urlString}`;
  }

  let parsed;
  try {
    parsed = new URL(urlString);
  } catch {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase();
  if (hostname !== 'gmgn.ai' && hostname !== 'www.gmgn.ai') {
    return null;
  }

  const match = parsed.pathname.match(/^\/sol\/token\/([^/]+)/i);
  if (!match || !match[1]) {
    return null;
  }

  let candidate = match[1].trim();
  if (candidate.includes('_')) {
    candidate = candidate.split('_').pop();
  }

  return isValidSolanaAddress(candidate) ? candidate : null;
}

/**
 * Validates whether a string is a valid GMGN Solana token URL.
 */
export function isValidGmgnUrl(url) {
  return decodeGmgnUrl(url) !== null;
}

/**
 * Parses a numeric TVL value with optional k/m/b suffix (e.g. "500", "10k", "1.5m").
 * Returns the value in USD or null when invalid.
 */
function parseTvlValue(raw) {
  if (raw === null || raw === undefined) return null;
  const match = /^([\d.,]+)\s*([kmb])?$/i.exec(String(raw).trim());
  if (!match) return null;

  let value = parseFloat(match[1].replace(/,/g, ''));
  if (!Number.isFinite(value)) return null;

  const suffix = (match[2] || '').toLowerCase();
  if (suffix === 'k') value *= 1_000;
  else if (suffix === 'm') value *= 1_000_000;
  else if (suffix === 'b') value *= 1_000_000_000;

  return value >= 0 ? value : null;
}

/**
 * Extracts an optional minimum TVL filter from raw user input.
 * Supported suffixes: --tvl=100, tvl=100, --tvl 100, tvl 100, min-tvl=1.5k (values support k/m/b).
 * Returns { target, minTvl } where minTvl is null when no valid TVL filter is present.
 */
export function extractTvlOption(raw) {
  const text = (raw || '').trim();
  if (!text) return { target: '', minTvl: null };

  const patterns = [
    /(?:^|\s)(?:--)?min[-_]?tvl\s*=\s*("[^"]+"|\S+)/i,
    /(?:^|\s)(?:--)?tvl\s*=\s*("[^"]+"|\S+)/i,
    /(?:^|\s)(?:--)?min[-_]?tvl\s+(\S+)\s*$/i,
    /(?:^|\s)(?:--)?tvl\s+(\S+)\s*$/i
  ];

  let target = text;
  let minTvl = null;

  for (const pattern of patterns) {
    const match = pattern.exec(target);
    if (!match) continue;

    const value = parseTvlValue(match[1]);
    if (value === null) continue;

    minTvl = value;
    target = target.replace(match[0], ' ').replace(/\s+/g, ' ').trim();
    break;
  }

  return { target, minTvl };
}

/**
 * Starts interactive CLI command loop.
 * Users can type /scan <tokenaddress>, /pool <pooladdress>, /help, /clear, /exit
 */
export async function startInteractiveCli(handlers, options = {}) {
  const onTokenScan = typeof handlers === 'function' ? handlers : handlers?.onTokenScan;
  const onPoolScan = typeof handlers === 'function' ? handlers : handlers?.onPoolScan;
  const botUsername = options.botUsername || null;
  printWelcomeBanner(botUsername);

  const rl = readline.createInterface({ input, output });

  const sigintHandler = () => {
    console.log(pc.cyan('\n\nThank you, goodbye! 👋\n'));
    process.exit(0);
  };
  process.on('SIGINT', sigintHandler);

  try {
    while (true) {
      let answer;
      try {
        answer = await rl.question(pc.bold(pc.cyan('solana-pool-tx > ')));
      } catch {
        // Stream closed or interrupted
        break;
      }

      if (answer === null || answer === undefined) break;

      const line = answer.trim();
      if (!line) continue;

      const lower = line.toLowerCase();

      // Exit commands
      if (lower === '/exit' || lower === '/quit' || lower === 'exit' || lower === 'quit') {
        console.log(pc.cyan('\nThank you, goodbye! 👋\n'));
        break;
      }

      // Help command
      if (lower === '/help' || lower === 'help') {
        printHelp();
        continue;
      }

      // Clear terminal
      if (lower === '/clear' || lower === 'clear') {
        console.clear();
        printWelcomeBanner(botUsername);
        continue;
      }

      // /scan <tokenaddress> [--tvl <usd>] command
      if (line === '/scan' || line.startsWith('/scan ')) {
        const rawArgs = line.replace(/^\/scan\s*/i, '').trim();
        const { target: rawTarget, minTvl } = extractTvlOption(rawArgs);

        if (!rawTarget) {
          console.log(pc.yellow('\n⚠️  Warning: Token address is required!'));
          console.log(pc.white('   Format: ') + pc.bold(pc.green('/scan <tokenaddress|gmgn_url>')));
          console.log(pc.dim('   Example: ') + pc.cyan('/scan JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN --tvl 1k\n'));
          continue;
        }

        const decodedGmgn = decodeGmgnUrl(rawTarget);
        const target = decodedGmgn || rawTarget;

        if (decodedGmgn) {
          console.log(pc.blue(`\nℹ️  Decoded GMGN URL -> Token Address: ${pc.bold(decodedGmgn)}`));
        }

        if (!isValidSolanaAddress(target)) {
          console.log(pc.red(`\n❌ Error: Address '${rawTarget}' is not a valid Solana address!`));
          console.log(pc.dim('   Solana address must be Base58 encoded (32-44 characters).\n'));
          continue;
        }

        const scanOptions = minTvl !== null ? { tvl: minTvl } : {};
        try {
          await onTokenScan(target, scanOptions);
        } catch (err) {
          console.error(pc.red(`\n❌ Error while scanning token: ${err.message}\n`));
        }
        continue;
      }

      // /pool <pooladdress> command
      if (line === '/pool' || line.startsWith('/pool ')) {
        const target = line.replace(/^\/pool\s*/i, '').trim();

        if (!target) {
          console.log(pc.yellow('\n⚠️  Warning: Pool address is required!'));
          console.log(pc.white('   Format: ') + pc.bold(pc.cyan('/pool <pooladdress>')));
          console.log(pc.dim('   Example: ') + pc.cyan('/pool xg71xrhn7MEj5akrZGteuYeiTLbBzyNCpBn69bRYd5a\n'));
          continue;
        }

        if (!isValidSolanaAddress(target)) {
          console.log(pc.red(`\n❌ Error: Address '${target}' is not a valid Solana address!`));
          console.log(pc.dim('   Solana address must be Base58 encoded (32-44 characters).\n'));
          continue;
        }

        try {
          await onPoolScan(target);
        } catch (err) {
          console.error(pc.red(`\n❌ Error while scanning pool: ${err.message}\n`));
        }
        continue;
      }

      // GMGN token URL pasted without command prefix
      if (isValidGmgnUrl(line)) {
        const decodedGmgn = decodeGmgnUrl(line);
        console.log(pc.blue(`\nℹ️  Detected GMGN URL, decoded token address: ${pc.bold(decodedGmgn)}`));
        console.log(pc.blue(`ℹ️  Starting token scan...`));
        try {
          await onTokenScan(decodedGmgn);
        } catch (err) {
          console.error(pc.red(`\n❌ Error while scanning token: ${err.message}\n`));
        }
        continue;
      }

      // Direct address pasted without command prefix
      if (isValidSolanaAddress(line)) {
        console.log(pc.blue(`\nℹ️  Detected Solana address without /pool prefix, starting pool scan...`));
        try {
          await onPoolScan(line);
        } catch (err) {
          console.error(pc.red(`\n❌ Error while scanning: ${err.message}\n`));
        }
        continue;
      }

      // Unrecognized input
      console.log(pc.red(`\n❌ Invalid command: "${line}"`));
      console.log(pc.yellow(`   Type `) + pc.bold(pc.green('/scan <tokenaddress>')) + pc.yellow(` or `) + pc.bold(pc.cyan('/pool <pooladdress>')) + pc.yellow(`.`));
      console.log(pc.dim(`   Type /help to view available commands.\n`));
    }
  } finally {
    process.removeListener('SIGINT', sigintHandler);
    rl.close();
  }
}

/**
 * Resolves a pool address either from CLI input or returns null.
 */
export async function resolvePoolAddress(providedAddress) {
  if (providedAddress && typeof providedAddress === 'string') {
    const trimmed = providedAddress.trim();
    if (isValidSolanaAddress(trimmed)) {
      return trimmed;
    }
  }
  return null;
}
