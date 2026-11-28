import {
    Boxes,
    BarChart3,
    ClipboardList,
    Cog,
    HandCoins,
    Home,
    PackageSearch,
    ShieldCheck,
    Share2,
    Users,
    UserRoundSearch,
    ShoppingBag,
    Vault
} from 'lucide-react';

export const navigation = [
    { name: 'Home', href: '/', icon: Home, shortLabel: 'Home' },
    { name: 'Sales', href: '/sales', icon: ShoppingBag, shortLabel: 'Sales' },
    { name: 'Cash Drawer', href: '/cash-drawer', icon: Vault, shortLabel: 'Drawer' },
    { name: 'Stock', href: '/inventory', icon: Boxes, shortLabel: 'Stock' },
    { name: 'Products', href: '/products', icon: PackageSearch, shortLabel: 'Products' },
    { name: 'Customers', href: '/customers', icon: UserRoundSearch, shortLabel: 'Customers' },
    { name: 'Social Auto-Post', href: '/social', icon: Share2, shortLabel: 'Social' },
    { name: 'Reports', href: '/reports', icon: BarChart3, shortLabel: 'Reports' },
    { name: 'Future Sales', href: '/forecasting', icon: HandCoins, shortLabel: 'Forecast' },
    { name: 'Users', href: '/users', icon: Users, shortLabel: 'Users' },
    { name: 'Access', href: '/permissions', icon: ShieldCheck, shortLabel: 'Access' },
    { name: 'Settings', href: '/settings', icon: Cog, shortLabel: 'Settings' },
    { name: 'History Logs', href: '/activity', icon: ClipboardList, shortLabel: 'Logs' }
] as const;
