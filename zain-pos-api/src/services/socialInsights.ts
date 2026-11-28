import { PrismaClient } from '@prisma/client';
import { draftOrClassifyComment, generateGrowthStrategyReport, type PostPerformanceSample } from './socialAiManager';
import { loadSocialConfig, parseIstTime, resolvePageAccessToken, SOCIAL_CONFIG_KEY } from './socialPublisher';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function isMetaObjectMissing(httpStatus: number, payload: any): boolean {
    if (httpStatus === 404) return true;
    const err = payload?.error;
    if (!err) return false;
    const code = Number(err.code);
    const subcode = Number(err.error_subcode);
    const msg = String(err.message || '').toLowerCase();
    if (code === 100 && (subcode === 33 || msg.includes('does not exist') || msg.includes('deleted'))) {
        return true;
    }
    return msg.includes('object with id') && msg.includes('does not exist');
}

export function computeEngagementScore(m: {
    reach: number;
    saves: number;
    shares: number;
    comments: number;
    likes: number;
}): number {
    return Number((m.reach + m.saves * 3 + m.shares * 3 + m.comments * 2 + m.likes).toFixed(1));
}

function formatHourIstFromDate(date: Date): string {
    const ist = new Date(date.getTime() + IST_OFFSET_MS);
    const hh = String(ist.getUTCHours()).padStart(2, '0');
    const mm = ist.getUTCMinutes() >= 30 ? '30' : '00';
    return `${hh}:${mm}`;
}

export async function fetchInstagramMediaMetrics(
    igMediaId: string,
    token: string,
    fetcher: typeof fetch = fetch
): Promise<{ reach: number; likes: number; comments: number; shares: number; saves: number; exists: boolean }> {
    let likes = 0;
    let comments = 0;
    let reach = 0;
    let saves = 0;
    let shares = 0;

    const baseRes = await fetcher(
        `https://graph.facebook.com/v22.0/${encodeURIComponent(igMediaId)}?fields=like_count,comments_count`,
        { headers: { Authorization: `Bearer ${token}` } }
    );
    const baseData: any = await baseRes.json().catch(() => ({}));
    if (!baseRes.ok && isMetaObjectMissing(baseRes.status, baseData)) {
        return { reach: 0, likes: 0, comments: 0, shares: 0, saves: 0, exists: false };
    }
    if (baseRes.ok) {
        likes = Number(baseData?.like_count || 0);
        comments = Number(baseData?.comments_count || 0);
    }

    const insRes = await fetcher(
        `https://graph.facebook.com/v22.0/${encodeURIComponent(igMediaId)}/insights?metric=reach,saved,shares`,
        { headers: { Authorization: `Bearer ${token}` } }
    );
    const insData: any = await insRes.json().catch(() => ({}));
    if (insRes.ok && Array.isArray(insData?.data)) {
        for (const metric of insData.data) {
            const val = Number(metric?.values?.[0]?.value || 0);
            if (metric.name === 'reach') reach = val;
            else if (metric.name === 'saved') saves = val;
            else if (metric.name === 'shares') shares = val;
        }
    }

    return { reach, likes, comments, shares, saves, exists: true };
}

export async function fetchFacebookPostMetrics(
    fbPostId: string,
    token: string,
    fetcher: typeof fetch = fetch,
    pageId?: string
): Promise<{ reach: number; likes: number; comments: number; shares: number; exists: boolean }> {
    let likes = 0;
    let comments = 0;
    let shares = 0;
    let reach = 0;

    const fbToken = pageId && fetcher === fetch ? await resolvePageAccessToken(pageId, token) : token;

    const res = await fetcher(
        `https://graph.facebook.com/v22.0/${encodeURIComponent(fbPostId)}?fields=likes.summary(true),comments.summary(true),shares`,
        { headers: { Authorization: `Bearer ${fbToken}` } }
    );
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok && isMetaObjectMissing(res.status, data)) {
        return { reach: 0, likes: 0, comments: 0, shares: 0, exists: false };
    }
    if (res.ok) {
        likes = Number(data?.likes?.summary?.total_count || 0);
        comments = Number(data?.comments?.summary?.total_count || 0);
        shares = Number(data?.shares?.count || 0);
    }

    try {
        const insRes = await fetcher(
            `https://graph.facebook.com/v22.0/${encodeURIComponent(fbPostId)}/insights?metric=post_impressions_unique`,
            { headers: { Authorization: `Bearer ${fbToken}` } }
        );
        const insData: any = await insRes.json().catch(() => ({}));
        if (insRes.ok && Array.isArray(insData?.data)) {
            reach = Number(insData.data?.[0]?.values?.[0]?.value || 0);
        }
    } catch {
        // Non-fatal: some Page tokens omit post_impressions_unique
    }

    return { reach, likes, comments, shares, exists: true };
}

