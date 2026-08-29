import { createServer as createHttpServer } from 'node:http';
import { isAbsolute, join } from 'node:path';
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { UnifiedApiClient } from './api-client.mjs';
import { ProjectOsService } from './service.mjs';
import { createMcpServer } from './mcp.mjs';
import { ProjectOsOAuthProvider } from './oauth.mjs';
import { MCP_VERSION } from './version.mjs';

const VERSION = MCP_VERSION;

function requireValue(config, key) {
  const value = config[key];
  if (!value) throw new Error(`missing_${key}`);
  return value;
}

export function loadConfig(env = process.env) {
  const port = Number(env.PORT ?? 3000);
  const publicBaseUrl = requireValue(env, 'PUBLIC_BASE_URL').replace(/\/$/, '');
  const publicUrl = new URL(publicBaseUrl);
  if (env.NODE_ENV !== 'test' && publicUrl.protocol !== 'https:') throw new Error('public_url_must_be_https');
  const unifiedApiBaseUrl = requireValue(env, 'UNIFIED_API_BASE_URL').replace(/\/$/, '');
  const unifiedApiUrl = new URL(unifiedApiBaseUrl);
  if (env.NODE_ENV !== 'test' && unifiedApiUrl.protocol !== 'https:') throw new Error('unified_api_url_must_be_https');
  const trustedRedirectUris = requireValue(env, 'MCP_TRUSTED_REDIRECT_URIS')
    .split(/[\n,]/)
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => {
      const url = new URL(value);
      if (url.search || url.hash) throw new Error('trusted_redirect_must_not_have_query_or_hash');
      if (env.NODE_ENV !== 'test') {
        if (url.protocol !== 'https:' || url.origin !== 'https://chatgpt.com' || !/^\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(url.pathname)) {
          throw new Error('trusted_redirect_must_be_chatgpt_callback');
        }
      }
      return url.toString();
    });
  if (!trustedRedirectUris.length || new Set(trustedRedirectUris).size !== trustedRedirectUris.length) {
    throw new Error('invalid_trusted_redirect_uris');
  }
  const trustedLegacyClientIds = String(env.MCP_TRUSTED_LEGACY_CLIENT_IDS ?? '')
    .split(/[\n,]/)
    .map((value) => value.trim())
    .filter(Boolean);
  if (trustedLegacyClientIds.length > 4 || trustedLegacyClientIds.some((value) => value.length < 32 || value.length > 8192 || value.split('.').length !== 3)) {
    throw new Error('invalid_trusted_legacy_client_ids');
  }
  const authStatePath = env.MCP_AUTH_STATE_PATH
    ?? (env.RAILWAY_VOLUME_MOUNT_PATH ? join(env.RAILWAY_VOLUME_MOUNT_PATH, 'oauth-state.json') : '');
  if (!authStatePath || !isAbsolute(authStatePath)) throw new Error('invalid_auth_state_path');
  const config = {
    nodeEnv: env.NODE_ENV ?? 'production',
    host: env.HOST ?? '0.0.0.0',
    port,
    publicBaseUrl,
    publicUrl,
    mcpUrl: new URL('/mcp', publicBaseUrl),
    unifiedApiBaseUrl,
    unifiedApiReadKey: requireValue(env, 'UNIFIED_API_READ_KEY'),
    authSigningSecret: requireValue(env, 'MCP_AUTH_SIGNING_SECRET'),
    authStatePath,
    trustedRedirectUris,
    trustedLegacyClientIds,
  };
  if (config.authSigningSecret.length < 32) throw new Error('auth_secret_too_short');
  return config;
}

function safeError(code = 'request_failed') {
  return { error: code };
}

