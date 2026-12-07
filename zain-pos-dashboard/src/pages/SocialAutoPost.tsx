import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import {
    AlertCircle,
    BarChart3,
    CalendarClock,
    CalendarDays,
    Camera,
    CheckCircle2,
    ChevronLeft,
    ChevronRight,
    Layers,
    Megaphone,
    MessageCircle,
    Pencil,
    RefreshCw,
    Send,
    Settings2,
    Shuffle,
    SlidersHorizontal,
    Trash2,
    TrendingUp,
    Video,
    Wand2,
    X,
} from 'lucide-react';
import api from '@/lib/api';
import { API_URL } from '@/lib/config';
import {
    SOCIAL_CATEGORIES,
    SOCIAL_FABRICS,
    SOCIAL_SIZE_PRESETS,
    buildBrowserReelMp4,
    computeClientUpcomingSlots,
    formatIstDateTime,
    generateSocialCaption,
    istDateAndTimeToIso,
    normalizeSocialImageForMeta,
    recalculateDailyDraftDates,
    toIstDateInputValue,
    toIstTimeInputValue,
    type DailyPostDraftItem,
    type NormalizedSocialImage,
    type SocialAnalyticsData,
    type SocialCommentMode,
    type SocialConfigData,
    type SocialPostFormat,
    type SocialQueueItemData,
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

export default function SocialAutoPost() {
    const fileInputRef = useRef<HTMLInputElement>(null);

    // Config state
    const [config, setConfig] = useState<SocialConfigData | null>(null);
    const [showSetup, setShowSetup] = useState(false);
    const [fbPageId, setFbPageId] = useState('1468991686301716');
    const [igUserId, setIgUserId] = useState('17841466690676911');
    const [publicApiBaseUrl, setPublicApiBaseUrl] = useState(API_URL || 'https://zain-pos-with-web-dashboard.onrender.com');
    const [postTimeIst, setPostTimeIst] = useState('18:30');
    const [accessTokenInput, setAccessTokenInput] = useState('');
    const [geminiKeyInput, setGeminiKeyInput] = useState('');
    const [editingToken, setEditingToken] = useState(false);
    const [editingGeminiKey, setEditingGeminiKey] = useState(false);
    const [aiAutoCaptions, setAiAutoCaptions] = useState(true);
    const [aiAutoOptimizeTime, setAiAutoOptimizeTime] = useState(true);
    const [aiCommentMode, setAiCommentMode] = useState<SocialCommentMode>('DRAFT');
    const [savingConfig, setSavingConfig] = useState(false);
    const [testingConn, setTestingConn] = useState(false);
    const [testResult, setTestResult] = useState<{
        facebook?: { connected: boolean; name?: string; error?: string };
        instagram?: { connected: boolean; username?: string; error?: string };
        gemini?: { connected: boolean; model?: string; error?: string };
    } | null>(null);

    // Composer state
    const [composeMode, setComposeMode] = useState<'SINGLE_POST' | 'DAILY_BATCH'>('SINGLE_POST');
    const [photos, setPhotos] = useState<NormalizedSocialImage[]>([]);
    const [dailyDrafts, setDailyDrafts] = useState<DailyPostDraftItem[]>([]);
    const [batchStartDateIst, setBatchStartDateIst] = useState('');
    const [batchAiRunning, setBatchAiRunning] = useState(false);
    const [singleCustomDateIst, setSingleCustomDateIst] = useState('');
    const [singleCustomTimeIst, setSingleCustomTimeIst] = useState('');
    const [processingPhotos, setProcessingPhotos] = useState(false);
    const [postFormat, setPostFormat] = useState<SocialPostFormat>('CAROUSEL');
    const [category, setCategory] = useState<string>('Shirt');
    const [fabric, setFabric] = useState<string>('Pure Cotton');
    const [customFabric, setCustomFabric] = useState('');
    const [selectedSizes, setSelectedSizes] = useState<string[]>(['M', 'L', 'XL']);
    const [captionSeed, setCaptionSeed] = useState<number>(0);
    const [customCaption, setCustomCaption] = useState<string | null>(null);
    const [aiHookStyle, setAiHookStyle] = useState<string | null>(null);
    const [aiVisualSummary, setAiVisualSummary] = useState<string | null>(null);
    const [aiGenerating, setAiGenerating] = useState(false);
    const [showCaptionEditor, setShowCaptionEditor] = useState(false);
    const [targetInstagram, setTargetInstagram] = useState(true);
    const [targetFacebook, setTargetFacebook] = useState(true);
    const [submittingMode, setSubmittingMode] = useState<'QUEUE' | 'NOW' | 'BATCH' | null>(null);

    // Queue & AI Manager Analytics state
    const [queue, setQueue] = useState<SocialQueueItemData[]>([]);
    const [analytics, setAnalytics] = useState<SocialAnalyticsData | null>(null);
    const [syncingInsights, setSyncingInsights] = useState(false);
    const [commentDraftEdits, setCommentDraftEdits] = useState<Record<string, string>>({});
    const [replyingCommentId, setReplyingCommentId] = useState<string | null>(null);
    const [loadingQueue, setLoadingQueue] = useState(true);
    const [publishingId, setPublishingId] = useState<string | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<SocialQueueItemData | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [editTarget, setEditTarget] = useState<SocialQueueItemData | null>(null);
    const [editCaption, setEditCaption] = useState('');
    const [editDateIst, setEditDateIst] = useState('');
    const [editTimeIst, setEditTimeIst] = useState('18:30');
    const [editTargetIg, setEditTargetIg] = useState(true);
    const [editTargetFb, setEditTargetFb] = useState(true);
    const [savingEdit, setSavingEdit] = useState(false);

    const activeFabric = customFabric.trim() || fabric;

    const occupiedScheduledIsos = useMemo(
        () =>
            queue
                .filter((i) => ['QUEUED', 'PUBLISHING', 'PUBLISHED', 'PARTIAL'].includes(i.status))
                .map((i) => i.scheduledFor),
        [queue]
    );

    const nextOpenSlotIso = useMemo(
        () =>
            computeClientUpcomingSlots(
                occupiedScheduledIsos,
                postTimeIst || '18:30',
                1,
                singleCustomDateIst || undefined
            )[0] || new Date().toISOString(),
        [occupiedScheduledIsos, postTimeIst, singleCustomDateIst]
    );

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
            const [cfgRes, qRes, anaRes] = await Promise.all([
                api.get('/social/config'),
                api.get('/social/queue?verify=1'),
                api.get('/social/analytics').catch(() => ({ data: null })),
            ]);
            if (cfgRes.data?.success && cfgRes.data.data) {
                const c: SocialConfigData = cfgRes.data.data;
                setConfig(c);
                setFbPageId(c.fbPageId);
                setIgUserId(c.igUserId);
                setPublicApiBaseUrl(c.publicApiBaseUrl);
                setPostTimeIst(c.postTimeIst || '18:30');
                setTargetFacebook(c.defaultTargetFacebook);
                setTargetInstagram(c.defaultTargetInstagram);
                setAiAutoCaptions(c.aiAutoCaptions !== false);
                setAiAutoOptimizeTime(c.aiAutoOptimizeTime !== false);
                setAiCommentMode(c.aiCommentMode || 'DRAFT');
                if (!c.hasAccessToken) {
                    setShowSetup(true);
                }
            }
            if (qRes.data?.success && Array.isArray(qRes.data.data)) {
                setQueue(qRes.data.data);
            }
            if (anaRes?.data?.success && anaRes.data.data) {
                setAnalytics(anaRes.data.data);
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

    const runAiVisionCaption = useCallback(
        async (photoList: NormalizedSocialImage[]) => {
            if (!photoList.length) return;
            setAiGenerating(true);
            try {
                const res = await api.post(
                    '/social/ai/generate-caption',
                    {
                        category,
                        fabric: activeFabric,
                        sizes: selectedSizes.join(', '),
                        photos: photoList.slice(0, 4).map((p) => ({
                            base64Data: p.base64Data,
                            mimeType: p.mimeType,
                        })),
                    },
                    { timeout: 90000 }
                );
                const result = res.data?.data;
                if (result?.caption) {
                    setCustomCaption(result.caption);
                    setAiHookStyle(result.hookStyle || null);
                    setAiVisualSummary(result.visualSummary || null);
                    if (result.suggestedFormat === 'REEL' || result.suggestedFormat === 'CAROUSEL') {
                        setPostFormat(result.suggestedFormat);
                    }
                    toast.success('AI analyzed your photos & wrote a fresh caption!');
                }
            } catch (err: any) {
                toast.error(err?.response?.data?.error || 'Could not generate AI caption.');
            } finally {
                setAiGenerating(false);
            }
        },
        [category, activeFabric, selectedSizes]
    );

    const createDailyDraftFromPhoto = useCallback(
        (photo: NormalizedSocialImage, idx: number, dateIso?: string): DailyPostDraftItem => ({
            id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
            photo,
            category,
            fabric: activeFabric,
            sizes: [...selectedSizes],
            caption: generateSocialCaption(
                { category, fabric: activeFabric, sizes: selectedSizes },
                captionSeed + idx
            ),
            dateIst: dateIso ? toIstDateInputValue(dateIso) : toIstDateInputValue(new Date()),
            timeIst: postTimeIst || '18:30',
            aiHookStyle: null,
            aiVisualSummary: null,
        }),
        [category, activeFabric, selectedSizes, captionSeed, postTimeIst]
    );

    const switchComposeMode = (nextMode: 'SINGLE_POST' | 'DAILY_BATCH') => {
        if (nextMode === composeMode) return;
        if (nextMode === 'DAILY_BATCH') {
            if (photos.length > 0 && dailyDrafts.length === 0) {
                const slots = computeClientUpcomingSlots(
                    occupiedScheduledIsos,
                    postTimeIst || '18:30',
                    photos.length,
                    batchStartDateIst || undefined
                );
                setDailyDrafts(photos.map((p, idx) => createDailyDraftFromPhoto(p, idx, slots[idx])));
            }
            setComposeMode('DAILY_BATCH');
        } else {
            if (dailyDrafts.length > 0 && photos.length === 0) {
                setPhotos(dailyDrafts.slice(0, 10).map((d) => d.photo));
                if (dailyDrafts.length > 10) {
                    toast.success('Carousel mode supports up to 10 slides (kept first 10).');
                }
            }
            setComposeMode('SINGLE_POST');
        }
    };

    const handlePickPhotos = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        if (!files.length) return;

        // Auto-switch to Daily Batch if > 10 photos picked at once
        const targetMode = files.length > 10 && composeMode === 'SINGLE_POST' ? 'DAILY_BATCH' : composeMode;
        if (targetMode !== composeMode) {
            setComposeMode('DAILY_BATCH');
            toast.success(`${files.length} photos picked — switched to Daily Series (1 post/day).`);
        }

        const maxAllowed = targetMode === 'DAILY_BATCH' ? 30 : 10;
        const currentCount = targetMode === 'DAILY_BATCH' ? dailyDrafts.length : photos.length;
        const remainingSlots = maxAllowed - currentCount;
        if (remainingSlots <= 0) {
            toast.error(
                targetMode === 'DAILY_BATCH'
                    ? 'Maximum 30 daily posts per batch.'
                    : 'Maximum 10 carousel photos per post.'
            );
            return;
        }

        setProcessingPhotos(true);
        try {
            const batch = files.slice(0, remainingSlots);
            const normalized: NormalizedSocialImage[] = [];
            for (const f of batch) {
                normalized.push(await normalizeSocialImageForMeta(f, '4:5'));
            }

            if (targetMode === 'DAILY_BATCH') {
                const combined = [
                    ...dailyDrafts,
                    ...normalized.map((photo, i) => createDailyDraftFromPhoto(photo, dailyDrafts.length + i)),
                ];
                const slotted = recalculateDailyDraftDates(
                    combined,
                    occupiedScheduledIsos,
                    postTimeIst || '18:30',
                    batchStartDateIst || undefined
                );
                setDailyDrafts(slotted);
                if (files.length > remainingSlots) {
                    toast.success(`Added ${batch.length} daily photos (30 max per batch).`);
                }
            } else {
                const nextPhotos = [...photos, ...normalized];
                setPhotos(nextPhotos);
                if (files.length > remainingSlots) {
                    toast.success(`Added ${batch.length} photos (10 max per carousel).`);
                }
                if (config?.hasGeminiKey && aiAutoCaptions && customCaption === null) {
                    void runAiVisionCaption(nextPhotos);
                }
            }
        } catch (err: any) {
            toast.error(err.message || 'Failed to prepare selected photos.');
        } finally {
            setProcessingPhotos(false);
        }
    };

    const handleBatchStartDateChange = (nextDate: string) => {
        setBatchStartDateIst(nextDate);
        if (dailyDrafts.length) {
            setDailyDrafts((prev) =>
                recalculateDailyDraftDates(prev, occupiedScheduledIsos, postTimeIst || '18:30', nextDate || undefined)
            );
        }
    };

    const applyTagsToAllDailyDrafts = () => {
        setDailyDrafts((prev) =>
            prev.map((d, idx) => ({
                ...d,
                category,
                fabric: activeFabric,
                sizes: [...selectedSizes],
                aiHookStyle: null,
                aiVisualSummary: null,
                caption: generateSocialCaption({ category, fabric: activeFabric, sizes: selectedSizes }, idx),
            }))
        );
        toast.success('Updated category, fabric, sizes & captions across all daily posts.');
    };

    const runAiForSingleDraft = async (draftId: string) => {
        const target = dailyDrafts.find((d) => d.id === draftId);
        if (!target) return;
        setDailyDrafts((prev) => prev.map((d) => (d.id === draftId ? { ...d, analyzingAi: true } : d)));
        try {
            const res = await api.post(
                '/social/ai/generate-caption',
                {
                    category: target.category,
                    fabric: target.fabric,
                    sizes: target.sizes.join(', '),
                    photos: [{ base64Data: target.photo.base64Data, mimeType: target.photo.mimeType }],
                },
                { timeout: 90000 }
            );
            const result = res.data?.data;
            if (result?.caption) {
                setDailyDrafts((prev) =>
                    prev.map((d) =>
                        d.id === draftId
                            ? {
                                  ...d,
                                  analyzingAi: false,
                                  caption: result.caption,
                                  aiHookStyle: result.hookStyle || null,
                                  aiVisualSummary: result.visualSummary || null,
                              }
                            : d
                    )
                );
                return;
            }
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'AI caption failed for this photo.');
        }
        setDailyDrafts((prev) => prev.map((d) => (d.id === draftId ? { ...d, analyzingAi: false } : d)));
    };

    const runAiForAllDailyDrafts = async () => {
        if (!dailyDrafts.length || batchAiRunning) return;
        setBatchAiRunning(true);
        try {
            for (const draft of dailyDrafts) {
                await runAiForSingleDraft(draft.id);
            }
            toast.success(`Finished writing AI captions for all ${dailyDrafts.length} days!`);
        } finally {
            setBatchAiRunning(false);
        }
    };

    const moveDailyDraft = (index: number, delta: -1 | 1) => {
        const nextIdx = index + delta;
        if (nextIdx < 0 || nextIdx >= dailyDrafts.length) return;
        setDailyDrafts((prev) => {
            const copy = [...prev];
            const [item] = copy.splice(index, 1);
            copy.splice(nextIdx, 0, item);
            return recalculateDailyDraftDates(
                copy,
                occupiedScheduledIsos,
                postTimeIst || '18:30',
                batchStartDateIst || undefined
            );
        });
    };

    const removeDailyDraft = (draftId: string) => {
        setDailyDrafts((prev) =>
            recalculateDailyDraftDates(
                prev.filter((d) => d.id !== draftId),
                occupiedScheduledIsos,
                postTimeIst || '18:30',
                batchStartDateIst || undefined
            )
        );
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

    const handleTestConnection = async (silentOnPartial?: boolean) => {
        setTestingConn(true);
        try {
            const res = await api.post(
                '/social/test-connection',
                {
                    fbPageId,
                    igUserId,
                    ...(accessTokenInput.trim() ? { accessToken: accessTokenInput.trim() } : {}),
                    ...(geminiKeyInput.trim() ? { geminiApiKey: geminiKeyInput.trim() } : {}),
                },
                { timeout: 90000 }
            );
            const data = res.data?.data;
            setTestResult(data || null);
            const parts: string[] = [];
            if (data?.facebook?.connected) parts.push(`FB "${data.facebook.name}"`);
            else if (data?.facebook?.error && data.facebook.error !== 'Not configured') parts.push(`FB Err: ${data.facebook.error}`);
            if (data?.instagram?.connected) parts.push(`IG @${data.instagram.username}`);
            else if (data?.instagram?.error && data.instagram.error !== 'Not configured') parts.push(`IG Err: ${data.instagram.error}`);
            if (data?.gemini?.connected) parts.push(`Gemini AI (${data.gemini.model || 'ok'})`);
            else if (data?.gemini?.error && data.gemini.error !== 'Not configured') parts.push(`Gemini Err: ${data.gemini.error}`);

            if (res.data?.success) {
                toast.success(`Verified: ${parts.join(' • ') || 'All connected'}`);
            } else if (!silentOnPartial) {
                toast.error(parts.join(' | ') || res.data?.error || 'No Meta Token or Gemini Key configured yet.');
            }
        } catch (err: any) {
            const msg = err?.response?.data?.error || err?.message || 'Connection test failed.';
            setTestResult({
                facebook: { connected: false, error: msg },
                instagram: { connected: false, error: msg },
                gemini: { connected: false, error: msg },
            });
            if (!silentOnPartial) toast.error(msg);
        } finally {
            setTestingConn(false);
        }
    };

    const handleSaveConfig = async () => {
        setSavingConfig(true);
        try {
            const res = await api.post(
                '/social/config',
                {
                    fbPageId,
                    igUserId,
                    publicApiBaseUrl,
                    postTimeIst,
                    defaultTargetFacebook: targetFacebook,
                    defaultTargetInstagram: targetInstagram,
                    aiAutoCaptions,
                    aiAutoOptimizeTime,
                    aiCommentMode,
                    ...(accessTokenInput.trim() ? { accessToken: accessTokenInput.trim() } : {}),
                    ...(geminiKeyInput.trim() ? { geminiApiKey: geminiKeyInput.trim() } : {}),
                },
                { timeout: 90000 }
            );
            if (res.data?.success) {
                setConfig(res.data.data);
                setAccessTokenInput('');
                setGeminiKeyInput('');
                setEditingToken(false);
                setEditingGeminiKey(false);
                toast.success('Settings saved! Verifying Meta & Gemini...');
                await handleTestConnection(true);
            }
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to save settings.');
        } finally {
            setSavingConfig(false);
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
            let reelVideoBase64: string | undefined;
            if (postFormat === 'REEL') {
                toast.loading('Creating 9:16 Auto-Reel video...', { id: 'reel-encode' });
                const encoded = await buildBrowserReelMp4(photos, `${activeFabric} ${category}`);
                toast.dismiss('reel-encode');
                if (encoded) reelVideoBase64 = encoded;
            }

            const effectiveFormat = postFormat === 'REEL' ? 'REEL' : photos.length > 1 ? 'CAROUSEL' : 'SINGLE';
            const explicitScheduleIso =
                !publishNow && (singleCustomDateIst || singleCustomTimeIst)
                    ? istDateAndTimeToIso(
                          singleCustomDateIst || toIstDateInputValue(nextOpenSlotIso),
                          singleCustomTimeIst || postTimeIst || '18:30'
                      )
                    : undefined;

            const res = await api.post('/social/queue', {
                category,
                fabric: activeFabric,
                sizes: selectedSizes.join(', '),
                caption: finalCaption,
                postFormat: effectiveFormat,
                aiHookStyle,
                aiVisualSummary,
                reelVideoBase64,
                targetFacebook,
                targetInstagram,
                publishNow,
                ...(explicitScheduleIso ? { scheduledFor: explicitScheduleIso } : {}),
                photos: photos.map((p) => ({ base64Data: p.base64Data, mimeType: p.mimeType })),
            }, { timeout: 120000 });

            if (res.data?.success && res.data.data) {
                const saved: SocialQueueItemData = res.data.data;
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
                setAiHookStyle(null);
                setAiVisualSummary(null);
                setSingleCustomDateIst('');
                setSingleCustomTimeIst('');
                setCaptionSeed((s) => s + 1);
                await loadAll();
            }
        } catch (err: any) {
            toast.dismiss('reel-encode');
            toast.error(err?.response?.data?.error || err?.message || 'Could not queue post.');
            await loadAll();
        } finally {
            setSubmittingMode(null);
        }
    };

    const handleQueueDailyBatch = async () => {
        if (!dailyDrafts.length) {
            toast.error('Pick photos first to create your daily schedule.');
            return;
        }
        if (!targetFacebook && !targetInstagram) {
            toast.error('Select at least Instagram or Facebook.');
            return;
        }

        setSubmittingMode('BATCH');
        try {
            const payloadItems = dailyDrafts.map((d) => ({
                category: d.category,
                fabric: d.fabric,
                sizes: d.sizes.join(', '),
                caption: d.caption,
                postFormat: 'SINGLE',
                aiHookStyle: d.aiHookStyle || null,
                aiVisualSummary: d.aiVisualSummary || null,
                targetFacebook,
                targetInstagram,
                scheduledFor: istDateAndTimeToIso(d.dateIst, d.timeIst || postTimeIst || '18:30'),
                photos: [{ base64Data: d.photo.base64Data, mimeType: d.photo.mimeType }],
            }));

            const res = await api.post('/social/queue-batch', { items: payloadItems }, { timeout: 180000 });
            if (res.data?.success) {
                toast.success(`Scheduled ${res.data.count || payloadItems.length} daily posts!`);
                setDailyDrafts([]);
                setPhotos([]);
                setBatchStartDateIst('');
                await loadAll();
            }
        } catch (err: any) {
            toast.error(err?.response?.data?.error || err?.message || 'Could not schedule daily batch.');
        } finally {
            setSubmittingMode(null);
        }
    };

    const openEditQueueItem = (item: SocialQueueItemData) => {
        setEditTarget(item);
        setEditCaption(item.caption || '');
        setEditDateIst(toIstDateInputValue(item.scheduledFor));
        setEditTimeIst(toIstTimeInputValue(item.scheduledFor) || postTimeIst || '18:30');
        setEditTargetIg(item.targetInstagram);
        setEditTargetFb(item.targetFacebook);
    };

    const handleSaveQueueEdit = async () => {
        if (!editTarget) return;
        setSavingEdit(true);
        try {
            const scheduledFor = istDateAndTimeToIso(editDateIst, editTimeIst);
            const res = await api.patch(`/social/queue/${editTarget.id}`, {
                caption: editCaption,
                scheduledFor,
                targetInstagram: editTargetIg,
                targetFacebook: editTargetFb,
            });
            if (res.data?.success) {
                toast.success('Updated scheduled post!');
                setEditTarget(null);
                await loadAll();
            }
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Could not update scheduled post.');
        } finally {
            setSavingEdit(false);
        }
    };

    const handleSyncInsights = async () => {
        setSyncingInsights(true);
        try {
            const res = await api.post('/social/ai/sync-insights', {}, { timeout: 60000 });
            const d = res.data?.data;
            toast.success(
                `Synced ${d?.syncedPosts ?? 0} posts • ${d?.newComments ?? 0} new comments${d?.actionNote ? ' (Strategy updated)' : ''}`
            );
            await loadAll();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to sync insights.');
        } finally {
            setSyncingInsights(false);
        }
    };

    const handleSendCommentReply = async (commentId: string, fallbackText: string) => {
        const text = (commentDraftEdits[commentId] ?? fallbackText).trim();
        if (!text) return;
        setReplyingCommentId(commentId);
        try {
            await api.post(`/social/ai/comments/${commentId}/send`, { replyText: text });
            toast.success('Reply posted to Instagram comment!');
            await loadAll();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Could not send comment reply.');
        } finally {
            setReplyingCommentId(null);
        }
    };

    const handleDismissComment = async (commentId: string) => {
        try {
            await api.delete(`/social/ai/comments/${commentId}`);
            await loadAll();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Could not dismiss comment.');
        }
    };

    const handlePublishNowExisting = async (id: string) => {
        setPublishingId(id);
        try {
            const res = await api.post(`/social/publish-now/${id}`, {}, { timeout: 120000 });
            const updated: SocialQueueItemData = res.data?.data;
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
                        <Megaphone className="h-5 w-5 text-emerald-600" />
                        AI Social Media Manager
                    </h1>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                        Instagram &amp; Facebook • Daily at {postTimeIst} IST • Reels &amp; Carousels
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
                            Meta Social Access Token (pages_manage_posts, instagram_content_publish, instagram_manage_insights, instagram_manage_comments)
                        </label>
                        {config?.hasAccessToken && !editingToken ? (
                            <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs dark:border-emerald-900 dark:bg-emerald-950/30">
                                <span className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
                                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                                    Saved: <code className="font-mono">{config.maskedAccessToken}</code>
                                </span>
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="h-7 px-2.5 text-[11px]"
                                    onClick={() => setEditingToken(true)}
                                >
                                    Replace Token
                                </Button>
                            </div>
                        ) : (
                            <div className="flex gap-2">
                                <Input
                                    type="password"
                                    value={accessTokenInput}
                                    onChange={(e) => setAccessTokenInput(e.target.value)}
                                    placeholder="Paste Meta EAA... token"
                                />
                                {config?.hasAccessToken && (
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => {
                                            setEditingToken(false);
                                            setAccessTokenInput('');
                                        }}
                                    >
                                        Cancel
                                    </Button>
                                )}
                            </div>
                        )}
                    </div>

                    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/40">
                        <div className="flex items-center justify-between">
                            <span className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                                <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-600" />
                                Gemini Vision &amp; Autonomous AI Controls
                            </span>
                            <span className={`text-[11px] font-semibold ${config?.hasGeminiKey ? 'text-emerald-600' : 'text-slate-500'}`}>
                                {config?.hasGeminiKey ? `Saved (${config.maskedGeminiKey})` : 'Not configured'}
                            </span>
                        </div>
                        {config?.hasGeminiKey && !editingGeminiKey ? (
                            <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs dark:border-emerald-900 dark:bg-emerald-950/30">
                                <span className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
                                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                                    Gemini Key Saved: <code className="font-mono">{config.maskedGeminiKey}</code>
                                </span>
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="h-7 px-2.5 text-[11px]"
                                    onClick={() => setEditingGeminiKey(true)}
                                >
                                    Replace Key
                                </Button>
                            </div>
                        ) : (
                            <div className="flex gap-2">
                                <Input
                                    type="password"
                                    value={geminiKeyInput}
                                    onChange={(e) => setGeminiKeyInput(e.target.value)}
                                    placeholder="Paste free Gemini API Key (aistudio.google.com)"
                                />
                                {config?.hasGeminiKey && (
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => {
                                            setEditingGeminiKey(false);
                                            setGeminiKeyInput('');
                                        }}
                                    >
                                        Cancel
                                    </Button>
                                )}
                            </div>
                        )}
                        <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                            <label className="flex cursor-pointer items-center gap-2 font-medium text-slate-700 dark:text-slate-300">
                                <input
                                    type="checkbox"
                                    checked={aiAutoCaptions}
                                    onChange={(e) => setAiAutoCaptions(e.target.checked)}
                                    className="h-4 w-4 rounded text-emerald-600"
                                />
                                <span>Auto-write captions from photos</span>
                            </label>
                            <label className="flex cursor-pointer items-center gap-2 font-medium text-slate-700 dark:text-slate-300">
                                <input
                                    type="checkbox"
                                    checked={aiAutoOptimizeTime}
                                    onChange={(e) => setAiAutoOptimizeTime(e.target.checked)}
                                    className="h-4 w-4 rounded text-emerald-600"
                                />
                                <span>Auto-shift daily IST time to peak hour</span>
                            </label>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                                IG Comment Mode:
                            </span>
                            {(['OFF', 'DRAFT', 'AUTO_REPLY'] as SocialCommentMode[]).map((mode) => (
                                <button
                                    key={mode}
                                    type="button"
                                    onClick={() => setAiCommentMode(mode)}
                                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                                        aiCommentMode === mode
                                            ? 'bg-emerald-600 text-white'
                                            : 'bg-white text-slate-600 border border-slate-200 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300'
                                    }`}
                                >
                                    {mode === 'OFF' ? 'Off' : mode === 'DRAFT' ? 'AI Draft Replies' : 'Auto-Reply Public'}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleTestConnection(false)}
                            disabled={testingConn}
                            className="gap-1.5"
                        >
                            <RefreshCw className={`h-3.5 w-3.5 ${testingConn ? 'animate-spin' : ''}`} />
                            <span>{testingConn ? 'Testing...' : 'Test Meta + Gemini'}</span>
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

                    {testResult && (
                        <div className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs dark:border-slate-800 dark:bg-slate-900/50 sm:grid-cols-3">
                            <div>
                                <div className="font-bold text-slate-700 dark:text-slate-300">Facebook Page</div>
                                <div className={testResult.facebook?.connected ? 'text-emerald-600 font-semibold' : 'text-red-600'}>
                                    {testResult.facebook?.connected ? `✓ ${testResult.facebook.name}` : `✗ ${testResult.facebook?.error || 'Failed'}`}
                                </div>
                            </div>
                            <div>
                                <div className="font-bold text-slate-700 dark:text-slate-300">Instagram</div>
                                <div className={testResult.instagram?.connected ? 'text-emerald-600 font-semibold' : 'text-red-600'}>
                                    {testResult.instagram?.connected ? `✓ @${testResult.instagram.username}` : `✗ ${testResult.instagram?.error || 'Failed'}`}
                                </div>
                            </div>
                            <div>
                                <div className="font-bold text-slate-700 dark:text-slate-300">Gemini Vision AI</div>
                                <div className={testResult.gemini?.connected ? 'text-emerald-600 font-semibold' : 'text-amber-600'}>
                                    {testResult.gemini?.connected
                                        ? `✓ Working (${testResult.gemini.model || 'gemini-3.8-flash'})`
                                        : `✗ ${testResult.gemini?.error || 'Not configured'}`}
                                </div>
                            </div>
                        </div>
                    )}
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

                {/* Mode Switcher: Single Carousel/Reel vs Everyday Bulk Queue */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/80 p-2 dark:border-slate-800 dark:bg-slate-900/60">
                    <div className="grid w-full grid-cols-2 gap-1.5 sm:w-auto">
                        <button
                            type="button"
                            onClick={() => switchComposeMode('SINGLE_POST')}
                            className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                                composeMode === 'SINGLE_POST'
                                    ? 'bg-slate-900 text-white shadow-sm dark:bg-white dark:text-slate-900'
                                    : 'text-slate-600 hover:bg-white dark:text-slate-300'
                            }`}
                        >
                            <Layers className="h-3.5 w-3.5" />
                            <span>1 Post (Carousel / Reel)</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => switchComposeMode('DAILY_BATCH')}
                            className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                                composeMode === 'DAILY_BATCH'
                                    ? 'bg-emerald-600 text-white shadow-sm'
                                    : 'text-slate-600 hover:bg-white dark:text-slate-300'
                            }`}
                        >
                            <CalendarDays className="h-3.5 w-3.5" />
                            <span>Everyday Queue (1 Photo/Day)</span>
                        </button>
                    </div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {composeMode === 'DAILY_BATCH'
                            ? 'Dump up to 30 photos — each schedules for its own day'
                            : `Next auto slot: ${formatIstDateTime(nextOpenSlotIso)} IST`}
                    </span>
                </div>

                {/* Photo Picker / Preview */}
                {(composeMode === 'DAILY_BATCH' ? dailyDrafts.length === 0 : photos.length === 0) ? (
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
                            {processingPhotos
                                ? 'Preparing photos...'
                                : composeMode === 'DAILY_BATCH'
                                  ? 'Tap to Dump Daily Product Photos (Up to 30)'
                                  : 'Tap to Pick Product Photos'}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                            {composeMode === 'DAILY_BATCH'
                                ? 'Pick multiple photos at once — Day 1, Day 2, Day 3... with custom captions for each day'
                                : 'Pick 1 photo or 2–10 color photos (automatically switches to Daily Series if you pick 11+)'}
                        </div>
                    </button>
                ) : composeMode === 'DAILY_BATCH' ? (
                    <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span className="font-bold text-slate-800 dark:text-slate-200">
                                    {dailyDrafts.length} Day{dailyDrafts.length === 1 ? '' : 's'} Ready
                                </span>
                                <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                                    <span>Start Day:</span>
                                    <Input
                                        type="date"
                                        value={batchStartDateIst}
                                        onChange={(e) => handleBatchStartDateChange(e.target.value)}
                                        className="h-7 w-36 px-2 text-xs"
                                    />
                                </label>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={applyTagsToAllDailyDrafts}
                                    className="h-7 px-2 text-[11px]"
                                >
                                    Apply Tags Below to All
                                </Button>
                                {config?.hasGeminiKey && (
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        disabled={batchAiRunning}
                                        onClick={runAiForAllDailyDrafts}
                                        className="h-7 px-2 text-[11px] border-emerald-300 text-emerald-700"
                                    >
                                        <Wand2 className={`mr-1 h-3 w-3 ${batchAiRunning ? 'animate-pulse' : ''}`} />
                                        {batchAiRunning ? 'Writing AI...' : 'AI Write All'}
                                    </Button>
                                )}
                                {dailyDrafts.length < 30 && (
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={() => fileInputRef.current?.click()}
                                        disabled={processingPhotos}
                                        className="h-7 px-2 text-[11px]"
                                    >
                                        + Add More
                                    </Button>
                                )}
                            </div>
                        </div>

                        <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
                            {dailyDrafts.map((draft, idx) => (
                                <div
                                    key={draft.id}
                                    className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2 dark:border-slate-800 dark:bg-slate-900/40"
                                >
                                    <div className="flex items-start gap-3">
                                        <div className="relative w-16 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                                            <img
                                                src={draft.photo.dataUrl}
                                                alt={`Day ${idx + 1}`}
                                                className="aspect-[4/5] w-full object-cover"
                                            />
                                            <span className="absolute left-1 top-1 rounded bg-slate-900/80 px-1 py-0.5 text-[10px] font-bold text-white">
                                                Day {idx + 1}
                                            </span>
                                        </div>

                                        <div className="min-w-0 flex-1 space-y-2">
                                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    <Input
                                                        type="date"
                                                        value={draft.dateIst}
                                                        onChange={(e) =>
                                                            setDailyDrafts((prev) =>
                                                                prev.map((d) =>
                                                                    d.id === draft.id ? { ...d, dateIst: e.target.value } : d
                                                                )
                                                            )
                                                        }
                                                        className="h-7 w-36 px-2 text-xs bg-white"
                                                    />
                                                    <Input
                                                        type="time"
                                                        value={draft.timeIst}
                                                        onChange={(e) =>
                                                            setDailyDrafts((prev) =>
                                                                prev.map((d) =>
                                                                    d.id === draft.id ? { ...d, timeIst: e.target.value } : d
                                                                )
                                                            )
                                                        }
                                                        className="h-7 w-24 px-2 text-xs bg-white"
                                                    />
                                                </div>
                                                <div className="flex items-center gap-1">
                                                    <button
                                                        type="button"
                                                        disabled={idx === 0}
                                                        onClick={() => moveDailyDraft(idx, -1)}
                                                        className="rounded border bg-white p-1 text-slate-600 disabled:opacity-30"
                                                        title="Move to earlier day"
                                                    >
                                                        <ChevronLeft className="h-3.5 w-3.5" />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        disabled={idx === dailyDrafts.length - 1}
                                                        onClick={() => moveDailyDraft(idx, 1)}
                                                        className="rounded border bg-white p-1 text-slate-600 disabled:opacity-30"
                                                        title="Move to later day"
                                                    >
                                                        <ChevronRight className="h-3.5 w-3.5" />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => removeDailyDraft(draft.id)}
                                                        className="rounded border bg-white p-1 text-red-600"
                                                        title="Remove day"
                                                    >
                                                        <Trash2 className="h-3.5 w-3.5" />
                                                    </button>
                                                </div>
                                            </div>

                                            <div className="grid grid-cols-2 gap-1.5">
                                                <select
                                                    value={draft.category}
                                                    onChange={(e) => {
                                                        const nextCat = e.target.value;
                                                        setDailyDrafts((prev) =>
                                                            prev.map((d) =>
                                                                d.id === draft.id
                                                                    ? {
                                                                          ...d,
                                                                          category: nextCat,
                                                                          caption: generateSocialCaption(
                                                                              { category: nextCat, fabric: d.fabric, sizes: d.sizes },
                                                                              idx
                                                                          ),
                                                                      }
                                                                    : d
                                                            )
                                                        );
                                                    }}
                                                    className="h-7 rounded-md border border-slate-200 bg-white px-2 text-xs"
                                                >
                                                    {SOCIAL_CATEGORIES.map((c) => (
                                                        <option key={c} value={c}>{c}</option>
                                                    ))}
                                                </select>
                                                <select
                                                    value={SOCIAL_FABRICS.includes(draft.fabric as any) ? draft.fabric : 'Pure Cotton'}
                                                    onChange={(e) => {
                                                        const nextFab = e.target.value;
                                                        setDailyDrafts((prev) =>
                                                            prev.map((d) =>
                                                                d.id === draft.id
                                                                    ? {
                                                                          ...d,
                                                                          fabric: nextFab,
                                                                          caption: generateSocialCaption(
                                                                              { category: d.category, fabric: nextFab, sizes: d.sizes },
                                                                              idx
                                                                          ),
                                                                      }
                                                                    : d
                                                            )
                                                        );
                                                    }}
                                                    className="h-7 rounded-md border border-slate-200 bg-white px-2 text-xs"
                                                >
                                                    {SOCIAL_FABRICS.map((f) => (
                                                        <option key={f} value={f}>{f}</option>
                                                    ))}
                                                </select>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="space-y-1">
                                        <div className="flex items-center justify-between text-[11px]">
                                            <span className="font-semibold text-slate-600 dark:text-slate-300">
                                                Day {idx + 1} Caption
                                            </span>
                                            <div className="flex items-center gap-2">
                                                {config?.hasGeminiKey && (
                                                    <button
                                                        type="button"
                                                        disabled={Boolean(draft.analyzingAi)}
                                                        onClick={() => void runAiForSingleDraft(draft.id)}
                                                        className="flex items-center gap-1 font-bold text-emerald-700 disabled:opacity-40"
                                                    >
                                                        <Wand2 className={`h-3 w-3 ${draft.analyzingAi ? 'animate-pulse' : ''}`} />
                                                        {draft.analyzingAi ? 'Writing...' : 'AI Write'}
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        setDailyDrafts((prev) =>
                                                            prev.map((d) =>
                                                                d.id === draft.id
                                                                    ? {
                                                                          ...d,
                                                                          caption: generateSocialCaption(
                                                                              { category: d.category, fabric: d.fabric, sizes: d.sizes },
                                                                              Math.floor(Math.random() * 8)
                                                                          ),
                                                                      }
                                                                    : d
                                                            )
                                                        )
                                                    }
                                                    className="flex items-center gap-1 font-semibold text-slate-600"
                                                >
                                                    <Shuffle className="h-3 w-3" /> Shuffle
                                                </button>
                                            </div>
                                        </div>
                                        <textarea
                                            rows={3}
                                            value={draft.caption}
                                            onChange={(e) =>
                                                setDailyDrafts((prev) =>
                                                    prev.map((d) =>
                                                        d.id === draft.id ? { ...d, caption: e.target.value } : d
                                                    )
                                                )
                                            }
                                            className="w-full rounded-lg border border-slate-200 bg-white p-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                                        />
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                ) : (
                    <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="inline-flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
                                <button
                                    type="button"
                                    onClick={() => setPostFormat('CAROUSEL')}
                                    className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                                        postFormat !== 'REEL'
                                            ? 'bg-white text-emerald-700 shadow-sm dark:bg-slate-900 dark:text-emerald-400'
                                            : 'text-slate-600 dark:text-slate-400'
                                    }`}
                                >
                                    <Layers className="h-3.5 w-3.5" />
                                    {photos.length > 1 ? `Carousel (${photos.length})` : 'Single Photo'}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setPostFormat('REEL')}
                                    className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                                        postFormat === 'REEL'
                                            ? 'bg-emerald-600 text-white shadow-sm'
                                            : 'text-slate-600 dark:text-slate-400'
                                    }`}
                                >
                                    <Video className="h-3.5 w-3.5" />
                                    Auto-Reel (9:16 Video)
                                </button>
                            </div>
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

                {/* AI + Template Caption Preview (for Single / Carousel Mode) */}
                {composeMode === 'SINGLE_POST' && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/60">
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                                <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                                    {aiHookStyle ? `AI Vision Caption (${aiHookStyle.replace('_', ' ')})` : 'Auto-Generated Caption'}
                                </span>
                            </div>
                            <div className="flex items-center gap-2.5">
                                <button
                                    type="button"
                                    disabled={!photos.length || aiGenerating}
                                    onClick={() => runAiVisionCaption(photos)}
                                    className="flex items-center gap-1 rounded-md bg-emerald-600/10 px-2 py-0.5 text-xs font-bold text-emerald-700 disabled:opacity-40 dark:text-emerald-400"
                                >
                                    <Wand2 className={`h-3.5 w-3.5 ${aiGenerating ? 'animate-pulse' : ''}`} />
                                    {aiGenerating ? 'Analyzing...' : 'AI Vision Write'}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setCustomCaption(null);
                                        setAiHookStyle(null);
                                        setAiVisualSummary(null);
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
                        {aiVisualSummary && (
                            <div className="mb-1.5 rounded-lg bg-white/80 px-2 py-1 text-[11px] text-slate-500 dark:bg-slate-950/60 dark:text-slate-400">
                                AI saw: {aiVisualSummary}
                            </div>
                        )}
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
                )}

                {/* Optional Custom Date/Time Picker for Single / Carousel */}
                {composeMode === 'SINGLE_POST' && (
                    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900/40">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">Schedule Day (IST):</span>
                        <Input
                            type="date"
                            value={singleCustomDateIst}
                            onChange={(e) => setSingleCustomDateIst(e.target.value)}
                            className="h-7 w-36 bg-white px-2 text-xs"
                        />
                        <Input
                            type="time"
                            value={singleCustomTimeIst || postTimeIst || '18:30'}
                            onChange={(e) => setSingleCustomTimeIst(e.target.value)}
                            className="h-7 w-24 bg-white px-2 text-xs"
                        />
                        {singleCustomDateIst && (
                            <button
                                type="button"
                                onClick={() => {
                                    setSingleCustomDateIst('');
                                    setSingleCustomTimeIst('');
                                }}
                                className="text-[11px] font-semibold text-emerald-700 hover:underline"
                            >
                                Reset to Auto Next Day
                            </button>
                        )}
                    </div>
                )}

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

                {composeMode === 'DAILY_BATCH' ? (
                    <Button
                        onClick={() => void handleQueueDailyBatch()}
                        disabled={submittingMode !== null || !dailyDrafts.length}
                        className="h-11 w-full gap-2 bg-emerald-600 text-sm font-bold text-white hover:bg-emerald-700"
                    >
                        <CalendarDays className="h-4 w-4" />
                        <span>
                            {submittingMode === 'BATCH'
                                ? `Scheduling ${dailyDrafts.length} Daily Posts...`
                                : `Queue All ${dailyDrafts.length} Daily Posts (1 Per Day)`}
                        </span>
                    </Button>
                ) : (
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
                                    : `Add to Queue (${formatIstDateTime(
                                          singleCustomDateIst
                                              ? istDateAndTimeToIso(singleCustomDateIst, singleCustomTimeIst || postTimeIst || '18:30')
                                              : nextOpenSlotIso
                                      )})`}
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
                )}
            </Card>

            {/* AI Growth Strategist, Insights & Comment Manager */}
            <Card className="space-y-4 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
                            <TrendingUp className="h-4 w-4 text-emerald-600" />
                            AI Social Manager &amp; Reach Analytics
                        </h2>
                        <p className="text-[11px] text-slate-500">
                            Learns your best fabric, hook style, and peak IST hour from real Instagram &amp; Facebook reach
                        </p>
                    </div>
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={handleSyncInsights}
                        disabled={syncingInsights}
                        className="gap-1.5 text-xs"
                    >
                        <RefreshCw className={`h-3.5 w-3.5 ${syncingInsights ? 'animate-spin' : ''}`} />
                        {syncingInsights ? 'Syncing...' : 'Sync Insights & Comments'}
                    </Button>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-900/50">
                        <div className="text-[10px] font-semibold uppercase text-slate-400">Total Reach</div>
                        <div className="mt-0.5 text-base font-bold text-slate-900 dark:text-white">
                            {(analytics?.kpis?.totalReach ?? 0).toLocaleString('en-IN')}
                        </div>
                    </div>
                    <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-900/50">
                        <div className="text-[10px] font-semibold uppercase text-slate-400">Saves + Shares</div>
                        <div className="mt-0.5 text-base font-bold text-emerald-600">
                            {((analytics?.kpis?.totalSaves ?? 0) + (analytics?.kpis?.totalShares ?? 0)).toLocaleString('en-IN')}
                        </div>
                    </div>
                    <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-900/50">
                        <div className="text-[10px] font-semibold uppercase text-slate-400">Best IST Time</div>
                        <div className="mt-0.5 text-base font-bold text-slate-900 dark:text-white">
                            {analytics?.kpis?.learnedBestHourIst || `${postTimeIst}`}
                        </div>
                    </div>
                    <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-900/50">
                        <div className="text-[10px] font-semibold uppercase text-slate-400">Top Fabric</div>
                        <div className="mt-0.5 truncate text-sm font-bold text-slate-900 dark:text-white">
                            {analytics?.kpis?.topFabric || 'Learning...'}
                        </div>
                    </div>
                </div>

                {analytics?.lastActionNote && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">
                        <strong>Auto-Action:</strong> {analytics.lastActionNote}
                    </div>
                )}

                {analytics?.strategy && (
                    <div className="space-y-1.5 rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800">
                        <div className="flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-200">
                            <BarChart3 className="h-3.5 w-3.5 text-emerald-600" />
                            Weekly AI Strategy
                        </div>
                        <p className="text-slate-600 dark:text-slate-400">{analytics.strategy.summaryText}</p>
                        {(analytics.strategy.recommendations?.length ?? 0) > 0 && (
                            <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-slate-600 dark:text-slate-400">
                                {analytics.strategy.recommendations?.map((rec, i) => (
                                    <li key={i}>{rec}</li>
                                ))}
                            </ul>
                        )}
                    </div>
                )}

                {(analytics?.pendingComments?.length ?? 0) > 0 && (
                    <div className="space-y-2">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                            <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />
                            Pending Instagram Comment Drafts ({analytics?.pendingComments?.length ?? 0})
                        </div>
                        {analytics?.pendingComments?.map((c) => (
                            <div
                                key={c.id}
                                className="space-y-2 rounded-xl border border-slate-200 bg-white p-2.5 text-xs dark:border-slate-800 dark:bg-slate-950"
                            >
                                <div className="flex items-center justify-between gap-2">
                                    <span className="font-bold text-slate-800 dark:text-slate-200">
                                        @{c.username || 'customer'}
                                    </span>
                                    <Badge variant="outline" className="text-[10px]">
                                        {c.category}
                                    </Badge>
                                </div>
                                <p className="text-slate-600 dark:text-slate-400">“{c.commentText}”</p>
                                <Input
                                    value={commentDraftEdits[c.id] ?? c.replyText ?? ''}
                                    onChange={(e) =>
                                        setCommentDraftEdits((prev) => ({ ...prev, [c.id]: e.target.value }))
                                    }
                                    className="h-8 text-xs"
                                />
                                <div className="flex items-center gap-2">
                                    <Button
                                        size="sm"
                                        className="h-7 bg-emerald-600 px-2.5 text-[11px] text-white"
                                        disabled={replyingCommentId === c.id}
                                        onClick={() => handleSendCommentReply(c.id, c.replyText || '')}
                                    >
                                        {replyingCommentId === c.id ? 'Sending...' : 'Send Reply'}
                                    </Button>
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className="h-7 px-2 text-[11px] text-slate-500"
                                        onClick={() => handleDismissComment(c.id)}
                                    >
                                        Dismiss
                                    </Button>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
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
                            const photoMedia = (item.media || []).filter((m) => m.mimeType !== 'video/mp4');
                            const thumbId = photoMedia[0]?.id;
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
                                            {photoMedia.length > 1 && (
                                                <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1 text-[10px] font-bold text-white">
                                                    1/{photoMedia.length}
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
                                            <div className="flex items-center gap-1">
                                                {item.postFormat === 'REEL' && (
                                                    <Badge variant="outline" className="text-[10px] border-emerald-500 text-emerald-600">
                                                        REEL
                                                    </Badge>
                                                )}
                                                <Badge
                                                    variant={
                                                        item.status === 'PUBLISHED'
                                                            ? 'default'
                                                            : item.status === 'FAILED' || item.status === 'PARTIAL'
                                                              ? 'destructive'
                                                              : item.status === 'DELETED'
                                                                ? 'outline'
                                                                : 'secondary'
                                                    }
                                                    className={`text-[10px] ${item.status === 'DELETED' ? 'text-slate-500 border-slate-300' : ''}`}
                                                >
                                                    {item.status === 'DELETED' ? 'DELETED ON SOCIALS' : item.status}
                                                </Badge>
                                            </div>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                                            <span>
                                                {item.status === 'PUBLISHED' && item.publishedAt
                                                    ? `Posted ${formatIstDateTime(item.publishedAt)}`
                                                    : item.status === 'DELETED' && item.publishedAt
                                                      ? `Originally posted ${formatIstDateTime(item.publishedAt)}`
                                                      : `Scheduled ${formatIstDateTime(item.scheduledFor)}`}
                                            </span>
                                            {item.targetInstagram && <span>• IG</span>}
                                            {item.targetFacebook && <span>• FB</span>}
                                            {item.aiHookStyle && <span>• {item.aiHookStyle.replace('_', ' ')}</span>}
                                        </div>
                                        {(item.status === 'PUBLISHED' || item.status === 'PARTIAL') && (
                                            <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                                                <span>Reach {item.reachCount ?? 0}</span>
                                                <span>• Likes {item.likesCount ?? 0}</span>
                                                <span>• Saves {item.savesCount ?? 0}</span>
                                                <span>• Shares {item.sharesCount ?? 0}</span>
                                            </div>
                                        )}
                                        {item.error && (
                                            <div className={`flex items-start gap-1 text-[11px] ${item.status === 'DELETED' ? 'text-slate-500' : 'text-red-600'}`}>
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
                                        {item.caption && (
                                            <p className="line-clamp-2 whitespace-pre-line text-[11px] text-slate-600 dark:text-slate-400">
                                                {item.caption}
                                            </p>
                                        )}
                                        <div className="flex flex-wrap gap-2 pt-1">
                                            {(item.status === 'QUEUED' || item.status === 'FAILED' || item.status === 'PARTIAL') && (
                                                <>
                                                    <Button
                                                        variant="outline"
                                                        size="sm"
                                                        className="h-7 px-2.5 text-[11px]"
                                                        onClick={() => openEditQueueItem(item)}
                                                    >
                                                        <Pencil className="mr-1 h-3 w-3" />
                                                        Edit Caption / Date
                                                    </Button>
                                                    <Button
                                                        variant="outline"
                                                        size="sm"
                                                        className="h-7 px-2.5 text-[11px]"
                                                        disabled={publishingId === item.id}
                                                        onClick={() => handlePublishNowExisting(item.id)}
                                                    >
                                                        {publishingId === item.id ? 'Posting...' : 'Post Now'}
                                                    </Button>
                                                </>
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

            {/* Edit Caption & Schedule Modal */}
            <Dialog open={Boolean(editTarget)} onOpenChange={(open) => !open && setEditTarget(null)}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Edit Scheduled Post</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-3 text-xs">
                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <label className="mb-1 block font-semibold text-slate-600">Date (IST)</label>
                                <Input
                                    type="date"
                                    value={editDateIst}
                                    onChange={(e) => setEditDateIst(e.target.value)}
                                />
                            </div>
                            <div>
                                <label className="mb-1 block font-semibold text-slate-600">Time (IST)</label>
                                <Input
                                    type="time"
                                    value={editTimeIst}
                                    onChange={(e) => setEditTimeIst(e.target.value)}
                                />
                            </div>
                        </div>
                        <div className="flex items-center gap-4 font-semibold">
                            <label className="flex items-center gap-1.5 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={editTargetIg}
                                    onChange={(e) => setEditTargetIg(e.target.checked)}
                                />
                                <span>Instagram</span>
                            </label>
                            <label className="flex items-center gap-1.5 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={editTargetFb}
                                    onChange={(e) => setEditTargetFb(e.target.checked)}
                                />
                                <span>Facebook</span>
                            </label>
                        </div>
                        <div>
                            <div className="mb-1 flex items-center justify-between">
                                <label className="font-semibold text-slate-600">Caption</label>
                                {editTarget && (
                                    <button
                                        type="button"
                                        onClick={() =>
                                            setEditCaption(
                                                generateSocialCaption(
                                                    {
                                                        category: editTarget.category,
                                                        fabric: editTarget.fabric,
                                                        sizes: editTarget.sizes
                                                            ? editTarget.sizes.split(',').map((s) => s.trim())
                                                            : [],
                                                    },
                                                    Math.floor(Math.random() * 8)
                                                )
                                            )
                                        }
                                        className="flex items-center gap-1 font-semibold text-emerald-700"
                                    >
                                        <Shuffle className="h-3 w-3" /> Shuffle Caption
                                    </button>
                                )}
                            </div>
                            <textarea
                                rows={7}
                                value={editCaption}
                                onChange={(e) => setEditCaption(e.target.value)}
                                className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                            />
                        </div>
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setEditTarget(null)}>
                            Cancel
                        </Button>
                        <Button
                            onClick={() => void handleSaveQueueEdit()}
                            disabled={savingEdit}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white"
                        >
                            {savingEdit ? 'Saving...' : 'Save Changes'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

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
