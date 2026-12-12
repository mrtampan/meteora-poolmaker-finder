// src/telegram.js
import dotenv from 'dotenv';
import pc from 'picocolors';
import { isValidSolanaAddress, isValidGmgnUrl, decodeGmgnUrl, extractTvlOption } from './prompt.js';
import { formatUsd } from './ui.js';

dotenv.config();

const TELEGRAM_MAX_MSG_LEN = 3800;

/**
 * Escapes HTML characters for Telegram HTML parse mode
 */
export function escapeHtml(text) {
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Format single pool scan result into a clean Telegram HTML message
 */
export function formatTelegramMessage(resultItem, poolInfo) {
  const statusEmoji = resultItem.status === 'SUCCESS' ? '✅' : '❌';
  const pairName = escapeHtml(resultItem.pair_name || poolInfo?.pairName || 'Unknown');
  const tokenName = escapeHtml(resultItem.token_name || poolInfo?.baseToken?.name || '');
  const dex = escapeHtml(poolInfo?.dex || 'Unknown');
  const poolAddress = escapeHtml(poolInfo?.address || 'N/A');
  const addressBy = escapeHtml(resultItem.address_by || 'Unknown');
  const signature = escapeHtml(resultItem.signature || 'N/A');
  const timeFormatted = escapeHtml(resultItem.timeformatted || 'N/A');
  const txUrl = `https://solscan.io/tx/${resultItem.signature}`;
  const explorerUrl = poolInfo?.url || `https://solscan.io/account/${poolInfo?.address}`;

  return [
    `🚀 <b>Solana Pool Genesis Explorer</b>`,
    ``,
    `🏷️ <b>Pair:</b> <code>${pairName}</code> ${tokenName ? `(${tokenName})` : ''}`,
    `🏢 <b>DEX:</b> <code>${dex}</code>`,
    `📍 <b>Pool:</b> <code>${poolAddress}</code>`,
    ``,
    `👤 <b>Address By (Creator):</b>`,
    `<code>${addressBy}</code>`,
    ``,
    `📜 <b>Genesis Signature:</b>`,
    `<code>${signature}</code>`,
    ``,
    `⚡ <b>Status:</b> ${statusEmoji} <b>${resultItem.status}</b>`,
    `⏰ <b>Time:</b> <code>${timeFormatted}</code>`,
    ``,
    `🔗 <a href="${txUrl}">Solscan Tx</a> | <a href="${explorerUrl}">DexScreener</a>`
  ].join('\n');
}

/**
 * Split an array of lines into Telegram-safe message chunks under TELEGRAM_MAX_MSG_LEN.
 */
function chunkLines(lines, maxLen = TELEGRAM_MAX_MSG_LEN) {
  const chunks = [];
  let current = '';

  for (const line of lines) {
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length > maxLen) {
      if (current) chunks.push(current);
      current = line;
    } else {
      current = candidate;
    }
  }

  if (current) chunks.push(current);
  return chunks;
}

/**
 * Format token scan result (Meteora pools + creator addresses) into one or more
 * Telegram HTML messages respecting Telegram's message length limit.
 */
export function formatTokenScanMessages(scanResult) {
  const { tokenAddress, pools, results, creators } = scanResult;

  const lines = [
    `🔍 <b>Meteora Token Pool Scan</b>`,
    ``,
    `🪙 <b>Token:</b> <code>${escapeHtml(tokenAddress)}</code>`,
    `🏊 <b>Pools Found:</b> <b>${pools.length}</b>`,
    `👤 <b>Unique Creators:</b> <b>${creators.length}</b>`,
    ``
  ];

  if (creators.length > 0) {
    lines.push(`<b>📋 Creator Addresses:</b>`);
    creators.forEach((c, idx) => {
      const poolLabel = c.count === 1 ? 'pool' : 'pools';
      lines.push(`${idx + 1}. <code>${escapeHtml(c.address)}</code> (${c.count} ${poolLabel})`);
    });
    lines.push(``);
  } else {
    lines.push(`⚠️ <i>No creator addresses could be resolved.</i>`);
    lines.push(``);
  }

  lines.push(`<b>🏊 Pools &amp; Creators:</b>`);
  results.forEach((entry, idx) => {
    const pair = escapeHtml(entry.pairName || 'Unknown');
    const dex = escapeHtml(entry.dex || 'Meteora');
    const poolAddr = escapeHtml(entry.poolAddress);
    const creator = escapeHtml(entry.resultItem?.address_by || 'Unknown');
    lines.push(
      `${idx + 1}. <b>${pair}</b> (${dex})\n` +
      `   📍 Pool: <code>${poolAddr}</code>\n` +
      `   👤 Creator: <code>${creator}</code>`
    );
  });

  return chunkLines(lines);
}

/**
 * Lightweight Telegram Bot Client
 */
