import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as z from 'zod/v4';
import { MCP_VERSION } from './version.mjs';
import { WRITE_BRIDGE_POLICY } from './write-service.mjs';

export const WRITE_BRIDGE_VERSION = MCP_VERSION;
export const WRITE_TOOL_NAMES = Object.freeze([
  'get_write_contract',
  'create_business_object',
  'update_business_object',
  'get_write_receipt',
  'delete_business_object',
  'execute_business_object_batch',
]);

function result(value) {
  return {
    content: [{ type: 'text', text: JSON.stringify(value) }],
    structuredContent: value,
  };
}

function errorResult(error) {
  const code = typeof error?.code === 'string' ? error.code : 'write_failed';
  const value = error?.payload ?? {
    error: {
      code,
      message: code.replace(/_/g, ' '),
      http_status: Number(error?.status) || 500,
      retryable: false,
      request_id: 'mcp-write-local',
    },
  };
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(value) }],
    structuredContent: value,
  };
}

const readAnnotations = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
});

const writeAnnotations = Object.freeze({
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
});

const deleteAnnotations = Object.freeze({ ...writeAnnotations, destructiveHint: true });

const objectType = z.string().trim().regex(/^[a-z][a-z0-9_]{0,99}$/);
const operationKey = z.string().trim().regex(/^[A-Za-z0-9._:-]{8,120}$/);
const writeValues = z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,99}$/), z.unknown());

export function registerWriteTools(server, service) {

  server.registerTool('get_write_contract', {
    title: '读取中台写入能力合同',
    description: '先调用此工具读取isolated-staging统一API的实时对象清单、可写字段、create/update/delete能力和幂等恢复模式。桥内不保存对象白名单；manifest未允许的动作由统一API拒绝。',
    inputSchema: {
      objectType: objectType.optional().default(''),
    },
    annotations: readAnnotations,
  }, async (args) => {
    try { return result(await service.getWriteContract(args)); } catch (error) { return errorResult(error); }
  });

  server.registerTool('create_business_object', {
    title: '创建一个受控中台业务对象',
    description: '仅在isolated-staging中，通过统一API创建manifest明确允许的对象。必须先读取写入合同并提供唯一operation key；真实API receipt、audit和readback原样返回。禁止生产和system-admin。',
    inputSchema: {
      objectType,
      operationKey,
      values: writeValues,
    },
    annotations: writeAnnotations,
  }, async (args) => {
    try { return result(await service.createBusinessObject(args)); } catch (error) { return errorResult(error); }
  });

  server.registerTool('update_business_object', {
    title: '更新一个受控中台业务对象',
    description: '仅在isolated-staging中，通过统一API更新manifest明确允许的对象和字段。必须提供精确record id、唯一operation key及最近读回的expected updatedAt；stale、冲突、receipt和audit均保留API真实结果。',
    inputSchema: {
      objectType,
      recordId: z.number().int().positive().safe(),
      operationKey,
      expectedUpdatedAt: z.string().datetime({ offset: true }),
      changes: writeValues,
    },
    annotations: writeAnnotations,
  }, async (args) => {
    try { return result(await service.updateBusinessObject(args)); } catch (error) { return errorResult(error); }
  });

  server.registerTool('get_write_receipt', {
    title: '读取中台写入持久回执',
    description: '按operation key读取统一API中的真实持久回执，用于确认in_progress、failed或committed，以及丢失响应后的安全恢复；本工具不写数据。',
    inputSchema: { operationKey },
    annotations: readAnnotations,
  }, async (args) => {
    try { return result(await service.getWriteReceipt(args)); } catch (error) { return errorResult(error); }
  });

  server.registerTool('delete_business_object', {
    title: '删除一个受控中台业务对象',
    description: '仅在isolated-staging中，通过统一API删除manifest明确允许的业务对象。必须提供精确record id、唯一operation key和最近读回的expected updatedAt；删除后的exact read=404，但真实receipt和audit保留。',
    inputSchema: {
      objectType,
      recordId: z.number().int().positive().safe(),
      operationKey,
      expectedUpdatedAt: z.string().datetime({ offset: true }),
    },
    annotations: deleteAnnotations,
  }, async (args) => {
    try { return result(await service.deleteBusinessObject(args)); } catch (error) { return errorResult(error); }
  });

  server.registerTool('execute_business_object_batch', {
    title: '顺序执行最多100项中台业务操作',
    description: '仅是最多100项的顺序薄包装：先整体校验结构、action、必填字段及operation key唯一性，结构失败时零上游写；通过后逐项调用现有单条统一API。它不是事务、队列或补偿器；运行期部分失败会逐项如实返回receipt或error。',
    inputSchema: {
      operations: z.array(z.object({
        action: z.enum(['create', 'update', 'delete']),
        objectType,
        operationKey,
        recordId: z.number().int().positive().safe().optional(),
        expectedUpdatedAt: z.string().datetime({ offset: true }).optional(),
        values: writeValues.optional(),
        changes: writeValues.optional(),
      }).strict()).min(1).max(WRITE_BRIDGE_POLICY.MAX_BATCH_OPERATIONS),
    },
    annotations: deleteAnnotations,
  }, async (args) => {
    try { return result(await service.executeSequentialBatch(args)); } catch (error) { return errorResult(error); }
  });

  return server;
}

export function createWriteMcpServer(service) {
  const server = new McpServer({
    name: 'middle-platform-unified-business-data',
    version: WRITE_BRIDGE_VERSION,
    description: 'Isolated-staging middle-platform business-data tools. The unified API manifest is the sole object, field, permission and idempotency authority.',
  });
  return registerWriteTools(server, service);
}
