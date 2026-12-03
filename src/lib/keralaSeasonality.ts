import type { SeasonalSuitabilityHint } from './retailIntelligence';

export const NILESHWAR_LOCATION = {
    name: 'Nileshwar, Kasaragod, Kerala',
    latitude: 12.2602,
    longitude: 75.1336,
    timezone: 'Asia/Kolkata',
} as const;

export type ClimateRegime =
    | 'HEAVY_MONSOON'
    | 'WET_HUMID'
    | 'HOT_DRY_SUMMER'
    | 'WARM_HUMID'
    | 'COOL_EVENING_SEASON';

export interface WeatherTelemetrySummary {
    locationName: string;
    fetchedAtIso: string;
    source: 'OPEN_METEO_LIVE' | 'HISTORICAL_CLIMATE_PRIOR';
    currentTempC: number;
    currentHumidityPercent: number;
    currentRainMm: number;
    forecastDaysCount: number;
    avgDailyMaxC: number;
    avgDailyMinC: number;
    rainyDaysNext14: number;
    totalForecastRainMm: number;
    regime: ClimateRegime;
    summary: string;
}

export interface KeralaFestivalWindow {
    id: string;
    name: string;
    isApproximate: boolean;
    sourceNote: string;
    categoriesFavored: string[];
    detail: string;
}

export interface KeralaSeasonalContext {
    todayIsoDate: string;
    month: number;
    weather: WeatherTelemetrySummary;
    activeWindows: KeralaFestivalWindow[];
    upcomingWindows: KeralaFestivalWindow[];
}

export interface SeasonReminderInput {
    id: string;
    name: string;
    date: string;
}

const CLIMATE_PRIORS_BY_MONTH: Record<
    number,
    { maxC: number; minC: number; rh: number; rainyDays14: number; rainMm14: number; regime: ClimateRegime; note: string }
> = {
    1: { maxC: 32, minC: 21, rh: 68, rainyDays14: 0, rainMm14: 2, regime: 'COOL_EVENING_SEASON', note: 'Clear Kasaragod coastal days with milder early-morning and rider evenings (~21°C).' },
    2: { maxC: 33, minC: 22, rh: 70, rainyDays14: 0, rainMm14: 2, regime: 'WARM_HUMID', note: 'Warming late-winter coastal weather in Nileshwar; humid afternoons.' },
    3: { maxC: 34, minC: 24, rh: 74, rainyDays14: 1, rainMm14: 10, regime: 'HOT_DRY_SUMMER', note: 'Hot humid summer in North Malabar (~34°C); lightweight cotton/linen strongly preferred.' },
    4: { maxC: 35, minC: 25, rh: 77, rainyDays14: 2, rainMm14: 30, regime: 'HOT_DRY_SUMMER', note: 'Peak pre-monsoon heat and humidity in Kasaragod + Vishu ethnic/casual shopping.' },
    5: { maxC: 33, minC: 25, rh: 82, rainyDays14: 6, rainMm14: 110, regime: 'WET_HUMID', note: 'Pre-monsoon showers + late-May monsoon transition and school reopening preparation.' },
    6: { maxC: 29, minC: 23, rh: 90, rainyDays14: 12, rainMm14: 380, regime: 'HEAVY_MONSOON', note: 'Heavy Southwest Monsoon in Nileshwar/Kasaragod; rainwear, dark quick-dry fabrics, and footwear care lead.' },
    7: { maxC: 28, minC: 23, rh: 92, rainyDays14: 13, rainMm14: 420, regime: 'HEAVY_MONSOON', note: 'Peak Southwest Monsoon rainfall and ~92% humidity; avoid moisture-retaining wool/heavy fleece.' },
    8: { maxC: 29, minC: 23, rh: 89, rainyDays14: 10, rainMm14: 240, regime: 'WET_HUMID', note: 'Monsoon easing into Onam preparation window in Kerala; mundus, ethnic sets, and festive shirts surge.' },
    9: { maxC: 30, minC: 23, rh: 85, rainyDays14: 7, rainMm14: 130, regime: 'WET_HUMID', note: 'Late monsoon showers tapering off with Onam/post-Onam wedding and college shopping.' },
    10: { maxC: 31, minC: 23, rh: 82, rainyDays14: 6, rainMm14: 95, regime: 'WET_HUMID', note: 'Northeast monsoon evening thundershowers with wedding/festive casual demand.' },
    11: { maxC: 32, minC: 22, rh: 76, rainyDays14: 2, rainMm14: 35, regime: 'COOL_EVENING_SEASON', note: 'Transitional post-rain evenings; Sabarimala pilgrimage & winter/rider evening layer interest starts rising.' },
    12: { maxC: 32, minC: 21, rh: 70, rainyDays14: 1, rainMm14: 8, regime: 'COOL_EVENING_SEASON', note: 'Coolest coastal evenings (~20–22°C), bike-rider mornings, Christmas/New Year gifting & Sabarimala traffic.' },
};

