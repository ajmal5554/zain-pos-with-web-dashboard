import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { authMiddleware, type AuthRequest } from '../middleware/auth';
import { requireAnyPermission } from '../lib/rbac';
import { getShopId } from '../lib/runtime';

const router = Router();

router.use(authMiddleware);
router.use(async (req: AuthRequest, res, next) => {
    const actor = await requireAnyPermission(
        req,
        res,
        (u) =>
            Boolean(
                u.permManageInventory ||
                u.permManageProducts ||
                u.permViewSales ||
                u.permViewReports ||
                u.permViewInsights
            ),
        'Missing permission to access inventory'
    );
    if (!actor) return;
    return next();
});

async function getActor(req: AuthRequest) {
    if (!req.userId) return null;
    return prisma.user.findUnique({ where: { id: req.userId } });
}

async function requireManageProducts(req: AuthRequest, res: any) {
    const actor = await getActor(req);
    if (!actor) {
        res.status(401).json({ error: 'Unauthorized' });
        return null;
    }
    if (actor.role !== 'ADMIN' && !actor.permManageProducts) {
        res.status(403).json({ error: 'Missing permission: manage products' });
        return null;
    }
    return actor;
}

// Get all products with variants and stock levels
router.get('/products', async (req: AuthRequest, res) => {
    try {
        const actor = await getActor(req);
        const canViewCost = Boolean(actor && (actor.role === 'ADMIN' || actor.permViewCostPrice));

        const products = await prisma.product.findMany({
            include: {
                category: true,
                variants: true
            },
            where: { isActive: true },
            orderBy: { name: 'asc' }
        });

        // Flatten products and variants for simpler dashboard view
        const flattened = products.flatMap(product => {
            const activeVariants = product.variants.filter(v => v.isActive);

            if (activeVariants.length === 0) {
                // A product without sellable variants is not an out-of-stock SKU.
                return [];
            }

            return activeVariants.map(variant => ({
                id: `${product.id}-${variant.id}`,
                name: product.name + (variant.size ? ` (${variant.size}${variant.color ? ` ${variant.color}` : ''})` : ''),
                price: variant.sellingPrice,
                ...(canViewCost ? { costPrice: variant.costPrice } : {}),
                stock: variant.stock,
                barcode: variant.barcode,
                minStock: variant.minStock,
                updatedAt: variant.updatedAt,
                category: product.category
            }));
        });

        res.json(flattened);
    } catch (error) {
        console.error('Products error:', error);
        res.status(500).json({ error: 'Failed to fetch products' });
    }
});

// Get low stock product variants
router.get('/low-stock', async (req, res) => {
    try {
        const explicitThreshold = req.query.threshold !== undefined ? parseInt(req.query.threshold as string, 10) : null;

        const variants = await prisma.productVariant.findMany({
            where: {
                ...(explicitThreshold !== null && !isNaN(explicitThreshold) ? { stock: { lte: explicitThreshold } } : {}),
                isActive: true,
                product: { isActive: true }
            },
            include: {
                product: {
                    include: { category: true }
                }
            },
            orderBy: { stock: 'asc' }
        });

        const filteredVariants = explicitThreshold !== null && !isNaN(explicitThreshold)
            ? variants
            : variants.filter(v => v.stock <= (v.minStock ?? 5));

        const lowStock = filteredVariants.map(v => ({
            id: `${v.product.id}-${v.id}`,
            name: v.product.name + (v.size ? ` (${v.size}${v.color ? ` ${v.color}` : ''})` : ''),
            price: v.sellingPrice,
            stock: v.stock,
            minStock: v.minStock,
            barcode: v.barcode,
            threshold: explicitThreshold !== null && !isNaN(explicitThreshold) ? explicitThreshold : v.minStock,
            category: v.product.category
        }));

        res.json(lowStock);
    } catch (error) {
        console.error('Low stock error:', error);
        res.status(500).json({ error: 'Failed to fetch low stock products' });
    }
});

// Get product categories
router.get('/categories', async (req, res) => {
    try {
        const categories = await prisma.category.findMany({
            include: {
                _count: {
                    select: { products: true }
                }
            },
            orderBy: { name: 'asc' }
        });

        res.json(categories);
    } catch (error) {
        console.error('Categories error:', error);
        res.status(500).json({ error: 'Failed to fetch categories' });
    }
});

// Create product category
router.post('/categories', async (req: AuthRequest, res) => {
    const actor = await requireManageProducts(req, res);
    if (!actor) return;

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) {
        return res.status(400).json({ error: 'Category name is required' });
    }

    try {
        const existing = await prisma.category.findFirst({
            where: { name: { equals: name, mode: 'insensitive' } }
        });
        if (existing) {
            return res.status(409).json({ error: `Category "${existing.name}" already exists` });
        }

        const created = await prisma.category.create({
            data: { name },
            include: { _count: { select: { products: true } } }
        });
        res.status(201).json(created);
    } catch (error: any) {
        console.error('Create category error:', error);
        res.status(500).json({ error: error?.message || 'Failed to create category' });
    }
});

router.get('/products/manage', async (req: AuthRequest, res) => {
    const actor = await requireAnyPermission(
        req,
        res,
        (u) => Boolean(u.permManageProducts || u.permManageInventory),
        'Missing permission: manage products or inventory'
    );
    if (!actor) return;
    const canViewCost = actor.role === 'ADMIN' || Boolean(actor.permViewCostPrice);

    try {
        const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

        const products = await prisma.product.findMany({
            where: {
                isActive: true,
                ...(search ? {
                    OR: [
                        { name: { contains: search } },
                        { variants: { some: { barcode: { contains: search }, isActive: true } } },
                        { variants: { some: { sku: { contains: search }, isActive: true } } }
                    ]
                } : {})
            },
            include: {
                category: true,
                variants: {
                    where: { isActive: true },
                    orderBy: { createdAt: 'asc' }
                }
            },
            orderBy: { updatedAt: 'desc' }
        });

        const sanitized = canViewCost
            ? products
            : products.map((p) => ({
                ...p,
                variants: p.variants.map(({ costPrice: _costPrice, lastPurchaseUnitCost: _lastCost, ...rest }) => rest),
            }));

        res.json(sanitized);
    } catch (error) {
        console.error('Managed products error:', error);
        res.status(500).json({ error: 'Failed to fetch products' });
    }
});

