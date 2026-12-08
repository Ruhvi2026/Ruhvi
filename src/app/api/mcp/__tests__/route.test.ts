jest.mock('server-only', () => ({}));

jest.mock('@/lib/ai/mcp-auth', () => {
  const actual = jest.requireActual('@/lib/ai/mcp-auth');
  return {
    ...actual,
    authenticateMcpRequest: jest.fn().mockResolvedValue({
      ok: true,
      keyId: 'test-key-id',
      keyName: 'openjarvis-autonomous-bridge',
      scopeLevel: 'write',
      scopes: [
        'mcp_tools:read',
        'mcp_tools:write',
        'analytics:read',
        'products:read_write',
        'blog:read_write',
        'offers:read_write',
        'coupons:read_write',
        'website_management:read_write',
        'marketing_campaign:read_write',
        'inventory:read',
        'orders:read',
      ],
    }),
  };
});

import { NextRequest } from 'next/server';
import { POST } from '../route';

describe('POST /api/mcp handshake & tools/list', () => {
  it('handles initialize and tools/list cleanly', async () => {
    const initReq = new NextRequest('https://ruhvi.in/api/mcp', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ruhvi_test',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'openjarvis', version: '0.1.0' },
        },
      }),
    });

    const initRes = await POST(initReq);
    const initText = await initRes.text();
    expect(initRes.status).toBe(200);
    const initJson = JSON.parse(initText);
    expect(initJson.result?.serverInfo?.name).toBe('ruhvi-mcp-server');

    const listReq = new NextRequest('https://ruhvi.in/api/mcp', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ruhvi_test',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
        params: {},
      }),
    });

    const listRes = await POST(listReq);
    const listText = await listRes.text();
    expect(listRes.status).toBe(200);
    const listJson = JSON.parse(listText);
    expect(Array.isArray(listJson.result?.tools)).toBe(true);
    expect(listJson.result.tools.length).toBeGreaterThan(10);
  });
});