function classifyRegime(month: number, avgMaxC: number, avgMinC: number, rainyDays14: number, totalRainMm: number): ClimateRegime {
    if (totalRainMm >= 160 || rainyDays14 >= 8) return 'HEAVY_MONSOON';
    if (totalRainMm >= 45 || rainyDays14 >= 4) return 'WET_HUMID';
    if (avgMaxC >= 33.5 && rainyDays14 <= 2) return 'HOT_DRY_SUMMER';
    if (avgMinC <= 22.5 || month === 11 || month === 12 || month === 1) return 'COOL_EVENING_SEASON';
    return 'WARM_HUMID';
}

export function buildClimatePriorFallback(todayIsoDate: string): WeatherTelemetrySummary {
    const month = Math.max(1, Math.min(12, Number(todayIsoDate.slice(5, 7)) || 1));
    const p = CLIMATE_PRIORS_BY_MONTH[month] || CLIMATE_PRIORS_BY_MONTH[1];
    return {
        locationName: NILESHWAR_LOCATION.name,
        fetchedAtIso: `${todayIsoDate.slice(0, 10)}T00:00:00Z`,
        source: 'HISTORICAL_CLIMATE_PRIOR',
        currentTempC: Math.round((p.maxC + p.minC) / 2),
        currentHumidityPercent: p.rh,
        currentRainMm: p.regime === 'HEAVY_MONSOON' ? 12 : 0,
        forecastDaysCount: 14,
        avgDailyMaxC: p.maxC,
        avgDailyMinC: p.minC,
        rainyDaysNext14: p.rainyDays14,
        totalForecastRainMm: p.rainMm14,
        regime: p.regime,
        summary: `Nileshwar ${todayIsoDate.slice(0, 7)} climate prior (live API unavailable): avg ${p.minC}–${p.maxC}°C, ~${p.rh}% humidity. ${p.note}`,
    };
}

