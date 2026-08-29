const requestedProfile = process.env.MCP_PROFILE ?? '';
// `write_bridge` remains a deployment compatibility alias. It starts the same
// user-facing unified-business MCP as the explicit `unified_business` profile.
const unifiedBusiness = requestedProfile === 'unified_business' || requestedProfile === 'write_bridge';
const module = unifiedBusiness ? await import('./write-server.mjs') : await import('./server.mjs');
const config = unifiedBusiness ? module.loadUnifiedBusinessConfig() : module.loadConfig();
const runtime = unifiedBusiness ? module.createUnifiedBusinessRuntime(config) : module.createRuntime(config);
await runtime.listen();

console.log(JSON.stringify({
  event: 'service_started',
  service: unifiedBusiness ? 'middle-platform-unified-business-data-mcp' : 'middle-platform-unified-api-readonly-mcp',
  profile: unifiedBusiness ? 'unified_business' : 'readonly',
}));

const shutdown = async () => {
  try { await runtime.close(); } finally { process.exit(0); }
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
