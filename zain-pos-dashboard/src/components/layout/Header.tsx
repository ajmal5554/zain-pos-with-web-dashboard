import { useAuth } from '@/contexts/AuthContext';
import { NotificationBell } from '@/components/notifications/NotificationBell';

interface HeaderProps {
    title: string;
}

export function Header({ title }: HeaderProps) {
    const { user } = useAuth();

    return (
        <header className="sticky top-0 z-30 flex h-14 items-center gap-4 border-b bg-background px-4 lg:h-[60px] lg:px-6">
            <div className="flex bg-transparent items-center gap-4 w-full justify-between">
                <div className="flex items-center gap-4">
                    <h1 className="text-xl font-semibold leading-none tracking-tight">
                        {title}
                    </h1>
                </div>

                <div className="flex items-center gap-4">
                    <NotificationBell />

                    <div
                        title={user?.name || user?.username}
                        className="hidden sm:flex items-center justify-center h-8 w-8 rounded-full border bg-muted text-sm font-medium"
                    >
                        {(user?.name || user?.username)?.charAt(0).toUpperCase()}
                    </div>
                </div>
            </div>
        </header>
    );
}