export function parseOpenMeteoForecast(raw: any, todayIsoDate: string): WeatherTelemetrySummary | null {
    if (!raw || typeof raw !== 'object' || !raw.daily || !Array.isArray(raw.daily.temperature_2m_max)) {
        return null;
    }
    const maxArr: number[] = (raw.daily.temperature_2m_max || []).map(Number).filter(Number.isFinite);
    const minArr: number[] = (raw.daily.temperature_2m_min || []).map(Number).filter(Number.isFinite);
    const precipArr: number[] = (raw.daily.precipitation_sum || []).map(Number).filter(Number.isFinite);
    const probArr: number[] = (raw.daily.precipitation_probability_max || []).map(Number).filter(Number.isFinite);

    if (maxArr.length === 0 || minArr.length === 0) return null;

    const sliceCount = Math.min(14, maxArr.length, minArr.length);
    const avg = (xs: number[]) => xs.slice(0, sliceCount).reduce((s, n) => s + n, 0) / Math.max(1, Math.min(xs.length, sliceCount));
    const avgDailyMaxC = Math.round(avg(maxArr) * 10) / 10;
    const avgDailyMinC = Math.round(avg(minArr) * 10) / 10;
    const totalForecastRainMm = Math.round(precipArr.slice(0, sliceCount).reduce((s, n) => s + Math.max(0, n), 0) * 10) / 10;
    let rainyDaysNext14 = 0;
    for (let i = 0; i < sliceCount; i++) {
        if ((precipArr[i] ?? 0) >= 2.5 || (probArr[i] ?? 0) >= 55) rainyDaysNext14++;
    }

    const currentTempC = Number.isFinite(Number(raw.current?.temperature_2m))
        ? Math.round(Number(raw.current.temperature_2m) * 10) / 10
        : avgDailyMaxC;
    const currentHumidityPercent = Number.isFinite(Number(raw.current?.relative_humidity_2m))
        ? Math.round(Number(raw.current.relative_humidity_2m))
        : 75;
    const currentRainMm = Number.isFinite(Number(raw.current?.precipitation ?? raw.current?.rain))
        ? Math.round(Number(raw.current?.precipitation ?? raw.current?.rain) * 10) / 10
        : 0;

    const month = Math.max(1, Math.min(12, Number(todayIsoDate.slice(5, 7)) || 1));
    const regime = classifyRegime(month, avgDailyMaxC, avgDailyMinC, rainyDaysNext14, totalForecastRainMm);

    return {
        locationName: NILESHWAR_LOCATION.name,
        fetchedAtIso: new Date().toISOString(),
        source: 'OPEN_METEO_LIVE',
        currentTempC,
        currentHumidityPercent,
        currentRainMm,
        forecastDaysCount: maxArr.length,
        avgDailyMaxC,
        avgDailyMinC,
        rainyDaysNext14,
        totalForecastRainMm,
        regime,
        summary: `Open-Meteo live Nileshwar forecast (${sliceCount}d): ${avgDailyMinC}–${avgDailyMaxC}°C, current humidity ${currentHumidityPercent}%, ${rainyDaysNext14} rainy day(s) expected (${totalForecastRainMm}mm total).`,
    };
}

function getHijriMonthNumber(dateIso: string): number | null {
    try {
        const dt = new Date(`${dateIso.slice(0, 10)}T12:00:00Z`);
        const fmt = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { month: 'numeric', timeZone: 'Asia/Kolkata' });
        const raw = fmt.format(dt);
        const m = Number(raw.replace(/\D/g, ''));
        return Number.isInteger(m) && m >= 1 && m <= 12 ? m : null;
    } catch {
        return null;
    }
}

