import React, { useRef, useState } from 'react';
import { Bot, Send, CheckCircle2, Info } from 'lucide-react';
import { Button } from '../ui/Button';
import type { ManagerChatMessage } from '../../types/manager';

interface ManagerChatPanelProps {
    geminiConfigured: boolean;
    messages: ManagerChatMessage[];
    asking: boolean;
    onSendQuestion: (question: string) => Promise<void>;
}

const QUICK_PROMPTS = [
    'What should I do today?',
    'Which items should I restock first?',
    'How much discount can I safely give?',
    'Which dead stock should I stop buying?',
    'Where am I losing profit in my store?',
    'Give me 3 new items we have never stocked',
];

export const ManagerChatPanel: React.FC<ManagerChatPanelProps> = ({
    geminiConfigured,
    messages,
    asking,
    onSendQuestion,
}) => {
    const [input, setInput] = useState('');
    const endRef = useRef<HTMLDivElement>(null);

    const submit = async (textToSend?: string) => {
        const q = (textToSend ?? input).trim();
        if (!q || asking) return;
        if (!textToSend) setInput('');
        await onSendQuestion(q);
        setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
    };

    return (
        <div className="bg-white dark:bg-dark-card border border-gray-200 dark:border-dark-border rounded-2xl shadow-sm flex flex-col h-[540px]">
            <div className="px-4 py-3.5 border-b border-gray-100 dark:border-dark-border flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-primary-50 dark:bg-primary-950/40 text-primary-600">
                        <Bot className="w-5 h-5" />
                    </div>
                    <div>
                        <h3 className="font-bold text-sm text-gray-900 dark:text-white">Ask Your Store Manager</h3>
                        <p className="text-[11px] text-gray-500">
                            {geminiConfigured
                                ? 'Hybrid mode: exact POS math + Gemini AI explanation'
                                : 'Offline Smart Math mode (add Gemini key in Guardrails for conversational AI)'}
                        </p>
                    </div>
                </div>
                <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                        geminiConfigured
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-gray-100 text-gray-600'
                    }`}
                >
                    {geminiConfigured ? 'Gemini Ready' : 'Offline Math'}
                </span>
            </div>

            {/* Quick question pills */}
            <div className="px-4 py-2.5 border-b border-gray-100 dark:border-dark-border bg-gray-50/70 dark:bg-dark-bg/40 flex flex-wrap gap-1.5">
                {QUICK_PROMPTS.map((q) => (
                    <button
                        key={q}
                        type="button"
                        disabled={asking}
                        onClick={() => void submit(q)}
                        className="text-[11px] px-2.5 py-1 rounded-full bg-white dark:bg-dark-card border border-gray-200 dark:border-dark-border text-gray-700 dark:text-gray-300 hover:border-primary-400 hover:text-primary-700 transition-colors disabled:opacity-50"
                    >
                        {q}
                    </button>
                ))}
            </div>

            {/* Messages */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {messages.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center px-4 text-gray-500 space-y-2">
                        <Info className="w-8 h-8 text-primary-400" />
                        <p className="text-sm font-medium text-gray-700 dark:text-gray-300">
                            Ask anything about stock, discounts, profit, or new ideas.
                        </p>
                        <p className="text-xs max-w-sm">
                            Example: "Can I offer 20% off on old shirts?", "Should I stock balaclavas?", or "Why is my profit lower?"
                        </p>
                    </div>
                ) : (
                    messages.map((m) => (
                        <div
                            key={m.id}
                            className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                        >
                            <div
                                className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-line ${
                                    m.role === 'user'
                                        ? 'bg-primary-600 text-white'
                                        : 'bg-gray-100 dark:bg-dark-bg text-gray-800 dark:text-gray-200 border border-gray-200 dark:border-dark-border'
                                }`}
                            >
                                <div>{m.text}</div>
                                {m.highlights && m.highlights.length > 0 && (
                                    <div className="mt-2 pt-2 border-t border-gray-200/70 dark:border-dark-border flex flex-wrap gap-1.5">
                                        {m.highlights.map((h, idx) => (
                                            <span
                                                key={idx}
                                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white dark:bg-dark-card text-[10px] font-semibold text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-dark-border"
                                            >
                                                <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                                {h}
                                            </span>
                                        ))}
                                    </div>
                                )}
                                {m.role === 'manager' && m.mode && (
                                    <span className="block mt-1.5 text-[10px] opacity-60">
                                        {m.mode === 'GEMINI' ? 'Gemini AI · Grounded on POS records' : 'Offline Rules Engine'}
                                    </span>
                                )}
                            </div>
                        </div>
                    ))
                )}
                {asking && (
                    <div className="flex justify-start">
                        <div className="bg-gray-100 dark:bg-dark-bg rounded-2xl px-4 py-2.5 text-xs text-gray-500 animate-pulse">
                            Checking your store numbers...
                        </div>
                    </div>
                )}
                <div ref={endRef} />
            </div>

            {/* Composer */}
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    void submit();
                }}
                className="p-3 border-t border-gray-100 dark:border-dark-border flex gap-2"
            >
                <input
                    type="text"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder="Ask your AI Store Manager..."
                    disabled={asking}
                    className="input flex-1 text-sm py-2"
                />
                <Button type="submit" variant="primary" disabled={asking || !input.trim()}>
                    <Send className="w-4 h-4" />
                </Button>
            </form>
        </div>
    );
};
