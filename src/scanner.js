// src/scanner.js
import ora from "ora";
import pc from "picocolors";
import { createConnection } from "./rpc.js";
import { getPoolInfo } from "./pool.js";
import { fetchMeteoraPoolsByToken } from "./meteora.js";
import { fetchFirstTransaction } from "./txFetcher.js";
import {
  printPoolHeader,
  renderTable,
  printTokenScanHeader,
  renderTokenScanTable,
  printCreatorSummary,
  formatUsd,
} from "./ui.js";
import { formatResultItem, saveStateData } from "./exporter.js";
import { isValidSolanaAddress, decodeGmgnUrl } from "./prompt.js";

const TOKEN_SCAN_CONCURRENCY = 4;
const DEFAULT_MIN_TVL = 1000;

/**
 * Executes a scan for a single pool address (/pool):
 * - Fetches pool metadata
 * - Fetches first genesis transaction
 * - Displays formatted terminal table
 * - Saves result to state-data.json
 */
export async function executePoolScan(poolAddress, options = {}) {
  const targetAddress = (poolAddress || "").trim();

  if (!isValidSolanaAddress(targetAddress)) {
    console.log(
      pc.red(
        `\n❌ Error: Address '${targetAddress}' is not a valid Solana address (Base58 32-44 characters).\n`,
      ),
    );
    return null;
  }

  const connection = createConnection(options.rpc);

  // 1. Fetch pool metadata
  const spinner = ora(`Connecting to Solana RPC: ${targetAddress}...`).start();
  let poolInfo;
  try {
    poolInfo = await getPoolInfo(connection, targetAddress);
  } catch (err) {
    spinner.fail(`Failed to fetch pool data: ${err.message}`);
    return null;
  }

  // 2. Fetch first transaction (genesis)
  spinner.text = "Fetching initial transaction (genesis / pool creation)...";
  let firstTx;
  try {
    firstTx = await fetchFirstTransaction(connection, targetAddress);
  } catch (err) {
    spinner.fail(`Failed to fetch initial transaction: ${err.message}`);
    return null;
  }

  if (!firstTx) {
    spinner.fail(`No transactions found for pool: ${targetAddress}`);
    return null;
  }

  spinner.succeed("Successfully loaded initial pool transaction.");

  // 3. Format result data
  const resultItem = formatResultItem(firstTx, poolInfo);

  // 4. Render clean terminal table
  printPoolHeader(poolInfo, connection.rpcEndpoint);
  console.log(renderTable([resultItem], poolInfo));

  // 5. Save result data to state-data.json
  const outputFile = options.output || "state-data.json";
  const savedPath = saveStateData(resultItem, outputFile);
  console.log(pc.green(`✓ Result data saved to `) + pc.bold(savedPath) + "\n");

  return { resultItem, poolInfo };
}

/**
 * Executes a token scan (/scan):
 * - Fetches all Meteora pool addresses for the given token address
 * - Collects pool addresses and resolves each pool's creator via genesis transaction
 * - Displays all pool creator addresses and saves valid records to state-data.json
 */
