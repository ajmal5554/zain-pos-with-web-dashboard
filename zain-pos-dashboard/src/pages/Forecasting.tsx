import { useEffect, useMemo, useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ValueType } from 'recharts/types/component/DefaultTooltipContent';
import { AlertTriangle, TrendingUp, Calendar, Zap, Activity, PackageCheck } from 'lucide-react';
import { format, addMonths } from 'date-fns';
import { StatCard } from '@/components/shared/StatCard';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import api from '@/lib/api';
import { formatCurrency } from '@/lib/format';
import { cn } from '@/lib/utils';

interface DailyPoint {
    date: string;
    sales: number;
    orders: number;
}

function buildMonthlySeries(points: DailyPoint[]) {
    const monthly = new Map<string, number>();
    for (const point of points) {
        const key = point.date.slice(0, 7);
        monthly.set(key, (monthly.get(key) || 0) + Number(point.sales || 0));
    }
    return Array.from(monthly.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, revenue]) => ({ month, revenue }));
}

function forecastNextMonths(values: { month: string; revenue: number }[], count: number) {
    if (values.length === 0) return [];
    const recent = values.slice(-6);
    const weightSum = recent.reduce((sum, _, index) => sum + index + 1, 0);
    const weightedAverage = recent.reduce((sum, item, index) => sum + item.revenue * (index + 1), 0) / weightSum;
    const trend = recent.length > 1 ? (recent[recent.length - 1].revenue - recent[0].revenue) / (recent.length - 1) : 0;
    const lastMonth = new Date(`${values[values.length - 1].month}-01T00:00:00`);

    return Array.from({ length: count }, (_, index) => {
        const date = addMonths(lastMonth, index + 1);
        const predicted = Math.max(0, weightedAverage + trend * (index + 1));
        return {
            month: format(date, 'MMM yyyy'),
            revenue: null,
            predicted
        };
    });
}

