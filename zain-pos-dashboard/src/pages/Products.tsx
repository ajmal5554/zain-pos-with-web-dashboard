import { useEffect, useMemo, useState } from 'react';
import { Edit, Plus, Search, Trash2, Tag, RefreshCw, Wand2, X } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { Button } from '@/components/ui/button';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow
} from '@/components/ui/table';
import { Card, CardContent } from '@/components/ui/card';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    productService,
    type ManagedProduct,
    type ProductCategory,
    type ProductVariantForm
} from '@/features/products/services/product.service';
import { formatCurrency } from '@/lib/format';
import { cn } from '@/lib/utils';

const emptyVariant: ProductVariantForm = {
    sku: '',
    size: '',
    color: '',
    barcode: '',
    mrp: 0,
    sellingPrice: 0,
    costPrice: 0,
    stock: 0,
    minStock: 5
};

const emptyForm = {
    name: '',
    categoryId: '',
    hsn: '',
    taxRate: 5,
    description: '',
    variants: [{ ...emptyVariant }]
};

function generateBarcode(prefix = 'ZGP') {
    const rand = Math.floor(100000 + Math.random() * 900000);
    return `${prefix}${Date.now().toString().slice(-4)}${rand}`.slice(0, 13);
}

export default function ProductsPage() {
    const [products, setProducts] = useState<ManagedProduct[]>([]);
    const [categories, setCategories] = useState<ProductCategory[]>([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>('ALL');

    // Add/Edit Product Modal
    const [showModal, setShowModal] = useState(false);
    const [editingProduct, setEditingProduct] = useState<ManagedProduct | null>(null);
    const [form, setForm] = useState(emptyForm);
    const [savingProduct, setSavingProduct] = useState(false);

    // Categories Modal
    const [showCategoriesModal, setShowCategoriesModal] = useState(false);
    const [newCategoryName, setNewCategoryName] = useState('');
    const [creatingCategory, setCreatingCategory] = useState(false);

    // Delete Confirmation Modal
    const [productToDelete, setProductToDelete] = useState<ManagedProduct | null>(null);
    const [deleting, setDeleting] = useState(false);

    useEffect(() => {
        void loadData();
    }, []);

    async function loadData(query?: string) {
        try {
            setLoading(true);
            const [productsData, categoriesData] = await Promise.all([
                productService.getProducts(query),
                productService.getCategories()
            ]);
            setProducts(productsData);
            setCategories(categoriesData);
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to load products');
        } finally {
            setLoading(false);
        }
    }

    const filteredProducts = useMemo(() => products.filter((product) => {
        if (selectedCategoryFilter !== 'ALL' && product.categoryId !== selectedCategoryFilter) {
            return false;
        }
        if (!search.trim()) return true;
        const term = search.toLowerCase();
        return (
            product.name.toLowerCase().includes(term) ||
            (product.hsn || '').toLowerCase().includes(term) ||
            product.variants.some(
                (v) =>
                    (v.barcode || '').toLowerCase().includes(term) ||
                    (v.sku || '').toLowerCase().includes(term)
            )
        );
    }), [products, search, selectedCategoryFilter]);

    function openCreateModal() {
        setEditingProduct(null);
        setForm({
            ...emptyForm,
            categoryId: categories[0]?.id || '',
            variants: [{ ...emptyVariant, barcode: generateBarcode() }]
        });
        setShowModal(true);
    }

    function openEditModal(product: ManagedProduct) {
        setEditingProduct(product);
        setForm({
            name: product.name,
            categoryId: product.categoryId,
            hsn: product.hsn || '',
            taxRate: product.taxRate,
            description: product.description || '',
            variants: product.variants.length
                ? product.variants.map((variant) => ({ ...variant }))
                : [{ ...emptyVariant, barcode: generateBarcode() }]
        });
        setShowModal(true);
    }

    function updateVariant(index: number, patch: Partial<ProductVariantForm>) {
        setForm((current) => ({
            ...current,
            variants: current.variants.map((variant, variantIndex) =>
                variantIndex === index ? { ...variant, ...patch } : variant
            )
        }));
    }

    async function saveProduct() {
        if (!form.name.trim()) {
            toast.error('Product name is required');
            return;
        }
        if (!form.categoryId) {
            toast.error('Please select a category');
            return;
        }
        if (form.variants.length === 0) {
            toast.error('At least one variant is required');
            return;
        }
        for (const [idx, v] of form.variants.entries()) {
            if (!String(v.barcode || '').trim()) {
                toast.error(`Variant #${idx + 1} needs a barcode (use Auto if needed)`);
                return;
            }
            if (Number(v.sellingPrice) <= 0) {
                toast.error(`Variant #${idx + 1} selling price must be greater than 0`);
                return;
            }
        }

        try {
            setSavingProduct(true);
            const payload = {
                ...form,
                name: form.name.trim(),
                hsn: form.hsn.trim() || undefined,
                description: form.description.trim() || undefined,
                taxRate: Number(form.taxRate) || 0,
                variants: form.variants.map((variant, idx) => ({
                    ...variant,
                    sku: variant.sku?.trim() || `${form.name.trim().slice(0, 8).toUpperCase()}-${idx + 1}`,
                    barcode: String(variant.barcode).trim(),
                    size: variant.size?.trim() || '',
                    color: variant.color?.trim() || '',
                    mrp: Number(variant.mrp) || Number(variant.sellingPrice) || 0,
                    sellingPrice: Number(variant.sellingPrice) || 0,
                    costPrice: Number(variant.costPrice) || 0,
                    stock: Number(variant.stock) || 0,
                    minStock: Number(variant.minStock) || 5
                }))
            };

            if (editingProduct) {
                const updated = await productService.updateProduct(editingProduct.id, payload);
                setProducts((current) => current.map((product) => product.id === editingProduct.id ? updated : product));
                toast.success('Product updated');
            } else {
                const created = await productService.createProduct(payload);
                setProducts((current) => [created, ...current]);
                toast.success('Product created');
            }

            setShowModal(false);
            setEditingProduct(null);
            setForm(emptyForm);
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to save product');
        } finally {
            setSavingProduct(false);
        }
    }

    async function confirmDeleteProduct() {
        if (!productToDelete) return;
        try {
            setDeleting(true);
            await productService.deleteProduct(productToDelete.id);
            setProducts((current) => current.filter((product) => product.id !== productToDelete.id));
            toast.success(`"${productToDelete.name}" deleted`);
            setProductToDelete(null);
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to delete product');
        } finally {
            setDeleting(false);
        }
    }

    async function handleCreateCategory() {
        const trimmed = newCategoryName.trim();
        if (!trimmed) {
            toast.error('Enter a category name');
            return;
        }
        try {
            setCreatingCategory(true);
            const created = await productService.createCategory(trimmed);
            setCategories((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
            setNewCategoryName('');
            toast.success(`Category "${created.name}" created`);
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to create category');
        } finally {
            setCreatingCategory(false);
        }
    }

    const activeCategoryName = categories.find((c) => c.id === selectedCategoryFilter)?.name;

    return (
        <div className="flex-1 space-y-4 pb-6 min-w-0 w-full">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                    <h2 className="text-xl sm:text-2xl font-bold tracking-tight">Products</h2>
                    <p className="text-muted-foreground text-xs sm:text-sm">
                        Manage catalogue items, variants, barcodes, and categories.
                    </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                    <Button variant="outline" size="sm" onClick={() => void loadData()} disabled={loading}>
                        <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
                    </Button>
                    <Button onClick={openCreateModal} className="shrink-0">
                        <Plus className="mr-2 h-4 w-4" />
                        Add Product
                    </Button>
                </div>
            </div>

            <Card>
                <CardContent className="p-3 sm:p-4 space-y-2.5">
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                        <div className="relative flex-1 min-w-0">
                            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                            <input
                                type="text"
                                placeholder="Search name, barcode, SKU, or HSN..."
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                                className="w-full h-9 rounded-md border border-input bg-background pl-8 pr-8 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            />
                            {search && (
                                <button
                                    type="button"
                                    aria-label="Clear search"
                                    onClick={() => setSearch('')}
                                    className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground"
                                >
                                    <X className="h-4 w-4" />
                                </button>
                            )}
                        </div>
                        <select
                            value={selectedCategoryFilter}
                            onChange={(e) => setSelectedCategoryFilter(e.target.value)}
                            className="h-9 rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
                        >
                            <option value="ALL">All Categories ({categories.length})</option>
                            {categories.map((cat) => (
                                <option key={cat.id} value={cat.id}>
                                    {cat.name} ({cat._count?.products ?? 0})
                                </option>
                            ))}
                        </select>
                        <Button
                            type="button"
                            variant="outline"
                            className="h-9 px-4 w-full sm:w-auto shrink-0"
                            onClick={() => setShowCategoriesModal(true)}
                        >
                            <Tag className="mr-2 h-4 w-4" />
                            Manage Categories
                        </Button>
                    </div>
                    {selectedCategoryFilter !== 'ALL' && (
                        <div className="flex items-center gap-2 text-xs">
                            <span className="text-muted-foreground">Filtered by category:</span>
                            <Badge variant="secondary" className="gap-1">
                                {activeCategoryName || 'Selected'}
                                <button
                                    type="button"
                                    aria-label="Clear category filter"
                                    onClick={() => setSelectedCategoryFilter('ALL')}
                                    className="hover:text-destructive ml-0.5"
                                >
                                    <X className="h-3 w-3" />
                                </button>
                            </Badge>
                        </div>
                    )}
                </CardContent>
            </Card>

            {/* Mobile Card List */}
            <div className="md:hidden space-y-3">
                {loading ? (
                    <Card>
                        <CardContent className="p-8 text-center text-sm text-muted-foreground">Loading...</CardContent>
                    </Card>
                ) : filteredProducts.length > 0 ? (
                    filteredProducts.map((product) => {
                        const primaryVariant = product.variants[0];
                        const totalStock = product.variants.reduce((sum, variant) => sum + Number(variant.stock || 0), 0);
                        return (
                            <Card key={product.id} className="overflow-hidden">
                                <CardContent className="p-4 space-y-3">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="min-w-0">
                                            <h3 className="font-semibold text-sm leading-snug break-words">{product.name}</h3>
                                            <p className="text-xs text-muted-foreground mt-0.5">
                                                {product.variants.length} Variant{product.variants.length === 1 ? '' : 's'}
                                                {primaryVariant?.barcode ? ` · ${primaryVariant.barcode}` : ''}
                                            </p>
                                        </div>
                                        <Badge variant="secondary" className="font-normal text-xs shrink-0">
                                            {product.category?.name || 'None'}
                                        </Badge>
                                    </div>

                                    <div className="flex items-center justify-between pt-2 border-t text-sm">
                                        <div className="flex items-center gap-4">
                                            <div>
                                                <span className="text-[11px] text-muted-foreground block">Stock</span>
                                                <span className={cn('font-semibold', totalStock <= 5 ? 'text-rose-500' : 'text-emerald-600')}>
                                                    {totalStock}
                                                </span>
                                            </div>
                                            <div>
                                                <span className="text-[11px] text-muted-foreground block">Price</span>
                                                <span className="font-semibold">
                                                    {formatCurrency(primaryVariant?.sellingPrice || 0)}
                                                </span>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-1.5">
                                            <Button variant="outline" size="sm" className="h-8" onClick={() => openEditModal(product)}>
                                                <Edit className="mr-1.5 h-3.5 w-3.5" />
                                                Edit
                                            </Button>
                                            <Button
                                                variant="ghost"
                                                size="icon"
                                                aria-label={`Delete ${product.name}`}
                                                className="h-8 w-8 text-rose-500 hover:text-rose-600"
                                                onClick={() => setProductToDelete(product)}
                                            >
                                                <Trash2 className="h-4 w-4" />
                                            </Button>
                                        </div>
                                    </div>
                                </CardContent>
                            </Card>
                        );
                    })
                ) : (
                    <Card>
                        <CardContent className="p-8 text-center text-sm text-muted-foreground">No products found</CardContent>
                    </Card>
                )}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block rounded-md border bg-card overflow-hidden">
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead className="w-[36%]">Product Details</TableHead>
                            <TableHead>Category</TableHead>
                            <TableHead>Barcode / SKU</TableHead>
                            <TableHead className="text-center">GST / HSN</TableHead>
                            <TableHead className="text-right">Stock</TableHead>
                            <TableHead className="text-right">Unit Price</TableHead>
                            <TableHead className="text-right">Actions</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {loading ? (
                            <TableRow>
                                <TableCell colSpan={7} className="h-24 text-center">Loading...</TableCell>
                            </TableRow>
                        ) : filteredProducts.length > 0 ? (
                            filteredProducts.map((product) => {
                                const primaryVariant = product.variants[0];
                                const totalStock = product.variants.reduce((sum, variant) => sum + Number(variant.stock || 0), 0);
                                return (
                                    <TableRow key={product.id}>
                                        <TableCell>
                                            <div className="flex flex-col">
                                                <span className="font-medium text-sm">{product.name}</span>
                                                <span className="text-xs text-muted-foreground mt-0.5">
                                                    {product.variants.length} Variant{product.variants.length === 1 ? '' : 's'}
                                                </span>
                                            </div>
                                        </TableCell>
                                        <TableCell>
                                            <Badge variant="secondary" className="font-normal text-xs">
                                                {product.category?.name || 'None'}
                                            </Badge>
                                        </TableCell>
                                        <TableCell>
                                            <span className="text-sm text-muted-foreground font-mono">
                                                {primaryVariant?.barcode || primaryVariant?.sku || 'N/A'}
                                            </span>
                                        </TableCell>
                                        <TableCell className="text-center text-xs text-muted-foreground">
                                            {product.taxRate ?? 5}%{product.hsn ? ` · ${product.hsn}` : ''}
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <span className={cn('text-sm font-medium', totalStock <= 5 ? 'text-rose-500' : 'text-emerald-600')}>
                                                {totalStock}
                                            </span>
                                        </TableCell>
                                        <TableCell className="text-right font-medium">
                                            {formatCurrency(primaryVariant?.sellingPrice || 0)}
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <div className="flex justify-end space-x-1">
                                                <Button variant="ghost" size="sm" onClick={() => openEditModal(product)}>
                                                    Edit
                                                </Button>
                                                <Button
                                                    variant="ghost"
                                                    size="icon"
                                                    aria-label={`Delete ${product.name}`}
                                                    className="h-8 w-8 text-rose-500 hover:text-rose-600"
                                                    onClick={() => setProductToDelete(product)}
                                                >
                                                    <Trash2 className="h-4 w-4" />
                                                </Button>
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                );
                            })
                        ) : (
                            <TableRow>
                                <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                                    No products found
                                </TableCell>
                            </TableRow>
                        )}
                    </TableBody>
                </Table>
            </div>

            {/* Add / Edit Product Dialog */}
            <Dialog open={showModal} onOpenChange={(open) => { if (!savingProduct) setShowModal(open); }}>
                <DialogContent className="max-w-3xl">
                    <DialogHeader>
                        <DialogTitle>{editingProduct ? 'Edit Product' : 'Add New Product'}</DialogTitle>
                        <DialogDescription>
                            Enter product details, GST settings, and size/color variants.
                        </DialogDescription>
                    </DialogHeader>

                    <div className="space-y-4 py-2 max-h-[65vh] overflow-y-auto pr-1">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                            <div className="space-y-1.5">
                                <Label>Product Name *</Label>
                                <Input
                                    placeholder="e.g. Classic Cotton Shirt"
                                    value={form.name}
                                    onChange={(e) => setForm((current) => ({ ...current, name: e.target.value }))}
                                />
                            </div>
                            <div className="space-y-1.5">
                                <Label>Category *</Label>
                                <select
                                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                    value={form.categoryId}
                                    onChange={(e) => setForm((current) => ({ ...current, categoryId: e.target.value }))}
                                >
                                    <option value="">Select Category</option>
                                    {categories.map((category) => (
                                        <option key={category.id} value={category.id}>{category.name}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="space-y-1.5">
                                <Label>HSN Code</Label>
                                <Input
                                    placeholder="e.g. 6205"
                                    value={form.hsn}
                                    onChange={(e) => setForm((current) => ({ ...current, hsn: e.target.value }))}
                                />
                            </div>
                            <div className="space-y-1.5">
                                <Label>GST Slab (%)</Label>
                                <select
                                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                    value={form.taxRate}
                                    onChange={(e) => setForm((current) => ({ ...current, taxRate: Number(e.target.value) }))}
                                >
                                    {[0, 5, 12, 18, 28].map((rate) => (
                                        <option key={rate} value={rate}>{rate}% GST</option>
                                    ))}
                                </select>
                            </div>
                        </div>

                        <div className="space-y-3 pt-4 border-t">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <h3 className="text-sm font-semibold">Variants (Sizes / Colors / Pricing)</h3>
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() =>
                                        setForm((current) => ({
                                            ...current,
                                            variants: [...current.variants, { ...emptyVariant, barcode: generateBarcode() }]
                                        }))
                                    }
                                >
                                    <Plus className="h-3.5 w-3.5 mr-1" /> Add Variant
                                </Button>
                            </div>

                            <div className="space-y-3">
                                {form.variants.map((variant, index) => (
                                    <div key={index} className="p-3 bg-muted/40 rounded-xl border space-y-2.5">
                                        <div className="flex items-center justify-between">
                                            <span className="text-xs font-semibold text-muted-foreground">Variant #{index + 1}</span>
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                size="sm"
                                                aria-label="Remove item type"
                                                disabled={form.variants.length <= 1}
                                                className="h-7 px-2 text-rose-500 hover:text-rose-600"
                                                onClick={() =>
                                                    setForm((current) => ({
                                                        ...current,
                                                        variants: current.variants.filter((_, i) => i !== index)
                                                    }))
                                                }
                                            >
                                                <Trash2 className="h-3.5 w-3.5 mr-1" /> Remove
                                            </Button>
                                        </div>
                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                            <div className="col-span-2 space-y-1">
                                                <label className="text-[11px] font-medium">Barcode *</label>
                                                <div className="flex gap-1.5">
                                                    <Input
                                                        className="h-8 text-xs font-mono"
                                                        value={variant.barcode}
                                                        placeholder="Unique barcode"
                                                        onChange={(e) => updateVariant(index, { barcode: e.target.value })}
                                                    />
                                                    <Button
                                                        type="button"
                                                        variant="outline"
                                                        size="sm"
                                                        className="h-8 px-2 text-[11px] shrink-0"
                                                        title="Generate barcode"
                                                        onClick={() => updateVariant(index, { barcode: generateBarcode() })}
                                                    >
                                                        <Wand2 className="h-3 w-3" />
                                                    </Button>
                                                </div>
                                            </div>
                                            <div className="space-y-1">
                                                <label className="text-[11px] font-medium">Size</label>
                                                <Input
                                                    className="h-8 text-xs"
                                                    placeholder="M / L / XL"
                                                    value={variant.size}
                                                    onChange={(e) => updateVariant(index, { size: e.target.value })}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label className="text-[11px] font-medium">Color</label>
                                                <Input
                                                    className="h-8 text-xs"
                                                    placeholder="White / Black"
                                                    value={variant.color}
                                                    onChange={(e) => updateVariant(index, { color: e.target.value })}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label className="text-[11px] font-medium">Selling Price *</label>
                                                <Input
                                                    className="h-8 text-xs"
                                                    type="number"
                                                    min={0}
                                                    placeholder="0"
                                                    value={Number.isNaN(variant.sellingPrice) ? '' : variant.sellingPrice}
                                                    onChange={(e) => updateVariant(index, { sellingPrice: e.target.value === '' ? NaN : Number(e.target.value) })}
                                                    onBlur={() => { if (Number.isNaN(variant.sellingPrice)) updateVariant(index, { sellingPrice: 0 }); }}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label className="text-[11px] font-medium">MRP</label>
                                                <Input
                                                    className="h-8 text-xs"
                                                    type="number"
                                                    min={0}
                                                    placeholder="0"
                                                    value={Number.isNaN(variant.mrp) ? '' : variant.mrp}
                                                    onChange={(e) => updateVariant(index, { mrp: e.target.value === '' ? NaN : Number(e.target.value) })}
                                                    onBlur={() => { if (Number.isNaN(variant.mrp)) updateVariant(index, { mrp: 0 }); }}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label className="text-[11px] font-medium">Stock</label>
                                                <Input
                                                    className="h-8 text-xs"
                                                    type="number"
                                                    min={0}
                                                    placeholder="0"
                                                    value={Number.isNaN(variant.stock) ? '' : variant.stock}
                                                    onChange={(e) => updateVariant(index, { stock: e.target.value === '' ? NaN : Number(e.target.value) })}
                                                    onBlur={() => { if (Number.isNaN(variant.stock)) updateVariant(index, { stock: 0 }); }}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label className="text-[11px] font-medium">Min Alert Qty</label>
                                                <Input
                                                    className="h-8 text-xs"
                                                    type="number"
                                                    min={0}
                                                    placeholder="0"
                                                    value={Number.isNaN(variant.minStock) ? '' : variant.minStock}
                                                    onChange={(e) => updateVariant(index, { minStock: e.target.value === '' ? NaN : Number(e.target.value) })}
                                                    onBlur={() => { if (Number.isNaN(variant.minStock)) updateVariant(index, { minStock: 0 }); }}
                                                />
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>

                    <DialogFooter>
                        <Button variant="outline" onClick={() => setShowModal(false)} disabled={savingProduct}>
                            Cancel
                        </Button>
                        <Button onClick={() => void saveProduct()} disabled={savingProduct}>
                            {savingProduct ? 'Saving...' : 'Save Product'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Manage Categories Modal */}
            <Dialog open={showCategoriesModal} onOpenChange={setShowCategoriesModal}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Product Categories</DialogTitle>
                        <DialogDescription>
                            Create categories or click a category to filter the product list.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4">
                        <div className="flex gap-2">
                            <Input
                                placeholder="New category name (e.g. Shirts)"
                                value={newCategoryName}
                                onChange={(e) => setNewCategoryName(e.target.value)}
                                onKeyDown={(e) => e.key === 'Enter' && void handleCreateCategory()}
                            />
                            <Button onClick={() => void handleCreateCategory()} disabled={creatingCategory || !newCategoryName.trim()}>
                                {creatingCategory ? 'Adding...' : 'Add'}
                            </Button>
                        </div>

                        <div className="max-h-64 overflow-y-auto divide-y rounded-lg border">
                            {categories.length === 0 ? (
                                <p className="text-xs text-muted-foreground p-6 text-center">No categories found.</p>
                            ) : (
                                categories.map((cat) => (
                                    <div key={cat.id} className="flex items-center justify-between px-3 py-2 text-sm">
                                        <div>
                                            <span className="font-medium">{cat.name}</span>
                                            <span className="text-xs text-muted-foreground ml-2">
                                                ({cat._count?.products ?? 0} items)
                                            </span>
                                        </div>
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            className="h-7 text-xs"
                                            onClick={() => {
                                                setSelectedCategoryFilter(cat.id);
                                                setShowCategoriesModal(false);
                                            }}
                                        >
                                            Filter
                                        </Button>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </DialogContent>
            </Dialog>

            {/* Delete Confirmation Modal */}
            <Dialog open={!!productToDelete} onOpenChange={(open) => { if (!open && !deleting) setProductToDelete(null); }}>
                <DialogContent className="sm:max-w-sm">
                    <DialogHeader>
                        <DialogTitle>Delete Product?</DialogTitle>
                        <DialogDescription>
                            Are you sure you want to deactivate <strong>{productToDelete?.name}</strong>? This removes it from active product listings.
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setProductToDelete(null)} disabled={deleting}>
                            Cancel
                        </Button>
                        <Button variant="destructive" onClick={() => void confirmDeleteProduct()} disabled={deleting}>
                            {deleting ? 'Deleting...' : 'Delete Product'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