/**
 * Checks recent published/partial queue items against Instagram & Facebook Graph APIs
 * so posts deleted directly in the Instagram/Facebook app no longer claim "Live on socials".
 */
export async function reconcileDeletedSocialPosts(
    prisma: PrismaClient,
    fetcher: typeof fetch = fetch
): Promise<{ checked: number; markedDeleted: number }> {
    const config = await loadSocialConfig(prisma);
    if (!config.accessToken) return { checked: 0, markedDeleted: 0 };

    const activePosts = await prisma.socialQueueItem.findMany({
        where: { status: { in: ['PUBLISHED', 'PARTIAL'] } },
        orderBy: { publishedAt: 'desc' },
        take: 15,
    });
    if (!activePosts.length) return { checked: 0, markedDeleted: 0 };

    const pageToken =
        fetcher === fetch ? await resolvePageAccessToken(config.fbPageId, config.accessToken) : config.accessToken;

    let markedDeleted = 0;

    await Promise.all(
        activePosts.map(async (post) => {
            let igMissing = false;
            let fbMissing = false;

            await Promise.all([
                post.igMediaId
                    ? fetcher(
                          `https://graph.facebook.com/v22.0/${encodeURIComponent(post.igMediaId)}?fields=id`,
                          { headers: { Authorization: `Bearer ${config.accessToken}` } }
                      )
                          .then(async (r) => {
                              if (!r.ok) {
                                  const d = await r.json().catch(() => ({}));
                                  if (isMetaObjectMissing(r.status, d)) igMissing = true;
                              }
                          })
                          .catch(() => {})
                    : Promise.resolve(),
                post.fbPostId
                    ? fetcher(
                          `https://graph.facebook.com/v22.0/${encodeURIComponent(post.fbPostId)}?fields=id`,
                          { headers: { Authorization: `Bearer ${pageToken}` } }
                      )
                          .then(async (r) => {
                              if (!r.ok) {
                                  const d = await r.json().catch(() => ({}));
                                  if (isMetaObjectMissing(r.status, d)) fbMissing = true;
                              }
                          })
                          .catch(() => {})
                    : Promise.resolve(),
            ]);

            if (!igMissing && !fbMissing) return;

            const remainingIg = post.igMediaId && !igMissing ? post.igMediaId : null;
            const remainingFb = post.fbPostId && !fbMissing ? post.fbPostId : null;

            if (!remainingIg && !remainingFb) {
                await prisma.socialQueueItem.update({
                    where: { id: post.id },
                    data: {
                        status: 'DELETED',
                        igMediaId: null,
                        fbPostId: null,
                        error: 'Deleted on Instagram / Facebook',
                    },
                });
                markedDeleted += 1;
            } else {
                const deletedFrom = [igMissing ? 'Instagram' : null, fbMissing ? 'Facebook' : null]
                    .filter(Boolean)
                    .join(' & ');
                await prisma.socialQueueItem.update({
                    where: { id: post.id },
                    data: {
                        status: 'PARTIAL',
                        igMediaId: remainingIg,
                        fbPostId: remainingFb,
                        error: `Deleted from ${deletedFrom}`,
                    },
                });
            }
        })
    );

    return { checked: activePosts.length, markedDeleted };
}

/**
 * Evaluates historical hourly engagement and automatically optimizes `postTimeIst`
 * when an hour outperforms the current schedule by >= 20% across >= 3 published posts.
 */
export function selectOptimalPostingHourIst(
    posts: Array<{ publishedAt: Date | null; engagementScore: number }>,
    currentPostTimeIst: string
): { bestHourIst: string | null; shouldSwitch: boolean; reason: string | null } {
    const valid = posts.filter((p) => p.publishedAt && p.engagementScore > 0);
    if (valid.length < 3) {
        return { bestHourIst: null, shouldSwitch: false, reason: null };
    }

    const buckets = new Map<string, { sum: number; count: number }>();
    for (const p of valid) {
        const key = formatHourIstFromDate(p.publishedAt!);
        const cur = buckets.get(key) || { sum: 0, count: 0 };
        cur.sum += p.engagementScore;
        cur.count += 1;
        buckets.set(key, cur);
    }

    let bestHour = '';
    let bestAvg = -1;
    for (const [hour, stats] of buckets.entries()) {
        const avg = stats.sum / stats.count;
        if (avg > bestAvg) {
            bestAvg = avg;
            bestHour = hour;
        }
    }

    if (!bestHour) return { bestHourIst: null, shouldSwitch: false, reason: null };

    const { hour, minute } = parseIstTime(currentPostTimeIst);
    const currentKey = `${String(hour).padStart(2, '0')}:${minute >= 30 ? '30' : '00'}`;
    const currentStats = buckets.get(currentKey);
    const currentAvg = currentStats ? currentStats.sum / currentStats.count : 0;

    if (bestHour !== currentKey && buckets.size > 1 && (currentAvg === 0 || bestAvg >= currentAvg * 1.2)) {
        const liftPct = currentAvg > 0 ? Math.round(((bestAvg - currentAvg) / currentAvg) * 100) : 100;
        return {
            bestHourIst: bestHour,
            shouldSwitch: true,
            reason: `Auto-shifted daily post time from ${currentPostTimeIst} to ${bestHour} IST (+${liftPct}% higher engagement).`,
        };
    }

    return { bestHourIst: bestHour, shouldSwitch: false, reason: null };
}

