import { useEffect, useRef } from 'react';
import { LogOut, Loader2 } from 'lucide-react';

export default function SignOutModal({
    isOpen = false,
    isSigningOut = false,
    userInitials = 'AU',
    userName = 'Authorized User',
    userEmail = '',
    roleDisplayName = 'Authorized User',
    onCancel,
    onConfirm
}) {
    const dialogRef = useRef(null);
    const signOutBtnRef = useRef(null);

    useEffect(() => {
        if (!isOpen) return;
        const prevOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';

        const focusTimer = setTimeout(() => {
            signOutBtnRef.current?.focus();
        }, 15);

        const handleKeyDown = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                if (!isSigningOut) onCancel?.();
                return;
            }
            if (e.key === 'Tab' && dialogRef.current) {
                const focusable = Array.from(
                    dialogRef.current.querySelectorAll('button:not([disabled])')
                );
                if (focusable.length === 0) return;
                const first = focusable[0];
                const last = focusable[focusable.length - 1];
                if (e.shiftKey && document.activeElement === first) {
                    e.preventDefault();
                    last.focus();
                } else if (!e.shiftKey && document.activeElement === last) {
                    e.preventDefault();
                    first.focus();
                }
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => {
            clearTimeout(focusTimer);
            document.removeEventListener('keydown', handleKeyDown);
            document.body.style.overflow = prevOverflow;
        };
    }, [isOpen, isSigningOut, onCancel]);

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 font-sans animate-in fade-in duration-150">
            {/* Backdrop */}
            <div
                className="fixed inset-0 bg-black/60 backdrop-blur-[1px]"
                onClick={() => {
                    if (!isSigningOut) onCancel?.();
                }}
                aria-hidden="true"
            />

            {/* Alert Dialog Card */}
            <div
                ref={dialogRef}
                role="alertdialog"
                aria-modal="true"
                aria-labelledby="signout-modal-title"
                aria-describedby="signout-modal-desc"
                className="relative z-10 w-full max-w-sm bg-card-bg border border-border rounded-2xl shadow-2xl p-6 text-center space-y-4 animate-in zoom-in-95 duration-150"
            >
                <div className="w-12 h-12 rounded-full bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
                    <LogOut size={22} />
                </div>

                <div className="space-y-1">
                    <h2
                        id="signout-modal-title"
                        className="text-base font-extrabold text-text-main tracking-tight"
                    >
                        Sign out of PolySack ERP?
                    </h2>
                    <p
                        id="signout-modal-desc"
                        className="text-xs text-text-muted"
                    >
                        You will need to log in again to continue.
                    </p>
                </div>

                {/* User Chip */}
                <div className="flex items-center gap-3 p-3 rounded-xl bg-app-bg border border-border text-left">
                    <div className="w-9 h-9 rounded-full bg-primary text-sidebar-bg font-extrabold text-xs flex items-center justify-center shrink-0">
                        {userInitials}
                    </div>
                    <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-bold text-text-main truncate">
                                {userName}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/20 text-[9.5px] font-bold uppercase tracking-wider shrink-0">
                                {roleDisplayName}
                            </span>
                        </div>
                        {userEmail && (
                            <p className="text-[11px] font-mono text-text-muted truncate mt-0.5">
                                {userEmail}
                            </p>
                        )}
                    </div>
                </div>

                {/* Actions */}
                <div className="flex flex-col-reverse sm:flex-row items-center gap-2.5 pt-1">
                    <button
                        type="button"
                        disabled={isSigningOut}
                        onClick={onCancel}
                        className="w-full sm:flex-1 px-4 py-2.5 border border-border bg-card-bg hover:bg-app-bg text-text-main font-semibold rounded-xl text-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                        Cancel
                    </button>
                    <button
                        ref={signOutBtnRef}
                        type="button"
                        disabled={isSigningOut}
                        onClick={onConfirm}
                        className="w-full sm:flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-extrabold rounded-xl text-xs transition-colors shadow-xs cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                        {isSigningOut ? (
                            <>
                                <Loader2 size={14} className="animate-spin" />
                                <span>Signing out...</span>
                            </>
                        ) : (
                            <>
                                <LogOut size={14} />
                                <span>Sign Out</span>
                            </>
                        )}
                    </button>
                </div>
            </div>
        </div>
    );
}
