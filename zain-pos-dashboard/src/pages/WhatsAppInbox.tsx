import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
    ArrowLeft,
    Ban,
    Bot,
    Check,
    Clock,
    Copy,
    Download,
    ExternalLink,
    FileText,
    History,
    Image as ImageIcon,
    ImagePlus,
    LayoutGrid,
    MessageCircle,
    Mic,
    Phone,
    RefreshCw,
    Search,
    Send,
    Square,
    Trash2,
    ZoomIn,
} from 'lucide-react';
import api from '@/lib/api';
import { pickSupportedRecorderMime, prepareVoiceBlobForWhatsApp, type EncodedVoicePayload } from '@/lib/audioEncoder';
import { socket } from '@/lib/socket';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';

interface InboxConversation {
    phone: string;
    name: string;
    lastMessage: string;
    lastDirection: 'INBOUND' | 'OUTBOUND';
    lastMessageAt: string;
    lastInboundAt?: string | null;
    windowOpen: boolean;
    optedOut: boolean;
    unreadCount: number;
}

interface InboxMessage {
    id: string;
    waMessageId?: string | null;
    customerPhone: string;
    customerName?: string | null;
    direction: 'INBOUND' | 'OUTBOUND';
    type: string;
    body: string;
    mediaId?: string | null;
    mediaMimeType?: string | null;
    mediaDataUrl?: string | null;
    isAutoReply: boolean;
    read: boolean;
    status: string;
    createdAt: string;
}

