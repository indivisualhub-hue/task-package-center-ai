import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { decodeJwt, decodeProtectedHeader, SignJWT, jwtVerify } from 'jose';
import {
  InvalidClientMetadataError,
  InvalidGrantError,
  InvalidScopeError,
  InvalidTargetError,
  InvalidTokenError,
} from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { FileOAuthStateStore } from './oauth-state.mjs';

const encoder = new TextEncoder();
const ACCESS_SECONDS = 15 * 60;
const REFRESH_SECONDS = 365 * 24 * 60 * 60;
const AUTHORIZATION_SECONDS = 5 * 60;
const DEFAULT_SUPPORTED_SCOPES = ['mcp:read', 'offline_access'];
const CHATGPT_CALLBACK = /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]+$/;
const CODEX_LOOPBACK_CALLBACK = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):([0-9]{1,5})(\/[A-Za-z0-9._~!$&'()*+,;=:@/-]*)$/i;

export function isSafeCodexLoopbackCallback(uri) {
  if (typeof uri !== 'string') return false;
  const match = CODEX_LOOPBACK_CALLBACK.exec(uri);
  if (!match) return false;
  const port = Number(match[2]);
  return Number.isInteger(port) && port >= 1 && port <= 65_535;
}

function splitScopes(value, defaults = ['mcp:read']) {
  const values = Array.isArray(value) ? value : String(value ?? '').split(/\s+/);
  const scopes = [...new Set(values.filter(Boolean))];
  return scopes.length ? scopes : [...defaults];
}

function validScopes(scopes, requiredScopes, supportedScopes) {
  return requiredScopes.every((scope) => scopes.includes(scope))
    && scopes.every((scope) => supportedScopes.has(scope));
}

function expandedScopes(scopes, aliases) {
  return [...new Set(scopes.flatMap((scope) => aliases.get(scope) ?? [scope]))];
}

function pkce(value) {
  return createHash('sha256').update(value).digest('base64url');
}

function persistentTokenSigningKey(signingSecret) {
  // Keep this derivation unchanged so existing OAuth access tokens remain
  // verifiable. It is a historical cryptographic namespace, not a business
  // adapter binding or a user-visible service identity.
  return createHmac('sha256', encoder.encode(signingSecret))
    .update('nocobase-project-os-readonly-mcp/oauth-token-signing/v2')
    .digest();
}

function persistentClientSigningKey(signingSecret) {
  // Same compatibility rule as the token derivation above: do not rename
  // without an explicit token/client migration unit.
  return createHmac('sha256', encoder.encode(signingSecret))
    .update('nocobase-project-os-readonly-mcp/oauth-client-registration/v1')
    .digest();
}

function safeClientMetadata(client, isTrustedRedirect, defaultScopes) {
  const redirectUris = Array.isArray(client.redirect_uris) ? client.redirect_uris.map(String) : [];
  if (!redirectUris.length || redirectUris.some((uri) => !isTrustedRedirect(uri))) {
    throw new InvalidClientMetadataError('redirect_uri is not in the trusted callback allowlist');
  }
  return {
    redirect_uris: redirectUris,
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    client_name: String(client.client_name ?? 'MCP client').slice(0, 120),
    client_uri: client.client_uri,
    logo_uri: client.logo_uri,
    scope: [...new Set([...defaultScopes, 'offline_access'])].join(' '),
    contacts: [],
    tos_uri: client.tos_uri,
    policy_uri: client.policy_uri,
  };
}

export class BusinessOAuthProvider {
  constructor({
    issuerUrl,
    resourceUrl,
    signingSecret,
    statePath,
    trustedRedirectUris,
    trustedLegacyClientIds = [],
    defaultScopes = ['mcp:read'],
    requiredScopes = defaultScopes,
    supportedScopes = DEFAULT_SUPPORTED_SCOPES,
    scopeAliases = {},
    allowChatgptRedirectBootstrap = false,
    allowCodexLoopbackCallbacks = false,
  }) {
    this.issuerUrl = new URL(issuerUrl);
    this.resourceUrl = new URL(resourceUrl);
    this.tokenKey = persistentTokenSigningKey(signingSecret);
    this.clientKey = persistentClientSigningKey(signingSecret);
    this.state = new FileOAuthStateStore(statePath);
    this.trustedRedirectUris = new Set(trustedRedirectUris);
    this.trustedLegacyClientIds = new Set(trustedLegacyClientIds);
    this.defaultScopes = [...new Set(defaultScopes.map(String).filter(Boolean))];
    this.requiredScopes = [...new Set(requiredScopes.map(String).filter(Boolean))];
    this.supportedScopes = new Set([...supportedScopes.map(String).filter(Boolean), 'offline_access']);
    this.scopeAliases = new Map(Object.entries(scopeAliases).map(([scope, replacement]) => [
      String(scope), Array.isArray(replacement) ? replacement.map(String).filter(Boolean) : [],
    ]));
    this.allowChatgptRedirectBootstrap = allowChatgptRedirectBootstrap === true;
    this.allowCodexLoopbackCallbacks = allowCodexLoopbackCallbacks === true;
    if (!this.defaultScopes.length || !this.requiredScopes.length) throw new Error('missing_required_scope');
    if (!this.requiredScopes.every((scope) => this.defaultScopes.includes(scope))) throw new Error('invalid_default_scopes');
    if (!this.defaultScopes.every((scope) => this.supportedScopes.has(scope))) throw new Error('invalid_supported_scopes');
    if (!this.trustedRedirectUris.size && !this.allowChatgptRedirectBootstrap) throw new Error('missing_trusted_redirect_uri');
    this.clientsStore = {
      getClient: async (clientId) => this.getClient(clientId),
      registerClient: async (client) => this.registerClient(client),
    };
  }

  isTrustedRedirect(uri) {
    return this.trustedRedirectUris.has(uri)
      || (this.allowChatgptRedirectBootstrap && CHATGPT_CALLBACK.test(uri))
      || (this.allowCodexLoopbackCallbacks && isSafeCodexLoopbackCallback(uri));
  }

  safeClientMetadata(client) {
    return safeClientMetadata(client, (uri) => this.isTrustedRedirect(uri), this.defaultScopes);
  }

  async ready() {
    await this.state.ready();
  }

  async sign(payload, audience, expiresIn) {
    return new SignJWT(payload)
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer(this.issuerUrl.toString())
      .setAudience(audience)
      .setIssuedAt()
      .setJti(randomUUID())
      .setExpirationTime(`${expiresIn}s`)
      .sign(this.tokenKey);
  }

  async verify(token, audience) {
    const { payload } = await jwtVerify(token, this.tokenKey, {
      issuer: this.issuerUrl.toString(),
      audience,
      algorithms: ['HS256'],
    });
    if (payload.jti && await this.state.isJtiBlocked(payload.jti)) throw new Error('token_revoked');
    return payload;
  }

  async registerClient(client) {
    const metadata = this.safeClientMetadata(client);
    const issuedAt = Math.floor(Date.now() / 1000);
    // Dynamic client registrations are public identifiers, not bearer credentials.
    // They must survive server restarts because ChatGPT reuses its registered
    // client_id when reconnecting.
    const clientId = await new SignJWT({ kind: 'oauth_client', metadata })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer(this.issuerUrl.toString())
      .setAudience('oauth-client')
      .setIssuedAt(issuedAt)
      .setJti(randomUUID())
      .sign(this.clientKey);
    return { ...metadata, client_id: clientId, client_id_issued_at: issuedAt };
  }

  async getClient(clientId) {
    try {
      const { payload } = await jwtVerify(clientId, this.clientKey, {
        issuer: this.issuerUrl.toString(),
        audience: 'oauth-client',
        algorithms: ['HS256'],
      });
      if (payload.kind !== 'oauth_client' || !payload.metadata) return undefined;
      const metadata = this.safeClientMetadata(payload.metadata);
      return { ...metadata, client_id: clientId, client_id_issued_at: payload.iat };
    } catch {
      // v0.1.1 incorrectly signed client_id values with a per-process key. The
      // exact ChatGPT client_id is pinned during migration so it can reconnect
      // without broadening trust to arbitrary unverifiable client identifiers.
      if (!this.trustedLegacyClientIds.has(clientId)) return undefined;
      try {
        const header = decodeProtectedHeader(clientId);
        const payload = decodeJwt(clientId);
        if (header.alg !== 'HS256' || header.typ !== 'JWT') return undefined;
        if (payload.iss !== this.issuerUrl.toString() || payload.aud !== 'oauth-client') return undefined;
        if (payload.kind !== 'oauth_client' || !payload.metadata) return undefined;
        const metadata = this.safeClientMetadata(payload.metadata);
        return { ...metadata, client_id: clientId, client_id_issued_at: payload.iat };
      } catch { return undefined; }
    }
  }

  async authorize(client, params, res) {
    const scopes = expandedScopes(splitScopes(params.scopes, this.defaultScopes), this.scopeAliases);
    if (!validScopes(scopes, this.requiredScopes, this.supportedScopes)) throw new InvalidScopeError('Requested scope is not allowed');
    if (!client.redirect_uris.includes(params.redirectUri)) throw new InvalidGrantError('redirect_uri does not match the registered client');
    if (!this.isTrustedRedirect(params.redirectUri)) throw new InvalidGrantError('redirect_uri is not trusted');
    const resource = params.resource ? params.resource.toString() : this.resourceUrl.toString();
    if (resource !== this.resourceUrl.toString()) throw new InvalidTargetError('Requested resource is not this MCP server');
    const code = await this.sign({
      kind: 'authorization_code',
      clientId: client.client_id,
      redirectUri: params.redirectUri,
      codeChallenge: params.codeChallenge,
      scopes,
      resource,
    }, 'oauth-code', AUTHORIZATION_SECONDS);
    const redirect = new URL(params.redirectUri);
    redirect.searchParams.set('code', code);
    if (params.state) redirect.searchParams.set('state', params.state);
    res.redirect(302, redirect.toString());
  }

  async challengeForAuthorizationCode(client, authorizationCode) {
    try {
      const payload = await this.verify(authorizationCode, 'oauth-code');
      if (payload.kind !== 'authorization_code' || payload.clientId !== client.client_id) throw new Error('invalid_grant');
      return String(payload.codeChallenge);
    } catch {
      throw new InvalidGrantError('Authorization code is invalid, expired, revoked, or already used');
    }
  }

  async exchangeAuthorizationCode(client, authorizationCode, codeVerifier, redirectUri, resource) {
    let payload;
    try { payload = await this.verify(authorizationCode, 'oauth-code'); } catch {
      throw new InvalidGrantError('Authorization code is invalid, expired, revoked, or already used');
    }
    if (payload.kind !== 'authorization_code' || payload.clientId !== client.client_id) throw new InvalidGrantError('Authorization code was not issued to this client');
    // The SDK token handler validates PKCE through challengeForAuthorizationCode
    // before calling this method. Re-check only when a verifier is forwarded by
    // an alternate compliant handler.
    if (codeVerifier && pkce(codeVerifier) !== payload.codeChallenge) throw new InvalidGrantError('code_verifier does not match the challenge');
    if (redirectUri !== payload.redirectUri) throw new InvalidGrantError('redirect_uri does not match the authorization code');
    const requestedResource = resource?.toString() ?? this.resourceUrl.toString();
    if (requestedResource !== payload.resource || requestedResource !== this.resourceUrl.toString()) throw new InvalidTargetError('Requested resource does not match the authorization code');
    try {
      // A public OAuth server may issue a refresh token at its own discretion.
      // Doing so here lets the connector renew the 15-minute access token
      // without asking the user to reconnect. Access scopes remain exactly the
      // authorized scopes and refresh tokens rotate on every use.
      const durableScopes = [...new Set([...payload.scopes, 'offline_access'])];
      return await this.issueTokens(client.client_id, durableScopes, {
        consumeJti: { jti: payload.jti, expiresAt: payload.exp },
      });
    } catch (error) {
      if (error?.message === 'invalid_grant') throw new InvalidGrantError('Authorization code is invalid, expired, revoked, or already used');
      throw error;
    }
  }

  async exchangeRefreshToken(client, refreshToken, scopes, resource) {
    const record = await this.state.inspectRefresh(refreshToken);
    if (!record || record.clientId !== client.client_id) throw new InvalidGrantError('Refresh token is invalid, expired, revoked, or already used');
    const requestedResource = resource?.toString() ?? this.resourceUrl.toString();
    if (requestedResource !== record.resource || requestedResource !== this.resourceUrl.toString()) throw new InvalidTargetError('Requested resource does not match the refresh token');
    const requestedScopes = expandedScopes(scopes?.length ? splitScopes(scopes, this.defaultScopes) : record.scopes, this.scopeAliases);
    const recordedScopes = expandedScopes(record.scopes, this.scopeAliases);
    if (!validScopes(requestedScopes, this.requiredScopes, this.supportedScopes) || requestedScopes.some((scope) => !recordedScopes.includes(scope))) throw new InvalidScopeError('Requested scope exceeds the refresh token grant');
    try {
      return await this.issueTokens(client.client_id, requestedScopes, {
        rotateRefreshToken: refreshToken,
        validateRefresh: (current) => {
          if (current.clientId !== client.client_id || current.resource !== this.resourceUrl.toString()) throw new InvalidGrantError('Refresh token does not match this client or resource');
          const currentScopes = expandedScopes(current.scopes, this.scopeAliases);
          if (requestedScopes.some((scope) => !currentScopes.includes(scope))) throw new InvalidScopeError('Requested scope exceeds the refresh token grant');
        },
      });
    } catch (error) {
      if (error?.message === 'invalid_grant') throw new InvalidGrantError('Refresh token is invalid, expired, revoked, or already used');
      throw error;
    }
  }

  async issueTokens(clientId, scopes, { consumeJti, rotateRefreshToken, validateRefresh } = {}) {
    const normalizedScopes = expandedScopes(splitScopes(scopes, this.defaultScopes), this.scopeAliases);
    const accessScopes = normalizedScopes.filter((scope) => scope !== 'offline_access');
    const accessToken = await this.sign({
      kind: 'access_token', clientId, scopes: accessScopes, resource: this.resourceUrl.toString(),
    }, this.resourceUrl.toString(), ACCESS_SECONDS);
    const result = {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: ACCESS_SECONDS,
      scope: accessScopes.join(' '),
    };
    let refreshRecord;
    if (normalizedScopes.includes('offline_access')) {
      result.refresh_token = randomBytes(32).toString('base64url');
      refreshRecord = {
        clientId,
        scopes: normalizedScopes,
        resource: this.resourceUrl.toString(),
        expiresAt: Math.floor(Date.now() / 1000) + REFRESH_SECONDS,
      };
    }
    await this.state.commitGrant({
      consumeJti,
      rotateRefreshToken,
      validateRefresh,
      newRefreshToken: result.refresh_token,
      refreshRecord,
    });
    return result;
  }

  async verifyAccessToken(token) {
    try {
      const payload = await this.verify(token, this.resourceUrl.toString());
      if (payload.kind !== 'access_token' || payload.resource !== this.resourceUrl.toString()) throw new Error('invalid_token');
      return {
        token,
        clientId: String(payload.clientId),
        scopes: expandedScopes(Array.isArray(payload.scopes) ? payload.scopes.map(String) : [], this.scopeAliases),
        expiresAt: payload.exp,
        resource: this.resourceUrl,
      };
    } catch {
      throw new InvalidTokenError('Invalid or revoked access token');
    }
  }

  async revokeToken(_client, request) {
    if (await this.state.revokeRefresh(request.token)) return;
    try {
      const { payload } = await jwtVerify(request.token, this.tokenKey, {
        issuer: this.issuerUrl.toString(),
        audience: this.resourceUrl.toString(),
        algorithms: ['HS256'],
      });
      if (payload.jti && payload.exp) await this.state.revokeJti(payload.jti, payload.exp);
    } catch { /* RFC 7009 does not disclose whether the presented token existed. */ }
  }
}

// Compatibility export for the pre-unified read host and its existing tests.
// New unified-business hosts must import BusinessOAuthProvider directly.
export const ProjectOsOAuthProvider = BusinessOAuthProvider;

export const OAUTH = Object.freeze({ ACCESS_SECONDS, REFRESH_SECONDS, SUPPORTED_SCOPES: [...DEFAULT_SUPPORTED_SCOPES] });
