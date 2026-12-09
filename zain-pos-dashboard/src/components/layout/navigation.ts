import {
    Bell,
    Boxes,
    BarChart3,
    Briefcase,
    ClipboardList,
    Cog,
    HandCoins,
    Home,
    Megaphone,
    MessageCircle,
    History,
    PackageSearch,
    ShieldCheck,
    Users,
    UserRoundSearch,
    ShoppingBag,
    Wallet
} from 'lucide-react';

export const navigation = [
    { name: 'Home', href: '/', icon: Home, shortLabel: 'Home' },
    { name: 'Sales', href: '/sales', icon: ShoppingBag, shortLabel: 'Sales' },
    { name: 'Cash Drawer', href: '/cash-drawer', icon: Wallet, shortLabel: 'Drawer' },
    { name: 'Notifications', href: '/notifications', icon: Bell, shortLabel: 'Alerts' },
    { name: 'Stock', href: '/inventory', icon: Boxes, shortLabel: 'Stock' },
    { name: 'Products', href: '/products', icon: PackageSearch, shortLabel: 'Products' },
    { name: 'Customers', href: '/customers', icon: UserRoundSearch, shortLabel: 'Customers' },
    { name: 'Social Auto-Post', href: '/social', icon: Megaphone, shortLabel: 'Social' },
    { name: 'WA Inbox', href: '/whatsapp-inbox', icon: MessageCircle, shortLabel: 'Inbox' },
    { name: 'Broadcast Logs', href: '/broadcast-logs', icon: History, shortLabel: 'Logs' },
    { name: 'Reports', href: '/reports', icon: BarChart3, shortLabel: 'Reports' },
    { name: 'AI Manager', href: '/manager', icon: Briefcase, shortLabel: 'Manager' },
    { name: 'Future Sales', href: '/forecasting', icon: HandCoins, shortLabel: 'Forecast' },
    { name: 'Users', href: '/users', icon: Users, shortLabel: 'Users' },
    { name: 'Access', href: '/permissions', icon: ShieldCheck, shortLabel: 'Access' },
    { name: 'Settings', href: '/settings', icon: Cog, shortLabel: 'Settings' },
    { name: 'History Logs', href: '/activity', icon: ClipboardList, shortLabel: 'Logs' }
] as const;
