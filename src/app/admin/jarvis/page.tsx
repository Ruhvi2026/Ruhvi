'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  Send,
  Sparkles,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Bot,
  User,
  Cpu,
} from 'lucide-react';

interface JarvisMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  model?: string;
}

interface HealthState {
  online: boolean;
  url?: string;
  status: string;
  models?: string[];
  error?: string;
}

const AGENTS = [
  { id: 'orchestrator', label: 'Orchestrator (Auto Tools)' },
  { id: 'deep_research', label: 'Deep Research' },
  { id: 'native_react', label: 'ReAct Agent' },
  { id: 'simple', label: 'Simple Chat' },
];

export default function AdminOpenJarvisPage() {
  const [health, setHealth] = useState<HealthState | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(true);
  const [agent, setAgent] = useState('orchestrator');
  const [model, setModel] = useState('gemini-3.5-flash');
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [messages, setMessages] = useState<JarvisMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'OpenJarvis is connected inside Project Ruhvi using your Founder database session (no Cloudflare OTP needed). Ask anything or delegate a task!',
    },
  ]);

  const probeHealth = useCallback(async () => {
    setCheckingHealth(true);
    try {
      const res = await fetch('/api/admin/openjarvis/health', {
        cache: 'no-store',
      });
      const data = (await res.json()) as HealthState;
      setHealth(data);
    } catch (err: unknown) {
      setHealth({
        online: false,
        status: 'error',
        error:
          err instanceof Error
            ? err.message
            : 'Failed to check OpenJarvis status',
      });
    } finally {
      setCheckingHealth(false);
    }
  }, []);

  useEffect(() => {
    probeHealth();
  }, [probeHealth]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || sending) return;

    const userMsg: JarvisMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: input.trim(),
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setSending(true);

    try {
      const res = await fetch('/api/admin/openjarvis/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agent,
          model,
          messages: nextHistory
            .filter((m) => m.id !== 'welcome')
            .map((m) => ({ role: m.role, content: m.content })),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Request failed (${res.status})`);
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: data.content || '(Empty response)',
          model: data.model,
        },
      ]);
    } catch (err: unknown) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content: `Error: ${err instanceof Error ? err.message : 'OpenJarvis unavailable'}`,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="mx-auto flex h-[calc(100vh-5rem)] max-w-5xl flex-col gap-4 p-4 md:p-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm dark:border-neutral-800 dark:bg-neutral-900">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-bold text-neutral-900 dark:text-white">
              OpenJarvis Console (Ruhvi Integrated)
            </h1>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Authenticated via Ruhvi DB Session • Gemini Primary + Secondary +
              DeepSeek Failover
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {health?.online ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Node Online
            </span>
          ) : (
            <span
              title={health?.error}
              className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-700 dark:text-amber-400"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              {checkingHealth ? 'Checking...' : 'Node Offline'}
            </span>
          )}
          <button
            type="button"
            onClick={probeHealth}
            disabled={checkingHealth}
            className="rounded-lg border border-neutral-200 p-2 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
            title="Refresh node health"
          >
            <RefreshCw
              className={`h-4 w-4 ${checkingHealth ? 'animate-spin' : ''}`}
            />
          </button>
        </div>
      </div>

      {/* Agent & Model Controls */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-2.5 text-xs dark:border-neutral-800 dark:bg-neutral-900">
        <div className="flex items-center gap-2">
          <Cpu className="h-4 w-4 text-neutral-400" />
          <label className="font-medium text-neutral-600 dark:text-neutral-300">
            Agent:
          </label>
          <select
            value={agent}
            onChange={(e) => setAgent(e.target.value)}
            className="rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1 text-xs font-medium dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
          >
            {AGENTS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <label className="font-medium text-neutral-600 dark:text-neutral-300">
            Model:
          </label>
          <select
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1 text-xs font-medium dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
          >
            <option value="gemini-3.5-flash">gemini-3.5-flash (Primary)</option>
            <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite</option>
            <option value="deepseek-chat">deepseek-chat (Fallback)</option>
          </select>
        </div>

        {health?.error && !health.online && (
          <span className="text-rose-600 dark:text-rose-400">
            {health.error}
          </span>
        )}
      </div>

      {/* Chat Messages */}
      <div className="flex-1 space-y-3 overflow-y-auto rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm dark:border-neutral-800 dark:bg-neutral-900">
        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex gap-3 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            {m.role === 'assistant' && (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <Bot className="h-4 w-4" />
              </div>
            )}
            <div
              className={`max-w-[80%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm ${
                m.role === 'user'
                  ? 'bg-neutral-900 text-white dark:bg-amber-500 dark:text-neutral-950'
                  : 'bg-neutral-100 text-neutral-800 dark:bg-neutral-800 dark:text-neutral-100'
              }`}
            >
              {m.content}
              {m.model && (
                <div className="mt-1 text-[10px] opacity-60">{m.model}</div>
              )}
            </div>
            {m.role === 'user' && (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-neutral-200 text-neutral-700 dark:bg-neutral-700 dark:text-neutral-200">
                <User className="h-4 w-4" />
              </div>
            )}
          </div>
        ))}
        {sending && (
          <div className="text-xs text-neutral-400">
            OpenJarvis is thinking...
          </div>
        )}
      </div>

      {/* Input Bar */}
      <form onSubmit={handleSubmit} className="flex gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask OpenJarvis or run a research/agent task..."
          className="flex-1 rounded-xl border border-neutral-200 bg-white px-4 py-3 text-sm outline-none focus:border-amber-500 dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-sm font-semibold text-neutral-950 transition hover:bg-amber-400 disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
          <span>Send</span>
        </button>
      </form>
    </div>
  );
}
