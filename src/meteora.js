// src/meteora.js

const METEORA_HEADERS = {
  'Accept': 'application/json',
  'User-Agent': 'Mozilla/5.0'
};

const MAX_PAGES = 10;
const REQUEST_TIMEOUT_MS = 10000;

/**
 * Fetch JSON from a Meteora API endpoint with timeout and standard headers.
 */
async function fetchMeteoraJson(url) {
  const res = await fetch(url, {
    headers: METEORA_HEADERS,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });

  if (!res.ok) {
    throw new Error(`Meteora API HTTP ${res.status} for ${url}`);
  }

  return await res.json();
}

/**
 * Fetch DLMM or DAMM v2 pools from Meteora Data API for a given token mint address.
 */
async function fetchDatapiPools(baseUrl, dexLabel, tokenAddress) {
  const pools = [];
  const pageSize = 100;

  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = `${baseUrl}/pools?query=${encodeURIComponent(tokenAddress)}&page=${page}&page_size=${pageSize}`;
    const data = await fetchMeteoraJson(url);
    const items = Array.isArray(data?.data) ? data.data : [];

    for (const item of items) {
      const mintX = item?.token_x?.address;
      const mintY = item?.token_y?.address;
      if (mintX !== tokenAddress && mintY !== tokenAddress) continue;
      if (!item?.address) continue;

      const baseToken = mintX === tokenAddress ? item.token_x : item.token_y;
      const quoteToken = mintX === tokenAddress ? item.token_y : item.token_x;

      pools.push({
        address: item.address,
        dex: dexLabel,
        pairName: item.name || `${baseToken?.symbol || 'Unknown'} / ${quoteToken?.symbol || 'Unknown'}`,
        tvl: typeof item.tvl === 'number' ? item.tvl : null,
        baseToken: baseToken || null,
        quoteToken: quoteToken || null,
        url: `https://solscan.io/account/${item.address}`
      });
    }

    const totalPages = Number(data?.pages) || 1;
    if (page >= totalPages || items.length < pageSize) {
      break;
    }
  }

  return pools;
}

/**
 * Fetch legacy DAMM v1 pools from Meteora API for a given token mint address.
 */
async function fetchDammV1Pools(tokenAddress) {
  const pools = [];
  const pageSize = 50;

  for (let page = 0; page < MAX_PAGES; page++) {
    const url = `https://damm-api.meteora.ag/pools/search?page=${page}&size=${pageSize}&include_token_mints=${encodeURIComponent(tokenAddress)}`;
    const data = await fetchMeteoraJson(url);
    const items = Array.isArray(data?.data) ? data.data : [];

    for (const item of items) {
      const mints = Array.isArray(item?.pool_token_mints) ? item.pool_token_mints : [];
      if (!mints.includes(tokenAddress)) continue;
      if (!item?.pool_address) continue;

      pools.push({
        address: item.pool_address,
        dex: 'Meteora DAMM v1',
        pairName: item.pool_name || 'Unknown',
        baseToken: null,
        quoteToken: null,
        url: `https://solscan.io/account/${item.pool_address}`
      });
    }

    const totalCount = Number(data?.total_count) || 0;
    if ((page + 1) * pageSize >= totalCount || items.length < pageSize) {
      break;
    }
  }

  return pools;
}

/**
 * Collect all Meteora pool addresses associated with a token mint address
 * across DLMM, DAMM v2, and DAMM v1 APIs.
 */
export async function fetchMeteoraPoolsByToken(tokenAddress) {
  const settled = await Promise.allSettled([
    fetchDatapiPools('https://dlmm.datapi.meteora.ag', 'Meteora DLMM', tokenAddress),
    fetchDatapiPools('https://damm-v2.datapi.meteora.ag', 'Meteora DAMM v2', tokenAddress),
    fetchDammV1Pools(tokenAddress)
  ]);

  const poolMap = new Map();
  const errors = [];

  for (const result of settled) {
    if (result.status === 'fulfilled') {
      for (const pool of result.value) {
        if (!poolMap.has(pool.address)) {
          poolMap.set(pool.address, pool);
        }
      }
    } else {
      errors.push(result.reason?.message || 'Unknown Meteora API error');
    }
  }

  const pools = Array.from(poolMap.values());
  if (pools.length === 0 && errors.length === settled.length) {
    throw new Error(`All Meteora API requests failed: ${errors.join('; ')}`);
  }

  return pools;
}
