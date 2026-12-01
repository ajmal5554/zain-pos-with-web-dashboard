import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, Link2, RefreshCw, ShieldCheck, Smartphone } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { showToast } from '../ui/Toast';

interface McpConnectModalProps {
    isOpen: boolean;
    onClose: () => void;
}

interface McpInfoState {
    configured: boolean;
    cloudUrl: string;
    mcpUrl: string;
    sseUrl: string;
    reachable: boolean;
    error: string | null;
}

export const McpConnectModal: React.FC<McpConnectModalProps> = ({ isOpen, onClose }) => {
    const [loading, setLoading] = useState(false);
    const [info, setInfo] = useState<McpInfoState | null>(null);

    const checkConnection = async () => {
        setLoading(true);
        try {
            const res = await window.electronAPI.manager.getMcpInfo();
            if (res.success && res.data) {
                setInfo(res.data);
            } else {
                setInfo({
                    configured: false,
                    cloudUrl: '',
                    mcpUrl: '',
                    sseUrl: '',
                    reachable: false,
                    error: res.error || 'Could not inspect MCP server.',
                });
            }
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (isOpen) void checkConnection();
    }, [isOpen]);

    const copyText = async (value: string, label: string) => {
        try {
            await navigator.clipboard.writeText(value);
            showToast(`${label} copied!`, 'success');
        } catch {
            showToast('Could not copy automatically — select and copy manually.', 'warning');
        }
    };

    return (
        <Modal isOpen={isOpen} onClose={onClose} title="Connect Phone AI Apps (MCP Server)" size="md">
            <div className="space-y-4 text-sm">
                <div className="p-3.5 rounded-xl bg-primary-50 dark:bg-primary-950/30 border border-primary-100 dark:border-primary-900/40 text-xs text-primary-900 dark:text-primary-200 flex items-start gap-2.5">
                    <Smartphone className="w-4 h-4 shrink-0 mt-0.5 text-primary-600" />
                    <p>
                        No Gemini API key needed! Connect <strong>Claude</strong> or <strong>ChatGPT</strong> on your phone directly to your Zain POS store data using MCP (Model Context Protocol). Ask your phone AI what to stock, stop, discount, or new product ideas like balaclavas anytime.
                    </p>
                </div>

                {loading ? (
                    <div className="p-6 text-center text-xs text-gray-500">Checking Cloud MCP endpoint...</div>
                ) : info ? (
                    <>
                        <div
                            className={`p-3.5 rounded-xl border text-xs flex items-start justify-between gap-3 ${
                                info.reachable
                                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                    : 'bg-amber-50 border-amber-200 text-amber-900'
                            }`}
                        >
                            <div className="flex items-start gap-2">
                                {info.reachable ? (
                                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                                ) : (
                                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                                )}
                                <div>
                                    <p className="font-semibold">
                                        {info.reachable ? 'MCP Server is Live & Ready for Phone AI Apps' : 'Cloud MCP Needs Setup / Redeploy'}
                                    </p>
                                    {info.error && <p className="mt-1 opacity-90">{info.error}</p>}
                                </div>
                            </div>
                            <Button variant="secondary" size="sm" onClick={() => void checkConnection()}>
                                <RefreshCw className="w-3.5 h-3.5" />
                            </Button>
                        </div>

                        {info.configured && (
                            <div className="space-y-3">
                                <div>
                                    <label className="label text-xs">1. Primary MCP Server URL (Streamable HTTP + OAuth)</label>
                                    <div className="flex gap-2">
                                        <input
                                            readOnly
                                            value={info.mcpUrl}
                                            className="input text-xs font-mono flex-1 bg-gray-50 dark:bg-dark-bg"
                                        />
                                        <Button variant="secondary" size="sm" onClick={() => void copyText(info.mcpUrl, 'MCP URL')}>
                                            <Copy className="w-3.5 h-3.5 mr-1" /> Copy
                                        </Button>
                                    </div>
                                </div>

                                <div>
                                    <label className="label text-xs">2. Legacy SSE URL (only if your app explicitly asks for SSE)</label>
                                    <div className="flex gap-2">
                                        <input
                                            readOnly
                                            value={info.sseUrl}
                                            className="input text-xs font-mono flex-1 bg-gray-50 dark:bg-dark-bg"
                                        />
                                        <Button variant="secondary" size="sm" onClick={() => void copyText(info.sseUrl, 'SSE URL')}>
                                            <Copy className="w-3.5 h-3.5 mr-1" /> Copy
                                        </Button>
                                    </div>
                                </div>
                            </div>
                        )}

                        <div className="p-4 rounded-xl bg-gray-50 dark:bg-dark-bg border border-gray-200 dark:border-dark-border space-y-2 text-xs text-gray-700 dark:text-gray-300">
                            <p className="font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
                                <Link2 className="w-4 h-4 text-primary-600" />
                                How to connect Claude or ChatGPT on your phone:
                            </p>
                            <ol className="list-decimal list-inside space-y-1.5 leading-relaxed">
                                <li>
                                    <strong>Claude (Web / Mobile):</strong> Open <em>Settings → Connectors → Add custom connector</em>, paste the <strong>Primary MCP Server URL</strong> above, and save.
                                </li>
                                <li>
                                    <strong>ChatGPT (Web / Mobile):</strong> Open <em>Settings → Apps / Connectors → Create</em> (Developer/MCP), paste the <strong>Primary MCP Server URL</strong>, and choose OAuth.
                                </li>
                                <li>
                                    When the login screen pops up, sign in with your normal <strong>Zain POS username &amp; password</strong>.
                                </li>
                                <li>
                                    In any chat, ask: <em>"Check my Zain POS store and tell me what to restock, what discounts are safe, and 3 brand-new items I should try!"</em>
                                </li>
                            </ol>
                            <p className="text-[11px] text-gray-500 pt-1 flex items-center gap-1">
                                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                Also ensure you click <strong>Sync Phone</strong> in AI Store Manager so your phone AI sees FIFO purchase costs and audited stock.
                            </p>
                        </div>
                    </>
                ) : null}

                <div className="flex justify-end pt-2 border-t border-gray-200 dark:border-dark-border">
                    <Button variant="primary" onClick={onClose}>
                        Done
                    </Button>
                </div>
            </div>
        </Modal>
    );
};