export function getKeralaRetailSeasonContext(
    todayIsoDate: string,
    weather?: WeatherTelemetrySummary | null,
    customReminders: SeasonReminderInput[] = []
): KeralaSeasonalContext {
    const cleanDay = todayIsoDate.slice(0, 10);
    const month = Math.max(1, Math.min(12, Number(cleanDay.slice(5, 7)) || 1));
    const effectiveWeather = weather || buildClimatePriorFallback(cleanDay);

    const activeWindows: KeralaFestivalWindow[] = [];
    const upcomingWindows: KeralaFestivalWindow[] = [];

    const addWindow = (monthsActive: number[], monthsPrep: number[], w: KeralaFestivalWindow) => {
        if (monthsActive.includes(month)) activeWindows.push(w);
        else if (monthsPrep.includes(month)) upcomingWindows.push(w);
    };

    addWindow([11, 12, 1], [10], {
        id: 'kerala-rider-christmas',
        name: 'Winter Rider Evenings, Christmas, New Year & Sabarimala Season',
        isApproximate: false,
        sourceNote: 'Fixed North Malabar Nov–Jan calendar window',
        categoriesFavored: ['Lightweight Hoodies', 'Windcheaters', 'Black Dhotis/Mundu', 'Balaclavas', 'Party Shirts', 'Jeans'],
        detail: 'Cooler morning/night two-wheeler commutes (~20–22°C), Christmas/New Year casuals, and Sabarimala pilgrimage black/dark apparel.',
    });

    addWindow([3, 4, 5], [2], {
        id: 'kerala-summer-vishu',
        name: 'Summer Breathable Wear & Vishu Planning Window',
        isApproximate: false,
        sourceNote: 'Fixed Mar–May calendar + Vishu planning period (confirm exact Kerala Vishu date)',
        categoriesFavored: ['Linen Shirts', 'Half-Sleeve Cotton Shirts', 'Cotton Tees', 'Mundu/Kasavu', 'Innerwear', 'Shorts'],
        detail: 'High daytime heat & humidity in Kasaragod favors breathable cotton/linen and Vishu ethnic mundu/shirt gift sets.',
    });

    addWindow([6, 7, 8, 9], [5], {
        id: 'kerala-southwest-monsoon',
        name: 'Kasaragod Southwest Monsoon & School/College Reopening',
        isApproximate: false,
        sourceNote: 'Fixed Jun–Sep Southwest Monsoon window + May–Jun reopening',
        categoriesFavored: ['Raincoats', 'Packable Windcheaters', 'Quick-Dry Polyesters', 'Dark Trousers', 'Track Pants', 'Formal Uniform Basics'],
        detail: 'Heavy coastal rain suppresses demand for thick/slow-drying denim or bulky sweaters and boosts biker rain gear and dark wash-and-wear clothes.',
    });

    addWindow([8, 9], [7], {
        id: 'kerala-onam-planning',
        name: 'Onam & Wedding Festive Window',
        isApproximate: false,
        sourceNote: 'Planning window (confirm exact Malayalam Chingam / Thiruvonam dates locally)',
        categoriesFavored: ['Mundu & Silk/Kasavu', 'Ethnic Kurtas', 'Formal Shirts', 'Cotton Shirts', 'Combo Sets'],
        detail: 'Major Kerala festive buying spike; stock full core M/L/XL size runs 4–6 weeks ahead.',
    });

    // Check lunar Ramadan / Eid proximity strictly labeled as approximate (never asserting fixed date)
    const addDays = (iso: string, d: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
    const hijriNow = getHijriMonthNumber(cleanDay);
    const hijriPlus35 = getHijriMonthNumber(addDays(cleanDay, 35));
    const hijriPlus55 = getHijriMonthNumber(addDays(cleanDay, 55));
    const lunarCheck = [hijriNow, hijriPlus35, hijriPlus55].filter((m): m is number => m !== null);

    if (lunarCheck.some((m) => m === 9 || m === 10)) {
        const isCurrent = hijriNow === 9 || hijriNow === 10;
        const win: KeralaFestivalWindow = {
            id: 'kerala-eid-ul-fitr-window',
            name: 'Ramadan / Eid-ul-Fitr Planning Window (Approximate Lunar Calendar)',
            isApproximate: true,
            sourceNote: 'Umm al-Qura calendar approximation — verify local Kerala moon sighting before committing final deadlines',
            categoriesFavored: ['Kurtas', 'Ethnic Shirts', 'White & Pastel Shirts', 'Chinos', 'Kids/Boys Sets', 'Perfumes'],
            detail: 'Strong Malabar festival apparel rush across shirts, kurtas, trousers, and boyswear. Order 4–6 weeks before expected moon sighting.',
        };
        if (isCurrent) activeWindows.push(win);
        else upcomingWindows.push(win);
    }

    if (lunarCheck.some((m) => m === 12)) {
        const isCurrent = hijriNow === 12;
        const win: KeralaFestivalWindow = {
            id: 'kerala-eid-ul-adha-window',
            name: 'Dhul Hijjah / Eid-ul-Adha Planning Window (Approximate Lunar Calendar)',
            isApproximate: true,
            sourceNote: 'Umm al-Qura calendar approximation — verify local Kerala moon sighting',
            categoriesFavored: ['Kurtas', 'Formal & Casual Shirts', 'Mundu', 'Trousers', 'Boyswear'],
            detail: 'High family & men’s occasion-wear turnover in Nileshwar and Kasaragod.',
        };
        if (isCurrent) activeWindows.push(win);
        else upcomingWindows.push(win);
    }

    // Add owner-confirmed custom planning dates within next 60 days
    const horizon60 = addDays(cleanDay, 60);
    for (const rem of customReminders) {
        if (rem.date >= cleanDay && rem.date <= horizon60) {
            upcomingWindows.push({
                id: rem.id,
                name: `Owner-Confirmed Event: ${rem.name} (${rem.date})`,
                isApproximate: false,
                sourceNote: 'Confirmed by store owner in Forecasting / Season Alerts',
                categoriesFavored: ['All Core Apparel'],
                detail: `Prepare stock 3–4 weeks ahead of ${rem.date} accounting for supplier transit time.`,
            });
        }
    }

    return {
        todayIsoDate: cleanDay,
        month,
        weather: effectiveWeather,
        activeWindows,
        upcomingWindows,
    };
}

export function evaluateGarmentSeasonalSuitability(params: {
    productName: string;
    categoryName?: string | null;
    fabric?: string | null;
    gsm?: number | null;
    context: KeralaSeasonalContext;
}): SeasonalSuitabilityHint {
    const corpus = `${params.productName} ${params.categoryName || ''} ${params.fabric || ''}`.toLowerCase();
    const w = params.context.weather;
    const isCoolWindow = params.context.month === 11 || params.context.month === 12 || params.context.month === 1 || w.regime === 'COOL_EVENING_SEASON';
    const isHeavyRain = w.regime === 'HEAVY_MONSOON' || (w.rainyDaysNext14 >= 6 && w.totalForecastRainMm >= 60);
    const isHotSummer = w.regime === 'HOT_DRY_SUMMER' || w.avgDailyMaxC >= 33.5;

    const evidenceTag = w.source === 'OPEN_METEO_LIVE' ? 'EXTERNAL_RESEARCH' : 'ASSUMPTION';
    const windowLabel =
        params.context.activeWindows[0]?.name ||
        `${NILESHWAR_LOCATION.name} (${w.regime.replace(/_/g, ' ')})`;

    // 1. Heavy Fleece / Hoodies / Sweaters / Sweatshirts / Jackets
    if (/(sweatshirt|hoodie|sweater|pullover|cardigan|fleece|parka|puffer|thermal|wool)/i.test(corpus)) {
        const isHeavyFabric = /(heavy|wool|300\s*gsm|320\s*gsm|350\s*gsm|400\s*gsm|thick fleece|parka|puffer)/i.test(corpus) || (params.gsm != null && params.gsm >= 280);
        if (!isCoolWindow || w.avgDailyMaxC >= 33) {
            return {
                suitability: 'POOR',
                windowLabel,
                evidenceTag,
                summary: `Nileshwar temperature is ${w.avgDailyMinC}–${w.avgDailyMaxC}°C (${w.currentHumidityPercent}% RH, ${w.source === 'OPEN_METEO_LIVE' ? 'Open-Meteo live' : 'climate prior'}). Coastal Kasaragod stays hot/humid outside Nov–Jan; winter fleece/sweaters carry high dead-stock risk right now.`,
            };
        }
        if (isHeavyFabric) {
            return {
                suitability: 'POOR',
                windowLabel,
                evidenceTag,
                summary: `Even in Dec–Jan, Nileshwar daytime highs reach ${w.avgDailyMaxC}°C (mild coastal evenings ~${w.avgDailyMinC}°C). Heavy ${params.gsm ? `${params.gsm} GSM ` : ''}fleece/wool is too warm locally; switch to breathable 180–240 GSM French terry/cotton hoodies in small trial batches.`,
            };
        }
        return {
            suitability: 'MODERATE',
            windowLabel,
            evidenceTag,
            summary: `Short Dec–Jan cool-evening & bike-commuter window in Nileshwar (${w.avgDailyMinC}–${w.avgDailyMaxC}°C). Suitable ONLY for lightweight breathable cotton hoodies/sweatshirts in controlled trial quantities (sell through before Feb warmth).`,
        };
    }

    // 2. Rainwear / Windcheaters / Waterproof gear
    if (/(raincoat|rain suit|windcheater|poncho|waterproof|umbrella)/i.test(corpus)) {
        if (isHeavyRain || params.context.month === 5 || (params.context.month >= 6 && params.context.month <= 9)) {
            return {
                suitability: 'IDEAL',
                windowLabel,
                evidenceTag,
                summary: `Active Kasaragod rain profile (${w.rainyDaysNext14} rainy days / ${w.totalForecastRainMm}mm forecast). High daily walk-in urgency for rider rainwear and windcheaters.`,
            };
        }
        return {
            suitability: 'POOR',
            windowLabel,
            evidenceTag,
            summary: `Dry weather forecast in Nileshwar (${w.totalForecastRainMm}mm rain over 14d). Hold bulk rainwear orders until May pre-monsoon prep.`,
        };
    }

    // 3. Light Breathable Cotton / Linen / Tees / Vests / Casual Half-Sleeves
    if (/(linen|cotton|half\s*sleeve|polo|t-shirt|tee|vest|brief|shorts|bermuda)/i.test(corpus)) {
        if (isHotSummer || w.avgDailyMaxC >= 30) {
            return {
                suitability: 'IDEAL',
                windowLabel,
                evidenceTag,
                summary: `Coastal climate (${w.avgDailyMinC}–${w.avgDailyMaxC}°C, ${w.currentHumidityPercent}% humidity) favors breathable cotton/linen all year, especially during warm/summer months.`,
            };
        }
        return {
            suitability: 'IDEAL',
            windowLabel,
            evidenceTag,
            summary: `Core evergreen warm-climate category in Nileshwar; breathable cotton/linen sells steadily across months.`,
        };
    }

    // 4. Festive / Ethnic / Mundu / Kurta
    if (/(mundu|dhoti|kasavu|kurta|juba|ethnic|sherwani)/i.test(corpus)) {
        const hasFest = [...params.context.activeWindows, ...params.context.upcomingWindows].some((win) =>
            /(onam|vishu|eid|sabarimala)/i.test(win.name)
        );
        return {
            suitability: hasFest ? 'IDEAL' : 'MODERATE',
            windowLabel,
            evidenceTag,
            summary: hasFest
                ? `Active/upcoming festival window in Kerala (${windowLabel}) supports mundu & ethnic apparel turnover.`
                : 'Off-peak festive window — buy mainly staple sizes/Sabarimala blacks/weddings rather than heavy festive speculation.',
        };
    }

    // 5. Heavy Denim / Pale Formal during Monsoon
    if (/(denim|jean)/i.test(corpus) && isHeavyRain) {
        return {
            suitability: 'MODERATE',
            windowLabel,
            evidenceTag,
            summary: `Monsoon forecast (${w.totalForecastRainMm}mm rain) in Kasaragod shifts everyday buyers toward darker stretch jeans and quick-dry chinos/tracks over heavy rigid denim.`,
        };
    }

    return {
        suitability: 'IDEAL',
        windowLabel,
        evidenceTag,
        summary: `All-season North Malabar men's apparel category compatible with current ${w.avgDailyMinC}–${w.avgDailyMaxC}°C climate (${w.source === 'OPEN_METEO_LIVE' ? 'Open-Meteo live' : 'climate prior'}).`,
    };
}
