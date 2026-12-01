import type { ProactiveIdea, ProactiveIdeaStatus } from '../types/manager';

export interface IdeaDetectorInput {
    todayIsoDate: string; // YYYY-MM-DD (IST)
    activeProductNames: string[];
    activeCategoryNames: string[];
    topSellingProducts: Array<{
        productId: string;
        name: string;
        category: string;
        unitsSold60: number;
        sizesInStock: string[];
        avgSellingPaise: number;
    }>;
    avgBillPaise: number | null;
    inboundInquiryTexts: string[];
    savedStatuses?: Record<string, ProactiveIdeaStatus>;
}

const hasAnyKeyword = (corpus: string, keywords: string[]) =>
    keywords.some((kw) => corpus.includes(kw));

export function buildDeterministicProactiveIdeas(input: IdeaDetectorInput): ProactiveIdea[] {
    const month = Number(input.todayIsoDate.slice(5, 7)) || 1;
    const saved = input.savedStatuses || {};
    const catalogCorpus = [...input.activeProductNames, ...input.activeCategoryNames]
        .join(' ')
        .toLowerCase();

    const ideas: ProactiveIdea[] = [];

    // 1. Winter / Night-Rider Headgear (Balaclavas, Caps, Hoodies) — relevant Nov-Jan or whenever zero winter gear exists
    const hasHeadgear = hasAnyKeyword(catalogCorpus, [
        'balaclava',
        'beanie',
        'monkey cap',
        'riding mask',
        'neck warmer',
        'muffler',
    ]);
    const isCoolMonths = month === 11 || month === 12 || month === 1 || month === 2;
    if (!hasHeadgear) {
        ideas.push({
            id: 'idea-balaclava-rider-pack',
            source: isCoolMonths ? 'SEASONAL_GAP' : 'OPPORTUNITY_RADAR',
            title: 'Trial Stock: Rider Balaclavas, Caps & Winter Neck Warmers',
            category: 'Accessories / Winter Gear',
            neverStockedBefore: true,
            whyNow: isCoolMonths
                ? 'December–February early mornings & night two-wheeler commuters create high impulse demand, and you currently have 0 balaclavas or winter headgear in stock.'
                : 'Two-wheeler riders buy breathable/fleece balaclavas and caps year-round near the billing counter; you currently carry zero items in this category.',
            suggestedTrialQty: 24,
            suggestedCostRangeRupees: '₹90 – ₹140 / pc',
            suggestedPriceRangeRupees: '₹249 – ₹349 / pc',
            estimatedBudgetPaise: 24 * 115 * 100,
            expectedMarginPercent: 54,
            actionSteps: [
                'Start with a small 24-piece mixed trial (12 black breathable UV/dust balaclavas + 12 fleece winter caps).',
                'Place a small countertop basket right next to the cash register for quick checkout add-ons.',
                'Promote to local riders with a quick 15-second Instagram Reel + WhatsApp status.',
            ],
            status: saved['idea-balaclava-rider-pack'] || 'NEW',
        });
    }

    const hasOuterwear = hasAnyKeyword(catalogCorpus, ['hoodie', 'sweatshirt', 'jacket', 'pullover', 'sweater']);
    if (!hasOuterwear && isCoolMonths) {
        ideas.push({
            id: 'idea-winter-hoodies',
            source: 'SEASONAL_GAP',
            title: 'Never-Stocked Drop: Oversized Cotton Hoodies & Zipper Jackets',
            category: 'Winter & Casual Wear',
            neverStockedBefore: true,
            whyNow:
                'Cool-season evenings & college/youth shoppers look for lightweight cotton hoodies and zip jackets in Nov–Jan. None are active in your catalogue.',
            suggestedTrialQty: 18,
            suggestedCostRangeRupees: '₹420 – ₹580 / pc',
            suggestedPriceRangeRupees: '₹899 – ₹1,299 / pc',
            estimatedBudgetPaise: 18 * 500 * 100,
            expectedMarginPercent: 48,
            actionSteps: [
                'Order 18 pieces only (6 M, 6 L, 6 XL across Black, Olive, and Navy — skip slow colors).',
                'Pair with existing joggers/cargo trousers as a weekend combo.',
            ],
            status: saved['idea-winter-hoodies'] || 'NEW',
        });
    }

    // 2. Monsoon Rainwear (May - Sep)
    const isMonsoon = month >= 5 && month <= 9;
    const hasRainwear = hasAnyKeyword(catalogCorpus, ['rain', 'windcheater', 'poncho', 'umbrella', 'waterproof']);
    if (isMonsoon && !hasRainwear) {
        ideas.push({
            id: 'idea-monsoon-windcheater',
            source: 'SEASONAL_GAP',
            title: 'Kerala Monsoon Essential: Packable Windcheaters & Rain Suits',
            category: 'Seasonal Outerwear',
            neverStockedBefore: true,
            whyNow:
                'Monsoon season in Nileshwar drives urgent daily walk-in demand for bike rain suits and quick-dry windcheaters, and none exist in your shop.',
            suggestedTrialQty: 15,
            suggestedCostRangeRupees: '₹350 – ₹520 / pc',
            suggestedPriceRangeRupees: '₹699 – ₹999 / pc',
            estimatedBudgetPaise: 15 * 430 * 100,
            expectedMarginPercent: 42,
            actionSteps: [
                'Stock 15 packable biker rain suits/windcheaters in L, XL, and XXL.',
                'Display one on a mannequin near the shop entrance on rainy days.',
            ],
            status: saved['idea-monsoon-windcheater'] || 'NEW',
        });
    }

    // 3. Checkout Impulse Add-ons (< ₹499)
    const hasImpulseAccessories = hasAnyKeyword(catalogCorpus, [
        'socks',
        'wallet',
        'belt',
        'perfume',
        'deo',
        'handkerchief',
        'kerchief',
        'tie',
        'cap',
    ]);
    if (!hasImpulseAccessories) {
        ideas.push({
            id: 'idea-counter-impulse-packs',
            source: 'OPPORTUNITY_RADAR',
            title: 'Add High-Margin Checkout Impulse Packs (Socks, Belts & Wallets)',
            category: 'Counter Accessories',
            neverStockedBefore: true,
            whyNow:
                'Your shop sells core garments well, but has almost no sub-₹399 counter add-ons. Suggesting a ₹199–₹299 socks 3-pack or belt during billing lifts average bill value with minimal space.',
            suggestedTrialQty: 30,
            suggestedCostRangeRupees: '₹80 – ₹160 / pack',
            suggestedPriceRangeRupees: '₹199 – ₹399 / pack',
            estimatedBudgetPaise: 30 * 120 * 100,
            expectedMarginPercent: 52,
            actionSteps: [
                'Keep 3-pack ankle/crew cotton socks (₹199) and reversible leather-look belts (₹399) at the cash counter.',
                'Train billing staff to ask: "Need fresh socks or a matching belt with this?" on every shirt/trouser bill.',
            ],
            status: saved['idea-counter-impulse-packs'] || 'NEW',
        });
    }

    // 4. Festive Combo / Grooming / Traditional (Ahead of Onam, Vishu, Eid, Dec celebrations)
    const hasTraditional = hasAnyKeyword(catalogCorpus, ['mundu', 'kasavu', 'dhoti', 'kurta', 'jubba', 'ethnic']);
    if (!hasTraditional) {
        ideas.push({
            id: 'idea-festive-kurta-mundu-combo',
            source: 'SEASONAL_GAP',
            title: 'Festive & Wedding Ready: Short Kurta + Colour Mundu Combo Box',
            category: 'Ethnic & Festive Wear',
            neverStockedBefore: true,
            whyNow:
                'Kerala wedding, Vishu, Eid, and Onam shoppers prefer ready-matched shirt/kurta + mundu pairs instead of buying separately. Adding a curated combo raises ticket size.',
            suggestedTrialQty: 12,
            suggestedCostRangeRupees: '₹650 – ₹850 / set',
            suggestedPriceRangeRupees: '₹1,299 – ₹1,699 / set',
            estimatedBudgetPaise: 12 * 750 * 100,
            expectedMarginPercent: 42,
            actionSteps: [
                'Bundle 12 sets pairing pastel linen/cotton short kurtas with matching border mundus.',
                'Offer ₹150 off when bought as a combo vs separate pieces.',
            ],
            status: saved['idea-festive-kurta-mundu-combo'] || 'NEW',
        });
    }

    // 5. Missing Extended Sizes on Proven Best-Sellers (Never Stocked Size Gap!)
    const provenPopular = input.topSellingProducts
        .filter((p) => p.unitsSold60 >= 4)
        .slice(0, 6);
    for (const prod of provenPopular) {
        const sizeSet = new Set(prod.sizesInStock.map((s) => s.trim().toUpperCase()));
        if (!sizeSet.has('XXL') && !sizeSet.has('3XL') && (sizeSet.has('L') || sizeSet.has('XL'))) {
            const ideaId = `idea-size-gap-${prod.productId}`;
            const avgSellRupees = Math.max(499, Math.round(prod.avgSellingPaise / 100));
            const estCostRupees = Math.round(avgSellRupees * 0.62);
            ideas.push({
                id: ideaId,
                source: 'SIZE_GAP',
                title: `Expand Proven Winner "${prod.name}" into XXL / 3XL Sizes`,
                category: prod.category,
                neverStockedBefore: true,
                whyNow: `"${prod.name}" sold ${prod.unitsSold60} pieces in the last 60 days across M/L/XL, but you don't carry XXL or 3XL. Plus-size buyers rarely bargain and convert fast when sizes fit.`,
                suggestedTrialQty: 6,
                suggestedCostRangeRupees: `~₹${estCostRupees} / pc`,
                suggestedPriceRangeRupees: `₹${avgSellRupees} – ₹${avgSellRupees + 100} / pc`,
                estimatedBudgetPaise: 6 * estCostRupees * 100,
                expectedMarginPercent: 38,
                actionSteps: [
                    `Ask your supplier for 4 pcs XXL and 2 pcs 3XL in "${prod.name}" on your next reorder.`,
                    'Message past XL buyers on WhatsApp once plus-sizes arrive.',
                ],
                status: saved[ideaId] || 'NEW',
            });
            break; // One clear size-gap pitch is plenty without repeating
        }
    }

    // 6. WhatsApp / Social Customer Request Radar
    const inquiryCorpus = input.inboundInquiryTexts.join(' \n ').toLowerCase();
    const requestSignals: Array<{
        id: string;
        terms: string[];
        title: string;
        category: string;
        priceRange: string;
        costRange: string;
        budgetRupees: number;
    }> = [
        {
            id: 'idea-wa-cargo-baggy',
            terms: ['cargo', 'baggy', 'oversized', 'korean', 'relaxed fit'],
            title: 'Customers Asked on WhatsApp/IG: Oversized Tees & Relaxed Cargo Pants',
            category: 'Youth Streetwear',
            priceRange: '₹799 – ₹1,299',
            costRange: '₹420 – ₹680',
            budgetRupees: 7500,
        },
        {
            id: 'idea-wa-linen-co-ord',
            terms: ['linen', 'co-ord', 'cord set', 'chinese collar', 'mandarin'],
            title: 'Customers Asked on WhatsApp/IG: Mandarin-Collar Linen Shirts / Co-ords',
            category: 'Linen & Smart Casuals',
            priceRange: '₹999 – ₹1,499',
            costRange: '₹520 – ₹780',
            budgetRupees: 9000,
        },
        {
            id: 'idea-wa-delivery-combo',
            terms: ['delivery', 'courier', 'parcel', 'shipping', 'send'],
            title: 'Offer Local Kasaragod/Nileshwar Same-Day Parcel Delivery Option',
            category: 'Store Service Upgrade',
            priceRange: 'Free delivery above ₹1,499',
            costRange: '₹50 – ₹80 courier/auto',
            budgetRupees: 1500,
        },
    ];

    for (const sig of requestSignals) {
        const matches = sig.terms.filter((t) => inquiryCorpus.includes(t));
        if (matches.length > 0 && !hasAnyKeyword(catalogCorpus, sig.terms.slice(0, 2))) {
            ideas.push({
                id: sig.id,
                source: 'WHATSAPP_DEMAND',
                title: sig.title,
                category: sig.category,
                neverStockedBefore: sig.id !== 'idea-wa-delivery-combo',
                whyNow: `Recent customer WhatsApp/Instagram inquiries mentioned "${matches.join(', ')}" — demand is already coming to your inbox without matching catalogue items.`,
                suggestedTrialQty: sig.id === 'idea-wa-delivery-combo' ? 20 : 12,
                suggestedCostRangeRupees: sig.costRange,
                suggestedPriceRangeRupees: sig.priceRange,
                estimatedBudgetPaise: sig.budgetRupees * 100,
                expectedMarginPercent: 40,
                actionSteps: [
                    'Verify the exact inquiries in WhatsApp Inbox & Instagram comments.',
                    'Bring a small 12-piece test batch first before committing bulk budget.',
                ],
                status: saved[sig.id] || 'NEW',
            });
        }
    }

    // 7. Always ensure at least 3 helpful ideas exist even in a brand-new shop
    if (!hasAnyKeyword(catalogCorpus, ['travel', 'pouch', 'sling', 'cap', 'sunglass', 'perfume'])) {
        ideas.push({
            id: 'idea-travel-grooming-addons',
            source: 'OPPORTUNITY_RADAR',
            title: 'Test High-Margin Travel Pouches, Caps & Men’s Grooming Kits',
            category: 'Men’s Lifestyle Add-ons',
            neverStockedBefore: true,
            whyNow:
                'Small lifestyle add-ons (baseball caps, grooming pouches, compact travel bags) convert well with weekend shoppers and carry higher % margins than basic shirts.',
            suggestedTrialQty: 15,
            suggestedCostRangeRupees: '₹180 – ₹320 / pc',
            suggestedPriceRangeRupees: '₹399 – ₹699 / pc',
            estimatedBudgetPaise: 15 * 240 * 100,
            expectedMarginPercent: 52,
            actionSteps: [
                'Order 15 assorted pieces (caps + grooming pouches) for a 30-day shelf test.',
                'Display beside denim/t-shirt racks for cross-selling.',
            ],
            status: saved['idea-travel-grooming-addons'] || 'NEW',
        });
    }

    // Keep dismissed ideas at the bottom (still visible if owner wants to revisit) and prioritize NEW/SAVED
    const statusOrder: Record<ProactiveIdeaStatus, number> = {
        NEW: 0,
        SAVED: 1,
        TRIAL_CREATED: 2,
        DISMISSED: 3,
    };
    return ideas.sort((a, b) => statusOrder[a.status] - statusOrder[b.status]);
}
