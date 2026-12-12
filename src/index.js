#!/usr/bin/env node

// src/index.js
import { Command, InvalidArgumentError } from 'commander';
import pc from 'picocolors';
import { startInteractiveCli, extractTvlOption } from './prompt.js';
import { TelegramBotClient } from './telegram.js';
import { executePoolScan, executeTokenScan } from './scanner.js';

export { executePoolScan, executeTokenScan, executePoolScan as executeScan };

const program = new Command();

function parseTvlOption(value) {
  const parsed = extractTvlOption(`tvl=${value}`).minTvl;
  if (parsed === null) {
    throw new InvalidArgumentError('Invalid TVL value. Example: 500, 1k, 1.5m');
  }
  return parsed;
}

program
  .name('solana-pool-tx')
  .description('Solana Pool First Transaction Explorer - Scan Meteora token pools or single pool genesis creators')
  .version('1.0.0');

program
  .argument('[args...]', 'Command like /scan <tokenaddress> or /pool <pooladdress>')
  .option('-t, --token <address>', 'Specify token address for Meteora pool scan')
  .option('-p, --pool <address>', 'Specify pool address via option')
    .option('-o, --output <file>', 'JSON output file path', 'state-data.json')
    .option('-r, --rpc <url>', 'Custom Solana RPC URL (Alchemy, Helius, QuickNode, etc.)')
    .option('--tvl <usd>', 'Minimum pool TVL in USD for /scan (default 10k, 0 disables; supports k/m/b)', parseTvlOption)
    .option('-d, --daemon', 'Run in background daemon mode (for PM2 / VPS)')
  .action(async (args, options) => {
    let tokenTarget = options.token || null;
    let poolTarget = options.pool || null;

    if (!tokenTarget && !poolTarget && args && args.length > 0) {
      const cmd = args[0];

      if (cmd === '/scan' || cmd.startsWith('/scan')) {
        const rest = cmd === '/scan'
          ? (args[1] || '')
          : args.join(' ').replace(/^\/scan\s*/i, '').trim();
        tokenTarget = rest || null;

        if (!tokenTarget) {
          console.log(pc.yellow('\n⚠️  Warning: Token address is required!'));
          console.log(pc.white('   Format: ') + pc.bold(pc.green('/scan <tokenaddress>')));
          console.log(pc.dim('   Example: ') + pc.cyan('node src/index.js /scan JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN\n'));
          process.exit(1);
        }
      } else if (cmd === '/pool' || cmd.startsWith('/pool')) {
        const rest = cmd === '/pool'
          ? (args[1] || '')
          : args.join(' ').replace(/^\/pool\s*/i, '').trim();
        poolTarget = rest || null;

        if (!poolTarget) {
          console.log(pc.yellow('\n⚠️  Warning: Pool address is required!'));
          console.log(pc.white('   Format: ') + pc.bold(pc.cyan('/pool <pooladdress>')));
          console.log(pc.dim('   Example: ') + pc.cyan('node src/index.js /pool xg71xrhn7MEj5akrZGteuYeiTLbBzyNCpBn69bRYd5a\n'));
          process.exit(1);
        }
      } else {
        tokenTarget = cmd;
      }
    }

    // Execute direct CLI command if token or pool target was provided
    if (tokenTarget) {
      const res = await executeTokenScan(tokenTarget, options);
      process.exit(res ? 0 : 1);
    }

    if (poolTarget) {
      const res = await executePoolScan(poolTarget, options);
      process.exit(res ? 0 : 1);
    }

    const isDaemon = Boolean(options.daemon || process.env.pm_id !== undefined || process.env.PM2_HOME !== undefined);

    const scanHandlers = {
      onTokenScan: async (target, extraOptions = {}) => executeTokenScan(target, { ...options, ...extraOptions }),
      onPoolScan: async (target, extraOptions = {}) => executePoolScan(target, { ...options, ...extraOptions })
    };

    // Optional background Telegram Bot listener if TELEGRAM_TOKEN is set
    let tgBot = null;
    let botUsername = null;
    if (process.env.TELEGRAM_TOKEN) {
      try {
        tgBot = new TelegramBotClient(process.env.TELEGRAM_TOKEN, {
          allowedChatId: process.env.TELEGRAM_CHAT_ID
        });
        const me = await tgBot.getMe();
        botUsername = me.username;
        tgBot.startPolling(scanHandlers);
      } catch (err) {
        console.warn(pc.yellow(`[Telegram Warning] Could not connect Telegram bot (${err.message})`));
      }
    }

    // If running in daemon mode (PM2 / VPS)
    if (isDaemon) {
      console.log('\n' + pc.bold(pc.cyan('='.repeat(72))));
      console.log(pc.bold(pc.cyan('  🤖 SOLANA POOL EXPLORER - PM2 DAEMON MODE')));
      console.log(pc.bold(pc.cyan('='.repeat(72))));
      if (botUsername) {
        console.log(`  ✓ Telegram Bot : ${pc.green(pc.bold('@' + botUsername))}`);
        console.log(`  ✓ Status       : ${pc.green('Online and listening for /scan & /pool commands')}`);
      } else {
        console.log(`  ⚠️ Telegram Bot : ${pc.yellow('Disabled (Set TELEGRAM_TOKEN in .env to enable)')}`);
      }
      console.log(pc.cyan('-'.repeat(72)) + '\n');
      console.log(pc.dim('[PM2] Service is running in background. Stop with pm2 stop meteora-poolmaker-finder\n'));

      // Keep process alive and handle graceful shutdown
      await new Promise((resolve) => {
        const onShutdown = (signal) => {
          console.log(pc.cyan(`\n[PM2] Received ${signal}. Shutting down gracefully...`));
          if (tgBot) tgBot.stopPolling();
          resolve();
        };
        process.on('SIGINT', () => onShutdown('SIGINT'));
        process.on('SIGTERM', () => onShutdown('SIGTERM'));
      });
      return;
    }

    // Otherwise, start interactive command mode (default for local npm start)
    try {
      await startInteractiveCli(scanHandlers, { botUsername });
    } finally {
      if (tgBot) {
        tgBot.stopPolling();
      }
      process.exit(0);
    }
  });

program.parse(process.argv);
