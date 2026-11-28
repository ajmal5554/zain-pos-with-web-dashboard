import { useState, useEffect } from 'react';
import { inventoryService, type Product } from '../services/inventory.service';

export function useInventoryMetrics() {
    const [products, setProducts] = useState<Product[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    // Derived state
    const [metrics, setMetrics] = useState({
        totalValue: 0,
        totalCostValue: null as number | null,
        lowStockCount: 0,
        outOfStockCount: 0,
        totalItems: 0,
        healthyStockCount: 0
    });

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async () => {
        try {
            setLoading(true);
            setError(null);
            const data: Product[] = await inventoryService.getProducts();

            // Calculate retail & cost metrics (ignore negative stock in valuation totals)
            const totalValue = data.reduce((sum: number, p: Product) => sum + (p.price * Math.max(0, p.stock)), 0);
            const hasCostAccess = data.some((p) => typeof p.costPrice === 'number');
            const totalCostValue = hasCostAccess
                ? data.reduce((sum: number, p: Product) => sum + ((p.costPrice ?? 0) * Math.max(0, p.stock)), 0)
                : null;
            const lowStockCount = data.filter((p: Product) => p.stock > 0 && p.stock <= p.minStock).length;
            const outOfStockCount = data.filter((p: Product) => p.stock <= 0).length;
            const healthyStockCount = data.length - lowStockCount - outOfStockCount;

            setProducts(data);
            setMetrics({
                totalValue,
                totalCostValue,
                lowStockCount,
                outOfStockCount,
                totalItems: data.length,
                healthyStockCount
            });
        } catch (error) {
            console.error('Failed to load inventory', error);
            setError('Stock could not be loaded. Check your connection and retry.');
        } finally {
            setLoading(false);
        }
    };

    return { products, metrics, loading, error, refresh: loadData };
}
