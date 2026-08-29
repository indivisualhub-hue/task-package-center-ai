import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as z from 'zod/v4';
import { MCP_VERSION } from './version.mjs';

function result(value) {
  const text = JSON.stringify(value);
  return {
    content: [{ type: 'text', text }],
    structuredContent: value,
  };
}

function errorResult(error) {
  const code = typeof error?.code === 'string' ? error.code : 'read_failed';
  const value = error?.payload ?? {
    error: {
      code,
      message: code.replace(/_/g, ' '),
      http_status: Number(error?.status) || 500,
      retryable: false,
      request_id: 'mcp-local',
    },
  };
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(value) }],
    structuredContent: value,
  };
}

const annotations = Object.freeze({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });

export const READ_TOOL_NAMES = Object.freeze([
  'get_business_object_manifest', 'query_business_objects', 'get_business_object_exact', 'get_business_object_placement',
  'list_frontend_pages', 'get_frontend_page_contract',
]);

export function registerReadTools(server, service) {

  server.registerTool('get_business_object_manifest', {
    title: 'Get business object manifest',
    description: 'Read the live shared registry of approved isolated-staging business objects, safe fields, enums, relations, query fields and MCP read-only actions.',
    inputSchema: {},
    annotations,
  }, async () => {
    try { return result(await service.manifest()); } catch (error) { return errorResult(error); }
  });

  server.registerTool('query_business_objects', {
    title: 'Query registered business objects',
    description: 'Query one live-registered business object type. Call get_business_object_manifest first. Unknown objects, fields, sensitive/system data and all writes fail closed.',
    inputSchema: {
      objectType: z.string().trim().min(1).max(100),
      query: z.string().trim().max(200).optional().default(''),
      status: z.string().trim().max(80).optional().default(''),
      projectId: z.number().int().positive().optional(),
      relationName: z.string().trim().max(100).optional().default(''),
      relationId: z.number().int().positive().optional(),
      filtersJson: z.string().trim().max(8000).optional().default(''),
      sort: z.string().trim().max(100).optional().default('-updatedAt'),
      page: z.number().int().min(1).max(10_000).optional().default(1),
      pageSize: z.number().int().min(1).max(50).optional().default(20),
    },
    annotations,
  }, async (args) => {
    try { return result(await service.queryBusinessObjects(args)); } catch (error) { return errorResult(error); }
  });

  server.registerTool('get_business_object_exact', {
    title: 'Get one exact registered business object',
    description: 'Read one exact record from a live-registered business object type, projected to safe fields and relation IDs only.',
    inputSchema: { objectType: z.string().trim().min(1).max(100), recordId: z.number().int().positive() },
    annotations,
  }, async (args) => {
    try { return result(await service.getBusinessObjectExact(args)); } catch (error) { return errorResult(error); }
  });

  server.registerTool('get_business_object_placement', {
    title: 'Get verified business object placement',
    description: 'Resolve one exact live-registered record to only the approved frontend page/block, filter, sort, display and relation facts that can be proven from the unified API. An unmapped or partial result is not a guessed placement.',
    inputSchema: { objectType: z.string().trim().regex(/^[a-z][a-z0-9_]{1,99}$/), recordId: z.number().int().positive() },
    annotations,
  }, async (args) => {
    try { return result(await service.getBusinessObjectPlacement(args)); } catch (error) { return errorResult(error); }
  });

  server.registerTool('list_frontend_pages', {
    title: '列出中台前台页面合同',
    description: '列出统一 API 明确批准向负责人暴露的前台页面及当前视图版本；不代理任意原始页面配置。',
    inputSchema: {},
    annotations,
  }, async () => {
    try { return result(await service.listFrontendPages()); } catch (error) { return errorResult(error); }
  });

  server.registerTool('get_frontend_page_contract', {
    title: '读取一个前台页面安全合同',
    description: '按稳定页面键读取区块、字段、筛选、排序和动作配置的安全语义投影；不代表浏览器最终渲染验收。',
    inputSchema: { pageKey: z.string().trim().regex(/^[a-z][a-z0-9_]{2,80}$/) },
    annotations,
  }, async (args) => {
    try { return result(await service.getFrontendPageContract(args)); } catch (error) { return errorResult(error); }
  });

  return server;
}

export function createMcpServer(service) {
  const server = new McpServer({
    name: 'nocobase-ai-project-os-readonly',
    version: MCP_VERSION,
    description: 'Read-only thin MCP adapter for the approved unified middle-platform API.',
  });
  return registerReadTools(server, service);
}
