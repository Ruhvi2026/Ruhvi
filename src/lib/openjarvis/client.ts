import 'server-only';

export interface OpenJarvisConfig {
  baseUrl: string;
  apiKey: string;
  cfClientId: string;
  cfClientSecret: string;
}

export interface OpenJarvisChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface OpenJarvisChatRequest {
  messages: OpenJarvisChatMessage[];
  model?: string;
  agent?: string;
  temperature?: number;
  maxTokens?: number;
}

export interface OpenJarvisChatResponse {
  content: string;
  model: string;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

export interface OpenJarvisHealthResult {
  online: boolean;
  url: string;
  status: string;
  models?: string[];
  error?: string;
}

export function getOpenJarvisConfig(): OpenJarvisConfig {
  return {
    baseUrl: (process.env.OPENJARVIS_URL || 'https://jarvis.ruhvi.in')
      .trim()
      .replace(/\/+$/, ''),
    apiKey: (process.env.OPENJARVIS_API_KEY || '').trim(),
    cfClientId: (process.env.COFOUNDER_DATA_API_CLIENT_ID || '').trim(),
    cfClientSecret: (process.env.COFOUNDER_DATA_API_CLIENT_SECRET || '').trim(),
  };
}

export function buildOpenJarvisHeaders(
  config: OpenJarvisConfig,
  extra: Record<string, string> = {}
): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  if (config.apiKey) {
    headers.Authorization = `Bearer ${config.apiKey}`;
  }
  if (config.cfClientId && config.cfClientSecret) {
    headers['CF-Access-Client-Id'] = config.cfClientId;
    headers['CF-Access-Client-Secret'] = config.cfClientSecret;
  }
  return headers;
}

function isCloudflareAccessRedirect(res: Response): boolean {
  const location = res.headers?.get?.('location') || '';
  return (
    res.status === 302 ||
    (res.status === 403 && location.includes('cloudflareaccess.com')) ||
    location.includes('cloudflareaccess.com')
  );
}

export async function checkOpenJarvisHealth(): Promise<OpenJarvisHealthResult> {
  const config = getOpenJarvisConfig();
  if (!config.baseUrl) {
    return {
      online: false,
      url: '',
      status: 'unconfigured',
      error: 'OPENJARVIS_URL is not configured',
    };
  }

  try {
    const res = await fetch(`${config.baseUrl}/health`, {
      method: 'GET',
      headers: buildOpenJarvisHeaders(config),
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });

    if (isCloudflareAccessRedirect(res)) {
      return {
        online: false,
        url: config.baseUrl,
        status: 'access_denied',
        error:
          'Cloudflare Access rejected service authentication (check COFOUNDER_DATA_API_CLIENT_ID / SECRET).',
      };
    }

    if (!res.ok) {
      return {
        online: false,
        url: config.baseUrl,
        status: `http_${res.status}`,
        error: `OpenJarvis health check returned HTTP ${res.status}`,
      };
    }

    const data = (await res.json().catch(() => ({}))) as { status?: string };
    let models: string[] | undefined;

    try {
      const mRes = await fetch(`${config.baseUrl}/v1/models`, {
        method: 'GET',
        headers: buildOpenJarvisHeaders(config),
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      });
      if (mRes.ok) {
        const mJson = (await mRes.json().catch(() => ({}))) as {
          data?: Array<{ id?: string }>;
        };
        if (Array.isArray(mJson.data)) {
          models = mJson.data.map((m) => m.id || '').filter(Boolean);
        }
      }
    } catch {
      // Optional model list failure should not fail health status.
    }

    return {
      online: data.status === 'ok',
      url: config.baseUrl,
      status: data.status || 'unknown',
      models,
    };
  } catch (err: unknown) {
    return {
      online: false,
      url: config.baseUrl,
      status: 'offline',
      error:
        err instanceof Error
          ? err.message
          : 'OpenJarvis laptop server is unreachable',
    };
  }
}

export async function chatWithOpenJarvis(
  request: OpenJarvisChatRequest
): Promise<OpenJarvisChatResponse> {
  const config = getOpenJarvisConfig();
  if (!config.apiKey) {
    throw new Error('OPENJARVIS_API_KEY is not configured on the server.');
  }

  const payload: Record<string, unknown> = {
    model: request.model || 'gemini-3.5-flash-lite',
    messages: request.messages,
  };
  if (request.agent) {
    payload.agent = request.agent;
  }
  if (typeof request.temperature === 'number') {
    payload.temperature = request.temperature;
  }
  if (typeof request.maxTokens === 'number') {
    payload.max_tokens = request.maxTokens;
  }

  const res = await fetch(`${config.baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: buildOpenJarvisHeaders(config, {
      'Content-Type': 'application/json',
    }),
    body: JSON.stringify(payload),
    redirect: 'manual',
    signal: AbortSignal.timeout(45000),
  });

  if (isCloudflareAccessRedirect(res)) {
    throw new Error(
      'Cloudflare Access rejected OpenJarvis service token authentication.'
    );
  }

  const json = (await res.json().catch(() => ({}))) as {
    error?: { message?: string } | string;
    detail?: string;
    model?: string;
    usage?: OpenJarvisChatResponse['usage'];
    choices?: Array<{ message?: { content?: string } }>;
  };

  if (!res.ok) {
    const errMsg =
      (typeof json.error === 'object' ? json.error?.message : json.error) ||
      json.detail ||
      `OpenJarvis returned HTTP ${res.status}`;
    throw new Error(errMsg);
  }

  const content = json.choices?.[0]?.message?.content || '';
  return {
    content,
    model: json.model || (payload.model as string),
    usage: json.usage,
  };
}
