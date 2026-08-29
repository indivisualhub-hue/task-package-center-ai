import { createServer as createHttpServer } from 'node:http';
import { isAbsolute, join } from 'node:path';
import express from 'express';
import { hostHeaderValidation } from '@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js';
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { BusinessOAuthProvider } from './oauth.mjs';
import { UnifiedApiClient } from './api-client.mjs';
import { ProjectOsService } from './service.mjs';
import { registerReadTools, READ_TOOL_NAMES } from './mcp.mjs';
import { UnifiedWriteApiClient } from './write-api-client.mjs';
import { WriteBridgeService } from './write-service.mjs';
import { registerWriteTools, WRITE_BRIDGE_VERSION, WRITE_TOOL_NAMES } from './write-mcp.mjs';
import { installOwnerAuthorization } from './write-owner-auth.mjs';

export const MCP_BODY_MAX_BYTES = 1024 * 1024;

function requireValue(config, key) {
  const value = config[key];
  if (!value) throw new Error(`missing_${key}`);
  return value;
}

function parseBoolean(value) {
  return String(value ?? '').toLowerCase() === 'true';
}

export function loadUnifiedBusinessConfig(env = process.env) {
  const port = Number(env.PORT ?? 3000);
  const publicBaseUrl = requireValue(env, 'PUBLIC_BASE_URL').replace(/\/$/, '');
  const publicUrl = new URL(publicBaseUrl);
  if (env.NODE_ENV !== 'test' && publicUrl.protocol !== 'https:') throw new Error('public_url_must_be_https');
  const unifiedApiBaseUrl = requireValue(env, 'UNIFIED_API_BASE_URL').replace(/\/$/, '');
  const unifiedApiUrl = new URL(unifiedApiBaseUrl);
  if (env.NODE_ENV !== 'test' && unifiedApiUrl.protocol !== 'https:') throw new Error('unified_api_url_must_be_https');
  const trustedRedirectUris = String(env.MCP_TRUSTED_REDIRECT_URIS ?? '')
    .split(/[\n,]/)
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => {
      const url = new URL(value);
      if (url.search || url.hash) throw new Error('trusted_redirect_must_not_have_query_or_hash');
      if (env.NODE_ENV !== 'test' && (url.protocol !== 'https:' || url.origin !== 'https://chatgpt.com' || !/^\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(url.pathname))) {
        throw new Error('trusted_redirect_must_be_chatgpt_callback');
      }
      return url.toString();
    });
  const allowChatgptRedirectBootstrap = parseBoolean(env.MCP_ALLOW_CHATGPT_CALLBACK_BOOTSTRAP);
  const allowCodexLoopbackCallbacks = parseBoolean(env.MCP_ALLOW_CODEX_LOOPBACK_CALLBACKS);
  if (!trustedRedirectUris.length && !allowChatgptRedirectBootstrap) throw new Error('missing_trusted_redirect_uri');
  const authStatePath = env.MCP_AUTH_STATE_PATH
    ?? (env.RAILWAY_VOLUME_MOUNT_PATH ? join(env.RAILWAY_VOLUME_MOUNT_PATH, 'write-oauth-state.json') : '');
  if (!authStatePath || !isAbsolute(authStatePath)) throw new Error('invalid_auth_state_path');
  const config = {
    nodeEnv: env.NODE_ENV ?? 'production',
    host: env.HOST ?? '0.0.0.0',
    port,
    publicBaseUrl,
    publicUrl,
    mcpUrl: new URL('/mcp', publicBaseUrl),
    unifiedApiBaseUrl,
    unifiedApiWriteKey: requireValue(env, 'UNIFIED_API_WRITE_KEY'),
    authSigningSecret: requireValue(env, 'MCP_AUTH_SIGNING_SECRET'),
    ownerSecret: requireValue(env, 'MCP_OWNER_SECRET'),
    authStatePath,
    trustedRedirectUris,
    allowChatgptRedirectBootstrap,
    allowCodexLoopbackCallbacks,
  };
  if (config.authSigningSecret.length < 32) throw new Error('auth_secret_too_short');
  if (config.ownerSecret.length < 32) throw new Error('owner_secret_too_short');
  return config;
}

const safeError = (code = 'request_failed') => ({ error: code });

function rateLimiter({ windowMs = 60_000, max = 60 } = {}) {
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
    if (current.count > max) { res.status(429).json(safeError('rate_limited')); return; }
    next();
  };
}

