'use strict';

const IGDB_BASE = 'https://api.igdb.com/v4';
const TWITCH_TOKEN_URL = 'https://id.twitch.tv/oauth2/token';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class IgdbClient {
  constructor(clientId, clientSecret, { minIntervalMs = 280 } = {}) {
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.minIntervalMs = minIntervalMs; // 280ms ≈ 3.57 req/s, safely under IGDB's 4 req/s cap
    this.lastRequestAt = 0;
    this.accessToken = null;
    this.expiresAt = 0;
  }

  async ensureToken(forceRefresh = false) {
    if (!forceRefresh && this.accessToken && Date.now() < this.expiresAt - 60_000) {
      return this.accessToken;
    }
    const url = new URL(TWITCH_TOKEN_URL);
    url.searchParams.set('client_id', this.clientId);
    url.searchParams.set('client_secret', this.clientSecret);
    url.searchParams.set('grant_type', 'client_credentials');

    const res = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(20_000),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(
        `Twitch OAuth failed (HTTP ${res.status}). Check TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET in .env. ${body.slice(0, 180)}`
      );
    }

    const data = await res.json();
    if (!data.access_token) {
      throw new Error('Twitch OAuth returned no access_token.');
    }

    this.accessToken = data.access_token;
    this.expiresAt = Date.now() + Number(data.expires_in || 3600) * 1000;
    return this.accessToken;
  }

  async query(endpoint, apicalypseBody, attempt = 1) {
    const token = await this.ensureToken();

    // Respect rate limit (IGDB cap: 4 req/sec)
    const elapsed = Date.now() - this.lastRequestAt;
    if (elapsed < this.minIntervalMs) {
      await sleep(this.minIntervalMs - elapsed);
    }
    this.lastRequestAt = Date.now();

    const res = await fetch(`${IGDB_BASE}/${endpoint}`, {
      method: 'POST',
      headers: {
        'Client-ID': this.clientId,
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/json',
        'Content-Type': 'text/plain',
      },
      body: apicalypseBody,
      signal: AbortSignal.timeout(25_000),
    });

    if (res.status === 401 && attempt === 1) {
      await this.ensureToken(true);
      return this.query(endpoint, apicalypseBody, attempt + 1);
    }

    if ((res.status === 429 || res.status >= 500) && attempt <= 4) {
      const waitMs = 1000 * Math.pow(2, attempt - 1);
      console.warn(`[IGDB] HTTP ${res.status} on /${endpoint}, retrying in ${waitMs}ms...`);
      await sleep(waitMs);
      return this.query(endpoint, apicalypseBody, attempt + 1);
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`IGDB /${endpoint} failed (HTTP ${res.status}): ${text.slice(0, 240)}`);
    }

    return res.json();
  }
}

function toIgdbImageUrl(urlOrHash, size = 't_cover_big') {
  if (!urlOrHash) return null;
  let u = String(urlOrHash).trim();
  if (u.startsWith('//')) u = 'https:' + u;
  if (u.startsWith('http://')) u = u.replace(/^http:\/\//, 'https://');
  if (!u.includes('images.igdb.com')) {
    return `https://images.igdb.com/igdb/image/upload/${size}/${u}.jpg`;
  }
  return u.replace(/\/t_[a-z0-9_]+\//i, `/${size}/`);
}

function secondsToHours(sec) {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0) return null;
  return Math.round((sec / 3600) * 10) / 10;
}

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

module.exports = { IgdbClient, toIgdbImageUrl, secondsToHours, chunk };