function rateLimiter({ windowMs = 60_000, max = 120 } = {}) {
  const buckets = new Map();
  return (req, res, next) => {
    const key = req.ip ?? 'unknown';
    const now = Date.now();
    const current = buckets.get(key);
    if (!current || current.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    current.count += 1;
    if (current.count > max) {
      res.status(429).json(safeError('rate_limited'));
      return;
    }
    next();
  };
}

export function buildApplication(config, { fetchImpl = fetch, rateLimitOptions } = {}) {
  const allowedHosts = [...new Set([
    config.publicUrl.hostname,
    'healthcheck.railway.app',
    'localhost',
    '127.0.0.1',
    '[::1]',
  ])];
  const app = createMcpExpressApp({ host: config.host, allowedHosts });
  // Railway terminates HTTPS at exactly one front proxy before forwarding to
  // this service. Trust that single hop so Express and every rate limiter use
  // the real client address without accepting an arbitrary X-Forwarded-For
  // chain supplied directly by a client.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'",
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
    });
    next();
  });
  app.use(rateLimiter(rateLimitOptions));

  const oauth = new ProjectOsOAuthProvider({
    issuerUrl: config.publicBaseUrl,
    resourceUrl: config.mcpUrl,
    signingSecret: config.authSigningSecret,
    statePath: config.authStatePath,
    trustedRedirectUris: config.trustedRedirectUris,
    trustedLegacyClientIds: config.trustedLegacyClientIds,
  });
  app.use(mcpAuthRouter({
    provider: oauth,
    issuerUrl: config.publicUrl,
    baseUrl: config.publicUrl,
    scopesSupported: ['mcp:read', 'offline_access'],
    resourceServerUrl: config.mcpUrl,
    resourceName: '中台 Unified API Read-Only',
  }));
  app.get('/healthz', (_, res) => res.status(200).json({
    status: 'ok', service: 'middle-platform-unified-api-readonly-mcp', version: VERSION, mode: 'api_thin_adapter',
  }));
  app.get('/', (_, res) => res.status(200).json({
    service: 'Middle-Platform Unified API Read-Only MCP',
    version: VERSION,
    endpoint: '/mcp',
    operations: ['get', 'list', 'search', 'read', 'fetch'],
    write_operations: [],
  }));

  const auth = requireBearerAuth({
    verifier: oauth,
    requiredScopes: ['mcp:read'],
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(config.mcpUrl),
  });
  const apiClient = new UnifiedApiClient({
    baseUrl: config.unifiedApiBaseUrl,
    apiKey: config.unifiedApiReadKey,
    fetchImpl,
  });
  const service = new ProjectOsService(apiClient);

  app.post('/mcp', auth, async (req, res) => {
    if (Buffer.byteLength(JSON.stringify(req.body ?? null), 'utf8') > 64_000) {
      res.status(413).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Request too large' }, id: null });
      return;
    }
    const server = createMcpServer(service);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
    } finally {
      await transport.close();
      await server.close();
    }
  });
  app.get('/mcp', auth, (_, res) => res.status(405).set('Allow', 'POST').json(safeError('method_not_allowed')));
  app.delete('/mcp', auth, (_, res) => res.status(405).set('Allow', 'POST').json(safeError('method_not_allowed')));

  app.use((_, res) => res.status(404).json(safeError('not_found')));
  return { app, oauth, apiClient, service };
}

export function createRuntime(config, options = {}) {
  const built = buildApplication(config, options);
  const httpServer = createHttpServer(built.app);
  return {
    ...built,
    httpServer,
    listen: async () => {
      await built.oauth.ready();
      await built.apiClient.ready();
      return new Promise((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(config.port, config.host, () => resolve(httpServer.address()));
      });
    },
    close: () => new Promise((resolve, reject) => httpServer.close((error) => error ? reject(error) : resolve())),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const config = loadConfig();
  const runtime = createRuntime(config);
  await runtime.listen();
  console.log(JSON.stringify({ event: 'service_started', service: 'middle-platform-unified-api-readonly-mcp', version: VERSION, mode: 'api_thin_adapter' }));
  const shutdown = async () => {
    try { await runtime.close(); } finally { process.exit(0); }
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