export class TelegramBotClient {
  constructor(token, options = {}) {
    this.token = token;
    this.allowedChatId = options.allowedChatId || process.env.TELEGRAM_CHAT_ID || null;
    this.isRunning = false;
    this.abortController = null;
    this.botInfo = null;
    this.processedUpdates = new Set();
  }

  async callApi(method, body = {}) {
    const url = `https://api.telegram.org/bot${this.token}/${method}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    return await res.json();
  }

  async getMe() {
    const data = await this.callApi('getMe');
    if (!data.ok) {
      throw new Error(data.description || 'Failed to authenticate Telegram bot token');
    }
    this.botInfo = data.result;
    return this.botInfo;
  }

  async sendMessage(chatId, text, extra = {}) {
    return await this.callApi('sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...extra
    });
  }

  async editMessage(chatId, messageId, text, extra = {}) {
    return await this.callApi('editMessageText', {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...extra
    });
  }

  async deliverResponse(chatId, loadingMsg, text) {
    if (loadingMsg && loadingMsg.ok && loadingMsg.result?.message_id) {
      await this.editMessage(chatId, loadingMsg.result.message_id, text).catch(async () => {
        await this.sendMessage(chatId, text);
      });
    } else {
      await this.sendMessage(chatId, text);
    }
  }

  async deliverMessages(chatId, loadingMsg, messages) {
    if (!Array.isArray(messages) || messages.length === 0) return;
    await this.deliverResponse(chatId, loadingMsg, messages[0]);
    for (let i = 1; i < messages.length; i++) {
      await this.sendMessage(chatId, messages[i]);
    }
  }

  async startPolling(handlers) {
    if (this.isRunning) return;
    this.isRunning = true;
    this.abortController = new AbortController();

    let offset = 0;

    while (this.isRunning) {
      try {
        const url = `https://api.telegram.org/bot${this.token}/getUpdates?offset=${offset}&timeout=25`;
        const res = await fetch(url, { signal: this.abortController.signal });
        const data = await res.json();

        if (!data.ok) {
          if (data.error_code === 401) {
            console.error(pc.red(`\n❌ Telegram Error: Invalid Bot Token`));
            this.stopPolling();
            break;
          }
          await new Promise(r => setTimeout(r, 3000));
          continue;
        }

        if (Array.isArray(data.result)) {
          for (const update of data.result) {
            offset = update.update_id + 1;

            if (this.processedUpdates.has(update.update_id)) {
              continue;
            }
            this.processedUpdates.add(update.update_id);
            if (this.processedUpdates.size > 500) {
              const firstKey = this.processedUpdates.values().next().value;
              this.processedUpdates.delete(firstKey);
            }

            if (update.message && update.message.text) {
              await this.handleMessage(update.message, handlers).catch(() => {});
            }
          }
        }
      } catch (err) {
        if (err.name === 'AbortError' || !this.isRunning) break;
        await new Promise(r => setTimeout(r, 2000));
      }
    }
  }

  stopPolling() {
    this.isRunning = false;
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
  }

  async handleScanCommand(chatId, target, onTokenScan, options = {}) {
    const tvlNote = options?.tvl ? ` (min TVL ${formatUsd(options.tvl)})` : '';
    const loadingMsg = await this.sendMessage(
      chatId,
      `⏳ <i>Fetching Meteora pools and creators for token <code>${escapeHtml(target)}</code>${escapeHtml(tvlNote)}...</i>`
    );

    try {
      const result = await onTokenScan(target, options);
      if (result && result.pools && result.pools.length > 0) {
        const messages = formatTokenScanMessages(result);
        await this.deliverMessages(chatId, loadingMsg, messages);
      } else {
        const failMsg = `❌ <b>Failed:</b> No Meteora pools found for token <code>${escapeHtml(target)}</code>.`;
        await this.deliverResponse(chatId, loadingMsg, failMsg);
      }
    } catch (err) {
      await this.deliverResponse(chatId, loadingMsg, `❌ <b>Error:</b> ${escapeHtml(err.message)}`);
    }
  }

  async handlePoolCommand(chatId, target, onPoolScan) {
    const loadingMsg = await this.sendMessage(chatId, `⏳ <i>Scanning pool <code>${escapeHtml(target)}</code>...</i>`);
    try {
      const result = await onPoolScan(target);
      if (result && result.resultItem) {
        const formatted = formatTelegramMessage(result.resultItem, result.poolInfo);
        await this.deliverResponse(chatId, loadingMsg, formatted);
      } else {
        const failMsg = `❌ <b>Failed:</b> Genesis transaction not found for pool <code>${escapeHtml(target)}</code>.`;
        await this.deliverResponse(chatId, loadingMsg, failMsg);
      }
    } catch (err) {
      await this.deliverResponse(chatId, loadingMsg, `❌ <b>Error:</b> ${escapeHtml(err.message)}`);
    }
  }

  async handleAddressCheck(chatId, target, { onTokenScan, onPoolScan }) {
    const loadingMsg = await this.sendMessage(
      chatId,
      `⏳ <i>Checking address <code>${escapeHtml(target)}</code>...</i>`
    );

    try {
      let tokenResult = null;
      if (onTokenScan) {
        try {
          tokenResult = await onTokenScan(target);
        } catch {
          tokenResult = null;
        }
      }

      if (tokenResult && tokenResult.pools && tokenResult.pools.length > 0) {
        const messages = formatTokenScanMessages(tokenResult);
        await this.deliverMessages(chatId, loadingMsg, messages);
        return;
      }

      const poolResult = onPoolScan ? await onPoolScan(target) : null;
      if (poolResult && poolResult.resultItem) {
        const formatted = formatTelegramMessage(poolResult.resultItem, poolResult.poolInfo);
        await this.deliverResponse(chatId, loadingMsg, formatted);
        return;
      }

      const failMsg = `❌ <b>Failed:</b> No Meteora pools or genesis transaction found for <code>${escapeHtml(target)}</code>.`;
      await this.deliverResponse(chatId, loadingMsg, failMsg);
    } catch (err) {
      await this.deliverResponse(chatId, loadingMsg, `❌ <b>Error:</b> ${escapeHtml(err.message)}`);
    }
  }

  async handleMessage(message, handlers) {
    const onTokenScan = typeof handlers === 'function' ? handlers : handlers?.onTokenScan;
    const onPoolScan = typeof handlers === 'function' ? handlers : handlers?.onPoolScan;

    const chatId = message.chat.id;
    const rawText = message.text ? message.text.trim() : '';

    if (this.allowedChatId && String(chatId) !== String(this.allowedChatId)) {
      return;
    }

    const cleanText = rawText.replace(/@\w+bot/i, '').trim();

    // /start or /help
    if (cleanText === '/start' || cleanText === '/help') {
      const msg = [
        `🚀 <b>Solana Pool Explorer</b>`,
        ``,
        `<b>Available Commands:</b>`,
        `<code>/scan &lt;tokenaddress&gt;</code> - Find all Meteora pools &amp; creators for a token (supports GMGN URL)`,
        `<code>/scan &lt;tokenaddress&gt; --tvl 1k</code> - Minimum TVL filter in USD (default 10k, 0 disables, supports k/m/b)`,
        `<code>/pool &lt;pooladdress&gt;</code> - Find genesis transaction &amp; creator for a pool`,
        `<code>&lt;address|gmgn_url&gt;</code> - Auto-check address or decode GMGN token URL`,
        ``,
        `<b>Examples:</b>`,
        `<code>/scan JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN --tvl 1k</code>`,
        `<code>/pool xg71xrhn7MEj5akrZGteuYeiTLbBzyNCpBn69bRYd5a</code>`
      ].join('\n');
      await this.sendMessage(chatId, msg);
      return;
    }

    // /scan <tokenaddress> [--tvl <usd>]
    if (cleanText === '/scan' || cleanText.startsWith('/scan ')) {
      const rawArgs = cleanText.replace(/^\/scan\s*/i, '').trim();
      const { target: rawTarget, minTvl } = extractTvlOption(rawArgs);

      if (!rawTarget) {
        await this.sendMessage(chatId, `⚠️ <b>Warning: Token address is required!</b>\n\nFormat: <code>/scan &lt;tokenaddress&gt; [--tvl 1k]</code>`);
        return;
      }

      const target = decodeGmgnUrl(rawTarget) || rawTarget;

      if (!isValidSolanaAddress(target)) {
        await this.sendMessage(chatId, `❌ <b>Error:</b> Address <code>${escapeHtml(rawTarget)}</code> is not a valid Solana address.`);
        return;
      }

      const scanOptions = minTvl !== null ? { tvl: minTvl } : {};
      await this.handleScanCommand(chatId, target, onTokenScan, scanOptions);
      return;
    }

    // /pool <pooladdress>
    if (cleanText === '/pool' || cleanText.startsWith('/pool ')) {
      const target = cleanText.replace(/^\/pool\s*/i, '').trim();

      if (!target) {
        await this.sendMessage(chatId, `⚠️ <b>Warning: Pool address is required!</b>\n\nFormat: <code>/pool &lt;pooladdress&gt;</code>`);
        return;
      }

      if (!isValidSolanaAddress(target)) {
        await this.sendMessage(chatId, `❌ <b>Error:</b> Address <code>${escapeHtml(target)}</code> is not a valid Solana address.`);
        return;
      }

      await this.handlePoolCommand(chatId, target, onPoolScan);
      return;
    }

    // GMGN URL pasted without /scan prefix -> decode token address and run token scan
    if (isValidGmgnUrl(cleanText)) {
      await this.handleScanCommand(chatId, decodeGmgnUrl(cleanText), onTokenScan);
      return;
    }

    // Direct address pasted without /scan or /pool prefix -> auto-check token or pool
    if (isValidSolanaAddress(cleanText)) {
      await this.handleAddressCheck(chatId, cleanText, { onTokenScan, onPoolScan });
    }
  }
}