export function buildUnifiedBusinessApplication(config, { fetchImpl = fetch, rateLimitOptions } = {}) {
  // SDK's convenience factory installs express.json() with its 100kb default.
  // Keep its DNS-rebinding guard, but install the approved 1MiB parser first.
  const app = express();
  app.use(express.json({ limit: MCP_BODY_MAX_BYTES }));
  app.use(hostHeaderValidation([...new Set([config.publicUrl.hostname, 'healthcheck.railway.app', 'localhost', '127.0.0.1', '[::1]'])]));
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
  app.use(express.urlencoded({ extended: false, limit: '8kb' }));
  installOwnerAuthorization(app, { ownerSecret: config.ownerSecret });

  const oauth = new BusinessOAuthProvider({
    issuerUrl: config.publicBaseUrl,
    resourceUrl: config.mcpUrl,
    signingSecret: config.authSigningSecret,
    statePath: config.authStatePath,
    trustedRedirectUris: config.trustedRedirectUris,
    defaultScopes: ['business:read', 'business:write'],
    requiredScopes: ['business:read', 'business:write'],
    supportedScopes: ['business:read', 'business:write', 'offline_access'],
    scopeAliases: { 'mcp:write': ['business:read', 'business:write'] },
    allowChatgptRedirectBootstrap: config.allowChatgptRedirectBootstrap,
    allowCodexLoopbackCallbacks: config.allowCodexLoopbackCallbacks,
  });
  app.use(mcpAuthRouter({
    provider: oauth,
    issuerUrl: config.publicUrl,
    baseUrl: config.publicUrl,
    scopesSupported: ['business:read', 'business:write', 'offline_access'],
    resourceServerUrl: config.mcpUrl,
    resourceName: '中台统一业务数据 MCP',
  }));
  app.get('/healthz', (_, res) => res.status(200).json({
    status: 'ok',
    service: 'middle-platform-unified-business-data-mcp',
    version: WRITE_BRIDGE_VERSION,
    mode: 'unified_business_data',
    environment: 'isolated_staging',
    operations: [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES],
    capability_source: 'unified_api_manifest',
    delete: true,
    system_admin: false,
  }));
  app.get('/', (_, res) => res.status(200).json({
    service: 'Middle-Platform Unified Business Data MCP',
    version: WRITE_BRIDGE_VERSION,
    endpoint: '/mcp',
    operations: [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES],
    capability_source: 'unified_api_manifest',
    environment: 'isolated_staging',
    delete: true,
    system_admin: false,
  }));

  const auth = requireBearerAuth({
    verifier: oauth,
    requiredScopes: ['business:read', 'business:write'],
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(config.mcpUrl),
  });
  const apiClient = new UnifiedWriteApiClient({
    baseUrl: config.unifiedApiBaseUrl,
    apiKey: config.unifiedApiWriteKey,
    fetchImpl,
  });
  const writeService = new WriteBridgeService(apiClient);
  const readService = new ProjectOsService(new UnifiedApiClient({
    baseUrl: config.unifiedApiBaseUrl,
    apiKey: config.unifiedApiWriteKey,
    fetchImpl,
  }));

  app.post('/mcp', auth, async (req, res) => {
    if (Buffer.byteLength(JSON.stringify(req.body ?? null), 'utf8') > MCP_BODY_MAX_BYTES) {
      res.status(413).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Request too large' }, id: null });
      return;
    }
    const server = new McpServer({
      name: 'middle-platform-unified-business-data',
      version: WRITE_BRIDGE_VERSION,
      description: 'User-side unified MCP. The middle-platform unified API manifest is the sole business adapter authority.',
    });
    registerReadTools(server, readService);
    registerWriteTools(server, writeService);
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
  app.use((error, _req, res, next) => {
    if (error?.type === 'entity.too.large') {
      res.status(413).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Request too large' }, id: null });
      return;
    }
    next(error);
  });
  app.use((_, res) => res.status(404).json(safeError('not_found')));
  return { app, oauth, apiClient, readService, writeService };
}

export function createUnifiedBusinessRuntime(config, options = {}) {
  const built = buildUnifiedBusinessApplication(config, options);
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

// Deployment/runtime aliases retained for an existing MCP_PROFILE=write_bridge
// configuration. They expose the unified-business host, not an old write-only UI.
export const loadWriteBridgeConfig = loadUnifiedBusinessConfig;
export const buildWriteBridgeApplication = buildUnifiedBusinessApplication;
export const createWriteBridgeRuntime = createUnifiedBusinessRuntime;

if (import.meta.url === `file://${process.argv[1]}`) {
  const runtime = createUnifiedBusinessRuntime(loadUnifiedBusinessConfig());
  await runtime.listen();
  console.log(JSON.stringify({ event: 'service_started', service: 'middle-platform-unified-business-data-mcp', version: WRITE_BRIDGE_VERSION, mode: 'api_thin_adapter' }));
  const shutdown = async () => {
    try { await runtime.close(); } finally { process.exit(0); }
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
