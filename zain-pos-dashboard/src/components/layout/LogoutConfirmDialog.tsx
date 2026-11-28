import { useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';

interface LogoutConfirmDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
}

/**
 * In-app confirmation modal before ending the dashboard session.
 */
export function LogoutConfirmDialog({ open, onOpenChange }: LogoutConfirmDialogProps) {
    const { logout } = useAuth();
    const navigate = useNavigate();

    const handleConfirm = () => {
        onOpenChange(false);
        logout();
        navigate('/login', { replace: true });
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-sm">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2 text-base">
                        <LogOut className="h-4 w-4 text-rose-600" />
                        Sign Out
                    </DialogTitle>
                    <DialogDescription>
                        Are you sure you want to sign out of Zain POS Owner Monitor?
                    </DialogDescription>
                </DialogHeader>
                <DialogFooter className="gap-2 sm:gap-2">
                    <Button variant="outline" onClick={() => onOpenChange(false)}>
                        Cancel
                    </Button>
                    <Button variant="destructive" onClick={handleConfirm}>
                        Sign Out
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