router.post('/products', async (req: AuthRequest, res) => {
    const actor = await requireManageProducts(req, res);
    if (!actor) return;

    const { name, categoryId, hsn, taxRate = 5, description, variants = [] } = req.body || {};
    if (!name || !categoryId || !Array.isArray(variants) || variants.length === 0) {
        return res.status(400).json({ error: 'name, categoryId, and at least one variant are required' });
    }

    const product = await prisma.product.create({
        data: {
            name,
            categoryId,
            hsn: hsn || null,
            taxRate: Number(taxRate) || 5,
            description: description || null,
            variants: {
                create: variants.map((variant: any, index: number) => ({
                    sku: variant.sku || `${name}-${Date.now()}-${index}`,
                    barcode: variant.barcode,
                    size: variant.size || null,
                    color: variant.color || null,
                    mrp: Number(variant.mrp) || 0,
                    sellingPrice: Number(variant.sellingPrice) || 0,
                    costPrice: Number(variant.costPrice) || 0,
                    stock: Number(variant.stock) || 0,
                    minStock: Number(variant.minStock) || 5
                }))
            }
        },
        include: {
            category: true,
            variants: true
        }
    });

    await prisma.auditLog.create({
        data: {
            action: 'REMOTE_PRODUCT_CREATED',
            details: `Product ${product.name} created from web dashboard by ${actor.username}`,
            userId: actor.id
        }
    });

    try {
        const { notificationService } = require('../services/notificationService');
        const firstPrice = product.variants?.[0]?.sellingPrice ?? 0;
        const formattedPrice = firstPrice % 1 === 0 ? firstPrice.toFixed(0) : firstPrice.toFixed(2);
        await notificationService.send({
            shopId: getShopId(),
            type: 'product_added',
            title: 'New Product Added',
            message: `${product.name} • ₹${formattedPrice}`,
            referenceId: product.id,
            metadata: {
                productId: product.id,
                name: product.name,
                sellingPrice: firstPrice,
                category: product.category?.name
            }
        });
    } catch (notifErr) {
        console.error('Failed to dispatch product_added notification:', notifErr);
    }

    res.status(201).json(product);
});

router.patch('/products/:id', async (req: AuthRequest, res) => {
    const actor = await requireManageProducts(req, res);
    if (!actor) return;

    const productId = String(req.params.id);
    const { name, categoryId, hsn, taxRate = 5, description, variants = [] } = req.body || {};

    const updated = await prisma.$transaction(async (tx) => {
        const product = await tx.product.update({
            where: { id: productId },
            data: {
                name,
                categoryId,
                hsn: hsn || null,
                taxRate: Number(taxRate) || 5,
                description: description || null
            }
        });

        await tx.productVariant.updateMany({
            where: { productId },
            data: { isActive: false }
        });

        for (const [index, variant] of variants.entries()) {
            if (variant.id) {
                await tx.productVariant.update({
                    where: { id: variant.id },
                    data: {
                        sku: variant.sku || `${name}-${Date.now()}-${index}`,
                        barcode: variant.barcode,
                        size: variant.size || null,
                        color: variant.color || null,
                        mrp: Number(variant.mrp) || 0,
                        sellingPrice: Number(variant.sellingPrice) || 0,
                        costPrice: Number(variant.costPrice) || 0,
                        stock: Number(variant.stock) || 0,
                        minStock: Number(variant.minStock) || 5,
                        isActive: true
                    }
                });
            } else {
                await tx.productVariant.create({
                    data: {
                        productId,
                        sku: variant.sku || `${name}-${Date.now()}-${index}`,
                        barcode: variant.barcode,
                        size: variant.size || null,
                        color: variant.color || null,
                        mrp: Number(variant.mrp) || 0,
                        sellingPrice: Number(variant.sellingPrice) || 0,
                        costPrice: Number(variant.costPrice) || 0,
                        stock: Number(variant.stock) || 0,
                        minStock: Number(variant.minStock) || 5,
                        isActive: true
                    }
                });
            }
        }

        return tx.product.findUnique({
            where: { id: product.id },
            include: {
                category: true,
                variants: {
                    where: { isActive: true },
                    orderBy: { createdAt: 'asc' }
                }
            }
        });
    });

    await prisma.auditLog.create({
        data: {
            action: 'REMOTE_PRODUCT_UPDATED',
            details: `Product ${updated?.name || productId} updated from web dashboard by ${actor.username}`,
            userId: actor.id
        }
    });

    res.json(updated);
});

router.delete('/products/:id', async (req: AuthRequest, res) => {
    const actor = await requireManageProducts(req, res);
    if (!actor) return;

    const productId = String(req.params.id);

    await prisma.$transaction(async (tx) => {
        await tx.productVariant.updateMany({
            where: { productId },
            data: { isActive: false }
        });

        await tx.product.update({
            where: { id: productId },
            data: { isActive: false }
        });
    });

    await prisma.auditLog.create({
        data: {
            action: 'REMOTE_PRODUCT_DEACTIVATED',
            details: `Product ${productId} deactivated from web dashboard by ${actor.username}`,
            userId: actor.id
        }
    });

    res.json({ success: true });
});

export default router;
