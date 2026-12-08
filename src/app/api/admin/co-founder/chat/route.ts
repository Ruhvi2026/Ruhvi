import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { requireAdmin } from '@/lib/auth/require-admin';
import { getCoFounderSystemPrompt } from '@/lib/ai/co-founder/brain';
import {
  runCoFounderAgentLoop,
  DANGLING_PROMISE_REGEX,
} from '@/lib/ai/co-founder/orchestrator';
import { runAgenticStreamingSession } from '@/lib/ai/co-founder/streamer';
import { getUserScopes } from '@/lib/auth/rbac';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { createServerClient } from '@supabase/ssr';
import { resolveEffectiveApiKey } from '@/lib/ai/keys';
import { assertSafeOutboundUrl } from '@/lib/security/ssrf';
import {
  enforceCoFounderRateLimit,
  createRateLimitHeaders,
} from '@/lib/ai/co-founder/rate-limiter';
import { ConversationRepository } from '@/lib/ai/co-founder/conversations/repository';
import {
  transcribeAudioBuffer,
  detectAudioLanguage,
} from '@/lib/ai/transcribe-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

interface ChatHistoryItem {
  sender: 'user' | 'assistant';
  text: string;
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok || !auth.uid) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const {
      conversationId,
      channel = 'text',
      provider: requestedProvider,
      model: requestedModel,
      language,
      voiceStyle,
      agenticLoop: requestedAgenticLoop,
      maxIterations: requestedMaxIterations,
      stream: requestedStream,
    } = body;
    let messages = body.messages;

    const wantsStream =
      Boolean(requestedStream) ||
      req.headers.get('accept')?.includes('text/event-stream') === true;

    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return NextResponse.json(
        { error: 'Messages array is required' },
        { status: 400 }
      );
    }

    const latest = messages[messages.length - 1];
    if (!latest?.text && (latest?.imageUrl || latest?.imageBase64)) {
      latest.text =
        'Please review this attached image and share your analysis and thoughts.';
    }

    const userAttachments: any[] = [];
    if (latest?.imageUrl) {
      userAttachments.push({
        url: latest.imageUrl,
        type: 'image',
      });
    }
    if (Array.isArray((latest as any)?.attachments)) {
      userAttachments.push(...(latest as any).attachments);
    }

    if (conversationId && latest?.text) {
      await ConversationRepository.appendMessage({
        conversationId,
        senderType: 'user',
        senderId: auth.uid,
        content: latest.text,
        contentType: userAttachments.length > 0 ? 'image' : 'text',
        attachments: userAttachments.length > 0 ? userAttachments : undefined,
      }).catch((err) =>
        console.warn('[chat/route] Failed to append user message:', err)
      );
    }

    // Load authoritative previous conversation history from server repository if conversationId is provided
    let effectiveMessages = messages;
    if (conversationId) {
      try {
        const repoData =
          await ConversationRepository.getConversationWithMessages(
            conversationId,
            auth.uid,
            30
          );
        if (repoData?.messages && repoData.messages.length > 0) {
          const serverHistory: ChatHistoryItem[] = repoData.messages.map(
            (m) => ({
              sender: m.senderType === 'user' ? 'user' : 'assistant',
              text: m.content,
            })
          );
          const latestClientMsg = messages[messages.length - 1];
          if (
            latestClientMsg &&
            (serverHistory.length === 0 ||
              serverHistory[serverHistory.length - 1].text !==
                latestClientMsg.text)
          ) {
            serverHistory.push(latestClientMsg);
          }
          if (serverHistory.length > 0) {
            effectiveMessages = serverHistory;
          }
        }
      } catch (repoErr) {
        console.warn(
          '[chat/route] Could not load server conversation history, using client messages:',
          repoErr
        );
      }
      messages = effectiveMessages;
    }

    // Single canonical transcription: skip re-transcription if client already provided a valid transcript
    const hasExistingTranscript =
      latest?.text &&
      !latest.text.startsWith('🎤') &&
      !latest.text.startsWith('[Voice Note') &&
      latest.text !== 'Voice Note' &&
      latest.text.trim().length > 0;

    let effectiveLanguage = language;

    let audioTranscription: string | null = null;
    if (!hasExistingTranscript && (latest?.audioBase64 || latest?.audioUrl)) {
      try {
        let audioBuf: Buffer | null = null;
        let mimeType = latest.audioMimeType || 'audio/mp4';

        if (latest.audioBase64) {
          const rawBase64 = latest.audioBase64.replace(
            /^data:[^;]+;base64,/,
            ''
          );
          audioBuf = Buffer.from(rawBase64, 'base64');
        } else if (latest.audioUrl) {
          try {
            assertSafeOutboundUrl(latest.audioUrl);
            const audioFetch = await fetch(latest.audioUrl, {
              signal: AbortSignal.timeout(8000),
            });
            if (audioFetch.ok) {
              const arrBuf = await audioFetch.arrayBuffer();
              audioBuf = Buffer.from(arrBuf);
              const cType = audioFetch.headers.get('content-type');
              if (cType) mimeType = cType;
            }
          } catch (fetchErr) {
            console.warn(
              '[Co-Founder Chat] Failed to fetch audioUrl for transcription:',
              fetchErr
            );
          }
        }

        if (audioBuf && audioBuf.length > 0) {
          const trRes = await transcribeAudioBuffer(audioBuf, mimeType);
          if (trRes?.transcript && trRes.transcript.trim().length > 0) {
            audioTranscription = trRes.transcript.trim();
            latest.text = audioTranscription;
            if (
              trRes.detectedLanguage &&
              trRes.detectedLanguage !== 'none' &&
              (!effectiveLanguage || effectiveLanguage === 'auto')
            ) {
              effectiveLanguage = trRes.detectedLanguage;
            }
          }
        }
      } catch (transcribeErr: any) {
        console.warn(
          '[Co-Founder Chat] Audio transcription warning:',
          transcribeErr?.message
        );
        if (
          !latest?.text ||
          latest.text.startsWith('🎤') ||
          latest.text.startsWith('[Voice Note')
        ) {
          latest.text =
            'Founder shared a voice message, but transcription was not clear. Please ask them politely to clarify their request or type it.';
        }
      }
    }

    if (!latest?.text) {
      return NextResponse.json(
        { error: 'Message text, audio or image is required' },
        { status: 400 }
      );
    }

    // Auto-detect language from user text if not explicitly provided
    if (
      (!effectiveLanguage || effectiveLanguage === 'auto') &&
      latest?.text &&
      !latest.text.startsWith('[Voice Note')
    ) {
      const detected = detectAudioLanguage(latest.text);
      if (detected !== 'none') {
        effectiveLanguage = detected;
      }
    }

    // Enforce Co-Founder rate limiting per user/role & channel tier
    const rateLimitTier = channel === 'voice' ? 'voice' : 'chat';
    const rateLimitCheck = enforceCoFounderRateLimit(auth.uid, {
      tier: rateLimitTier,
      role: auth.role || 'founder',
    });
    if (!rateLimitCheck.success) {
      return rateLimitCheck.response!;
    }

    // 1. Synthesize prioritized Co-Founder System Prompt
    let systemPrompt = await getCoFounderSystemPrompt({
      userId: auth.uid,
      userRole: auth.role || 'founder',
      adminName: 'Founder',
      channel: channel as 'voice' | 'text',
      sessionGoal: latest.text,
      language: effectiveLanguage,
      voiceStyle,
    });

    // Inject Intent-Aware Image Handling Instructions if image is present
    if (latest.imageUrl || latest.imageBase64) {
      const imgRef = latest.imageUrl || latest.imageBase64;
      systemPrompt +=
        `\n\n[USER ATTACHED IMAGE / FILE CONTEXT]:\n` +
        `The founder has attached an image or file (${latest.imageUrl ? `URL: "${latest.imageUrl}"` : 'Base64 image data'}).\n` +
        `CRITICAL RULES FOR UPLOADED FILES & IMAGES:\n` +
        `1. DO NOT AUTOMATICALLY ASSUME THIS IS A JEWELRY PRODUCT OR CATALOG ITEM. The founder shares diverse files:\n` +
        `   - General photos, character designs, or personal images\n` +
        `   - Business documents, receipts, invoices, revenue charts, or reports\n` +
        `   - Competitor screenshots, website designs, ads, or mockups\n` +
        `   - Packaging, graphics, or general discussion images\n` +
        `2. MULTIMODAL UNDERSTANDING:\n` +
        `   - Accurately inspect and understand the actual content of the image or file using multimodal vision.\n` +
        `   - Respond directly to what the founder asks about the image/file.\n` +
        `3. PRODUCT SHOOT & DRAFT CATALOG WORKFLOW (TRIGGERED WHEN FOUNDER SELECTS 'PRODUCT SHOOT' OR INSTRUCTS TO DRAFT/SHOOT A JEWELRY ITEM):\n` +
        `   - Step A: Call 'generate_product_studio_photos' with { upload_to_cloudinary: true, image_url: "${latest.imageUrl || ''}", image_base64: "${latest.imageBase64 || ''}" } to produce all 6 art-directed catalog photo frames (2 model wears, studio hero, flatlay, side 45°, macro texture).\n` +
        `   - Step B: From the photo analysis, formulate high-converting luxury Product Name, clean URL Slug, rich SEO Description, appropriate Category Name (e.g. Necklaces, Earrings, Rings), realistic luxury-affordable Pricing (price, MRP), Meta Title, Meta Description, and SEO Keywords.\n` +
        `   - Step C: Call 'create_draft_product' with all the above fields and the 6 generated photo URLs. This saves the product as a DRAFT in the catalog and automatically queues an approval request to publish it to the live store.\n` +
        `   - Step D: Present the 6 photo results, product name, slug, price, category, and SEO copy to the founder, letting them know the product draft is ready and waiting in their Approvals tab for final authorization to publish.`;
    }

    // Check if user is asking to browse a URL or mentioned a website
    let browsingResult: any = null;
    const urlMatch = latest.text.match(
      /https?:\/\/[^\s]+|(?:www\.)?[a-zA-Z0-9-]+\.(?:com|in|co|org|net|io|store|shop|app)(?:\/[^\s]*)?/i
    );
    const browseIntent =
      /(browse|check|look at|inspect|open|visit|analyze|scrape|website|competitor|view|see)/i.test(
        latest.text
      );

    if (urlMatch && (browseIntent || urlMatch[0].startsWith('http'))) {
      try {
        const targetUrl = urlMatch[0];
        const { browseWebPageWithPlaywright } =
          await import('@/lib/ai/browser/playwright');
        browsingResult = await browseWebPageWithPlaywright({
          url: targetUrl,
          captureScreenshot: true,
          timeoutMs: 15000,
        });

        if (browsingResult && browsingResult.status < 400) {
          systemPrompt +=
            `\n\n[LIVE PLAYWRIGHT BROWSER RESULT FOR ${targetUrl}]:\n` +
            `Title: ${browsingResult.title}\n` +
            `Meta Description: ${browsingResult.metaDescription}\n` +
            `Headings: ${browsingResult.headings.join(' | ')}\n` +
            (browsingResult.detectedPrices.length > 0
              ? `Observed Prices / Offers: ${browsingResult.detectedPrices.join(', ')}\n`
              : '') +
            `Extracted Text Content:\n${browsingResult.textContent.slice(0, 2000)}`;
        }
      } catch (browseErr: any) {
        console.warn(
          '[Co-Founder Chat] Auto-browse fallback:',
          browseErr?.message
        );
      }
    }

    // 2. Fetch configured AI Providers & Feature Routing from DB
    const cookieStore = await cookies();
    const supabaseAdmin = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
        'https://igrkrkxdantrolbldapj.supabase.co',
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      {
        cookies: {
          getAll() {
            return cookieStore.getAll();
          },
          setAll() {},
        },
      }
    );

    const { data: settingsData } = await supabaseAdmin
      .from('settings')
      .select('key, value')
      .in('key', ['ai_providers', 'ai_features', 'ai_global']);

    const settingsMap: Record<string, any> = {};
    if (settingsData && Array.isArray(settingsData)) {
      settingsData.forEach((row) => {
        settingsMap[row.key] = row.value;
      });
    }

    const dbProviders: any[] = Array.isArray(settingsMap.ai_providers)
      ? settingsMap.ai_providers
      : [];
    const coFounderConfig = settingsMap.ai_features?.co_founder || {};
    const useAgenticLoop =
      requestedAgenticLoop !== undefined
        ? Boolean(requestedAgenticLoop)
        : Boolean(coFounderConfig.agenticLoop ?? true);

    // 3. Determine Primary Provider and Model
    const primaryProvider =
      requestedProvider && requestedProvider !== 'auto'
        ? requestedProvider
        : coFounderConfig.provider || 'gemini';

    // Dual-Tier Complexity Router:
    // Strategic/Complex planning gets gemini-2.5-pro (Extended Thinking)
    // Conversational/Voice queries get gemini-2.5-flash (<500ms latency)
    const deepReasoningKeywords = [
      'strategy',
      'plan',
      'campaign',
      'budget',
      'pricing',
      'margin',
      'forecast',
      'rca',
      'root cause',
      'analysis',
      'competitor',
      'financial',
      'quarter',
      'audit',
      'restock',
      'velocity',
      'roi',
      'roas',
      'deep',
      'কেন',
      'কীভাবে',
      'পরিকল্পনা',
      'স্ট্র্যাটেজি',
      'বাজেট',
      'মার্জিন',
      'পূর্বাভাস',
      'হিসেব',
      'বিশ্লেষণ',
      'লক্ষ্য',
    ];
    const isStrategicQuery =
      channel !== 'voice' &&
      deepReasoningKeywords.some((kw) =>
        latest.text.toLowerCase().includes(kw)
      );

    const defaultGeminiModel = isStrategicQuery
      ? 'gemini-3.8-flash'
      : 'gemini-3.5-flash-lite';

    const primaryModel =
      requestedModel && requestedModel !== 'auto'
        ? requestedModel
        : coFounderConfig.model ||
          (primaryProvider === 'gemini'
            ? defaultGeminiModel
            : primaryProvider === 'deepseek'
              ? 'deepseek-reasoner'
              : '');

    // 4. Construct Fallback Execution Chain
    // Sort configured providers by priority: lower number = higher priority
    const sortedDbProviders = [...dbProviders]
      .filter((p) => p.isEnabled !== false)
      .sort((a, b) => (Number(a.priority) || 99) - (Number(b.priority) || 99));

    // Ensure primary provider is first in chain
    const chainProviderIds: string[] = [primaryProvider];

    for (const p of sortedDbProviders) {
      const type = p.type || p.id;
      if (
        !chainProviderIds.includes(type) &&
        !chainProviderIds.includes(p.id)
      ) {
        chainProviderIds.push(p.id || type);
      }
    }

    // Default safety fallback sequence if DB is empty or missing providers
    const safetySequence = [
      'gemini',
      'openrouter',
      'deepseek',
      'custom',
      'openai',
      'anthropic',
    ];
    for (const seqId of safetySequence) {
      if (!chainProviderIds.includes(seqId)) {
        chainProviderIds.push(seqId);
      }
    }

    // Pre-resolve fallback chain for agentic loop degradation
    const fallbackChain = chainProviderIds
      .filter((id) => id !== primaryProvider)
      .map((id) => {
        const pConfig = dbProviders.find((p) => p.id === id || p.type === id);
        const pType = pConfig?.type || id;
        let k = '';
        if (pType === 'gemini') {
          k =
            process.env.GEMINI_LIVE_API_KEY ||
            resolveEffectiveApiKey('gemini', null, pConfig?.apiKey).apiKey ||
            process.env.GEMINI_API_KEY ||
            '';
        } else {
          k = resolveEffectiveApiKey(pType, null, pConfig?.apiKey).apiKey || '';
        }
        return {
          provider: pType,
          apiKey: k,
          modelName: pConfig?.models?.[0],
          baseUrl: pConfig?.baseUrl,
        };
      })
      .filter((fb) => Boolean(fb.apiKey));

    // ==========================================
    // STREAMING SSE AGENTIC EXECUTION (STEP 6.3)
    // ==========================================
    if (wantsStream && useAgenticLoop) {
      const primaryConfig = dbProviders.find(
        (p) => p.id === primaryProvider || p.type === primaryProvider
      );
      const primaryType = primaryConfig?.type || primaryProvider;
      let primaryApiKey = '';
      if (primaryType === 'gemini') {
        primaryApiKey =
          process.env.GEMINI_LIVE_API_KEY ||
          resolveEffectiveApiKey('gemini', null, primaryConfig?.apiKey)
            .apiKey ||
          process.env.GEMINI_API_KEY ||
          '';
      } else {
        primaryApiKey =
          resolveEffectiveApiKey(primaryType, null, primaryConfig?.apiKey)
            .apiKey || '';
      }

      const effectiveProvider = primaryApiKey
        ? primaryType
        : fallbackChain[0]?.provider || primaryType;
      const effectiveApiKey = primaryApiKey || fallbackChain[0]?.apiKey || '';

      if (effectiveApiKey) {
        const scopes = await getUserScopes(auth.uid);
        return await runAgenticStreamingSession(messages, {
          apiKey: effectiveApiKey,
          provider: effectiveProvider,
          modelName:
            primaryModel ||
            (effectiveProvider === 'gemini'
              ? 'gemini-3.5-flash-lite'
              : effectiveProvider === 'openrouter'
                ? 'google/gemini-2.0-flash-001'
                : undefined),
          systemInstruction: systemPrompt,
          scopes,
          userId: auth.uid,
          maxIterations: Number(requestedMaxIterations) || 8,
          fallbackChain: fallbackChain.filter(
            (fb) => fb.provider !== effectiveProvider
          ),
          baseUrl: primaryConfig?.baseUrl,
        });
      }
    }

    let responseText = '';
    let answeredProvider = primaryProvider;
    let answeredModel = primaryModel;
    let agentExecutionMeta: any = null;
    const errors: string[] = [];

    const maxTokens = channel === 'voice' ? 350 : 1200;

    // 5. Execute through the fallback chain
    for (const providerId of chainProviderIds) {
      try {
        const providerConfig = dbProviders.find(
          (p) => p.id === providerId || p.type === providerId
        );
        const providerType = providerConfig?.type || providerId;

        // Resolve API Key
        let apiKey = '';
        if (providerType === 'gemini') {
          apiKey =
            process.env.GEMINI_LIVE_API_KEY ||
            resolveEffectiveApiKey('gemini', null, providerConfig?.apiKey)
              .apiKey ||
            process.env.GEMINI_API_KEY ||
            '';
        } else {
          apiKey =
            resolveEffectiveApiKey(providerType, null, providerConfig?.apiKey)
              .apiKey || '';
        }

        // ==========================================
        // PROVIDER: GOOGLE GEMINI
        // ==========================================
        if (providerType === 'gemini') {
          if (!apiKey) {
            errors.push('Gemini: API key missing');
            continue;
          }

          // ==========================================
          // AGENTIC TOOL-CALLING REASONING LOOP
          // ==========================================
          if (useAgenticLoop) {
            try {
              const scopes = await getUserScopes(auth.uid);
              const agentResult = await runCoFounderAgentLoop(messages, {
                apiKey,
                modelName:
                  primaryProvider === 'gemini' && primaryModel
                    ? primaryModel
                    : 'gemini-3.5-flash-lite',
                systemInstruction: systemPrompt,
                scopes,
                userId: auth.uid,
                maxIterations: Number(requestedMaxIterations) || 8,
              });

              if (agentResult.success && agentResult.responseText) {
                responseText = agentResult.responseText;
                answeredProvider = 'gemini';
                answeredModel = agentResult.modelUsed;
                agentExecutionMeta = {
                  toolCallsExecuted: agentResult.toolCallsExecuted,
                  steps: agentResult.steps,
                  iterations: agentResult.iterations,
                  pausedForApproval: agentResult.pausedForApproval,
                  pendingApproval: agentResult.pendingApproval,
                };
                break;
              }
            } catch (agentErr: any) {
              errors.push(`Gemini Agentic Loop: ${agentErr?.message}`);
              console.warn(
                '[Co-Founder Chat] Agentic loop failover to classic single-turn chat:',
                agentErr?.message
              );
            }
          }

          const genAI = new GoogleGenerativeAI(apiKey);

          // Gemini SDK strictly requires history to start with role 'user' and alternate user -> model
          const rawHistory = messages.slice(0, -1);
          const firstUserIdx = rawHistory.findIndex(
            (m: ChatHistoryItem) => m.sender === 'user'
          );
          const validHistory: Array<{
            role: 'user' | 'model';
            parts: [{ text: string }];
          }> = [];

          if (firstUserIdx !== -1) {
            let expectedRole: 'user' | 'model' = 'user';
            for (let i = firstUserIdx; i < rawHistory.length; i++) {
              const m = rawHistory[i];
              const role = m.sender === 'user' ? 'user' : 'model';
              if (role === expectedRole && m.text?.trim()) {
                validHistory.push({
                  role,
                  parts: [{ text: m.text.trim() }],
                });
                expectedRole = expectedRole === 'user' ? 'model' : 'user';
              }
            }
          }

          const candidateModels = [
            primaryProvider === 'gemini' && primaryModel
              ? primaryModel
              : 'gemini-3.8-flash',
            'gemini-3.8-flash',
            'gemini-3.5-flash-lite',
            'gemini-3.5-flash',
            'gemini-flash-latest',
          ];

          // Deduplicate
          const uniqueModels = Array.from(new Set(candidateModels));

          for (const modelName of uniqueModels) {
            try {
              const model = genAI.getGenerativeModel({
                model: modelName,
                systemInstruction: systemPrompt,
                generationConfig: {
                  temperature: 0.3,
                  maxOutputTokens: maxTokens,
                },
              });

              const chat = model.startChat({ history: validHistory });
              const result = await chat.sendMessage(latest.text);
              const text = result.response.text();
              if (text) {
                responseText = text;
                answeredProvider = 'gemini';
                answeredModel = modelName;
                break;
              }
            } catch (geminiErr: any) {
              errors.push(`Gemini (${modelName}): ${geminiErr?.message}`);
              continue;
            }
          }

          if (responseText) break;
        }

        // ==========================================
        // PROVIDER: OPENROUTER GATEWAY
        // ==========================================
        else if (providerType === 'openrouter') {
          if (!apiKey) {
            errors.push('OpenRouter: API key missing');
            continue;
          }

          const openrouterModel =
            primaryProvider === 'openrouter' && primaryModel
              ? primaryModel
              : providerConfig?.models?.[0] || 'google/gemini-2.0-flash-001';

          // AGENTIC TOOL-CALLING REASONING LOOP (STEP 6.2/6.3)
          if (useAgenticLoop) {
            try {
              const scopes = await getUserScopes(auth.uid);
              const agentResult = await runCoFounderAgentLoop(messages, {
                apiKey,
                provider: 'openrouter',
                modelName: openrouterModel,
                systemInstruction: systemPrompt,
                scopes,
                userId: auth.uid,
                maxIterations: Number(requestedMaxIterations) || 8,
              });

              if (agentResult.success && agentResult.responseText) {
                responseText = agentResult.responseText;
                answeredProvider = 'openrouter';
                answeredModel = agentResult.modelUsed || openrouterModel;
                agentExecutionMeta = {
                  toolCallsExecuted: agentResult.toolCallsExecuted,
                  steps: agentResult.steps,
                  iterations: agentResult.iterations,
                  pausedForApproval: agentResult.pausedForApproval,
                  pendingApproval: agentResult.pendingApproval,
                };
                break;
              }
            } catch (agentErr: any) {
              errors.push(`OpenRouter Agentic Loop: ${agentErr?.message}`);
              console.warn(
                '[Co-Founder Chat] OpenRouter Agentic loop failover to single-turn:',
                agentErr?.message
              );
            }
          }

          // Single-turn fallback
          const formattedMessages = [
            { role: 'system', content: systemPrompt },
            ...messages.slice(0, -1).map((m: ChatHistoryItem) => ({
              role: m.sender === 'user' ? 'user' : 'assistant',
              content: m.text,
            })),
            { role: 'user', content: latest.text },
          ];

          const res = await fetch(
            'https://openrouter.ai/api/v1/chat/completions',
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${apiKey}`,
                'HTTP-Referer': 'https://ruhvi.in',
                'X-Title': 'Ruhvi AI',
              },
              body: JSON.stringify({
                model: openrouterModel,
                messages: formattedMessages,
                temperature: 0.3,
                max_tokens: maxTokens,
              }),
            }
          );

          if (!res.ok) {
            const errText = await res.text();
            errors.push(`OpenRouter (${res.status}): ${errText}`);
            continue;
          }

          const data = await res.json();
          const text = data.choices?.[0]?.message?.content?.trim();
          if (text) {
            responseText = text;
            answeredProvider = 'openrouter';
            answeredModel = openrouterModel;
            break;
          }
        }

        // ==========================================
        // PROVIDER: DEEPSEEK AI
        // ==========================================
        else if (providerType === 'deepseek') {
          if (!apiKey) {
            errors.push('DeepSeek: API key missing');
            continue;
          }

          const deepseekModel =
            primaryProvider === 'deepseek' && primaryModel
              ? primaryModel
              : providerConfig?.models?.[0] || 'deepseek-reasoner';

          // AGENTIC TOOL-CALLING REASONING LOOP (STEP 6.2/6.3)
          if (useAgenticLoop) {
            try {
              const scopes = await getUserScopes(auth.uid);
              const agentResult = await runCoFounderAgentLoop(messages, {
                apiKey,
                provider: 'deepseek',
                modelName: deepseekModel,
                systemInstruction: systemPrompt,
                scopes,
                userId: auth.uid,
                maxIterations: Number(requestedMaxIterations) || 8,
              });

              if (agentResult.success && agentResult.responseText) {
                responseText = agentResult.responseText;
                answeredProvider = 'deepseek';
                answeredModel = agentResult.modelUsed || deepseekModel;
                agentExecutionMeta = {
                  toolCallsExecuted: agentResult.toolCallsExecuted,
                  steps: agentResult.steps,
                  iterations: agentResult.iterations,
                  pausedForApproval: agentResult.pausedForApproval,
                  pendingApproval: agentResult.pendingApproval,
                };
                break;
              }
            } catch (agentErr: any) {
              errors.push(`DeepSeek Agentic Loop: ${agentErr?.message}`);
            }
          }

          const formattedMessages = [
            { role: 'system', content: systemPrompt },
            ...messages.slice(0, -1).map((m: ChatHistoryItem) => ({
              role: m.sender === 'user' ? 'user' : 'assistant',
              content: m.text,
            })),
            { role: 'user', content: latest.text },
          ];

          const deepseekBody: Record<string, any> = {
            model: deepseekModel,
            messages: formattedMessages,
            max_tokens: maxTokens,
          };
          // DeepSeek Reasoner does not accept temperature
          if (!deepseekModel.includes('reasoner')) {
            deepseekBody.temperature = 0.3;
          }

          const res = await fetch('https://api.deepseek.com/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify(deepseekBody),
          });

          if (!res.ok) {
            const errText = await res.text();
            errors.push(`DeepSeek (${res.status}): ${errText}`);
            continue;
          }

          const data = await res.json();
          const choiceMsg = data.choices?.[0]?.message;
          const text = (
            choiceMsg?.content ||
            choiceMsg?.reasoning_content ||
            ''
          ).trim();
          if (text) {
            responseText = text;
            answeredProvider = 'deepseek';
            answeredModel = deepseekModel;
            break;
          }
        }

        // ==========================================
        // PROVIDER: CUSTOM GATEWAY (OPENAI COMPATIBLE)
        // ==========================================
        else if (providerType === 'custom') {
          const rawBaseUrl =
            providerConfig?.baseUrl ||
            process.env.CUSTOM_GATEWAY_URL ||
            'http://localhost:11434/v1';

          const baseUrl = rawBaseUrl.replace(/\/$/, '');
          const endpoint = `${baseUrl}/chat/completions`;

          // SSRF protection for outbound external custom gateways
          // Allow localhost if explicitly configured for local models (e.g. Ollama/LMStudio)
          if (
            !baseUrl.includes('localhost') &&
            !baseUrl.includes('127.0.0.1')
          ) {
            try {
              await assertSafeOutboundUrl(endpoint);
            } catch (ssrfErr: any) {
              errors.push(`Custom Gateway SSRF: ${ssrfErr.message}`);
              continue;
            }
          }

          const customModel =
            primaryProvider === 'custom' && primaryModel
              ? primaryModel
              : providerConfig?.models?.[0] || 'auto/best-fast';

          let headers: Record<string, string> = {
            'Content-Type': 'application/json',
          };
          if (apiKey && apiKey !== 'dummy-key') {
            headers['Authorization'] = `Bearer ${apiKey}`;
          }
          if (providerConfig?.customHeaders) {
            try {
              const parsed = JSON.parse(providerConfig.customHeaders);
              headers = { ...headers, ...parsed };
            } catch {}
          }

          // AGENTIC TOOL-CALLING REASONING LOOP (STEP 6.2/6.3)
          if (useAgenticLoop) {
            try {
              const scopes = await getUserScopes(auth.uid);
              const agentResult = await runCoFounderAgentLoop(messages, {
                apiKey,
                provider: 'custom',
                modelName: customModel,
                baseUrl,
                customHeaders: providerConfig?.customHeaders
                  ? JSON.parse(providerConfig.customHeaders)
                  : undefined,
                systemInstruction: systemPrompt,
                scopes,
                userId: auth.uid,
                maxIterations: Number(requestedMaxIterations) || 8,
              });

              if (agentResult.success && agentResult.responseText) {
                responseText = agentResult.responseText;
                answeredProvider = 'custom';
                answeredModel = agentResult.modelUsed || customModel;
                agentExecutionMeta = {
                  toolCallsExecuted: agentResult.toolCallsExecuted,
                  steps: agentResult.steps,
                  iterations: agentResult.iterations,
                  pausedForApproval: agentResult.pausedForApproval,
                  pendingApproval: agentResult.pendingApproval,
                };
                break;
              }
            } catch (agentErr: any) {
              errors.push(`Custom Gateway Agentic Loop: ${agentErr?.message}`);
            }
          }

          const formattedMessages = [
            { role: 'system', content: systemPrompt },
            ...messages.slice(0, -1).map((m: ChatHistoryItem) => ({
              role: m.sender === 'user' ? 'user' : 'assistant',
              content: m.text,
            })),
            { role: 'user', content: latest.text },
          ];

          const res = await fetch(endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              model: customModel,
              messages: formattedMessages,
              temperature: 0.3,
              max_tokens: maxTokens,
            }),
          });

          if (!res.ok) {
            const errText = await res.text();
            errors.push(`Custom Gateway (${res.status}): ${errText}`);
            continue;
          }

          const data = await res.json();
          const text = data.choices?.[0]?.message?.content?.trim();
          if (text) {
            responseText = text;
            answeredProvider = 'custom';
            answeredModel = customModel;
            break;
          }
        }

        // ==========================================
        // PROVIDER: OPENAI
        // ==========================================
        else if (providerType === 'openai') {
          if (!apiKey) {
            errors.push('OpenAI: API key missing');
            continue;
          }

          const openaiModel =
            primaryProvider === 'openai' && primaryModel
              ? primaryModel
              : providerConfig?.models?.[0] || 'gpt-4o-mini';

          // AGENTIC TOOL-CALLING REASONING LOOP (STEP 6.2/6.3)
          if (useAgenticLoop) {
            try {
              const scopes = await getUserScopes(auth.uid);
              const agentResult = await runCoFounderAgentLoop(messages, {
                apiKey,
                provider: 'openai',
                modelName: openaiModel,
                systemInstruction: systemPrompt,
                scopes,
                userId: auth.uid,
                maxIterations: Number(requestedMaxIterations) || 8,
              });

              if (agentResult.success && agentResult.responseText) {
                responseText = agentResult.responseText;
                answeredProvider = 'openai';
                answeredModel = agentResult.modelUsed || openaiModel;
                agentExecutionMeta = {
                  toolCallsExecuted: agentResult.toolCallsExecuted,
                  steps: agentResult.steps,
                  iterations: agentResult.iterations,
                  pausedForApproval: agentResult.pausedForApproval,
                  pendingApproval: agentResult.pendingApproval,
                };
                break;
              }
            } catch (agentErr: any) {
              errors.push(`OpenAI Agentic Loop: ${agentErr?.message}`);
            }
          }

          const formattedMessages = [
            { role: 'system', content: systemPrompt },
            ...messages.slice(0, -1).map((m: ChatHistoryItem) => ({
              role: m.sender === 'user' ? 'user' : 'assistant',
              content: m.text,
            })),
            { role: 'user', content: latest.text },
          ];

          const res = await fetch(
            'https://api.openai.com/v1/chat/completions',
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${apiKey}`,
              },
              body: JSON.stringify({
                model: openaiModel,
                messages: formattedMessages,
                temperature: 0.3,
                max_tokens: maxTokens,
              }),
            }
          );

          if (!res.ok) {
            const errText = await res.text();
            errors.push(`OpenAI (${res.status}): ${errText}`);
            continue;
          }

          const data = await res.json();
          const text = data.choices?.[0]?.message?.content?.trim();
          if (text) {
            responseText = text;
            answeredProvider = 'openai';
            answeredModel = openaiModel;
            break;
          }
        }

        // ==========================================
        // PROVIDER: ANTHROPIC CLAUDE
        // ==========================================
        else if (providerType === 'anthropic') {
          if (!apiKey) {
            errors.push('Anthropic: API key missing');
            continue;
          }

          const anthropicModel =
            primaryProvider === 'anthropic' && primaryModel
              ? primaryModel
              : providerConfig?.models?.[0] || 'claude-3-5-sonnet-20241022';

          const formattedMessages = [
            ...messages.slice(0, -1).map((m: ChatHistoryItem) => ({
              role: m.sender === 'user' ? 'user' : 'assistant',
              content: m.text,
            })),
            { role: 'user', content: latest.text },
          ];

          const res = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-key': apiKey,
              'anthropic-version': '2023-06-01',
            },
            body: JSON.stringify({
              model: anthropicModel,
              system: systemPrompt,
              messages: formattedMessages,
              max_tokens: maxTokens,
            }),
          });

          if (!res.ok) {
            const errText = await res.text();
            errors.push(`Anthropic (${res.status}): ${errText}`);
            continue;
          }

          const data = await res.json();
          const text = data.content?.[0]?.text?.trim();
          if (text) {
            responseText = text;
            answeredProvider = 'anthropic';
            answeredModel = anthropicModel;
            break;
          }
        }
      } catch (providerErr: any) {
        errors.push(`${providerId}: ${providerErr?.message}`);
        console.warn(
          `[Co-Founder Chat] Provider ${providerId} failover:`,
          providerErr?.message
        );
        continue;
      }
    }

    if (!responseText) {
      console.error('[Co-Founder Multi-Provider Exhaustion]', errors);
      return NextResponse.json(
        {
          error: 'All configured AI providers failed to generate a response',
          details: errors,
          response:
            'I encountered connectivity issues reaching my cognitive providers. Please check that at least one provider (Gemini, DeepSeek, Custom Gateway) is active in the AI Control Center.',
        },
        { status: 502 }
      );
    }

    // Safety check: eliminate any unfulfilled dangling placeholder promises
    if (
      DANGLING_PROMISE_REGEX?.test(responseText) &&
      !agentExecutionMeta?.toolCallsExecuted
    ) {
      responseText =
        'আমি এই মুহূর্তে রিয়েল-টাইম তথ্যটি সরাসরি ফেচ করতে পারছি না। অনুগ্রহ করে ড্যাশবোর্ড থেকে বর্তমান স্ট্যাটাসটি দেখে নিন অথবা আপনার প্রশ্নটি পুনরায় স্পষ্ট করুন।';
    }

    const rateHeaders = createRateLimitHeaders(rateLimitCheck.result);

    if (conversationId && responseText) {
      const assistantAttachments: any[] = [];
      if (agentExecutionMeta?.toolCallsExecuted) {
        for (const tc of agentExecutionMeta.toolCallsExecuted) {
          if (
            tc.tool === 'generate_product_studio_photos' &&
            tc.result?.photoUrls
          ) {
            for (const u of tc.result.photoUrls) {
              assistantAttachments.push({ url: u, type: 'image' });
            }
          }
        }
      }

      await ConversationRepository.appendMessage({
        conversationId,
        senderType: 'cofounder',
        content: responseText,
        contentType: assistantAttachments.length > 0 ? 'image' : 'text',
        attachments:
          assistantAttachments.length > 0 ? assistantAttachments : undefined,
        metadata: {
          provider: answeredProvider,
          model: answeredModel,
          toolCallsCount: agentExecutionMeta?.toolCallsExecuted?.length || 0,
        },
      }).catch((err) =>
        console.warn('[chat/route] Failed to append assistant message:', err)
      );

      // Task 9.2: Auto-title generation: After first user & assistant turn, summarize title into 3-5 words
      try {
        const convDetails =
          await ConversationRepository.getConversationWithMessages(
            conversationId,
            auth.uid,
            5
          );
        if (
          convDetails?.conversation &&
          (convDetails.conversation.title === 'New Conversation' ||
            convDetails.conversation.title.startsWith('New Conversation') ||
            convDetails.messages.length <= 3)
        ) {
          const firstUser = convDetails.messages.find(
            (m) => m.senderType === 'user'
          );
          if (firstUser?.content) {
            const rawTitle = firstUser.content
              .replace(/[\r\n]+/g, ' ')
              .replace(/[^\w\s\u0980-\u09FF-]/g, '')
              .trim();
            const words = rawTitle.split(/\s+/).slice(0, 5).join(' ');
            if (words && words.length >= 3) {
              const cleanedTitle =
                words.charAt(0).toUpperCase() + words.slice(1);
              await ConversationRepository.updateConversationTitle(
                conversationId,
                auth.uid,
                cleanedTitle
              );
            }
          }
        }
      } catch (titleErr) {
        // Non-blocking auto-title background generation
      }
    }

    const createdFiles: any[] = [];
    if (Array.isArray(agentExecutionMeta?.toolCallsExecuted)) {
      for (const call of agentExecutionMeta.toolCallsExecuted) {
        if (call.name === 'create_and_share_file') {
          const resData = call.result?.data || call.result;
          if (resData && resData.fileUrl) {
            createdFiles.push({
              fileName: resData.fileName,
              fileType: resData.fileType,
              title: resData.title,
              fileUrl: resData.fileUrl,
              fileSize: resData.fileSize,
              mimeType: resData.mimeType,
              contentPreview: resData.contentPreview,
              rawContent: resData.rawContent,
            });
          }
        }
      }
    }

    return NextResponse.json(
      {
        response: responseText,
        files: createdFiles.length > 0 ? createdFiles : undefined,
        provider: answeredProvider,
        model: answeredModel,
        fallbackUsed: answeredProvider !== primaryProvider,
        transcript: audioTranscription || undefined,
        browsingResult: browsingResult || undefined,
        timestamp: Date.now(),
        ...(agentExecutionMeta ? { agent: agentExecutionMeta } : {}),
      },
      {
        headers: rateHeaders,
      }
    );
  } catch (error: any) {
    console.error('[Co-Founder Chat Error]', error);
    return NextResponse.json(
      {
        error: error?.message || 'Co-Founder service temporarily unavailable',
        response: `I encountered an issue processing that: ${error?.message || 'Please try again.'}`,
      },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok || !auth.uid) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { getActiveProactiveSignals } =
      await import('@/lib/ai/co-founder/proactive');
    const { getServiceClient } = await import('@/lib/supabase/service');
    const supabase = getServiceClient();

    // Fetch real-time operational signals (both active and recently resolved)
    const [ticketsRes, resolvedTicketsRes, lowStockRes, rawSignals] =
      await Promise.all([
        supabase
          .from('support_tickets')
          .select(
            'id, ticket_number, title, description, status, priority, created_at, resolved_at'
          )
          .in('status', ['open', 'pending', 'in_progress'])
          .order('created_at', { ascending: false })
          .limit(10),
        supabase
          .from('support_tickets')
          .select(
            'id, ticket_number, title, description, status, priority, created_at, resolved_at'
          )
          .in('status', ['resolved', 'closed'])
          .order('updated_at', { ascending: false })
          .limit(10),
        supabase
          .from('products')
          .select('id, name, stock_quantity')
          .eq('status', 'active')
          .lte('stock_quantity', 5)
          .limit(5),
        getActiveProactiveSignals(5),
      ]);

    const openTickets = ticketsRes.data || [];
    const resolvedTickets = resolvedTicketsRes.data || [];
    const lowStockItems = lowStockRes.data || [];
    const signals = rawSignals || [];

    const activeAlerts: Array<{
      id: string;
      type: 'ticket' | 'stock' | 'signal';
      title: string;
      message: string;
      status: string;
      priority: string;
      ticketNumber?: string;
      createdAt?: string;
      severity: 'high' | 'critical' | 'medium';
    }> = [];

    // Map each open ticket as an active alert item
    openTickets.forEach((t) => {
      activeAlerts.push({
        id: `ticket_${t.id}`,
        type: 'ticket',
        title: `Ticket #${t.ticket_number || t.id.slice(0, 8)}: ${t.title}`,
        message:
          t.description ||
          'Customer support request awaiting investigation and resolution.',
        status: t.status || 'open',
        priority: t.priority || 'normal',
        ticketNumber: t.ticket_number,
        createdAt: t.created_at,
        severity:
          t.priority === 'urgent' || t.priority === 'high'
            ? 'critical'
            : 'high',
      });
    });

    if (lowStockItems.length > 0) {
      activeAlerts.push({
        id: `stock_${lowStockItems[0].id}`,
        type: 'stock',
        title: 'Low Inventory Alert',
        message: `${lowStockItems.length} items low on stock (≤ 5 units): ${lowStockItems.map((p) => p.name).join(', ')}`,
        status: 'open',
        priority: 'high',
        severity: 'high',
      });
    }

    signals.forEach((s) => {
      activeAlerts.push({
        id: s.id || s.fingerprint,
        type: 'signal',
        title: s.title,
        message: s.summary,
        status: 'open',
        priority: s.severity,
        severity: s.severity === 'critical' ? 'critical' : 'medium',
      });
    });

    // Resolved alerts/tickets for history & inspection
    const resolvedAlerts: Array<{
      id: string;
      type: 'ticket' | 'signal';
      title: string;
      message: string;
      status: string;
      priority: string;
      ticketNumber?: string;
      resolvedAt?: string;
    }> = resolvedTickets.map((t) => ({
      id: `ticket_${t.id}`,
      type: 'ticket',
      title: `Ticket #${t.ticket_number || t.id.slice(0, 8)}: ${t.title}`,
      message: t.description || 'Customer issue resolved successfully.',
      status: t.status || 'resolved',
      priority: t.priority || 'normal',
      ticketNumber: t.ticket_number,
      resolvedAt: t.resolved_at || t.created_at,
    }));

    let proactiveMessage = '';
    if (activeAlerts.length > 0) {
      const topAlerts = activeAlerts.slice(0, 3);
      proactiveMessage =
        `🔔 **প্রোঅ্যাকটিভ আপডেট (Ruhvi AI Co-Founder):**\n` +
        topAlerts.map((a) => `• **${a.title}**: ${a.message}`).join('\n\n') +
        `\n\nআপনি চাইলে এখনই যেকোনো অ্যাকশন নিতে বা বিস্তারিত দেখতে আমাকে নির্দেশ দিন।`;
    }

    return NextResponse.json({
      success: true,
      hasAlerts: activeAlerts.length > 0,
      alerts: activeAlerts,
      activeAlerts,
      resolvedAlerts,
      proactiveMessage,
      openTicketsCount: openTickets.length,
      resolvedTicketsCount: resolvedTickets.length,
      lowStockCount: lowStockItems.length,
      timestamp: Date.now(),
    });
  } catch (error: any) {
    console.error('[Co-Founder Proactive Alert Error]', error);
    return NextResponse.json(
      { error: error?.message || 'Failed to scan proactive alerts' },
      { status: 500 }
    );
  }
}
