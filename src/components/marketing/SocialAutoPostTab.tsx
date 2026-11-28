import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
    Smartphone,
    Trash2,
    X,
} from 'lucide-react';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { showToast } from '../ui/Toast';
import {
    SOCIAL_CATEGORIES,
    SOCIAL_FABRICS,
    SOCIAL_SIZE_PRESETS,
    generateSocialCaption,
    normalizeSocialImageForMeta,
    type NormalizedSocialImage,
} from '../../../zain-pos-dashboard/src/lib/socialCaptions';

interface SocialConfigData {
    fbPageId: string;
    igUserId: string;
    publicApiBaseUrl: string;
    postTimeIst: string;
    defaultTargetFacebook: boolean;
    defaultTargetInstagram: boolean;
    hasAccessToken: boolean;
    maskedAccessToken: string;
}

interface SocialQueueItemData {
    id: string;
    category: string;
    fabric: string;
    sizes: string;
    caption: string;
    targetFacebook: boolean;
    targetInstagram: boolean;
    scheduledFor: string;
    status: 'QUEUED' | 'PUBLISHING' | 'PUBLISHED' | 'PARTIAL' | 'FAILED' | 'CANCELLED';
    error?: string | null;
    publishedAt?: string | null;
    media: Array<{ id: string; sortOrder: number; mimeType: string }>;
}

