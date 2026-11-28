import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import {
    AlertCircle,
    CalendarClock,
    Camera,
    CheckCircle2,
    ChevronLeft,
    ChevronRight,
    Layers,
    RefreshCw,
    Send,
    Settings2,
    Share2,
    Shuffle,
    Trash2,
    X,
} from 'lucide-react';
import api from '@/lib/api';
import { API_URL } from '@/lib/config';
import {
    SOCIAL_CATEGORIES,
    SOCIAL_FABRICS,
    SOCIAL_SIZE_PRESETS,
    generateSocialCaption,
    normalizeSocialImageForMeta,
    type NormalizedSocialImage,
} from '@/lib/socialCaptions';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';

interface SocialConfigState {
    fbPageId: string;
    igUserId: string;
    publicApiBaseUrl: string;
    postTimeIst: string;
    defaultTargetFacebook: boolean;
    defaultTargetInstagram: boolean;
    hasAccessToken: boolean;
    maskedAccessToken: string;
}

interface SocialQueueMediaItem {
    id: string;
    sortOrder: number;
    mimeType: string;
}

interface SocialQueueEntry {
    id: string;
    category: string;
    fabric: string;
    sizes: string;
    caption: string;
    targetFacebook: boolean;
    targetInstagram: boolean;
    scheduledFor: string;
    status: 'QUEUED' | 'PUBLISHING' | 'PUBLISHED' | 'PARTIAL' | 'FAILED' | 'CANCELLED';
    fbPostId?: string | null;
    igMediaId?: string | null;
    error?: string | null;
    publishedAt?: string | null;
    media: SocialQueueMediaItem[];
}

function formatIstDateTime(iso: string): string {
    try {
        return new Date(iso).toLocaleString('en-IN', {
            timeZone: 'Asia/Kolkata',
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
        });
    } catch {
        return iso;
    }
}