export default function ForecastingPage() {
    const [history, setHistory] = useState<{ month: string; revenue: number }[]>([]);
    const [horizonMonths, setHorizonMonths] = useState<number>(4);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        void loadForecasting();
    }, []);

    async function loadForecasting() {
        try {
            setLoading(true);
            setError(null);

            const endDate = new Date();
            const startDate = new Date();
            startDate.setMonth(startDate.getMonth() - 18);
            const response = await api.get<DailyPoint[]>('/sales/daily', {
                params: {
                    startDate: startDate.toISOString(),
                    endDate: endDate.toISOString(),
                    timezoneOffset: new Date().getTimezoneOffset()
                }
            });
            setHistory(buildMonthlySeries(Array.isArray(response.data) ? response.data : []));
        } catch (err: any) {
            setError(err?.response?.data?.error || 'Failed to load forecasting data');
        } finally {
            setLoading(false);
        }
    }

    const forecast = useMemo(() => forecastNextMonths(history, horizonMonths), [history, horizonMonths]);
    const chartData = useMemo(() => [
        ...history.map((item) => ({ month: format(new Date(`${item.month}-01T00:00:00`), 'MMM yyyy'), revenue: item.revenue, predicted: null })),
        ...forecast
    ], [forecast, history]);

    const nextPrediction = forecast[0]?.predicted || 0;
    const totalProjectedHorizon = forecast.reduce((s, f) => s + Number(f.predicted || 0), 0);
    const averageMonthly = history.length ? history.reduce((sum, item) => sum + item.revenue, 0) / history.length : 0;
    const lastRevenue = history[history.length - 1]?.revenue || 0;
    const yearAgoRevenue = history.length >= 13 ? history[history.length - 13]?.revenue || 0 : null;
    const yoyChange = yearAgoRevenue && yearAgoRevenue > 0 ? ((lastRevenue - yearAgoRevenue) / yearAgoRevenue) * 100 : null;
    const growth = averageMonthly ? ((nextPrediction - averageMonthly) / averageMonthly) * 100 : 0;

    if (loading) {
        return (
            <div className="flex flex-col items-center justify-center p-12 sm:p-24 text-center">
                <div className="h-14 w-14 rounded-full bg-muted flex items-center justify-center mb-6">
                    <TrendingUp className="h-7 w-7 text-muted-foreground" />
                </div>
                <p className="text-sm text-muted-foreground">Loading sales forecast...</p>
            </div>
        );
    }

    return (
        <div className="flex-1 space-y-4 pb-6 min-w-0 w-full">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                    <h2 className="text-xl sm:text-2xl font-bold tracking-tight">Sales Forecasting</h2>
                    <p className="text-xs sm:text-sm text-muted-foreground">
                        1 to 6 month revenue outlook and restocking planning based on historical synced sales.
                    </p>
                </div>
                <div className="flex items-center gap-1 rounded-lg border bg-white p-1 shrink-0">
                    {[1, 2, 3, 4, 5, 6].map((m) => (
                        <Button
                            key={m}
                            variant={horizonMonths === m ? 'default' : 'ghost'}
                            size="sm"
                            className={cn('h-7 px-2.5 text-xs', horizonMonths === m && 'font-semibold')}
                            onClick={() => setHorizonMonths(m)}
                        >
                            {m}M
                        </Button>
                    ))}
                </div>
            </div>

            {error && (
                <div className="p-3 rounded-md bg-destructive/10 border border-destructive/20 text-destructive text-sm flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4 shrink-0" />
                        <span>{error}</span>
                    </div>
                    <button className="underline font-semibold text-xs" onClick={() => void loadForecasting()}>Retry</button>
                </div>
            )}

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard
                    title="Next Month Outlook"
                    value={formatCurrency(nextPrediction)}
                    subtitle={`Basis: weighted last ${Math.min(6, history.length || 1)} mo`}
                    icon={<TrendingUp className="h-4 w-4" />}
                    trend={Number(growth.toFixed(1))}
                    trendLabel="vs avg"
                />
                <StatCard
                    title={`${horizonMonths}-Month Projected`}
                    value={formatCurrency(totalProjectedHorizon)}
                    subtitle={`Across next ${horizonMonths} month(s)`}
                    icon={<Activity className="h-4 w-4" />}
                />
                <StatCard
                    title="Latest Month Sales"
                    value={formatCurrency(lastRevenue)}
                    subtitle={yoyChange !== null ? `${yoyChange >= 0 ? '+' : ''}${yoyChange.toFixed(1)}% YoY` : 'Annual YoY pending 13m data'}
                    icon={<Calendar className="h-4 w-4" />}
                />
                <StatCard
                    title="Restocking Guidance"
                    value={growth >= 10 ? 'Increase' : growth <= -10 ? 'Conservative' : 'Steady'}
                    subtitle={growth >= 10 ? 'Prepare higher seasonal buffer' : 'Match recent monthly velocity'}
                    icon={<PackageCheck className="h-4 w-4" />}
                    variant={growth >= 10 ? 'warning' : 'default'}
                />
            </div>

            <Card className="overflow-hidden min-w-0">
                <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4 space-y-0 pb-2">
                    <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                            <CardTitle className="text-base font-semibold">Revenue Forecast Model ({horizonMonths}-Month Horizon)</CardTitle>
                            <Badge variant="secondary" className="text-[11px] font-medium">
                                Basis: {history.length} months synced
                            </Badge>
                        </div>
                        <CardDescription className="text-xs">Actual monthly sales vs weighted trend projection.</CardDescription>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-xs shrink-0">
                        <div className="flex items-center gap-2">
                            <div className="h-2 w-2 rounded-full bg-slate-500" />
                            <span className="text-muted-foreground">Actual Revenue</span>
                        </div>
                        <div className="flex items-center gap-2">
                            <div className="h-2 w-2 rounded-full bg-blue-600" />
                            <span className="text-muted-foreground">Predicted Revenue</span>
                        </div>
                    </div>
                </CardHeader>
                <CardContent className="px-2 sm:px-6 pt-4">
                    {chartData.length === 0 ? (
                        <div className="flex h-[240px] items-center justify-center text-sm text-muted-foreground text-center px-4">
                            Not enough completed sales synced yet to build a forecast.
                        </div>
                    ) : (
                        <div className="h-[240px] sm:h-[320px] md:h-[350px] w-full">
                            <ResponsiveContainer width="100%" height="100%">
                                <AreaChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                                    <defs>
                                        <linearGradient id="colorRevenue" x1="0" y1="0" x2="0" y2="1">
                                            <stop offset="5%" stopColor="#64748b" stopOpacity={0.18} />
                                            <stop offset="95%" stopColor="#64748b" stopOpacity={0} />
                                        </linearGradient>
                                        <linearGradient id="colorPredicted" x1="0" y1="0" x2="0" y2="1">
                                            <stop offset="5%" stopColor="#2563eb" stopOpacity={0.22} />
                                            <stop offset="95%" stopColor="#2563eb" stopOpacity={0} />
                                        </linearGradient>
                                    </defs>
                                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                                    <XAxis
                                        dataKey="month"
                                        axisLine={false}
                                        tickLine={false}
                                        interval="preserveStartEnd"
                                        minTickGap={24}
                                        tick={{ fontSize: 11, fill: '#64748b' }}
                                        dy={10}
                                    />
                                    <YAxis
                                        axisLine={false}
                                        tickLine={false}
                                        width={44}
                                        tickFormatter={(value) => `₹${(value / 1000).toFixed(0)}k`}
                                        tick={{ fontSize: 11, fill: '#64748b' }}
                                    />
                                    <Tooltip
                                        contentStyle={{
                                            backgroundColor: '#ffffff',
                                            borderRadius: '8px',
                                            border: '1px solid #e2e8f0',
                                            boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
                                        }}
                                        itemStyle={{ fontSize: '13px', fontWeight: 600 }}
                                        labelStyle={{ color: '#64748b', fontSize: '12px', marginBottom: '6px' }}
                                        formatter={(value: ValueType) => [formatCurrency(Number(value)), 'Revenue']}
                                    />
                                    <Area
                                        type="monotone"
                                        dataKey="revenue"
                                        stroke="#64748b"
                                        strokeWidth={2}
                                        fillOpacity={1}
                                        fill="url(#colorRevenue)"
                                    />
                                    <Area
                                        type="monotone"
                                        dataKey="predicted"
                                        stroke="#2563eb"
                                        strokeWidth={2}
                                        strokeDasharray="5 5"
                                        fillOpacity={1}
                                        fill="url(#colorPredicted)"
                                    />
                                </AreaChart>
                            </ResponsiveContainer>
                        </div>
                    )}

                    <div className="mt-4 sm:mt-8 mx-2 sm:mx-0 p-3 sm:p-4 rounded-md bg-muted/50 border flex items-start gap-3 sm:gap-4">
                        <div className="mt-0.5 shrink-0">
                            <Zap className="h-5 w-5 text-blue-600" />
                        </div>
                        <div className="min-w-0">
                            <p className="text-sm font-semibold">Forecast Basis & Limitations</p>
                            <p className="text-xs sm:text-sm text-muted-foreground mt-1">
                                Projections weight your most recent 6 months more heavily and apply observed monthly trend.{' '}
                                {history.length < 3
                                    ? 'Note: Fewer than 3 months of sales history exist, so predictions have wider variance.'
                                    : 'Seasonal spikes (festivals, weddings) should be factored in alongside restocking decisions.'}
                            </p>
                        </div>
                    </div>
                </CardContent>
            </Card>
        </div>
    );
}
