jest.mock('server-only', () => ({}));

import {
  parseApprovalReplyDecision,
  extractApprovalIdFromText,
} from '@/lib/ai/co-founder/ruhchat-approval';
import { validateActionPayloadSanity } from '@/lib/ai/co-founder/security';
import { TOOL_PERMISSION_MAP } from '@/lib/ai/mcp-auth';
import { chatWithOpenJarvis } from '@/lib/openjarvis/client';
import {
  listOpenJarvisMcpTools,
  callOpenJarvisMcpTool,
} from '@/lib/openjarvis/mcp-client';

describe('Two-Way Autonomous Council, RuhChat Approvals & OpenJarvis MCP', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      OPENJARVIS_URL: 'https://jarvis.ruhvi.in',
      OPENJARVIS_API_KEY: 'oj_sk_test_123',
      COFOUNDER_DATA_API_CLIENT_ID: 'cf_id_test',
      COFOUNDER_DATA_API_CLIENT_SECRET: 'cf_sec_test',
    };
  });

  afterEach(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('parses multilingual Yes/No Founder replies accurately without false positives', () => {
    expect(parseApprovalReplyDecision('Yes')).toBe('approved');
    expect(parseApprovalReplyDecision('হ্যাঁ')).toBe('approved');
    expect(parseApprovalReplyDecision('haan live koro')).toBeNull();
    expect(parseApprovalReplyDecision('লাইভ করো')).toBe('approved');
    expect(parseApprovalReplyDecision('No')).toBe('rejected');
    expect(parseApprovalReplyDecision('না')).toBe('rejected');
    expect(parseApprovalReplyDecision('বাদ দাও')).toBe('rejected');
    expect(parseApprovalReplyDecision('rollback')).toBe('rollback');
    expect(parseApprovalReplyDecision('রোলব্যাক')).toBe('rollback');
    expect(parseApprovalReplyDecision('ফেরত নাও')).toBe('rollback');
    expect(
      parseApprovalReplyDecision(
        'আমি ভাবছি আগামীকাল অফারটা নিয়ে আরেকটু ভাবব, এখন না।'
      )
    ).toBeNull();
  });

  it('extracts approval UUID marker from RuhChat proposal text', () => {
    const id = '123e4567-e89b-42d3-a456-426614174000';
    expect(
      extractApprovalIdFromText(`প্রস্তাব তৈরি হয়েছে\n[APPROVAL_ID:${id}]`)
    ).toBe(id);
    expect(extractApprovalIdFromText('normal message')).toBeNull();
  });

  it('validates payloads cleanly for live site banner, blog, promotion, SEO, and campaigns', () => {
    expect(
      validateActionPayloadSanity('update_homepage_banner', {}).valid
    ).toBe(false);
    expect(
      validateActionPayloadSanity('update_homepage_banner', {
        banner_link: 'javascript:alert(1)',
      }).valid
    ).toBe(false);
    expect(
      validateActionPayloadSanity('update_homepage_banner', {
        hero_title: 'Akshaya Tritiya Fine Gold Collection',
        banner_enabled: true,
        banner_text: 'Flat 15% Off on 22K Plated Designs',
      }).valid
    ).toBe(true);

    expect(
      validateActionPayloadSanity('publish_blog_post', {
        slug: 'anti-tarnish-care-guide',
      }).valid
    ).toBe(true);
    expect(validateActionPayloadSanity('publish_blog_post', {}).valid).toBe(
      false
    );

    expect(
      validateActionPayloadSanity('activate_promotion_offer', {
        name: 'Festive 15%',
        discount_value: 15,
      }).valid
    ).toBe(true);
    expect(
      validateActionPayloadSanity('activate_promotion_offer', {
        name: 'Invalid',
        discount_value: -5,
      }).valid
    ).toBe(false);

    expect(
      validateActionPayloadSanity('update_seo_metadata', {
        entity_type: 'product',
        slug: 'kundan-pearl-jhumka',
      }).valid
    ).toBe(true);

    expect(
      validateActionPayloadSanity('publish_marketing_campaign', {
        campaign_name: 'Poila Boishakh Launch',
      }).valid
    ).toBe(true);
  });

  it('registers permission gates for all new two-way MCP and execution tools', () => {
    expect(TOOL_PERMISSION_MAP.update_homepage_banner).toEqual({
      module: 'website_management',
      action: 'write',
    });
    expect(TOOL_PERMISSION_MAP.publish_blog_post).toEqual({
      module: 'blog',
      action: 'write',
    });
    expect(TOOL_PERMISSION_MAP.activate_promotion_offer).toEqual({
      module: 'offers',
      action: 'write',
    });
    expect(TOOL_PERMISSION_MAP.update_seo_metadata).toEqual({
      module: 'analytics',
      action: 'write',
    });
    expect(TOOL_PERMISSION_MAP.publish_marketing_campaign).toEqual({
      module: 'marketing_campaign',
      action: 'write',
    });
    expect(TOOL_PERMISSION_MAP.list_openjarvis_mcp_tools).toEqual({
      module: 'mcp_tools',
      action: 'read',
    });
    expect(TOOL_PERMISSION_MAP.call_openjarvis_mcp_tool).toEqual({
      module: 'mcp_tools',
      action: 'write',
    });
    expect(TOOL_PERMISSION_MAP.collaborate_with_co_founder).toEqual({
      module: 'mcp_tools',
      action: 'read',
    });
    expect(TOOL_PERMISSION_MAP.propose_for_founder_approval).toEqual({
      module: 'mcp_tools',
      action: 'write',
    });
    expect(TOOL_PERMISSION_MAP.run_autonomous_council).toEqual({
      module: 'mcp_tools',
      action: 'read',
    });
  });

  it('calls OpenJarvis /mcp JSON-RPC endpoint with Cloudflare Access + Bearer headers', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () =>
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            result: {
              tools: [
                {
                  name: 'web_search',
                  description: 'Search the web',
                  inputSchema: { type: 'object' },
                },
              ],
            },
          }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () =>
          JSON.stringify({
            jsonrpc: '2.0',
            id: 2,
            result: {
              content: [{ type: 'text', text: '{"hits":2}' }],
              isError: false,
            },
          }),
      });
    global.fetch = fetchMock as any;

    const tools = await listOpenJarvisMcpTools();
    expect(tools).toHaveLength(1);
    expect(tools[0].name).toBe('web_search');

    const callRes = await callOpenJarvisMcpTool('web_search', { q: 'ruhvi' });
    expect(callRes.success).toBe(true);
    expect(callRes.parsed).toEqual({ hits: 2 });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://jarvis.ruhvi.in/mcp');
    expect(init.headers['CF-Access-Client-Id']).toBe('cf_id_test');
    expect(init.headers['CF-Access-Client-Secret']).toBe('cf_sec_test');
    expect(init.headers.Authorization).toBe('Bearer oj_sk_test_123');
  });

  it('uses gemini-3.5-flash-lite as fast default model in chatWithOpenJarvis', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        model: 'gemini-3.5-flash-lite',
        choices: [{ message: { content: 'Ready.' } }],
      }),
    });
    global.fetch = fetchMock as any;

    const res = await chatWithOpenJarvis({
      messages: [{ role: 'user', content: 'status?' }],
    });
    expect(res.content).toBe('Ready.');
    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(init.body);
    expect(body.model).toBe('gemini-3.5-flash-lite');
  });
});