async function socialRpc(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    body?: any
): Promise<{ success: boolean; data?: any; apiUrl?: string; error?: string }> {
    const bridge = (window as any).electronAPI?.social;
    if (!bridge?.request) {
        return { success: false, error: 'Social Auto-Post bridge unavailable in browser preview.' };
    }
    return bridge.request({ method, path, body });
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

export const SocialAutoPostTab: React.FC = () => {
    const fileInputRef = useRef<HTMLInputElement>(null);

    const [apiBaseUrl, setApiBaseUrl] = useState('https://zain-pos-with-web-dashboard.onrender.com');
    const [config, setConfig] = useState<SocialConfigData | null>(null);
    const [showSetup, setShowSetup] = useState(false);
    const [fbPageId, setFbPageId] = useState('1468991686301716');
    const [igUserId, setIgUserId] = useState('17841466690676911');
    const [postTimeIst, setPostTimeIst] = useState('18:30');
    const [publicApiBaseUrl, setPublicApiBaseUrl] = useState('https://zain-pos-with-web-dashboard.onrender.com');
    const [accessTokenInput, setAccessTokenInput] = useState('');
    const [savingConfig, setSavingConfig] = useState(false);
    const [testingConn, setTestingConn] = useState(false);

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

    const [queue, setQueue] = useState<SocialQueueItemData[]>([]);
    const [loadingQueue, setLoadingQueue] = useState(true);
    const [publishingId, setPublishingId] = useState<string | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<SocialQueueItemData | null>(null);
    const [cloudError, setCloudError] = useState<string | null>(null);

    const activeFabric = customFabric.trim() || fabric;

    const generatedCaption = useMemo(
        () => generateSocialCaption({ category, fabric: activeFabric, sizes: selectedSizes }, captionSeed),
        [category, activeFabric, selectedSizes, captionSeed]
    );
    const finalCaption = customCaption !== null ? customCaption : generatedCaption;

    const loadAll = useCallback(async () => {
        setLoadingQueue(true);
        const [cfgRes, qRes] = await Promise.all([
            socialRpc('GET', '/config'),
            socialRpc('GET', '/queue'),
        ]);
        if (cfgRes.apiUrl) setApiBaseUrl(cfgRes.apiUrl);

        if (!cfgRes.success && !qRes.success) {
            setCloudError(cfgRes.error || qRes.error || 'Cloud API unreachable.');
        } else {
            setCloudError(null);
        }

        if (cfgRes.success && cfgRes.data) {
            const c: SocialConfigData = cfgRes.data;
            setConfig(c);
            setFbPageId(c.fbPageId);
            setIgUserId(c.igUserId);
            setPublicApiBaseUrl(c.publicApiBaseUrl);
            setPostTimeIst(c.postTimeIst || '18:30');
            setTargetFacebook(c.defaultTargetFacebook);
            setTargetInstagram(c.defaultTargetInstagram);
            if (!c.hasAccessToken) setShowSetup(true);
        }

        if (qRes.success && Array.isArray(qRes.data)) {
            setQueue(qRes.data);
        }
        setLoadingQueue(false);
    }, []);

    useEffect(() => {
        loadAll();
    }, [loadAll]);

    const handlePickPhotos = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        if (!files.length) return;

        const remaining = 10 - photos.length;
        if (remaining <= 0) {
            showToast('Maximum 10 carousel slides per post.', 'warning');
            return;
        }

        setProcessingPhotos(true);
        try {
            const normalized: NormalizedSocialImage[] = [];
            for (const f of files.slice(0, remaining)) {
                normalized.push(await normalizeSocialImageForMeta(f, '4:5'));
            }
            setPhotos((prev) => [...prev, ...normalized]);
        } catch (err: any) {
            showToast(err.message || 'Failed to prepare image.', 'error');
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

    const toggleSize = (sz: string) => {
        setSelectedSizes((prev) => (prev.includes(sz) ? prev.filter((s) => s !== sz) : [...prev, sz]));
    };

    const handleSaveConfig = async () => {
        setSavingConfig(true);
        const res = await socialRpc('POST', '/config', {
            fbPageId,
            igUserId,
            publicApiBaseUrl,
            postTimeIst,
            defaultTargetFacebook: targetFacebook,
            defaultTargetInstagram: targetInstagram,
            ...(accessTokenInput.trim() ? { accessToken: accessTokenInput.trim() } : {}),
        });
        setSavingConfig(false);
        if (res.success && res.data) {
            setConfig(res.data);
            setAccessTokenInput('');
            showToast('Social Auto-Post settings saved.', 'success');
        } else {
            showToast(res.error || 'Failed to save setup.', 'error');
        }
    };

    const handleTestConnection = async () => {
        setTestingConn(true);
        const res = await socialRpc('POST', '/test-connection', {
            fbPageId,
            igUserId,
            ...(accessTokenInput.trim() ? { accessToken: accessTokenInput.trim() } : {}),
        });
        setTestingConn(false);
        if (res.success) {
            showToast(
                `Connected: FB "${res.data?.facebook?.name}" & IG @${res.data?.instagram?.username}`,
                'success'
            );
        } else {
            const fbErr = res.data?.facebook?.error ? `FB: ${res.data.facebook.error}` : 'FB OK';
            const igErr = res.data?.instagram?.error ? `IG: ${res.data.instagram.error}` : 'IG OK';
            showToast(res.error || `${fbErr} | ${igErr}`, 'error');
        }
    };

    const handleSubmitPost = async (publishNow: boolean) => {
        if (!photos.length) {
            showToast('Select at least 1 product photo first.', 'warning');
            return;
        }
        if (!targetFacebook && !targetInstagram) {
            showToast('Select at least Instagram or Facebook.', 'warning');
            return;
        }
        setSubmittingMode(publishNow ? 'NOW' : 'QUEUE');
        const res = await socialRpc('POST', '/queue', {
            category,
            fabric: activeFabric,
            sizes: selectedSizes.join(', '),
            caption: finalCaption,
            targetFacebook,
            targetInstagram,
            publishNow,
            photos: photos.map((p) => ({ base64Data: p.base64Data, mimeType: p.mimeType })),
        });
        setSubmittingMode(null);

        if (res.success && res.data) {
            const saved: SocialQueueItemData = res.data;
            if (publishNow) {
                if (saved.status === 'PUBLISHED') showToast('Posted live to Instagram & Facebook!', 'success');
                else showToast(saved.error || 'Partial/failed publish — check status below.', 'warning');
            } else {
                showToast(`Queued for ${formatIstDateTime(saved.scheduledFor)} IST`, 'success');
            }
            setPhotos([]);
            setCustomCaption(null);
            setCaptionSeed((s) => s + 1);
            await loadAll();
        } else {
            showToast(res.error || 'Could not queue post.', 'error');
            await loadAll();
        }
    };

    const handlePublishExisting = async (id: string) => {
        setPublishingId(id);
        const res = await socialRpc('POST', `/publish-now/${id}`);
        setPublishingId(null);
        if (res.success && res.data?.status === 'PUBLISHED') {
            showToast('Published live to Instagram & Facebook!', 'success');
        } else {
            showToast(res.data?.error || res.error || 'Publish failed.', 'error');
        }
        await loadAll();
    };

    const handleConfirmDelete = async () => {
        if (!deleteTarget) return;
        const res = await socialRpc('DELETE', `/queue/${deleteTarget.id}`);
        setDeleteTarget(null);
        if (res.success) {
            showToast('Removed from queue.', 'success');
            await loadAll();
        } else {
            showToast(res.error || 'Could not remove item.', 'error');
        }
    };

    return (
        <div className="space-y-6">
            {/* Phone Workflow Banner */}
            <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                    <Smartphone className="w-5 h-5 text-emerald-600 mt-0.5 shrink-0" />
                    <div className="text-xs text-emerald-900 dark:text-emerald-200">
                        <div className="font-bold">Post directly from your phone camera/gallery</div>
                        <div className="opacity-85">
                            Open your Web Dashboard on mobile → <strong>Social Auto-Post</strong> (`/social`). Phone uploads and this PC queue stay synced automatically (1 post/day at {postTimeIst} IST).
                        </div>
                    </div>
                </div>
                <Button variant="outline" size="sm" onClick={() => setShowSetup((v) => !v)} className="gap-1.5">
                    <Settings2 className="w-4 h-4" />
                    <span>{config?.hasAccessToken ? 'Connection Setup' : 'Connect FB & IG Token'}</span>
                </Button>
            </div>

            {cloudError && (
                <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-2xl p-4 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>Cloud Social API notice: {cloudError} (deploy latest `zain-pos-api` updates to Render to activate live queue).</span>
                </div>
            )}

            {showSetup && (
                <div className="bg-white dark:bg-gray-900 rounded-3xl border border-gray-200 dark:border-gray-800 p-6 shadow-sm space-y-4">
                    <div className="flex items-center justify-between">
                        <div>
                            <h3 className="font-bold text-sm text-gray-900 dark:text-white flex items-center gap-2">
                                <Share2 className="w-4 h-4 text-emerald-600" />
                                Meta Social Connection (Instagram + Facebook)
                            </h3>
                            <p className="text-xs text-gray-500">
                                Token status:{' '}
                                {config?.hasAccessToken ? (
                                    <span className="font-semibold text-emerald-600">Saved ({config.maskedAccessToken})</span>
                                ) : (
                                    <span className="font-semibold text-amber-600">Not configured yet</span>
                                )}
                            </p>
                        </div>
                        <button type="button" onClick={() => setShowSetup(false)} className="p-1 text-gray-400 hover:text-gray-700">
                            <X className="w-4 h-4" />
                        </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        <Input label="Facebook Page ID" value={fbPageId} onChange={(e) => setFbPageId(e.target.value)} className="h-9 text-xs" />
                        <Input label="Instagram Account ID" value={igUserId} onChange={(e) => setIgUserId(e.target.value)} className="h-9 text-xs" />
                        <Input label="Daily Post Time (IST)" type="time" value={postTimeIst} onChange={(e) => setPostTimeIst(e.target.value)} className="h-9 text-xs" />
                        <Input label="Public API URL" value={publicApiBaseUrl} onChange={(e) => setPublicApiBaseUrl(e.target.value)} className="h-9 text-xs" />
                    </div>

                    <Input
                        label="Meta Social Access Token (requires pages_manage_posts & instagram_content_publish)"
                        type="password"
                        value={accessTokenInput}
                        onChange={(e) => setAccessTokenInput(e.target.value)}
                        placeholder={config?.hasAccessToken ? 'Leave blank to keep saved token or paste new token' : 'Paste EAA... token'}
                        className="h-9 text-xs"
                    />

                    <div className="flex items-center gap-2">
                        <Button variant="outline" size="sm" onClick={handleTestConnection} disabled={testingConn} className="gap-1.5">
                            <RefreshCw className={`w-3.5 h-3.5 ${testingConn ? 'animate-spin' : ''}`} />
                            Test Connection
                        </Button>
                        <Button size="sm" onClick={handleSaveConfig} disabled={savingConfig} className="bg-emerald-600 hover:bg-emerald-700 text-white">
                            {savingConfig ? 'Saving...' : 'Save Setup'}
                        </Button>
                    </div>
                </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Composer */}
                <div className="lg:col-span-6 bg-white dark:bg-gray-900 rounded-3xl border border-gray-200 dark:border-gray-800 p-6 shadow-sm space-y-4">
                    <input ref={fileInputRef} type="file" accept="image/*" multiple onChange={handlePickPhotos} className="hidden" />
                    <div className="flex items-center justify-between">
                        <h3 className="font-bold text-sm text-gray-900 dark:text-white">Queue New Product Post</h3>
                        <span className="text-[11px] font-semibold text-emerald-600 flex items-center gap-1">
                            <Layers className="w-3.5 h-3.5" />
                            {photos.length > 1 ? `Carousel (${photos.length} slides)` : 'Single or Carousel'}
                        </span>
                    </div>

                    {photos.length === 0 ? (
                        <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            disabled={processingPhotos}
                            className="w-full py-8 px-4 rounded-2xl border-2 border-dashed border-emerald-300 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 flex flex-col items-center gap-2 hover:bg-emerald-50 transition"
                        >
                            <Camera className="w-7 h-7 text-emerald-600" />
                            <span className="text-xs font-bold text-gray-900 dark:text-white">
                                {processingPhotos ? 'Normalizing photos...' : 'Pick 1–10 Product Photos'}
                            </span>
                            <span className="text-[11px] text-gray-500">Multi-photo selections post cleanly as swipeable carousels</span>
                        </button>
                    ) : (
                        <div className="space-y-2">
                            <div className="flex gap-2 overflow-x-auto pb-1">
                                {photos.map((photo, idx) => (
                                    <div key={idx} className="relative w-24 shrink-0 rounded-xl overflow-hidden border border-gray-200 dark:border-gray-700 bg-gray-100">
                                        <img src={photo.dataUrl} alt={`Slide ${idx + 1}`} className="w-full aspect-[4/5] object-cover" />
                                        <button
                                            type="button"
                                            onClick={() => setPhotos((prev) => prev.filter((_, i) => i !== idx))}
                                            className="absolute top-1 right-1 bg-black/70 text-white rounded-full p-1"
                                        >
                                            <X className="w-3 h-3" />
                                        </button>
                                        {photos.length > 1 && (
                                            <div className="flex items-center justify-between bg-white dark:bg-gray-900 px-1 py-0.5 text-[10px] font-bold">
                                                <button type="button" disabled={idx === 0} onClick={() => movePhoto(idx, -1)} className="disabled:opacity-30">
                                                    <ChevronLeft className="w-3 h-3" />
                                                </button>
                                                <span>#{idx + 1}</span>
                                                <button type="button" disabled={idx === photos.length - 1} onClick={() => movePhoto(idx, 1)} className="disabled:opacity-30">
                                                    <ChevronRight className="w-3 h-3" />
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                            {photos.length < 10 && (
                                <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()} disabled={processingPhotos}>
                                    + Add More Color Photos
                                </Button>
                            )}
                        </div>
                    )}

                    <div>
                        <div className="text-xs font-bold text-gray-700 dark:text-gray-300 mb-1.5">Product Type</div>
                        <div className="flex flex-wrap gap-1.5">
                            {SOCIAL_CATEGORIES.map((cat) => (
                                <button
                                    key={cat}
                                    type="button"
                                    onClick={() => { setCategory(cat); setCustomCaption(null); }}
                                    className={`px-3 py-1 rounded-full text-xs font-semibold ${
                                        category === cat ? 'bg-gray-900 text-white dark:bg-white dark:text-gray-900' : 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300'
                                    }`}
                                >
                                    {cat}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div>
                        <div className="text-xs font-bold text-gray-700 dark:text-gray-300 mb-1.5">Fabric</div>
                        <div className="flex flex-wrap gap-1.5">
                            {SOCIAL_FABRICS.map((fab) => (
                                <button
                                    key={fab}
                                    type="button"
                                    onClick={() => { setFabric(fab); setCustomFabric(''); setCustomCaption(null); }}
                                    className={`px-3 py-1 rounded-full text-xs font-semibold ${
                                        !customFabric.trim() && fabric === fab ? 'bg-emerald-600 text-white' : 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300'
                                    }`}
                                >
                                    {fab}
                                </button>
                            ))}
                            <input
                                type="text"
                                value={customFabric}
                                onChange={(e) => { setCustomFabric(e.target.value); setCustomCaption(null); }}
                                placeholder="+ Other..."
                                className="h-7 w-28 px-2.5 text-xs rounded-full border border-gray-200 dark:border-gray-700 bg-transparent outline-none focus:border-emerald-500"
                            />
                        </div>
                    </div>

                    <div>
                        <div className="text-xs font-bold text-gray-700 dark:text-gray-300 mb-1.5">Available Sizes</div>
                        <div className="flex flex-wrap gap-1.5">
                            {SOCIAL_SIZE_PRESETS.map((sz) => (
                                <button
                                    key={sz}
                                    type="button"
                                    onClick={() => { toggleSize(sz); setCustomCaption(null); }}
                                    className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                                        selectedSizes.includes(sz)
                                            ? 'bg-emerald-600 text-white'
                                            : 'border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300'
                                    }`}
                                >
                                    {sz}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="p-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/40 space-y-2">
                        <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-gray-700 dark:text-gray-300">Auto-Caption</span>
                            <div className="flex items-center gap-3">
                                <button
                                    type="button"
                                    onClick={() => { setCustomCaption(null); setCaptionSeed((s) => s + 1); }}
                                    className="text-emerald-600 font-semibold flex items-center gap-1"
                                >
                                    <Shuffle className="w-3.5 h-3.5" /> Shuffle
                                </button>
                                <button type="button" onClick={() => setShowCaptionEditor((v) => !v)} className="text-gray-500 font-semibold">
                                    {showCaptionEditor ? 'Hide' : 'Edit'}
                                </button>
                            </div>
                        </div>
                        {showCaptionEditor ? (
                            <textarea
                                rows={5}
                                value={finalCaption}
                                onChange={(e) => setCustomCaption(e.target.value)}
                                className="w-full p-2 text-xs rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900"
                            />
                        ) : (
                            <p className="text-xs text-gray-600 dark:text-gray-400 whitespace-pre-line line-clamp-3">{finalCaption}</p>
                        )}
                    </div>

                    <div className="flex items-center gap-4 text-xs font-semibold">
                        <label className="flex items-center gap-2 cursor-pointer">
                            <input type="checkbox" checked={targetInstagram} onChange={(e) => setTargetInstagram(e.target.checked)} className="rounded text-emerald-600" />
                            <span>Instagram (@zaingentspalace)</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                            <input type="checkbox" checked={targetFacebook} onChange={(e) => setTargetFacebook(e.target.checked)} className="rounded text-emerald-600" />
                            <span>Facebook Page</span>
                        </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <Button
                            onClick={() => handleSubmitPost(false)}
                            disabled={submittingMode !== null || !photos.length}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
                        >
                            <CalendarClock className="w-4 h-4" />
                            {submittingMode === 'QUEUE' ? 'Scheduling...' : `Queue Next Day (${postTimeIst} IST)`}
                        </Button>
                        <Button variant="outline" onClick={() => handleSubmitPost(true)} disabled={submittingMode !== null || !photos.length} className="gap-1.5">
                            <Send className="w-4 h-4" />
                            {submittingMode === 'NOW' ? 'Posting...' : 'Post Now'}
                        </Button>
                    </div>
                </div>

                {/* Scheduled Queue */}
                <div className="lg:col-span-6 bg-white dark:bg-gray-900 rounded-3xl border border-gray-200 dark:border-gray-800 p-6 shadow-sm space-y-4">
                    <div className="flex items-center justify-between border-b border-gray-100 dark:border-gray-800 pb-3">
                        <div>
                            <h3 className="font-bold text-sm text-gray-900 dark:text-white">Scheduled Queue &amp; History</h3>
                            <p className="text-xs text-gray-500">Shared live with your mobile dashboard queue</p>
                        </div>
                        <Button variant="outline" size="sm" onClick={loadAll} className="gap-1.5">
                            <RefreshCw className={`w-3.5 h-3.5 ${loadingQueue ? 'animate-spin' : ''}`} /> Refresh
                        </Button>
                    </div>

                    {loadingQueue ? (
                        <div className="py-10 text-center text-xs text-gray-500">Loading queue...</div>
                    ) : queue.length === 0 ? (
                        <div className="py-10 text-center text-xs text-gray-500">No social posts queued yet.</div>
                    ) : (
                        <div className="space-y-3 max-h-[600px] overflow-y-auto pr-1">
                            {queue.map((item) => {
                                const thumbId = item.media?.[0]?.id;
                                const thumbUrl = thumbId ? `${apiBaseUrl.replace(/\/+$/, '')}/api/social/media/${thumbId}.jpg` : '';
                                return (
                                    <div key={item.id} className="p-3 rounded-2xl border border-gray-100 dark:border-gray-800 flex gap-3">
                                        {thumbUrl && (
                                            <div className="relative w-16 h-20 shrink-0 rounded-xl overflow-hidden bg-gray-100">
                                                <img src={thumbUrl} alt={item.category} className="w-full h-full object-cover" />
                                                {item.media.length > 1 && (
                                                    <span className="absolute bottom-1 right-1 bg-black/75 text-white text-[10px] font-bold px-1 rounded">
                                                        1/{item.media.length}
                                                    </span>
                                                )}
                                            </div>
                                        )}
                                        <div className="min-w-0 flex-1 space-y-1">
                                            <div className="flex items-center justify-between gap-2">
                                                <div className="font-bold text-xs text-gray-900 dark:text-white truncate">
                                                    {item.fabric} {item.category} {item.sizes ? `(${item.sizes})` : ''}
                                                </div>
                                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                                    item.status === 'PUBLISHED'
                                                        ? 'bg-emerald-100 text-emerald-700'
                                                        : item.status === 'FAILED' || item.status === 'PARTIAL'
                                                          ? 'bg-red-100 text-red-700'
                                                          : 'bg-amber-100 text-amber-800'
                                                }`}>
                                                    {item.status}
                                                </span>
                                            </div>
                                            <div className="text-[11px] text-gray-500">
                                                {item.status === 'PUBLISHED' && item.publishedAt
                                                    ? `Posted ${formatIstDateTime(item.publishedAt)}`
                                                    : `Scheduled ${formatIstDateTime(item.scheduledFor)}`}
                                                {item.targetInstagram && ' • IG'}
                                                {item.targetFacebook && ' • FB'}
                                            </div>
                                            {item.error && (
                                                <div className="text-[11px] text-red-600 flex items-start gap-1">
                                                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                                    <span>{item.error}</span>
                                                </div>
                                            )}
                                            {item.status === 'PUBLISHED' && (
                                                <div className="text-[11px] text-emerald-600 font-semibold flex items-center gap-1">
                                                    <CheckCircle2 className="w-3.5 h-3.5" /> Live on socials
                                                </div>
                                            )}
                                            <div className="flex items-center gap-2 pt-1">
                                                {(item.status === 'QUEUED' || item.status === 'FAILED' || item.status === 'PARTIAL') && (
                                                    <Button
                                                        variant="outline"
                                                        size="sm"
                                                        disabled={publishingId === item.id}
                                                        onClick={() => handlePublishExisting(item.id)}
                                                    >
                                                        {publishingId === item.id ? 'Posting...' : 'Post Now'}
                                                    </Button>
                                                )}
                                                <Button variant="ghost" size="sm" className="text-red-600" onClick={() => setDeleteTarget(item)}>
                                                    <Trash2 className="w-3.5 h-3.5 mr-1" /> Remove
                                                </Button>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>

            <ConfirmDialog
                isOpen={Boolean(deleteTarget)}
                onClose={() => setDeleteTarget(null)}
                onConfirm={handleConfirmDelete}
                title="Remove Scheduled Post?"
                message={`Remove ${deleteTarget?.fabric || ''} ${deleteTarget?.category || ''} from the Social Auto-Post queue?`}
                confirmText="Remove"
                variant="danger"
            />
        </div>
    );
};
