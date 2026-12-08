import 'server-only';

import {
  buildOpenJarvisHeaders,
  getOpenJarvisConfig,
  type OpenJarvisConfig,
} from './client';

export interface OpenJarvisMcpToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, any>;
}

export interface OpenJarvisMcpCallResult {
  success: boolean;
  contentText: string;
  parsed?: any;
  isError?: boolean;
  error?: string;
}

const DEFAULT_TIMEOUT_MS = 35_000;

async function sendMcpJsonRpc(
  method: string,
  params: Record<string, any> = {},
  id: string | number = `ruhvi-${Date.now()}`,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<any> {
  const config: OpenJarvisConfig = getOpenJarvisConfig();
  if (!config.baseUrl) {
    throw new Error('OPENJARVIS_URL is not configured.');
  }

  const endpoint = `${config.baseUrl}/mcp`;
  const headers = buildOpenJarvisHeaders(config, {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      redirect: 'manual',
      signal: controller.signal,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id,
        method,
        params,
      }),
    });

    const location = res.headers.get('location') || '';
    if (res.status === 302 || location.includes('cloudflareaccess.com')) {
      throw new Error(
        'Cloudflare Access blocked the OpenJarvis MCP connection. Check COFOUNDER_DATA_API_CLIENT_ID and COFOUNDER_DATA_API_CLIENT_SECRET.'
      );
    }

    const rawText = await res.text();
    if (!res.ok) {
      throw new Error(
        `OpenJarvis MCP HTTP ${res.status}: ${rawText.slice(0, 240)}`
      );
    }

    let payload: any;
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('text/event-stream')) {
      const dataLines = rawText
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .filter(Boolean);
      const lastData = dataLines[dataLines.length - 1];
      if (!lastData) {
        throw new Error('OpenJarvis MCP returned empty SSE stream');
      }
      payload = JSON.parse(lastData);
    } else {
      payload = JSON.parse(rawText);
    }

    if (payload?.error) {
      throw new Error(payload.error.message || JSON.stringify(payload.error));
    }

    return payload?.result;
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error(`OpenJarvis MCP timed out after ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function initializeOpenJarvisMcp(): Promise<any> {
  return sendMcpJsonRpc('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'ruhvi-co-founder', version: '1.0.0' },
  });
}

export async function listOpenJarvisMcpTools(): Promise<
  OpenJarvisMcpToolSpec[]
> {
  const result = await sendMcpJsonRpc('tools/list', {});
  const tools = Array.isArray(result?.tools) ? result.tools : [];
  return tools.map((t: any) => ({
    name: String(t.name || ''),
    description: String(t.description || ''),
    inputSchema:
      t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : {},
  }));
}

export async function callOpenJarvisMcpTool(
  toolName: string,
  args: Record<string, any> = {},
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<OpenJarvisMcpCallResult> {
  try {
    const result = await sendMcpJsonRpc(
      'tools/call',
      { name: toolName, arguments: args },
      `call-${Date.now()}`,
      timeoutMs
    );

    const blocks = Array.isArray(result?.content) ? result.content : [];
    const contentText = blocks
      .map((b: any) => (typeof b?.text === 'string' ? b.text : ''))
      .filter(Boolean)
      .join('\n');

    let parsed: any;
    try {
      parsed = contentText ? JSON.parse(contentText) : undefined;
    } catch {
      parsed = undefined;
    }

    const isError = Boolean(result?.isError);
    return {
      success: !isError,
      isError,
      contentText,
      parsed,
      error: isError ? contentText || 'MCP tool returned error' : undefined,
    };
  } catch (err: any) {
    return {
      success: false,
      isError: true,
      contentText: '',
      error: err?.message || 'OpenJarvis MCP call failed',
    };
  }
}