export async function executeTokenScan(tokenAddress, options = {}) {
  const rawInput = (tokenAddress || "").trim();
  const decodedFromUrl = decodeGmgnUrl(rawInput);
  const targetToken = decodedFromUrl || rawInput;

  if (decodedFromUrl) {
    console.log(
      pc.blue(`\nℹ️  Decoded GMGN URL -> Token Address: `) +
        pc.bold(pc.cyan(decodedFromUrl)),
    );
  }

  if (!isValidSolanaAddress(targetToken)) {
    console.log(
      pc.red(
        `\n❌ Error: Address '${rawInput}' is not a valid Solana address (Base58 32-44 characters).\n`,
      ),
    );
    return null;
  }

  const spinner = ora(
    `Fetching Meteora pools for token: ${targetToken}...`,
  ).start();

  // 1. Collect all pool addresses from Meteora API
  let allPools;
  try {
    allPools = await fetchMeteoraPoolsByToken(targetToken);
  } catch (err) {
    spinner.fail(`Failed to fetch pools from Meteora API: ${err.message}`);
    return null;
  }

  if (!allPools || allPools.length === 0) {
    spinner.fail(`No Meteora pools found for token: ${targetToken}`);
    return null;
  }

  // 1b. Apply minimum TVL filter (options.tvl, in USD; default DEFAULT_MIN_TVL, 0 disables)
  let minTvl = options.tvl;
  let hasTvlFilter;
  if (minTvl === undefined || minTvl === null) {
    minTvl = DEFAULT_MIN_TVL;
    hasTvlFilter = true;
  } else {
    minTvl = Number(minTvl);
    hasTvlFilter = Number.isFinite(minTvl) && minTvl > 0;
  }

  let pools = allPools;
  let skippedTvlCount = 0;

  if (hasTvlFilter) {
    pools = allPools.filter(
      (p) => typeof p.tvl === "number" && p.tvl >= minTvl,
    );
    skippedTvlCount = allPools.length - pools.length;
    spinner.text = `Min TVL filter: >= ${formatUsd(minTvl)} -> ${pools.length}/${allPools.length} pool(s) passed`;
  }

  if (pools.length === 0) {
    spinner.fail(
      `No Meteora pools with TVL >= ${formatUsd(minTvl)} for token: ${targetToken} ` +
        `(found ${allPools.length} pool(s) in total)`,
    );
    return null;
  }

  spinner.text = `Found ${pools.length} Meteora pool(s). Fetching pool creators (0/${pools.length})...`;

  const connection = createConnection(options.rpc);
  const results = new Array(pools.length);
  let completed = 0;
  let nextIndex = 0;

  // 2. Resolve genesis transaction & creator for each collected pool with bounded concurrency
  async function worker() {
    while (nextIndex < pools.length) {
      const idx = nextIndex++;
      const pool = pools[idx];

      let firstTx = null;
      try {
        firstTx = await fetchFirstTransaction(connection, pool.address);
      } catch {
        firstTx = null;
      }

      const resultItem = firstTx
        ? formatResultItem(firstTx, pool)
        : {
            signature: "N/A",
            address_by: "Not Found",
            pair_name: pool.pairName || "Unknown",
            token_name:
              pool.baseToken?.name || pool.baseToken?.symbol || "Unknown",
            status: "FAILED",
            timeformatted: "N/A",
          };

      results[idx] = {
        poolAddress: pool.address,
        dex: pool.dex,
        pairName: pool.pairName,
        tvl: typeof pool.tvl === "number" ? pool.tvl : null,
        resultItem,
      };

      completed++;
      spinner.text = `Found ${pools.length} Meteora pool(s). Fetching pool creators (${completed}/${pools.length})...`;
    }
  }

  const workerCount = Math.min(TOKEN_SCAN_CONCURRENCY, pools.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  spinner.succeed(
    `Resolved creators for ${pools.length} Meteora pool(s).` +
      (hasTvlFilter && skippedTvlCount > 0
        ? ` (${skippedTvlCount} pool(s) skipped by min TVL filter)`
        : ""),
  );

  // 3. Aggregate unique creator addresses
  const creatorMap = new Map();
  for (const entry of results) {
    const addr = entry.resultItem?.address_by;
    if (!addr || addr === "Unknown" || addr === "Not Found") continue;

    if (!creatorMap.has(addr)) {
      creatorMap.set(addr, { address: addr, count: 0, pools: [] });
    }
    const creatorEntry = creatorMap.get(addr);
    creatorEntry.count++;
    creatorEntry.pools.push({
      poolAddress: entry.poolAddress,
      dex: entry.dex,
      pairName: entry.pairName,
    });
  }
  const creators = Array.from(creatorMap.values());

  // 4. Render terminal output
  printTokenScanHeader(targetToken, pools.length, connection.rpcEndpoint, {
    minTvl: hasTvlFilter ? minTvl : null,
    totalFound: allPools.length,
    skipped: skippedTvlCount,
  });
  console.log(renderTokenScanTable(results));
  printCreatorSummary(creators);

  // 5. Save valid records to state-data.json
  const validItems = results
    .map((r) => r.resultItem)
    .filter((item) => item.signature && item.signature !== "N/A");

  if (validItems.length > 0) {
    const outputFile = options.output || "state-data.json";
    const savedPath = saveStateData(validItems, outputFile);
    console.log(
      pc.green(`✓ Saved ${validItems.length} pool record(s) to `) +
        pc.bold(savedPath) +
        "\n",
    );
  }

  return { tokenAddress: targetToken, pools, results, creators };
}

export { executePoolScan as executeScan };