function renderMessageTextWithLinks(text: string) {
    const urlRegex = /(https?:\/\/[^\s<>"']+)/gi;
    const parts = String(text || '').split(urlRegex);
    return parts.map((part, idx) => {
        if (/^https?:\/\//i.test(part)) {
            const trimmedUrl = part.replace(/[),.!?;:]+$/, '');
            const trailing = part.slice(trimmedUrl.length);
            return (
                <React.Fragment key={idx}>
                    <a
                        href={trimmedUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="font-medium text-emerald-700 underline decoration-emerald-500/60 underline-offset-2 hover:text-emerald-800 dark:text-emerald-300 break-all"
                    >
                        {trimmedUrl}
                    </a>
                    {trailing}
                </React.Fragment>
            );
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
}

interface PendingInboxPoster {
    id: string;
    filename: string;
    mimeType: string;
    base64: string;
    previewUrl: string;
    caption: string;
}

async function compressImageForWhatsApp(file: File): Promise<{
    base64: string;
    mimeType: string;
    previewUrl: string;
    filename: string;
}> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Could not read selected file.'));
        reader.onload = () => {
            const rawDataUrl = String(reader.result || '');
            const img = new Image();
            img.onerror = () => {
                const idx = rawDataUrl.indexOf(',');
                resolve({
                    base64: idx >= 0 ? rawDataUrl.slice(idx + 1) : rawDataUrl,
                    mimeType: file.type || 'image/jpeg',
                    previewUrl: rawDataUrl,
                    filename: file.name || 'poster.jpg',
                });
            };
            img.onload = () => {
                const maxEdge = 1600;
                const scale = Math.min(1, maxEdge / Math.max(img.width || 1, img.height || 1));
                const targetW = Math.max(1, Math.round(img.width * scale));
                const targetH = Math.max(1, Math.round(img.height * scale));
                const canvas = document.createElement('canvas');
                canvas.width = targetW;
                canvas.height = targetH;
                const ctx = canvas.getContext('2d');
                if (!ctx) {
                    const idx = rawDataUrl.indexOf(',');
                    resolve({
                        base64: idx >= 0 ? rawDataUrl.slice(idx + 1) : rawDataUrl,
                        mimeType: file.type || 'image/jpeg',
                        previewUrl: rawDataUrl,
                        filename: file.name || 'poster.jpg',
                    });
                    return;
                }
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, targetW, targetH);
                ctx.drawImage(img, 0, 0, targetW, targetH);
                const compressedUrl = canvas.toDataURL('image/jpeg', 0.86);
                const base64 = compressedUrl.split(',')[1] || '';
                const cleanName = (file.name || 'poster').replace(/\.[^.]+$/, '') + '.jpg';
                resolve({
                    base64,
                    mimeType: 'image/jpeg',
                    previewUrl: compressedUrl,
                    filename: cleanName,
                });
            };
            img.src = rawDataUrl;
        };
        reader.readAsDataURL(file);
    });
}

export default function WhatsAppInboxPage() {
    const [conversations, setConversations] = useState<InboxConversation[]>([]);
    const [loadingThreads, setLoadingThreads] = useState(true);
    const [selectedPhone, setSelectedPhone] = useState<string | null>(null);
    const [messages, setMessages] = useState<InboxMessage[]>([]);
    const [loadingMessages, setLoadingMessages] = useState(false);
    const [windowOpen, setWindowOpen] = useState(false);
    const [optedOut, setOptedOut] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [replyText, setReplyText] = useState('');
    const [sendingReply, setSendingReply] = useState(false);
    const [socketLive, setSocketLive] = useState(socket.connected);
    const [copiedId, setCopiedId] = useState<string | null>(null);
    const [mediaDialogOpen, setMediaDialogOpen] = useState(false);
    const [pendingPosters, setPendingPosters] = useState<PendingInboxPoster[]>([]);
    const [mediaSendMode, setMediaSendMode] = useState<'CAROUSEL' | 'IMAGES'>('CAROUSEL');
    const [mediaIntroText, setMediaIntroText] = useState('');
    const [sendingMedia, setSendingMedia] = useState(false);
    const [isRecordingVoice, setIsRecordingVoice] = useState(false);
    const [recordingSeconds, setRecordingSeconds] = useState(0);
    const [encodingVoice, setEncodingVoice] = useState(false);
    const [sendingVoice, setSendingVoice] = useState(false);
    const [recordedVoice, setRecordedVoice] = useState<(EncodedVoicePayload & { durationSeconds: number }) | null>(null);
    const [previewMedia, setPreviewMedia] = useState<{
        url: string;
        caption: string;
        customerLabel: string;
        timestamp: string;
    } | null>(null);

    const messagesContainerRef = useRef<HTMLDivElement | null>(null);
    const posterFileInputRef = useRef<HTMLInputElement | null>(null);
    const mediaRecorderRef = useRef<MediaRecorder | null>(null);
    const mediaStreamRef = useRef<MediaStream | null>(null);
    const audioChunksRef = useRef<Blob[]>([]);
    const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const recordDiscardRef = useRef(false);
    const recordingStartRef = useRef(0);

    const loadConversations = useCallback(async (silent = false) => {
        if (!silent) setLoadingThreads(true);
        try {
            const res = await api.get('/whatsapp/conversations', { timeout: 60000 });
            if (res.data?.success && Array.isArray(res.data.data)) {
                setConversations(res.data.data);
            }
        } catch (err: any) {
            if (!silent) {
                toast.error(err?.response?.data?.error || 'Could not load WhatsApp Inbox.');
            }
        } finally {
            if (!silent) setLoadingThreads(false);
        }
    }, []);

    const loadMessages = useCallback(async (phone: string, silent = false) => {
        if (!silent) setLoadingMessages(true);
        try {
            const res = await api.get(`/whatsapp/messages/${encodeURIComponent(phone)}`, {
                timeout: 60000,
            });
            if (res.data?.success && res.data.data) {
                const list: InboxMessage[] = Array.isArray(res.data.data.messages)
                    ? res.data.data.messages
                    : [];
                setMessages(list);
                setWindowOpen(Boolean(res.data.data.windowOpen));
                setOptedOut(Boolean(res.data.data.contact?.optedOut));
                if (list.some((m) => m.direction === 'INBOUND' && !m.read)) {
                    void api.post(`/whatsapp/mark-read/${encodeURIComponent(phone)}`).catch(() => {});
                    setConversations((prev) =>
                        prev.map((c) => (c.phone === phone ? { ...c, unreadCount: 0 } : c))
                    );
                }
            }
        } catch (err: any) {
            if (!silent) {
                toast.error(err?.response?.data?.error || 'Failed to load messages.');
            }
        } finally {
            if (!silent) setLoadingMessages(false);
        }
    }, []);

    useEffect(() => {
        void loadConversations(false);
        if (!socket.connected && localStorage.getItem('token')) {
            socket.connect();
        }
        const pollThreads = setInterval(() => {
            void loadConversations(true);
        }, 4500);
        const onWakeSync = () => {
            if (document.visibilityState === 'visible') {
                if (!socket.connected && localStorage.getItem('token')) socket.connect();
                void loadConversations(true);
                if (selectedPhone) void loadMessages(selectedPhone, true);
            }
        };
        window.addEventListener('focus', onWakeSync);
        document.addEventListener('visibilitychange', onWakeSync);
        return () => {
            clearInterval(pollThreads);
            window.removeEventListener('focus', onWakeSync);
            document.removeEventListener('visibilitychange', onWakeSync);
        };
    }, [loadConversations, loadMessages, selectedPhone]);

    useEffect(() => {
        const handleConnect = () => {
            setSocketLive(true);
            void loadConversations(true);
            if (selectedPhone) void loadMessages(selectedPhone, true);
        };
        const handleDisconnect = () => setSocketLive(false);
        const handleInbound = (msg: InboxMessage) => {
            if (msg?.id) {
                setConversations((prev) => {
                    const existing = prev.find((c) => c.phone === msg.customerPhone);
                    const isViewing = selectedPhone === msg.customerPhone;
                    const updated: InboxConversation = existing
                        ? {
                              ...existing,
                              name: msg.customerName || existing.name,
                              lastMessage: msg.body,
                              lastDirection: 'INBOUND',
                              lastMessageAt: msg.createdAt,
                              lastInboundAt: msg.createdAt,
                              windowOpen: true,
                              unreadCount: isViewing ? 0 : (existing.unreadCount || 0) + 1,
                          }
                        : {
                              phone: msg.customerPhone,
                              name: msg.customerName || msg.customerPhone,
                              lastMessage: msg.body,
                              lastDirection: 'INBOUND',
                              lastMessageAt: msg.createdAt,
                              lastInboundAt: msg.createdAt,
                              windowOpen: true,
                              optedOut: false,
                              unreadCount: isViewing ? 0 : 1,
                          };
                    return [updated, ...prev.filter((c) => c.phone !== msg.customerPhone)];
                });

                if (selectedPhone === msg.customerPhone) {
                    setMessages((prev) =>
                        prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]
                    );
                    setWindowOpen(true);
                    void api.post(`/whatsapp/mark-read/${encodeURIComponent(msg.customerPhone)}`).catch(() => {});
                    if (!msg.mediaDataUrl && msg.mediaId) {
                        void loadMessages(msg.customerPhone, true);
                    }
                } else {
                    toast.success(`New WhatsApp from ${msg.customerName || msg.customerPhone}`);
                }
            }
            void loadConversations(true);
        };
        const handleStatus = (ev: { waMessageId?: string; status?: string }) => {
            if (!ev?.waMessageId || !ev?.status) return;
            setMessages((prev) =>
                prev.map((m) => (m.waMessageId === ev.waMessageId ? { ...m, status: ev.status! } : m))
            );
        };

        socket.on('connect', handleConnect);
        socket.on('disconnect', handleDisconnect);
        socket.on('whatsapp:inbound', handleInbound);
        socket.on('whatsapp:status', handleStatus);
        return () => {
            socket.off('connect', handleConnect);
            socket.off('disconnect', handleDisconnect);
            socket.off('whatsapp:inbound', handleInbound);
            socket.off('whatsapp:status', handleStatus);
        };
    }, [loadConversations, loadMessages, selectedPhone]);

    useEffect(() => {
        if (!selectedPhone) return;
        const timer = setInterval(() => {
            void loadMessages(selectedPhone, true);
        }, 4000);
        return () => clearInterval(timer);
    }, [selectedPhone, loadMessages]);

    const [searchParams] = useSearchParams();
    useEffect(() => {
        const deepPhone = searchParams.get('phone');
        if (deepPhone && deepPhone !== selectedPhone) {
            setSelectedPhone(deepPhone);
            void loadMessages(deepPhone, false);
        }
    }, [searchParams, selectedPhone, loadMessages]);

    useEffect(() => {
        const el = messagesContainerRef.current;
        if (el) {
            el.scrollTop = el.scrollHeight;
        }
    }, [messages.length, selectedPhone]);

    const handleSelectThread = async (phone: string) => {
        setSelectedPhone(phone);
        await loadMessages(phone, false);
    };

    const handleSendReply = async (e?: React.FormEvent) => {
        if (e) e.preventDefault();
        if (!selectedPhone || !replyText.trim() || sendingReply) return;

        setSendingReply(true);
        try {
            const res = await api.post(
                '/whatsapp/reply',
                { phone: selectedPhone, text: replyText.trim() },
                { timeout: 60000 }
            );
            if (res.data?.success && res.data.data) {
                setMessages((prev) => [...prev, res.data.data]);
                setReplyText('');
                void loadConversations(true);
            } else {
                toast.error(res.data?.error || 'Failed to send reply.');
            }
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to send reply.');
        } finally {
            setSendingReply(false);
        }
    };

    const handleCopy = async (id: string, value: string, label = 'Copied') => {
        try {
            await navigator.clipboard.writeText(value);
            setCopiedId(id);
            toast.success(`${label}!`);
            setTimeout(() => setCopiedId(null), 1800);
        } catch {
            toast.error('Could not copy text.');
        }
    };

    const handleSelectPosterFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        if (files.length === 0) return;

        const remainingSlots = Math.max(0, 10 - pendingPosters.length);
        if (remainingSlots === 0) {
            toast.error('Maximum 10 photos can be attached at once.');
            return;
        }

        const slice = files.slice(0, remainingSlots);
        try {
            const processed = await Promise.all(
                slice.map(async (f, idx) => {
                    const c = await compressImageForWhatsApp(f);
                    return {
                        id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
                        filename: c.filename,
                        mimeType: c.mimeType,
                        base64: c.base64,
                        previewUrl: c.previewUrl,
                        caption: '',
                    };
                })
            );
            setPendingPosters((prev) => {
                const next = [...prev, ...processed];
                if (next.length >= 2 && prev.length === 0) {
                    setMediaSendMode('CAROUSEL');
                }
                return next;
            });
            setMediaDialogOpen(true);
        } catch {
            toast.error('Could not load one or more selected images.');
        }
    };

    const handleSendMediaReply = async () => {
        if (!selectedPhone || pendingPosters.length === 0 || sendingMedia) return;
        setSendingMedia(true);
        try {
            const effectiveMode = pendingPosters.length >= 2 ? mediaSendMode : 'IMAGES';
            const res = await api.post(
                '/whatsapp/reply-media',
                {
                    phone: selectedPhone,
                    mode: effectiveMode,
                    caption: mediaIntroText.trim() || undefined,
                    images: pendingPosters.map((p) => ({
                        base64: p.base64,
                        mimeType: p.mimeType,
                        filename: p.filename,
                        caption: p.caption.trim() || undefined,
                    })),
                },
                { timeout: 120000 }
            );

            if (res.data?.success && Array.isArray(res.data.data)) {
                setMessages((prev) => [...prev, ...res.data.data]);
                setPendingPosters([]);
                setMediaIntroText('');
                setMediaDialogOpen(false);
                void loadConversations(true);
                toast.success(
                    effectiveMode === 'CAROUSEL'
                        ? `Sent ${pendingPosters.length}-card carousel!`
                        : `Sent ${res.data.data.length} photo${res.data.data.length === 1 ? '' : 's'}!`
                );
            } else {
                toast.error(res.data?.error || 'Failed to send photos.');
            }
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to send photos.');
        } finally {
            setSendingMedia(false);
        }
    };

    const cleanupVoiceRecorder = useCallback((discardPreview = false) => {
        if (recordTimerRef.current) {
            clearInterval(recordTimerRef.current);
            recordTimerRef.current = null;
        }
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            try {
                mediaRecorderRef.current.stop();
            } catch {
                // Ignore stop errors
            }
        }
        mediaRecorderRef.current = null;
        if (mediaStreamRef.current) {
            mediaStreamRef.current.getTracks().forEach((t) => t.stop());
            mediaStreamRef.current = null;
        }
        setIsRecordingVoice(false);
        setRecordingSeconds(0);
        if (discardPreview) {
            setRecordedVoice((prev) => {
                if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
                return null;
            });
        }
    }, []);

    useEffect(() => {
        return () => {
            recordDiscardRef.current = true;
            cleanupVoiceRecorder(true);
        };
    }, [cleanupVoiceRecorder]);

    const handleStartRecording = async () => {
        if (isRecordingVoice || encodingVoice || sendingVoice) return;
        if (!navigator.mediaDevices?.getUserMedia) {
            toast.error('Microphone recording is not supported in this browser.');
            return;
        }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const mime = pickSupportedRecorderMime();
            const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);

            recordDiscardRef.current = false;
            audioChunksRef.current = [];
            mediaStreamRef.current = stream;
            mediaRecorderRef.current = recorder;
            recordingStartRef.current = Date.now();
            setRecordedVoice((prev) => {
                if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
                return null;
            });

            recorder.ondataavailable = (ev) => {
                if (ev.data && ev.data.size > 0) {
                    audioChunksRef.current.push(ev.data);
                }
            };

            recorder.onstop = async () => {
                if (recordTimerRef.current) {
                    clearInterval(recordTimerRef.current);
                    recordTimerRef.current = null;
                }
                if (mediaStreamRef.current) {
                    mediaStreamRef.current.getTracks().forEach((t) => t.stop());
                    mediaStreamRef.current = null;
                }
                setIsRecordingVoice(false);

                const elapsed = Math.max(1, Math.round((Date.now() - recordingStartRef.current) / 1000));
                if (recordDiscardRef.current || audioChunksRef.current.length === 0) {
                    return;
                }

                const rawBlob = new Blob(audioChunksRef.current, {
                    type: recorder.mimeType || mime || 'audio/webm',
                });
                setEncodingVoice(true);
                try {
                    const prepared = await prepareVoiceBlobForWhatsApp(rawBlob);
                    setRecordedVoice({ ...prepared, durationSeconds: elapsed });
                } catch (err: any) {
                    toast.error(err?.message || 'Could not process voice recording.');
                } finally {
                    setEncodingVoice(false);
                }
            };

            recorder.start(250);
            setIsRecordingVoice(true);
            setRecordingSeconds(0);
            recordTimerRef.current = setInterval(() => {
                setRecordingSeconds(Math.round((Date.now() - recordingStartRef.current) / 1000));
            }, 500);
        } catch (err: any) {
            cleanupVoiceRecorder(false);
            toast.error(
                err?.name === 'NotAllowedError'
                    ? 'Microphone permission denied. Allow mic access in browser settings.'
                    : 'Could not start microphone recording.'
            );
        }
    };

    const handleCancelRecording = () => {
        recordDiscardRef.current = true;
        cleanupVoiceRecorder(true);
    };

    const handleStopRecording = () => {
        recordDiscardRef.current = false;
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            mediaRecorderRef.current.stop();
        }
    };

    const handleSendVoiceReply = async () => {
        if (!selectedPhone || !recordedVoice || sendingVoice) return;
        setSendingVoice(true);
        try {
            const res = await api.post(
                '/whatsapp/reply-audio',
                {
                    phone: selectedPhone,
                    base64: recordedVoice.base64,
                    mimeType: recordedVoice.mimeType,
                    filename: recordedVoice.filename,
                    durationSeconds: recordedVoice.durationSeconds,
                },
                { timeout: 120000 }
            );
            if (res.data?.success && res.data.data) {
                setMessages((prev) => [...prev, res.data.data]);
                if (recordedVoice.previewUrl) URL.revokeObjectURL(recordedVoice.previewUrl);
                setRecordedVoice(null);
                void loadConversations(true);
                toast.success('Voice message sent!');
            } else {
                toast.error(res.data?.error || 'Failed to send voice message.');
            }
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to send voice message.');
        } finally {
            setSendingVoice(false);
        }
    };

    const filteredConversations = useMemo(() => {
        if (!searchQuery.trim()) return conversations;
        const q = searchQuery.toLowerCase();
        return conversations.filter(
            (c) =>
                c.name.toLowerCase().includes(q) ||
                c.phone.includes(q) ||
                c.lastMessage.toLowerCase().includes(q)
        );
    }, [conversations, searchQuery]);

    const activeConversation = useMemo(
        () => conversations.find((c) => c.phone === selectedPhone) || null,
        [conversations, selectedPhone]
    );

    const totalUnread = useMemo(
        () => conversations.reduce((sum, c) => sum + (c.unreadCount || 0), 0),
        [conversations]
    );

    return (
        <div className="flex flex-1 min-h-0 flex-col w-full max-w-full min-w-0 gap-2.5 sm:gap-3">
            {/* Header (hidden on mobile while inside an active chat so composer stays pinned above MobileNav) */}
            <div
                className={`flex-col gap-2 sm:flex-row sm:items-center sm:justify-between shrink-0 ${
                    selectedPhone ? 'hidden lg:flex' : 'flex'
                }`}
            >
                <div className="min-w-0">
                    <h1 className="flex flex-wrap items-center gap-2 text-lg sm:text-xl font-bold text-slate-900">
                        <MessageCircle className="h-5 w-5 shrink-0 text-emerald-600" />
                        <span>Live WhatsApp Inbox</span>
                    </h1>
                    <p className="text-xs text-slate-500 mt-0.5">
                        Customer replies &amp; UPI photos sent to +91 97784 04804 (reply free within 24h)
                    </p>
                </div>

                <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 shrink-0">
                    <div className="flex items-center gap-1.5">
                        <span
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                socketLive
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : 'bg-slate-100 text-slate-600 border border-slate-200'
                            }`}
                        >
                            <span className={`h-1.5 w-1.5 rounded-full ${socketLive ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
                            {socketLive ? 'Live Push' : 'Auto-Sync'}
                        </span>
                        {totalUnread > 0 && (
                            <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-xs font-bold text-white">
                                {totalUnread} new
                            </span>
                        )}
                    </div>

                    <Link
                        to="/broadcast-logs"
                        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 shadow-xs transition hover:bg-slate-50"
                    >
                        <History className="h-3.5 w-3.5 text-slate-600" />
                        <span>Broadcast Logs</span>
                    </Link>

                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                            void loadConversations(false);
                            if (selectedPhone) void loadMessages(selectedPhone, false);
                        }}
                        disabled={loadingThreads}
                        className="h-8 shrink-0 gap-1.5 text-xs"
                    >
                        <RefreshCw className={`h-3.5 w-3.5 ${loadingThreads ? 'animate-spin' : ''}`} />
                        Refresh
                    </Button>
                </div>
            </div>

            {/* Split-Pane Inbox (Mobile toggles between thread list and active chat) */}
            <div className="grid flex-1 min-h-0 min-w-0 grid-cols-1 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm lg:grid-cols-12">
                {/* Thread List */}
                <div
                    className={`flex min-h-0 flex-col border-r border-slate-100 dark:border-slate-800 lg:col-span-4 ${
                        selectedPhone ? 'hidden lg:flex' : 'flex'
                    }`}
                >
                    <div className="border-b border-slate-100 p-3 dark:border-slate-800">
                        <div className="relative">
                            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                            <Input
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder="Search customer chats..."
                                className="h-9 pl-9 text-xs"
                            />
                        </div>
                    </div>

                    <div className="flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
                        {loadingThreads ? (
                            <div className="p-8 text-center text-xs text-slate-400">
                                <RefreshCw className="mx-auto mb-2 h-5 w-5 animate-spin text-emerald-600" />
                                Loading chats...
                            </div>
                        ) : filteredConversations.length === 0 ? (
                            <div className="space-y-2 p-8 text-center">
                                <MessageCircle className="mx-auto h-8 w-8 text-slate-300" />
                                <div className="text-xs font-bold text-slate-500">No incoming WhatsApp replies yet</div>
                                <p className="text-[11px] text-slate-400">
                                    Customer messages and UPI screenshots sent to your business number appear here automatically.
                                </p>
                            </div>
                        ) : (
                            filteredConversations.map((c) => {
                                const isActive = selectedPhone === c.phone;
                                return (
                                    <button
                                        key={c.phone}
                                        type="button"
                                        onClick={() => handleSelectThread(c.phone)}
                                        className={`flex w-full items-start justify-between gap-2 p-3.5 text-left transition ${
                                            isActive
                                                ? 'border-l-4 border-l-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/30'
                                                : 'hover:bg-slate-50 dark:hover:bg-slate-900'
                                        }`}
                                    >
                                        <div className="min-w-0 flex-1 space-y-1">
                                            <div className="flex items-center gap-1.5">
                                                <span className="truncate text-xs font-bold text-slate-900 dark:text-white">
                                                    {c.name}
                                                </span>
                                                {c.windowOpen && (
                                                    <span
                                                        className="h-2 w-2 shrink-0 rounded-full bg-emerald-500"
                                                        title="24h Free Reply Active"
                                                    />
                                                )}
                                                {c.optedOut && (
                                                    <span className="rounded bg-rose-100 px-1.5 text-[9px] font-bold text-rose-700">
                                                        STOP
                                                    </span>
                                                )}
                                            </div>
                                            <div className="font-mono text-[10px] text-slate-400">+{c.phone}</div>
                                            <div className="truncate text-[11px] text-slate-600 dark:text-slate-400">
                                                {c.lastDirection === 'OUTBOUND' ? 'You: ' : ''}
                                                {c.lastMessage}
                                            </div>
                                        </div>

                                        <div className="flex shrink-0 flex-col items-end gap-1">
                                            <span className="text-[10px] text-slate-400">
                                                {new Date(c.lastMessageAt).toLocaleTimeString('en-IN', {
                                                    hour: '2-digit',
                                                    minute: '2-digit',
                                                })}
                                            </span>
                                            {c.unreadCount > 0 && (
                                                <span className="min-w-[18px] rounded-full bg-emerald-600 px-1.5 py-0.5 text-center text-[10px] font-bold text-white">
                                                    {c.unreadCount}
                                                </span>
                                            )}
                                        </div>
                                    </button>
                                );
                            })
                        )}
                    </div>
                </div>

                {/* Chat Pane */}
                <div
                    className={`min-h-0 flex-col bg-[#EFEAE2] dark:bg-[#0b141a] lg:col-span-8 ${
                        selectedPhone ? 'flex' : 'hidden lg:flex'
                    }`}
                >
                    {selectedPhone ? (
                        <>
                            {/* Chat Header */}
                            <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-white px-3 py-2.5 sm:px-4 sm:py-3 shrink-0">
                                <div className="flex min-w-0 flex-1 items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setSelectedPhone(null)}
                                        className="shrink-0 rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
                                        aria-label="Back to chats"
                                    >
                                        <ArrowLeft className="h-4 w-4" />
                                    </button>
                                    <div className="min-w-0 flex-1">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="truncate text-sm font-bold text-slate-900">
                                                {activeConversation?.name || `+${selectedPhone}`}
                                            </span>
                                            {windowOpen ? (
                                                <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                                                    Free 24h (₹0)
                                                </span>
                                            ) : (
                                                <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                                                    24h Closed
                                                </span>
                                            )}
                                            {optedOut && (
                                                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                                                    <Ban className="h-3 w-3" /> Unsubscribed
                                                </span>
                                            )}
                                        </div>
                                        <div className="flex items-center gap-1.5 font-mono text-[11px] text-slate-500">
                                            <span className="select-text truncate">+{selectedPhone}</span>
                                            <button
                                                type="button"
                                                onClick={() => handleCopy('header-phone', `+${selectedPhone}`, 'Phone copied')}
                                                className="shrink-0 rounded p-0.5 text-slate-400 hover:text-slate-700"
                                                title="Copy phone"
                                            >
                                                {copiedId === 'header-phone' ? (
                                                    <Check className="h-3 w-3 text-emerald-600" />
                                                ) : (
                                                    <Copy className="h-3 w-3" />
                                                )}
                                            </button>
                                        </div>
                                    </div>
                                </div>

                                <a
                                    href={`https://wa.me/${selectedPhone.replace(/\D/g, '')}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    aria-label="Open in WhatsApp App"
                                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                                >
                                    <Phone className="h-3.5 w-3.5 text-emerald-600" />
                                    <span className="hidden sm:inline">WhatsApp App</span>
                                    <ExternalLink className="h-3 w-3" />
                                </a>
                            </div>

                            {/* Messages */}
                            <div ref={messagesContainerRef} className="flex-1 min-h-0 space-y-3 overflow-y-auto p-3 sm:p-4">
                                {loadingMessages ? (
                                    <div className="py-12 text-center text-xs text-slate-500">
                                        <RefreshCw className="mx-auto mb-2 h-5 w-5 animate-spin text-emerald-600" />
                                        Loading conversation...
                                    </div>
                                ) : messages.length === 0 ? (
                                    <div className="py-12 text-center text-xs text-slate-500">
                                        No messages in this thread yet.
                                    </div>
                                ) : (
                                    messages.map((m) => {
                                        const isOutbound = m.direction === 'OUTBOUND';
                                        const isImage =
                                            Boolean(m.mediaDataUrl) &&
                                            (m.mediaMimeType?.startsWith('image/') ||
                                                m.type === 'image' ||
                                                m.type === 'carousel' ||
                                                m.type === 'sticker');
                                        const isAudio =
                                            Boolean(m.mediaDataUrl) &&
                                            (m.mediaMimeType?.startsWith('audio/') || m.type === 'audio');
                                        const isVideo =
                                            Boolean(m.mediaDataUrl) &&
                                            (m.mediaMimeType?.startsWith('video/') || m.type === 'video');

                                        return (
                                            <div
                                                key={m.id}
                                                className={`flex ${isOutbound ? 'justify-end' : 'justify-start'}`}
                                            >
                                                <div
                                                    className={`max-w-[88%] min-w-0 space-y-1.5 rounded-2xl px-3.5 py-2.5 text-xs shadow-sm sm:max-w-[75%] ${
                                                        isOutbound
                                                            ? m.isAutoReply
                                                                ? 'rounded-tr-none border border-teal-200 bg-teal-50 text-slate-800'
                                                                : 'rounded-tr-none bg-[#D9FDD3] text-slate-900'
                                                            : 'rounded-tl-none bg-white text-slate-900'
                                                    }`}
                                                >
                                                    {m.isAutoReply && (
                                                        <div className="flex items-center gap-1 text-[10px] font-bold text-teal-700 dark:text-teal-300">
                                                            <Bot className="h-3 w-3" />
                                                            <span>Automated Reply (₹0)</span>
                                                        </div>
                                                    )}
                                                    {m.type === 'carousel' && (
                                                        <div className="flex items-center gap-1 text-[10px] font-bold text-indigo-700">
                                                            <LayoutGrid className="h-3 w-3" />
                                                            <span>Interactive Carousel (₹0)</span>
                                                        </div>
                                                    )}

                                                    {isImage && m.mediaDataUrl && (
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                setPreviewMedia({
                                                                    url: m.mediaDataUrl!,
                                                                    caption: m.body,
                                                                    customerLabel: activeConversation?.name || `+${selectedPhone}`,
                                                                    timestamp: new Date(m.createdAt).toLocaleString('en-IN'),
                                                                })
                                                            }
                                                            className="group relative block overflow-hidden rounded-xl border border-black/10 bg-black/5"
                                                        >
                                                            <img
                                                                src={m.mediaDataUrl}
                                                                alt={m.body || 'Customer photo'}
                                                                className="max-h-64 w-auto max-w-full rounded-xl object-contain"
                                                            />
                                                            <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 rounded-full bg-black/75 px-2 py-0.5 text-[10px] font-semibold text-white">
                                                                <ZoomIn className="h-3 w-3" />
                                                                Zoom
                                                            </span>
                                                        </button>
                                                    )}

                                                    {isAudio && m.mediaDataUrl && (
                                                        <audio controls src={m.mediaDataUrl} className="h-9 max-w-full" />
                                                    )}

                                                    {isVideo && m.mediaDataUrl && (
                                                        <video controls src={m.mediaDataUrl} className="max-h-60 max-w-full rounded-xl" />
                                                    )}

                                                    {m.mediaDataUrl && !isImage && !isAudio && !isVideo && (
                                                        <a
                                                            href={m.mediaDataUrl}
                                                            download={m.body || `whatsapp-file-${m.id}`}
                                                            className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs font-semibold text-emerald-800"
                                                        >
                                                            <FileText className="h-4 w-4 shrink-0" />
                                                            <span>{m.body || 'Download File'}</span>
                                                            <Download className="h-3.5 w-3.5 shrink-0" />
                                                        </a>
                                                    )}

                                                    {!m.mediaDataUrl && m.type === 'image' && (
                                                        <div className="flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">
                                                            <ImageIcon className="h-3.5 w-3.5 shrink-0" />
                                                            <span>Sent before media sync was enabled — ask customer to resend.</span>
                                                        </div>
                                                    )}

                                                    <div className="select-text whitespace-pre-wrap break-words [overflow-wrap:anywhere] leading-relaxed">
                                                        {renderMessageTextWithLinks(m.body)}
                                                    </div>

                                                    <div className="flex items-center justify-end gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleCopy(m.id, m.body, 'Message copied')}
                                                            className="rounded px-1 py-0.5 hover:bg-black/5"
                                                            title="Copy message"
                                                        >
                                                            {copiedId === m.id ? (
                                                                <Check className="h-3 w-3 text-emerald-600" />
                                                            ) : (
                                                                <Copy className="h-3 w-3" />
                                                            )}
                                                        </button>
                                                        <span>
                                                            {new Date(m.createdAt).toLocaleTimeString('en-IN', {
                                                                hour: '2-digit',
                                                                minute: '2-digit',
                                                            })}
                                                        </span>
                                                        {isOutbound && <span className="text-[9px] uppercase">• {m.status}</span>}
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })
                                )}
                            </div>

                            {/* Reply Bar */}
                            <div className="shrink-0 border-t border-slate-100 bg-white p-2.5 sm:p-3">
                                {windowOpen ? (
                                    isRecordingVoice ? (
                                        <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2">
                                            <div className="flex items-center gap-2 text-xs font-bold text-rose-700">
                                                <span className="h-2.5 w-2.5 rounded-full bg-rose-600 animate-pulse" />
                                                <span>
                                                    Recording {Math.floor(recordingSeconds / 60)}:
                                                    {String(recordingSeconds % 60).padStart(2, '0')}
                                                </span>
                                            </div>
                                            <div className="flex items-center gap-1.5">
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={handleCancelRecording}
                                                    className="h-8 gap-1 border-rose-200 bg-white px-2.5 text-xs text-rose-700 hover:bg-rose-100"
                                                >
                                                    <Trash2 className="h-3.5 w-3.5" />
                                                    <span>Cancel</span>
                                                </Button>
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    onClick={handleStopRecording}
                                                    className="h-8 gap-1 bg-rose-600 px-3 text-xs font-bold text-white hover:bg-rose-700"
                                                >
                                                    <Square className="h-3 w-3 fill-current" />
                                                    <span>Stop</span>
                                                </Button>
                                            </div>
                                        </div>
                                    ) : encodingVoice ? (
                                        <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
                                            <RefreshCw className="h-3.5 w-3.5 animate-spin text-emerald-600" />
                                            <span>Preparing voice note for WhatsApp...</span>
                                        </div>
                                    ) : recordedVoice ? (
                                        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 p-2">
                                            <audio controls src={recordedVoice.previewUrl} className="h-9 min-w-[180px] flex-1" />
                                            <div className="flex items-center gap-1.5 shrink-0">
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={handleCancelRecording}
                                                    disabled={sendingVoice}
                                                    className="h-9 gap-1 bg-white px-2.5 text-xs text-slate-600"
                                                >
                                                    <Trash2 className="h-3.5 w-3.5" />
                                                    <span>Discard</span>
                                                </Button>
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    onClick={handleSendVoiceReply}
                                                    disabled={sendingVoice}
                                                    className="h-9 gap-1.5 bg-emerald-600 px-3.5 text-xs font-bold text-white hover:bg-emerald-700"
                                                >
                                                    <Send className="h-3.5 w-3.5" />
                                                    <span>{sendingVoice ? 'Sending...' : 'Send Voice (₹0)'}</span>
                                                </Button>
                                            </div>
                                        </div>
                                    ) : (
                                        <form onSubmit={handleSendReply} className="flex items-center gap-2 min-w-0">
                                            <input
                                                ref={posterFileInputRef}
                                                type="file"
                                                accept="image/*"
                                                multiple
                                                onChange={handleSelectPosterFiles}
                                                className="hidden"
                                            />
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="icon"
                                                onClick={() => {
                                                    if (pendingPosters.length > 0) {
                                                        setMediaDialogOpen(true);
                                                    } else {
                                                        posterFileInputRef.current?.click();
                                                    }
                                                }}
                                                disabled={sendingReply || sendingMedia}
                                                title="Attach posters / photos or send carousel (₹0 within 24h)"
                                                className="h-10 w-10 shrink-0 border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                                            >
                                                <ImagePlus className="h-4 w-4" />
                                            </Button>
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="icon"
                                                onClick={handleStartRecording}
                                                disabled={sendingReply || sendingMedia}
                                                title="Record voice message (₹0 within 24h)"
                                                className="h-10 w-10 shrink-0 border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                                            >
                                                <Mic className="h-4 w-4" />
                                            </Button>
                                            <Input
                                                value={replyText}
                                                onChange={(e) => setReplyText(e.target.value)}
                                                placeholder="Type a free reply (₹0 within 24h)..."
                                                className="h-10 min-w-0 flex-1 text-sm sm:text-xs"
                                                disabled={sendingReply}
                                            />
                                            <Button
                                                type="submit"
                                                disabled={!replyText.trim() || sendingReply}
                                                className="h-10 shrink-0 gap-1.5 bg-emerald-600 px-3.5 sm:px-4 text-xs font-bold text-white hover:bg-emerald-700"
                                            >
                                                <Send className="h-3.5 w-3.5" />
                                                <span>{sendingReply ? 'Sending...' : 'Send'}</span>
                                            </Button>
                                        </form>
                                    )
                                ) : (
                                    <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                                        <Clock className="h-4 w-4 shrink-0" />
                                        <span>24h reply window expired — tap WhatsApp App above to message them directly.</span>
                                    </div>
                                )}
                            </div>
                        </>
                    ) : (
                        <div className="flex flex-1 flex-col items-center justify-center space-y-2 p-8 text-center text-slate-500">
                            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white shadow-sm dark:bg-slate-900">
                                <MessageCircle className="h-6 w-6 text-emerald-600" />
                            </div>
                            <div className="text-sm font-bold text-slate-700 dark:text-slate-200">
                                Select a customer conversation
                            </div>
                            <p className="max-w-xs text-xs text-slate-500">
                                Customer messages and UPI payment screenshots sent to +91 97784 04804 appear here live.
                            </p>
                        </div>
                    )}
                </div>
            </div>

            {/* Fullscreen Image Zoom Lightbox */}
            <Dialog open={Boolean(previewMedia)} onOpenChange={(open) => !open && setPreviewMedia(null)}>
                <DialogContent className="max-w-2xl">
                    <DialogHeader>
                        <DialogTitle>
                            {previewMedia ? `Photo from ${previewMedia.customerLabel}` : 'Customer Photo'}
                        </DialogTitle>
                    </DialogHeader>
                    {previewMedia && (
                        <div className="space-y-3">
                            <div className="flex items-center justify-between text-xs text-slate-500">
                                <span>{previewMedia.timestamp}</span>
                                <a
                                    href={previewMedia.url}
                                    download={`whatsapp-photo-${Date.now()}.jpg`}
                                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                                >
                                    <Download className="h-3.5 w-3.5" />
                                    Save Photo
                                </a>
                            </div>
                            <div className="flex max-h-[68vh] items-center justify-center overflow-auto rounded-xl bg-slate-100 p-2 dark:bg-slate-900">
                                <img
                                    src={previewMedia.url}
                                    alt={previewMedia.caption || 'Customer photo'}
                                    className="max-h-[64vh] w-auto rounded-lg object-contain"
                                />
                            </div>
                            {previewMedia.caption && previewMedia.caption !== 'Photo attachment' && (
                                <div className="select-text rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700 dark:bg-slate-900 dark:text-slate-200">
                                    {previewMedia.caption}
                                </div>
                            )}
                        </div>
                    )}
                </DialogContent>
            </Dialog>

            {/* Send Posters / Multi-Image Carousel Dialog */}
            <Dialog open={mediaDialogOpen} onOpenChange={(open) => !sendingMedia && setMediaDialogOpen(open)}>
                <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle className="flex items-center gap-2 text-base">
                            <ImagePlus className="h-4 w-4 text-emerald-600" />
                            <span>Send Posters / Photos (₹0 Free 24h)</span>
                        </DialogTitle>
                    </DialogHeader>

                    <div className="space-y-3 text-xs">
                        {pendingPosters.length >= 2 && (
                            <div className="grid grid-cols-2 gap-2">
                                <button
                                    type="button"
                                    onClick={() => setMediaSendMode('CAROUSEL')}
                                    className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 font-semibold transition ${
                                        mediaSendMode === 'CAROUSEL'
                                            ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                                            : 'border-slate-200 bg-white text-slate-600'
                                    }`}
                                >
                                    <LayoutGrid className="h-3.5 w-3.5" />
                                    <span>Swipeable Carousel</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setMediaSendMode('IMAGES')}
                                    className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 font-semibold transition ${
                                        mediaSendMode === 'IMAGES'
                                            ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                                            : 'border-slate-200 bg-white text-slate-600'
                                    }`}
                                >
                                    <ImageIcon className="h-3.5 w-3.5" />
                                    <span>Separate Images</span>
                                </button>
                            </div>
                        )}

                        <div>
                            <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                                {pendingPosters.length >= 2 && mediaSendMode === 'CAROUSEL'
                                    ? 'Carousel Intro Message'
                                    : 'Message / Caption (optional)'}
                            </label>
                            <Input
                                value={mediaIntroText}
                                onChange={(e) => setMediaIntroText(e.target.value)}
                                placeholder={
                                    pendingPosters.length >= 2 && mediaSendMode === 'CAROUSEL'
                                        ? 'New Arrivals at *Zain Gents Palace*! Swipe left to browse 👇'
                                        : 'Write a caption for the poster(s)...'
                                }
                                className="h-9 text-xs"
                                disabled={sendingMedia}
                            />
                        </div>

                        <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                            {pendingPosters.map((poster, idx) => (
                                <div
                                    key={poster.id}
                                    className="flex items-center gap-2.5 rounded-xl border border-slate-200 p-2"
                                >
                                    <img
                                        src={poster.previewUrl}
                                        alt={poster.filename}
                                        className="h-14 w-14 shrink-0 rounded-lg object-cover border border-slate-100"
                                    />
                                    <div className="min-w-0 flex-1 space-y-1">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="truncate text-[11px] font-semibold text-slate-700">
                                                #{idx + 1} • {poster.filename}
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    setPendingPosters((prev) => prev.filter((p) => p.id !== poster.id))
                                                }
                                                disabled={sendingMedia}
                                                className="text-slate-400 hover:text-rose-600"
                                                title="Remove photo"
                                            >
                                                <Trash2 className="h-3.5 w-3.5" />
                                            </button>
                                        </div>
                                        <Input
                                            value={poster.caption}
                                            onChange={(e) =>
                                                setPendingPosters((prev) =>
                                                    prev.map((p) =>
                                                        p.id === poster.id ? { ...p, caption: e.target.value } : p
                                                    )
                                                )
                                            }
                                            placeholder={
                                                pendingPosters.length >= 2 && mediaSendMode === 'CAROUSEL'
                                                    ? `Card ${idx + 1} label (e.g. Deep Teal Shirt)`
                                                    : 'Optional photo caption...'
                                            }
                                            className="h-8 text-xs"
                                            disabled={sendingMedia}
                                        />
                                    </div>
                                </div>
                            ))}
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1">
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => posterFileInputRef.current?.click()}
                                disabled={sendingMedia || pendingPosters.length >= 10}
                                className="h-9 gap-1.5 text-xs"
                            >
                                <ImagePlus className="h-3.5 w-3.5" />
                                <span>Add Photos ({pendingPosters.length}/10)</span>
                            </Button>

                            <Button
                                type="button"
                                onClick={handleSendMediaReply}
                                disabled={sendingMedia || pendingPosters.length === 0}
                                className="h-9 gap-1.5 bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-700"
                            >
                                <Send className="h-3.5 w-3.5" />
                                <span>
                                    {sendingMedia
                                        ? 'Sending...'
                                        : pendingPosters.length >= 2 && mediaSendMode === 'CAROUSEL'
                                          ? `Send ${pendingPosters.length}-Card Carousel`
                                          : `Send ${pendingPosters.length} Photo${pendingPosters.length === 1 ? '' : 's'}`}
                                </span>
                            </Button>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>
        </div>
    );
}
