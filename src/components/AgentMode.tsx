"use client";

import React, { useState, useRef, useEffect } from "react";
import { Send, Loader, X } from "lucide-react";
import type { ProviderSettings, ModelOption } from "@/lib/providers";
import AgentResponseBody from "@/components/AgentResponseBody";

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: number;
}

interface AgentModeProps {
  isActive: boolean;
  onClose?: () => void;
  settings: ProviderSettings;
  models: { backendA: ModelOption[]; backendB: ModelOption[]; custom: ModelOption[] };
  selectedModel: string;
  selectedModels: string[];
  routeMode: "manual" | "auto" | "swarm";
}

export default function AgentMode({
  isActive,
  onClose,
  settings,
  models,
  selectedModel,
  selectedModels,
  routeMode,
}: AgentModeProps) {
  const [messages, setMessages] = useState<Message[]>([
    {
      id: "welcome",
      role: "assistant",
      content:
        "🤖 **Agent Mode Ready**\n\nI can help you with:\n• Writing and explaining code\n• Analyzing data and files\n• Answering questions\n• Problem solving\n\n**Ask me anything using the connected AI model!**",
      timestamp: Date.now(),
    },
  ]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastAssistantMessageId, setLastAssistantMessageId] = useState<string | null>(null);
  const [debugLogs, setDebugLogs] = useState<string[]>([]);

  const addDebug = (msg: string) => {
    setDebugLogs((prev) => [msg, ...prev].slice(0, 50));
  };
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!input.trim() || isLoading) return;

    const userMessage: Message = {
      id: `msg-${Date.now()}`,
      role: "user",
      content: input,
      timestamp: Date.now(),
    };

    // Create assistant message placeholder
    const assistantMessageId = `msg-${Date.now() + 1}`;
    const assistantMessage: Message = {
      id: assistantMessageId,
      role: "assistant",
      content: "Thinking…",
      timestamp: Date.now(),
    };

    setLastAssistantMessageId(assistantMessageId);

    setMessages((prev) => [...prev, userMessage, assistantMessage]);
    const userInput = input;
    setInput("");
    setIsLoading(true);
    setError(null);

    try {
      const endpoint = settings.provider === "agent" ? "/api/chat" : "/api/agent-chat";
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: settings.provider === "agent"
          ? JSON.stringify({
              provider: "agent",
              model: selectedModel || selectedModels[0] || "llama3.2:latest",
              message: userInput,
              systemPrompt: settings.systemPrompt || "You are a helpful AI assistant.",
              temperature: settings.temperature,
              maxTokens: settings.maxTokens,
            })
          : JSON.stringify({
              messages: [...messages, userMessage].map((m) => ({
                role: m.role,
                content: m.content,
              })),
              settings,
              models,
              selectedModel,
              systemPrompt: settings.systemPrompt || "You are a helpful AI assistant.",
              tools: ["execute_code", "read_file", "write_file", "list_files", "search_web", "git_log"],
              temperature: settings.temperature,
              maxTokens: settings.maxTokens,
            }),
      });

      console.log("[AgentMode] Response status:", response.status, response.statusText);

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        console.error("[AgentMode] API error response:", errorData);
        throw new Error(`API error: ${response.status} ${response.statusText} - ${errorData.error || ""}`);
      }

      if (settings.provider === "agent") {
        if (!response.body) {
          throw new Error("No response body received");
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let assistantContent = '';

        console.log('[AgentMode] Starting NDJSON stream parsing...');

        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            console.log('[AgentMode] Stream reading complete');
            break;
          }
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\n/);
          buffer = lines.pop() || '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const payload = JSON.parse(trimmed) as { type?: string; delta?: string; message?: string; name?: string; output?: unknown };
              console.log('[AgentMode] Parsed event:', { type: payload.type, keys: Object.keys(payload) });
                addDebug(`Parsed: ${payload.type} ${Object.keys(payload).join(',')}`);
              
              if (payload.type === 'content' && payload.delta) {
                console.log('[AgentMode] Content delta:', payload.delta);
                  addDebug(`Delta: ${String(payload.delta).slice(0,120)}`);
                assistantContent += payload.delta;
                } else if (payload.type === 'tool') {
                  console.log('[AgentMode] Tool result:', payload.name, payload.output);
                    addDebug(`Tool: ${payload.name}`);
                  assistantContent += `\n\n\`\`\`json\n${JSON.stringify({ tool: payload.name, output: payload.output }, null, 2)}\n\`\`\`\n`;
                  setMessages((prev) => {
                    let index = prev.findIndex((m) => m.id === assistantMessageId);
                    if (index === -1) {
                      addDebug(`setMessages: assistant id not found: ${assistantMessageId}, falling back to last assistant message`);
                      for (let i = prev.length - 1; i >= 0; i--) {
                        if (prev[i].role === 'assistant') {
                          index = i;
                          break;
                        }
                      }
                      if (index === -1) return prev;
                    }
                    const updated = [...prev];
                    updated[index] = { ...updated[index], content: assistantContent };
                    addDebug(`setMessages: updated assistant at index ${index} len=${assistantContent.length}`);
                    return updated;
                  });
              } else if (payload.type === 'done') {
                console.log('[AgentMode] Done event received');
              } else if (payload.type === 'error') {
                console.log('[AgentMode] Error event:', payload.message);
              }
            } catch (e) {
              console.log('[AgentMode] Failed to parse line:', trimmed, e);
            }
          }

          console.log('[AgentMode] Current assistantContent length:', assistantContent.length);
            addDebug(`Current len: ${assistantContent.length}`);
          setMessages((prev) => {
            const index = prev.findIndex((m) => m.id === assistantMessageId);
            if (index !== -1) {
              const updated = [...prev];
              updated[index] = { ...updated[index], content: assistantContent || 'Thinking…' };
              return updated;
            }
            return prev;
          });
        }

        console.log('[AgentMode] Final assistantContent length:', assistantContent.length);
        setMessages((prev) => {
          let index = prev.findIndex((m) => m.id === assistantMessageId);
          if (index === -1) {
            addDebug(`Final setMessages: assistant id not found: ${assistantMessageId}, falling back to last assistant message`);
            for (let i = prev.length - 1; i >= 0; i--) {
              if (prev[i].role === 'assistant') {
                index = i;
                break;
              }
            }
            if (index === -1) return prev;
          }
          const updated = [...prev];
          updated[index] = {
            ...updated[index],
            content: assistantContent.trim().length ? assistantContent : 'No response from agent',
          };
          addDebug(`Final setMessages: updated assistant at index ${index} len=${assistantContent.trim().length}`);
          return updated;
        });
      } else {
        // Parse JSON response
        const data = await response.json();
        console.log("[AgentMode] Response data:", data);
        
        const assistantContent = data.message || "No response from agent";
        
        // Update message with response
        setMessages((prev) => {
          const index = prev.findIndex((m) => m.id === assistantMessageId);
          if (index !== -1) {
            const updated = [...prev];
            updated[index] = { ...updated[index], content: assistantContent };
            return updated;
          }
          return prev;
        });
      }
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : "Unknown error";
        console.error("[AgentMode] Catch block - Error:", err);
        console.error("[AgentMode] Error message:", errorMsg);
        setError(errorMsg);
        // Update assistant message with error (with fallback)
        setMessages((prev) => {
          let index = prev.findIndex((m) => m.id === assistantMessageId);
          if (index === -1) {
            for (let i = prev.length - 1; i >= 0; i--) {
              if (prev[i].role === 'assistant') {
                index = i;
                break;
              }
            }
            if (index === -1) return prev;
          }
          const updated = [...prev];
          updated[index] = { ...updated[index], content: `❌ Error: ${errorMsg}` };
          return updated;
        });
      } finally {
      setIsLoading(false);
    }
  };

  if (!isActive) return null;

  return (
    <div className="flex flex-col h-full w-full bg-slate-950/80">
      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-6 space-y-4">
        {messages.map((message) => (
          <div
            key={message.id}
            className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
          >
            <div
              className={`max-w-2xl px-4 py-3 rounded-lg ${
                message.role === "user"
                  ? "bg-cyan-600 text-white rounded-br-none"
                  : "bg-slate-800 text-slate-100 rounded-bl-none border border-slate-700"
              }`}
            >
              <div className="text-sm whitespace-pre-wrap break-words">
                {message.role === "assistant" ? (
                  <AgentResponseBody content={message.content} className="w-full" />
                ) : (
                  message.content
                )}
              </div>
            </div>
          </div>
        ))}
        {isLoading && (
          <div className="flex justify-start">
            <div className="bg-slate-800 text-slate-100 px-4 py-3 rounded-lg rounded-bl-none border border-slate-700 flex items-center gap-2">
              <Loader className="w-4 h-4 animate-spin" />
              <span className="text-sm">Thinking...</span>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Error Banner */}
      {error && (
        <div className="mx-6 mb-4 px-4 py-3 bg-red-900/30 text-red-200 text-sm rounded border border-red-800">
          {error}
        </div>
      )}

      {/* Debug info (visible in UI to help troubleshooting) */}
      <div className="mx-6 mb-2 text-xs text-slate-500">
        <div>Debug: lastAssistantMessageId: {lastAssistantMessageId ?? 'none'}</div>
        <div>Messages: {messages.length}</div>
      </div>

      {/* Floating debug overlay for live visibility */}
      <div className="fixed right-4 bottom-4 z-50 w-80 max-h-64 overflow-auto bg-black/80 text-white p-3 rounded-lg border border-white/10 shadow-lg">
        <div className="flex justify-between items-center mb-2">
          <strong>Debug Overlay</strong>
          <span className="text-[11px] text-slate-300">Events: {debugLogs.length}</span>
        </div>
        <div className="text-[12px] text-slate-300 mb-2">LastAssistantId: {lastAssistantMessageId ?? 'none'}</div>
        <div className="text-[12px] text-slate-300 mb-2">Messages: {messages.length}</div>
        <div className="text-[11px] overflow-y-auto max-h-40 space-y-1">
          {debugLogs.length === 0 ? (
            <div className="text-slate-400">(no events)</div>
          ) : (
            debugLogs.map((d, i) => (
              <div key={i} className="leading-5 text-[12px]">{d}</div>
            ))
          )}
        </div>
      </div>

      {/* Input */}
      <div className="border-t border-white/10 bg-slate-900/60 p-6">
        <form onSubmit={handleSubmit} className="flex gap-3">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask me anything..."
            className="flex-1 bg-slate-900 text-white px-4 py-3 rounded-lg border border-slate-700 focus:border-cyan-500 focus:outline-none focus:ring-1 focus:ring-cyan-500/30 transition"
            disabled={isLoading}
            autoFocus
          />
          <button
            type="submit"
            disabled={isLoading || !input.trim()}
            className="bg-cyan-600 hover:bg-cyan-700 disabled:bg-slate-700 text-white px-6 py-3 rounded-lg transition flex items-center gap-2 font-medium"
          >
            {isLoading ? (
              <Loader className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="bg-slate-700 hover:bg-slate-600 text-white px-4 py-3 rounded-lg transition"
              title="Exit Agent Mode"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </form>
        <p className="text-xs text-slate-400 mt-2">
          💡 Using connected model • Type your message and press Enter
        </p>
      </div>
    </div>
  );
}