export default function SocialAutoPost() {
    const fileInputRef = useRef<HTMLInputElement>(null);

    // Config state
    const [config, setConfig] = useState<SocialConfigState | null>(null);
    const [showSetup, setShowSetup] = useState(false);
    const [fbPageId, setFbPageId] = useState('1468991686301716');
    const [igUserId, setIgUserId] = useState('17841466690676911');
    const [publicApiBaseUrl, setPublicApiBaseUrl] = useState(API_URL || 'https://zain-pos-with-web-dashboard.onrender.com');
    const [postTimeIst, setPostTimeIst] = useState('18:30');
    const [accessTokenInput, setAccessTokenInput] = useState('');
    const [savingConfig, setSavingConfig] = useState(false);
    const [testingConn, setTestingConn] = useState(false);

    // Composer state
    const [photos, setPhotos] = useState<NormalizedSocialImage[]>([]);
    const [processingPhotos, setProcessingPhotos] = useState(false);
    const [category, setCategory] = useState<string>('Shirt');
    const [fabric, setFabric] = useState<string>('Pure Cotton');
    const [customFabric, setCustomFabric] = useState('');
    const [selectedSizes, setSelectedSizes] = useState<string[]>(['M', 'L', 'XL']);
    const [captionSeed, setCaptionSeed] = useState<number>(0);
    const [customCaption, setCustomCaption] = useState<string | null>(null);
    const [showCaptionEditor, setShowCaptionEditor] = useState(false);
    const [targetInstagram, setTargetInstagram] = useState(true);
    const [targetFacebook, setTargetFacebook] = useState(true);
    const [submittingMode, setSubmittingMode] = useState<'QUEUE' | 'NOW' | null>(null);

    // Queue state
    const [queue, setQueue] = useState<SocialQueueEntry[]>([]);
    const [loadingQueue, setLoadingQueue] = useState(true);
    const [publishingId, setPublishingId] = useState<string | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<SocialQueueEntry | null>(null);
    const [deleting, setDeleting] = useState(false);

    const activeFabric = customFabric.trim() || fabric;

    const generatedCaption = useMemo(
        () =>
            generateSocialCaption(
                {
                    category,
                    fabric: activeFabric,
                    sizes: selectedSizes,
                },
                captionSeed
            ),
        [category, activeFabric, selectedSizes, captionSeed]
    );

    const finalCaption = customCaption !== null ? customCaption : generatedCaption;

    const loadAll = useCallback(async () => {
        try {
            const [cfgRes, qRes] = await Promise.all([
                api.get('/social/config'),
                api.get('/social/queue'),
            ]);
            if (cfgRes.data?.success && cfgRes.data.data) {
                const c: SocialConfigState = cfgRes.data.data;
                setConfig(c);
                setFbPageId(c.fbPageId);
                setIgUserId(c.igUserId);
                setPublicApiBaseUrl(c.publicApiBaseUrl);
                setPostTimeIst(c.postTimeIst || '18:30');
                setTargetFacebook(c.defaultTargetFacebook);
                setTargetInstagram(c.defaultTargetInstagram);
                if (!c.hasAccessToken) {
                    setShowSetup(true);
                }
            }
            if (qRes.data?.success && Array.isArray(qRes.data.data)) {
                setQueue(qRes.data.data);
            }
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Could not load Social Auto-Post data.');
        } finally {
            setLoadingQueue(false);
        }
    }, []);

    useEffect(() => {
        loadAll();
    }, [loadAll]);

    const handlePickPhotos = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        if (!files.length) return;

        const remainingSlots = 10 - photos.length;
        if (remainingSlots <= 0) {
            toast.error('Maximum 10 carousel photos per post.');
            return;
        }

        setProcessingPhotos(true);
        try {
            const batch = files.slice(0, remainingSlots);
            const normalized: NormalizedSocialImage[] = [];
            for (const f of batch) {
                normalized.push(await normalizeSocialImageForMeta(f, '4:5'));
            }
            setPhotos((prev) => [...prev, ...normalized]);
            if (files.length > remainingSlots) {
                toast.success(`Added ${batch.length} photos (10 max per carousel).`);
            }
        } catch (err: any) {
            toast.error(err.message || 'Failed to prepare selected photos.');
        } finally {
            setProcessingPhotos(false);
        }
    };

    const movePhoto = (index: number, delta: -1 | 1) => {
        const nextIdx = index + delta;
        if (nextIdx < 0 || nextIdx >= photos.length) return;
        setPhotos((prev) => {
            const copy = [...prev];
            const [item] = copy.splice(index, 1);
            copy.splice(nextIdx, 0, item);
            return copy;
        });
    };

    const removePhoto = (index: number) => {
        setPhotos((prev) => prev.filter((_, i) => i !== index));
    };

    const toggleSize = (size: string) => {
        setSelectedSizes((prev) =>
            prev.includes(size) ? prev.filter((s) => s !== size) : [...prev, size]
        );
    };

    const handleSaveConfig = async () => {
        setSavingConfig(true);
        try {
            const res = await api.post('/social/config', {
                fbPageId,
                igUserId,
                publicApiBaseUrl,
                postTimeIst,
                defaultTargetFacebook: targetFacebook,
                defaultTargetInstagram: targetInstagram,
                ...(accessTokenInput.trim() ? { accessToken: accessTokenInput.trim() } : {}),
            });
            if (res.data?.success) {
                setConfig(res.data.data);
                setAccessTokenInput('');
                toast.success('Social Auto-Post settings saved.');
            }
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to save settings.');
        } finally {
            setSavingConfig(false);
        }
    };

    const handleTestConnection = async () => {
        setTestingConn(true);
        try {
            const res = await api.post('/social/test-connection', {
                fbPageId,
                igUserId,
                ...(accessTokenInput.trim() ? { accessToken: accessTokenInput.trim() } : {}),
            });
            const data = res.data?.data;
            if (res.data?.success) {
                toast.success(
                    `Connected: FB "${data?.facebook?.name}" & IG @${data?.instagram?.username}`
                );
            } else {
                const fbErr = data?.facebook?.error ? `FB: ${data.facebook.error}` : 'FB OK';
                const igErr = data?.instagram?.error ? `IG: ${data.instagram.error}` : 'IG OK';
                toast.error(`${fbErr} | ${igErr}`);
            }
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Connection test failed.');
        } finally {
            setTestingConn(false);
        }
    };

    const handleSubmitPost = async (publishNow: boolean) => {
        if (!photos.length) {
            toast.error('Tap "Add Photos" to pick at least 1 product photo.');
            return;
        }
        if (!targetFacebook && !targetInstagram) {
            toast.error('Select at least Instagram or Facebook.');
            return;
        }

        setSubmittingMode(publishNow ? 'NOW' : 'QUEUE');
        try {
            const res = await api.post('/social/queue', {
                category,
                fabric: activeFabric,
                sizes: selectedSizes.join(', '),
                caption: finalCaption,
                targetFacebook,
                targetInstagram,
                publishNow,
                photos: photos.map((p) => ({ base64Data: p.base64Data, mimeType: p.mimeType })),
            }, { timeout: 120000 });

            if (res.data?.success && res.data.data) {
                const saved: SocialQueueEntry = res.data.data;
                if (publishNow) {
                    if (saved.status === 'PUBLISHED') {
                        toast.success('Posted live to Instagram & Facebook!');
                    } else if (saved.status === 'PARTIAL') {
                        toast.error(`Partially posted: ${saved.error || 'Check logs'}`);
                    } else {
                        toast.error(saved.error || 'Failed to publish post.');
                    }
                } else {
                    toast.success(`Scheduled for ${formatIstDateTime(saved.scheduledFor)} IST`);
                }
                setPhotos([]);
                setCustomCaption(null);
                setCaptionSeed((s) => s + 1);
                await loadAll();
            }
        } catch (err: any) {
            toast.error(err?.response?.data?.error || err?.message || 'Could not queue post.');
            await loadAll();
        } finally {
            setSubmittingMode(null);
        }
    };

    const handlePublishNowExisting = async (id: string) => {
        setPublishingId(id);
        try {
            const res = await api.post(`/social/publish-now/${id}`, {}, { timeout: 120000 });
            const updated: SocialQueueEntry = res.data?.data;
            if (updated?.status === 'PUBLISHED') {
                toast.success('Published to Instagram & Facebook!');
            } else {
                toast.error(updated?.error || 'Publish returned an error.');
            }
            await loadAll();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Publish failed.');
        } finally {
            setPublishingId(null);
        }
    };

    const handleConfirmDelete = async () => {
        if (!deleteTarget) return;
        setDeleting(true);
        try {
            await api.delete(`/social/queue/${deleteTarget.id}`);
            toast.success('Removed from queue.');
            setDeleteTarget(null);
            await loadAll();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Could not delete item.');
        } finally {
            setDeleting(false);
        }
    };

    const queuedCount = queue.filter((i) => i.status === 'QUEUED').length;

    return (
        <div className="mx-auto max-w-3xl space-y-5 pb-24">
            {/* Page Header */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900 dark:text-white">
                        <Share2 className="h-5 w-5 text-emerald-600" />
                        Social Auto-Post
                    </h1>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                        Instagram &amp; Facebook • 1 post/day at {postTimeIst} IST • Swipeable Carousel
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    <Badge variant="outline" className="text-xs font-semibold">
                        {queuedCount} queued
                    </Badge>
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setShowSetup((v) => !v)}
                        className="gap-1.5"
                    >
                        <Settings2 className="h-4 w-4" />
                        <span>{config?.hasAccessToken ? 'Setup' : 'Connect Meta'}</span>
                    </Button>
                </div>
            </div>

            {/* Meta Connection Setup */}
            {showSetup && (
                <Card className="space-y-4 border-emerald-200 p-4 dark:border-emerald-900/50">
                    <div className="flex items-center justify-between">
                        <div>
                            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                                Instagram &amp; Facebook Connection
                            </h2>
                            <p className="text-xs text-slate-500">
                                Token status:{' '}
                                {config?.hasAccessToken ? (
                                    <span className="font-semibold text-emerald-600">
                                        Saved ({config.maskedAccessToken})
                                    </span>
                                ) : (
                                    <span className="font-semibold text-amber-600">
                                        Not configured yet
                                    </span>
                                )}
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={() => setShowSetup(false)}
                            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                            <X className="h-4 w-4" />
                        </button>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                            <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                                Facebook Page ID
                            </label>
                            <Input value={fbPageId} onChange={(e) => setFbPageId(e.target.value)} />
                        </div>
                        <div>
                            <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                                Instagram Account ID
                            </label>
                            <Input value={igUserId} onChange={(e) => setIgUserId(e.target.value)} />
                        </div>
                        <div>
                            <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                                Daily Post Time (IST, 24h)
                            </label>
                            <Input
                                type="time"
                                value={postTimeIst}
                                onChange={(e) => setPostTimeIst(e.target.value)}
                            />
                        </div>
                        <div>
                            <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                                Public Cloud API URL
                            </label>
                            <Input
                                value={publicApiBaseUrl}
                                onChange={(e) => setPublicApiBaseUrl(e.target.value)}
                            />
                        </div>
                    </div>

                    <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                            Meta Social Access Token (needs pages_manage_posts &amp; instagram_content_publish)
                        </label>
                        <Input
                            type="password"
                            value={accessTokenInput}
                            onChange={(e) => setAccessTokenInput(e.target.value)}
                            placeholder={
                                config?.hasAccessToken
                                    ? 'Leave blank to keep existing token, or paste new EAA... token'
                                    : 'Paste Meta EAA... token'
                            }
                        />
                    </div>

                    <div className="flex flex-wrap gap-2">
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={handleTestConnection}
                            disabled={testingConn}
                            className="gap-1.5"
                        >
                            <RefreshCw className={`h-3.5 w-3.5 ${testingConn ? 'animate-spin' : ''}`} />
                            <span>Test Connection</span>
                        </Button>
                        <Button
                            size="sm"
                            onClick={handleSaveConfig}
                            disabled={savingConfig}
                            className="bg-emerald-600 text-white hover:bg-emerald-700"
                        >
                            {savingConfig ? 'Saving...' : 'Save Setup'}
                        </Button>
                    </div>
                </Card>
            )}

            {/* Phone-First Product Uploader */}
            <Card className="space-y-4 p-4 sm:p-5">
                <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handlePickPhotos}
                    className="hidden"
                />

                {/* Photo Picker / Carousel Preview */}
                {photos.length === 0 ? (
                    <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={processingPhotos}
                        className="flex w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-emerald-300 bg-emerald-50/60 px-4 py-8 text-center transition hover:bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/20"
                    >
                        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-600 text-white">
                            <Camera className="h-6 w-6" />
                        </div>
                        <div className="text-sm font-bold text-slate-900 dark:text-white">
                            {processingPhotos ? 'Preparing photos...' : 'Tap to Pick Product Photos'}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                            Pick 1 photo or 2–10 color photos (automatically posted as a swipeable Carousel)
                        </div>
                    </button>
                ) : (
                    <div className="space-y-2">
                        <div className="flex items-center justify-between">
                            <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400">
                                <Layers className="h-4 w-4" />
                                {photos.length > 1
                                    ? `Swipeable Carousel (${photos.length} slides)`
                                    : 'Single Photo Post'}
                            </span>
                            {photos.length < 10 && (
                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => fileInputRef.current?.click()}
                                    disabled={processingPhotos}
                                >
                                    + Add More Colors
                                </Button>
                            )}
                        </div>
                        <div className="flex gap-2.5 overflow-x-auto pb-1">
                            {photos.map((photo, idx) => (
                                <div
                                    key={idx}
                                    className="relative w-28 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-700"
                                >
                                    <img
                                        src={photo.dataUrl}
                                        alt={`Slide ${idx + 1}`}
                                        className="aspect-[4/5] w-full object-cover"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => removePhoto(idx)}
                                        className="absolute right-1 top-1 rounded-full bg-black/70 p-1 text-white"
                                        aria-label="Remove photo"
                                    >
                                        <X className="h-3 w-3" />
                                    </button>
                                    {photos.length > 1 && (
                                        <div className="flex items-center justify-between bg-white/95 px-1.5 py-1 text-[10px] font-semibold dark:bg-slate-900">
                                            <button
                                                type="button"
                                                disabled={idx === 0}
                                                onClick={() => movePhoto(idx, -1)}
                                                className="disabled:opacity-30"
                                            >
                                                <ChevronLeft className="h-3.5 w-3.5" />
                                            </button>
                                            <span>#{idx + 1}</span>
                                            <button
                                                type="button"
                                                disabled={idx === photos.length - 1}
                                                onClick={() => movePhoto(idx, 1)}
                                                className="disabled:opacity-30"
                                            >
                                                <ChevronRight className="h-3.5 w-3.5" />
                                            </button>
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* Category Chips */}
                <div className="space-y-1.5">
                    <div className="text-xs font-bold text-slate-700 dark:text-slate-300">Product Type</div>
                    <div className="flex flex-wrap gap-1.5">
                        {SOCIAL_CATEGORIES.map((cat) => (
                            <button
                                key={cat}
                                type="button"
                                onClick={() => {
                                    setCategory(cat);
                                    setCustomCaption(null);
                                }}
                                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                                    category === cat
                                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                                        : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                }`}
                            >
                                {cat}
                            </button>
                        ))}
                    </div>
                </div>

                {/* Fabric Chips */}
                <div className="space-y-1.5">
                    <div className="text-xs font-bold text-slate-700 dark:text-slate-300">Fabric</div>
                    <div className="flex flex-wrap gap-1.5">
                        {SOCIAL_FABRICS.map((fab) => (
                            <button
                                key={fab}
                                type="button"
                                onClick={() => {
                                    setFabric(fab);
                                    setCustomFabric('');
                                    setCustomCaption(null);
                                }}
                                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                                    !customFabric.trim() && fabric === fab
                                        ? 'bg-emerald-600 text-white'
                                        : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                }`}
                            >
                                {fab}
                            </button>
                        ))}
                        <input
                            type="text"
                            value={customFabric}
                            onChange={(e) => {
                                setCustomFabric(e.target.value);
                                setCustomCaption(null);
                            }}
                            placeholder="+ Other fabric..."
                            className="h-7 w-32 rounded-full border border-slate-200 bg-transparent px-3 text-xs outline-none focus:border-emerald-500 dark:border-slate-700"
                        />
                    </div>
                </div>

                {/* Size Chips */}
                <div className="space-y-1.5">
                    <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                        Available Sizes
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                        {SOCIAL_SIZE_PRESETS.map((sz) => {
                            const active = selectedSizes.includes(sz);
                            return (
                                <button
                                    key={sz}
                                    type="button"
                                    onClick={() => {
                                        toggleSize(sz);
                                        setCustomCaption(null);
                                    }}
                                    className={`min-w-[38px] rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                                        active
                                            ? 'bg-emerald-600 text-white'
                                            : 'border border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                                    }`}
                                >
                                    {sz}
                                </button>
                            );
                        })}
                    </div>
                </div>

                {/* Auto-Caption Preview (Zero Typing Needed) */}
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/60">
                    <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                            Auto-Generated Caption (Ready)
                        </span>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => {
                                    setCustomCaption(null);
                                    setCaptionSeed((s) => s + 1);
                                }}
                                className="flex items-center gap-1 text-xs font-semibold text-emerald-600"
                            >
                                <Shuffle className="h-3.5 w-3.5" />
                                Shuffle
                            </button>
                            <button
                                type="button"
                                onClick={() => setShowCaptionEditor((v) => !v)}
                                className="text-xs font-semibold text-slate-500"
                            >
                                {showCaptionEditor ? 'Hide' : 'Edit'}
                            </button>
                        </div>
                    </div>
                    {showCaptionEditor ? (
                        <textarea
                            rows={6}
                            value={finalCaption}
                            onChange={(e) => setCustomCaption(e.target.value)}
                            className="w-full rounded-lg border border-slate-300 bg-white p-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                        />
                    ) : (
                        <p className="line-clamp-3 whitespace-pre-line text-xs text-slate-600 dark:text-slate-400">
                            {finalCaption}
                        </p>
                    )}
                </div>

                {/* Platform Switches + Action Buttons */}
                <div className="flex flex-wrap items-center gap-4 text-xs font-semibold">
                    <label className="flex cursor-pointer items-center gap-2">
                        <input
                            type="checkbox"
                            checked={targetInstagram}
                            onChange={(e) => setTargetInstagram(e.target.checked)}
                            className="h-4 w-4 rounded text-emerald-600"
                        />
                        <span>Instagram (@zaingentspalace)</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                        <input
                            type="checkbox"
                            checked={targetFacebook}
                            onChange={(e) => setTargetFacebook(e.target.checked)}
                            className="h-4 w-4 rounded text-emerald-600"
                        />
                        <span>Facebook Page</span>
                    </label>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <Button
                        onClick={() => handleSubmitPost(false)}
                        disabled={submittingMode !== null || !photos.length}
                        className="h-11 gap-2 bg-emerald-600 text-sm font-bold text-white hover:bg-emerald-700"
                    >
                        <CalendarClock className="h-4 w-4" />
                        <span>
                            {submittingMode === 'QUEUE'
                                ? 'Scheduling...'
                                : `Add to Daily Queue (${postTimeIst} IST)`}
                        </span>
                    </Button>
                    <Button
                        variant="outline"
                        onClick={() => handleSubmitPost(true)}
                        disabled={submittingMode !== null || !photos.length}
                        className="h-11 gap-2 text-sm font-bold"
                    >
                        <Send className="h-4 w-4" />
                        <span>{submittingMode === 'NOW' ? 'Posting Live...' : 'Post Now'}</span>
                    </Button>
                </div>
            </Card>

            {/* Scheduled Queue & Published History */}
            <div className="space-y-3">
                <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                        Scheduled Queue &amp; Posted History
                    </h2>
                    <Button variant="ghost" size="sm" onClick={loadAll} className="gap-1.5 text-xs">
                        <RefreshCw className="h-3.5 w-3.5" />
                        Refresh
                    </Button>
                </div>

                {loadingQueue ? (
                    <Card className="p-6 text-center text-xs text-slate-500">Loading queue...</Card>
                ) : queue.length === 0 ? (
                    <Card className="p-6 text-center text-xs text-slate-500">
                        No posts queued yet. Pick photos above to fill your daily Instagram &amp; Facebook schedule!
                    </Card>
                ) : (
                    <div className="space-y-2.5">
                        {queue.map((item) => {
                            const thumbId = item.media?.[0]?.id;
                            const thumbUrl = thumbId ? `${API_URL}/api/social/media/${thumbId}.jpg` : '';
                            return (
                                <Card key={item.id} className="flex gap-3 p-3">
                                    {thumbUrl && (
                                        <div className="relative h-20 w-16 shrink-0 overflow-hidden rounded-lg bg-slate-100">
                                            <img
                                                src={thumbUrl}
                                                alt={item.category}
                                                className="h-full w-full object-cover"
                                            />
                                            {item.media.length > 1 && (
                                                <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1 text-[10px] font-bold text-white">
                                                    1/{item.media.length}
                                                </span>
                                            )}
                                        </div>
                                    )}
                                    <div className="min-w-0 flex-1 space-y-1">
                                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                                            <div className="truncate text-xs font-bold text-slate-900 dark:text-white">
                                                {item.fabric} {item.category}
                                                {item.sizes ? ` (${item.sizes})` : ''}
                                            </div>
                                            <Badge
                                                variant={
                                                    item.status === 'PUBLISHED'
                                                        ? 'default'
                                                        : item.status === 'FAILED' || item.status === 'PARTIAL'
                                                          ? 'destructive'
                                                          : 'secondary'
                                                }
                                                className="text-[10px]"
                                            >
                                                {item.status}
                                            </Badge>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                                            <span>
                                                {item.status === 'PUBLISHED' && item.publishedAt
                                                    ? `Posted ${formatIstDateTime(item.publishedAt)}`
                                                    : `Scheduled ${formatIstDateTime(item.scheduledFor)}`}
                                            </span>
                                            {item.targetInstagram && <span>• IG</span>}
                                            {item.targetFacebook && <span>• FB</span>}
                                        </div>
                                        {item.error && (
                                            <div className="flex items-start gap-1 text-[11px] text-red-600">
                                                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                                <span>{item.error}</span>
                                            </div>
                                        )}
                                        {item.status === 'PUBLISHED' && (
                                            <div className="flex items-center gap-1 text-[11px] font-semibold text-emerald-600">
                                                <CheckCircle2 className="h-3.5 w-3.5" />
                                                <span>Live on socials</span>
                                            </div>
                                        )}
                                        <div className="flex flex-wrap gap-2 pt-1">
                                            {(item.status === 'QUEUED' || item.status === 'FAILED' || item.status === 'PARTIAL') && (
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    className="h-7 px-2.5 text-[11px]"
                                                    disabled={publishingId === item.id}
                                                    onClick={() => handlePublishNowExisting(item.id)}
                                                >
                                                    {publishingId === item.id ? 'Posting...' : 'Post Now'}
                                                </Button>
                                            )}
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                className="h-7 px-2 text-[11px] text-red-600"
                                                onClick={() => setDeleteTarget(item)}
                                            >
                                                <Trash2 className="mr-1 h-3 w-3" />
                                                Remove
                                            </Button>
                                        </div>
                                    </div>
                                </Card>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* In-App Confirmation Dialog (No native window.confirm) */}
            <Dialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Remove Scheduled Post?</DialogTitle>
                    </DialogHeader>
                    <p className="text-sm text-slate-600 dark:text-slate-300">
                        Remove{' '}
                        <strong>
                            {deleteTarget?.fabric} {deleteTarget?.category}
                        </strong>{' '}
                        from the Social Auto-Post queue?
                    </p>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setDeleteTarget(null)}>
                            Cancel
                        </Button>
                        <Button
                            variant="destructive"
                            onClick={handleConfirmDelete}
                            disabled={deleting}
                        >
                            {deleting ? 'Removing...' : 'Remove'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