export async function syncAllPostInsights(
    prisma: PrismaClient,
    fetcher: typeof fetch = fetch
): Promise<{ syncedPosts: number; newComments: number; autoReplied: number; actionNote: string | null }> {
    const config = await loadSocialConfig(prisma);
    if (!config.accessToken) {
        return { syncedPosts: 0, newComments: 0, autoReplied: 0, actionNote: null };
    }

    const publishedPosts = await prisma.socialQueueItem.findMany({
        where: { status: { in: ['PUBLISHED', 'PARTIAL'] } },
        orderBy: { publishedAt: 'desc' },
        take: 20,
    });

    let syncedPosts = 0;
    let newComments = 0;
    let autoReplied = 0;

    for (const post of publishedPosts) {
        let reach = 0;
        let likes = 0;
        let comments = 0;
        let shares = 0;
        let saves = 0;
        let igMissing = false;
        let fbMissing = false;

        if (post.igMediaId) {
            const igM = await fetchInstagramMediaMetrics(post.igMediaId, config.accessToken, fetcher);
            if (!igM.exists) {
                igMissing = true;
            } else {
                reach += igM.reach;
                likes += igM.likes;
                comments += igM.comments;
                shares += igM.shares;
                saves += igM.saves;
            }

            // Sync comments on Instagram post
            if (config.aiCommentMode !== 'OFF') {
                const cRes = await fetcher(
                    `https://graph.facebook.com/v22.0/${encodeURIComponent(post.igMediaId)}/comments?fields=id,text,username,timestamp&limit=15`,
                    { headers: { Authorization: `Bearer ${config.accessToken}` } }
                );
                const cData: any = await cRes.json().catch(() => ({}));
                if (cRes.ok && Array.isArray(cData?.data)) {
                    for (const comment of cData.data) {
                        const igCommentId = String(comment?.id || '').trim();
                        const commentText = String(comment?.text || '').trim();
                        const username = String(comment?.username || '').trim();
                        if (!igCommentId || !commentText || username.toLowerCase() === 'zaingentspalace') continue;

                        const existing = await prisma.socialCommentReply.findUnique({ where: { igCommentId } });
                        if (existing) continue;

                        const classified = await draftOrClassifyComment(
                            {
                                apiKey: config.geminiApiKey,
                                commentText,
                                username,
                                category: post.category,
                                fabric: post.fabric,
                                sizes: post.sizes,
                            },
                            fetcher
                        );

                        let status: 'DRAFT' | 'SENT' | 'SKIPPED' =
                            classified.category === 'SPAM_OR_NEGATIVE' || !classified.replyText
                                ? 'SKIPPED'
                                : 'DRAFT';

                        if (
                            status === 'DRAFT' &&
                            config.aiCommentMode === 'AUTO_REPLY' &&
                            classified.replyText
                        ) {
                            const repRes = await fetcher(
                                `https://graph.facebook.com/v22.0/${encodeURIComponent(igCommentId)}/replies`,
                                {
                                    method: 'POST',
                                    headers: {
                                        Authorization: `Bearer ${config.accessToken}`,
                                        'Content-Type': 'application/json',
                                    },
                                    body: JSON.stringify({ message: classified.replyText }),
                                }
                            );
                            if (repRes.ok) {
                                status = 'SENT';
                                autoReplied++;
                            }
                        }

                        await prisma.socialCommentReply.create({
                            data: {
                                postId: post.id,
                                igCommentId,
                                username: username || null,
                                commentText,
                                replyText: classified.replyText || null,
                                category: classified.category,
                                status,
                            },
                        });
                        newComments++;
                    }
                }
            }
        }

        if (post.fbPostId) {
            const fbM = await fetchFacebookPostMetrics(post.fbPostId, config.accessToken, fetcher, config.fbPageId);
            if (!fbM.exists) {
                fbMissing = true;
            } else {
                reach += fbM.reach;
                likes += fbM.likes;
                comments += fbM.comments;
                shares += fbM.shares;
            }
        }

        const remainingIg = post.igMediaId && !igMissing ? post.igMediaId : null;
        const remainingFb = post.fbPostId && !fbMissing ? post.fbPostId : null;

        if ((igMissing || fbMissing) && !remainingIg && !remainingFb) {
            await prisma.socialQueueItem.update({
                where: { id: post.id },
                data: {
                    status: 'DELETED',
                    igMediaId: null,
                    fbPostId: null,
                    error: 'Deleted on Instagram / Facebook',
                    lastInsightsAt: new Date(),
                },
            });
            continue;
        }

        const engagementScore = computeEngagementScore({ reach, saves, shares, comments, likes });
        await prisma.socialQueueItem.update({
            where: { id: post.id },
            data: {
                ...(igMissing || fbMissing
                    ? {
                          status: 'PARTIAL',
                          igMediaId: remainingIg,
                          fbPostId: remainingFb,
                          error: `Deleted from ${[igMissing ? 'Instagram' : null, fbMissing ? 'Facebook' : null].filter(Boolean).join(' & ')}`,
                      }
                    : {}),
                reachCount: reach,
                likesCount: likes,
                commentsCount: comments,
                sharesCount: shares,
                savesCount: saves,
                engagementScore,
                lastInsightsAt: new Date(),
            },
        });
        syncedPosts++;
    }

    const updatedPosts = await prisma.socialQueueItem.findMany({
        where: { status: { in: ['PUBLISHED', 'PARTIAL'] } },
        orderBy: { publishedAt: 'desc' },
        take: 25,
    });

    const opt = selectOptimalPostingHourIst(updatedPosts, config.postTimeIst);
    let actionNote: string | null = null;
    if (config.aiAutoOptimizeTime && opt.shouldSwitch && opt.bestHourIst && opt.reason) {
        actionNote = opt.reason;
        const nextConfig = {
            ...config,
            postTimeIst: opt.bestHourIst,
            aiLastActionNote: opt.reason,
        };
        await prisma.setting.upsert({
            where: { key: SOCIAL_CONFIG_KEY },
            create: { key: SOCIAL_CONFIG_KEY, value: JSON.stringify(nextConfig) },
            update: { value: JSON.stringify(nextConfig) },
        });
    }

    const samples: PostPerformanceSample[] = updatedPosts.map((p) => ({
        category: p.category,
        fabric: p.fabric,
        sizes: p.sizes,
        postFormat: p.postFormat,
        aiHookStyle: p.aiHookStyle,
        reachCount: p.reachCount,
        likesCount: p.likesCount,
        commentsCount: p.commentsCount,
        sharesCount: p.sharesCount,
        savesCount: p.savesCount,
        engagementScore: p.engagementScore,
        postedHourIst: p.publishedAt ? formatHourIstFromDate(p.publishedAt) : config.postTimeIst,
        caption: p.caption,
    }));

    const strategy = await generateGrowthStrategyReport(
        {
            apiKey: config.geminiApiKey,
            posts: samples,
            currentPostTimeIst: config.postTimeIst,
            learnedBestHourIst: opt.bestHourIst,
        },
        fetcher
    );

    const topPost = [...updatedPosts].sort((a, b) => b.engagementScore - a.engagementScore)[0];
    await prisma.socialStrategySnapshot.create({
        data: {
            summaryText: strategy.summaryText,
            recommendationsJson: JSON.stringify(strategy.recommendations),
            bestHourIst: opt.bestHourIst,
            topCategory: topPost?.category || null,
            topFabric: topPost?.fabric || null,
        },
    });

    return { syncedPosts, newComments, autoReplied, actionNote };
}

export async function sendCommentReply(
    prisma: PrismaClient,
    replyRecordId: string,
    overrideReplyText?: string,
    fetcher: typeof fetch = fetch
) {
    const record = await prisma.socialCommentReply.findUnique({ where: { id: replyRecordId } });
    if (!record) throw new Error('Comment reply record not found.');

    const config = await loadSocialConfig(prisma);
    if (!config.accessToken) throw new Error('Meta Access Token is not configured.');

    const message = String(overrideReplyText ?? record.replyText ?? '').trim();
    if (!message) throw new Error('Reply text cannot be empty.');

    const res = await fetcher(
        `https://graph.facebook.com/v22.0/${encodeURIComponent(record.igCommentId)}/replies`,
        {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${config.accessToken}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ message }),
        }
    );
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(data?.error?.message || `Instagram comment reply failed (HTTP ${res.status})`);
    }

    return prisma.socialCommentReply.update({
        where: { id: record.id },
        data: { replyText: message, status: 'SENT' },
    });
}
