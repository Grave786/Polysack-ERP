import { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
    CheckCircle2,
    ChevronRight,
    Clock,
    FileText,
    ShoppingCart,
    Package,
    ClipboardList,
    AlertTriangle,
    RefreshCw,
    Info,
    ArrowRight
} from 'lucide-react';
import axiosInstance from '../../api/axiosInstance';
import { useAuthStore } from '../../store/authStore';
import { hasApprovalPermission, isTenantAdmin, checkIsSuperAdmin } from '../../utils/permissionUtils';
import { formatDateTime } from '../../utils/dateUtils';
import ApprovalItemModal from '../approvals/ApprovalItemModal';
import toast from 'react-hot-toast';

export const PENDING_APPROVAL_WARN_HOURS = 24;
export const PENDING_APPROVAL_ALERT_HOURS = 72;

const POLL_INTERVAL_MS = 60000;

const TYPE_META = {
    WO: { label: 'Work Orders', short: 'WO', icon: ClipboardList, chipClass: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
    PO: { label: 'Purchase Orders', short: 'PO', icon: ShoppingCart, chipClass: 'bg-sky-50 text-sky-700 border-sky-200' },
    SO: { label: 'Sales Orders', short: 'SO', icon: Package, chipClass: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
    NSL: { label: 'Order Enquiries', short: 'NSL', icon: FileText, chipClass: 'bg-purple-50 text-purple-700 border-purple-200' },
    CONTINUATION_WO: { label: 'Continuation WOs', short: 'CONT WO', icon: ClipboardList, chipClass: 'bg-amber-50 text-amber-700 border-amber-200' }
};

function getHoursElapsed(dateVal) {
    if (!dateVal) return 0;
    const ms = Date.now() - new Date(dateVal).getTime();
    return Math.max(0, ms / (1000 * 60 * 60));
}

function formatWaitingDuration(dateVal) {
    if (!dateVal) return 'Waiting just now';
    const hours = getHoursElapsed(dateVal);
    if (hours < 1) {
        const mins = Math.max(1, Math.floor(hours * 60));
        return `Waiting ${mins}m`;
    }
    if (hours < 24) {
        const wholeHours = Math.floor(hours);
        return `Waiting ${wholeHours}h`;
    }
    const days = Math.floor(hours / 24);
    return `Waiting ${days} day${days === 1 ? '' : 's'}`;
}

function formatOldestAge(dateVal) {
    if (!dateVal) return '-';
    const hours = getHoursElapsed(dateVal);
    if (hours < 1) {
        const mins = Math.max(1, Math.floor(hours * 60));
        return `${mins} min${mins === 1 ? '' : 's'}`;
    }
    if (hours < 24) {
        const wholeHours = Math.floor(hours);
        return `${wholeHours} hour${wholeHours === 1 ? '' : 's'}`;
    }
    const days = Math.floor(hours / 24);
    return `${days} day${days === 1 ? '' : 's'}`;
}

function getAgingBadgeClasses(hours) {
    if (hours >= PENDING_APPROVAL_ALERT_HOURS) {
        return 'bg-rose-50 text-rose-700 border-rose-200';
    }
    if (hours >= PENDING_APPROVAL_WARN_HOURS) {
        return 'bg-amber-50 text-amber-700 border-amber-200';
    }
    return 'bg-app-bg text-text-muted border-border';
}

export default function PendingApprovalsSection() {
    const user = useAuthStore((state) => state.user);
    const canApprove = hasApprovalPermission(user);
    const isAdmin = isTenantAdmin(user) || checkIsSuperAdmin(user);

    const [selectedType, setSelectedType] = useState('All');
    const [summary, setSummary] = useState({
        total: 0,
        byType: [],
        oldestPendingAt: null,
        items: []
    });
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState(null);

    const [selectedRecord, setSelectedRecord] = useState(null);
    const [loadingItemId, setLoadingItemId] = useState(null);

    const isMountedRef = useRef(true);

    const fetchSummary = useCallback(async (showSpinner = false) => {
        if (!canApprove) return;
        try {
            if (showSpinner) setIsLoading(true);
            setError(null);
            const params = selectedType !== 'All' ? { type: selectedType } : {};
            const res = await axiosInstance.get('/approvals/pending-summary', { params });
            if (isMountedRef.current && res.data?.success) {
                setSummary({
                    total: res.data.total || 0,
                    byType: Array.isArray(res.data.byType) ? res.data.byType : [],
                    oldestPendingAt: res.data.oldestPendingAt || null,
                    items: Array.isArray(res.data.items) ? res.data.items : []
                });
            }
        } catch (err) {
            if (isMountedRef.current) {
                setError(err.response?.data?.message || 'Unable to load pending approvals');
            }
        } finally {
            if (isMountedRef.current) {
                setIsLoading(false);
            }
        }
    }, [canApprove, selectedType]);

    useEffect(() => {
        isMountedRef.current = true;
        if (!canApprove) return;

        fetchSummary(true);

        const interval = setInterval(() => {
            if (!document.hidden) {
                fetchSummary(false);
            }
        }, POLL_INTERVAL_MS);

        const handleFocus = () => {
            if (!document.hidden) {
                fetchSummary(false);
            }
        };

        const handleExternalChange = () => {
            fetchSummary(false);
        };

        window.addEventListener('focus', handleFocus);
        window.addEventListener('approval-count-changed', handleExternalChange);
        window.addEventListener('notification-read', handleExternalChange);

        return () => {
            isMountedRef.current = false;
            clearInterval(interval);
            window.removeEventListener('focus', handleFocus);
            window.removeEventListener('approval-count-changed', handleExternalChange);
            window.removeEventListener('notification-read', handleExternalChange);
        };
    }, [canApprove, fetchSummary]);

    const handleOpenItem = async (item) => {
        if (loadingItemId) return;
        try {
            setLoadingItemId(item.id);
            const res = await axiosInstance.get(`/approvals/${item.id}`);
            if (res.data?.success && res.data?.data) {
                setSelectedRecord(res.data.data);
            } else {
                toast.error('Could not load approval details.');
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to load approval details');
        } finally {
            setLoadingItemId(null);
        }
    };

    if (!canApprove) {
        return null;
    }

    const visibleTypes = summary.byType.filter((t) => t.count > 0);
    const overdueInView = summary.items.filter((i) => getHoursElapsed(i.createdAt) >= PENDING_APPROVAL_ALERT_HOURS).length;
    const viewAllHref = selectedType !== 'All'
        ? `/approvals?type=${encodeURIComponent(selectedType)}`
        : '/approvals';

    return (
        <section
            aria-label="Pending Approvals"
            className="bg-card-bg border border-border rounded-xl p-4 sm:p-5 shadow-xs space-y-3.5"
        >
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="text-sm sm:text-base font-extrabold text-text-main tracking-tight">
                        Pending Approvals
                    </h2>
                    <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full text-xs font-extrabold font-mono bg-amber-100 text-amber-800 border border-amber-300">
                        {summary.total}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-50 text-emerald-700 border border-emerald-200">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        Live
                    </span>
                    <span
                        title="Always shows current pending items"
                        className="inline-flex items-center gap-1 text-[11px] text-text-muted cursor-help"
                    >
                        <Info size={13} />
                        <span className="hidden md:inline">Always shows current pending items</span>
                    </span>
                </div>

                <Link
                    to={viewAllHref}
                    className="inline-flex items-center gap-1 text-xs font-bold text-primary hover:text-primary-dark transition-colors"
                >
                    <span>View all in Approvals</span>
                    <ArrowRight size={13} />
                </Link>
            </div>

            {/* Summary Strip */}
            {!isLoading && !error && summary.total > 0 && (
                <div className="text-xs text-text-muted font-medium flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span>
                        <strong className="text-text-main font-bold">{summary.total}</strong> pending
                    </span>
                    <span>•</span>
                    <span>
                        Oldest waiting <strong className="text-text-main font-bold">{formatOldestAge(summary.oldestPendingAt)}</strong>
                    </span>
                    <span>•</span>
                    <span className={overdueInView > 0 ? 'text-rose-600 font-bold' : ''}>
                        {overdueInView}{summary.total > summary.items.length && overdueInView === summary.items.length ? '+' : ''} overdue
                    </span>
                </div>
            )}

            {/* Type Filter Chips */}
            {!error && visibleTypes.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                    <button
                        type="button"
                        onClick={() => setSelectedType('All')}
                        className={`px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap border transition-colors cursor-pointer ${
                            selectedType === 'All'
                                ? 'bg-primary text-white border-primary'
                                : 'bg-app-bg text-text-muted border-border hover:text-text-main'
                        }`}
                    >
                        All ({summary.total})
                    </button>
                    {visibleTypes.map((entry) => {
                        const meta = TYPE_META[entry.type] || { label: entry.type };
                        const isActive = selectedType === entry.type;
                        return (
                            <button
                                key={entry.type}
                                type="button"
                                onClick={() => setSelectedType(entry.type)}
                                className={`px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap border transition-colors cursor-pointer ${
                                    isActive
                                        ? 'bg-primary text-white border-primary'
                                        : 'bg-app-bg text-text-muted border-border hover:text-text-main'
                                }`}
                            >
                                {meta.label} ({entry.count})
                            </button>
                        );
                    })}
                </div>
            )}

            {/* Body States */}
            {isLoading ? (
                <div className="space-y-2">
                    {[0, 1, 2].map((idx) => (
                        <div
                            key={idx}
                            className="h-14 rounded-xl bg-app-bg border border-border animate-pulse"
                        />
                    ))}
                </div>
            ) : error ? (
                <div className="rounded-xl bg-rose-50/70 border border-rose-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 text-rose-700 text-xs font-semibold">
                        <AlertTriangle size={16} className="shrink-0" />
                        <span>{error}</span>
                    </div>
                    <button
                        type="button"
                        onClick={() => fetchSummary(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-rose-300 text-rose-700 text-xs font-bold hover:bg-rose-50 cursor-pointer self-start sm:self-auto"
                    >
                        <RefreshCw size={12} />
                        <span>Retry</span>
                    </button>
                </div>
            ) : summary.items.length === 0 ? (
                <div className="rounded-xl bg-app-bg border border-border py-7 px-4 text-center space-y-1.5">
                    <div className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-emerald-100 text-emerald-600 mx-auto">
                        <CheckCircle2 size={18} />
                    </div>
                    <p className="text-xs font-bold text-text-main">
                        All caught up. No approvals waiting.
                    </p>
                </div>
            ) : (
                <div className="space-y-2">
                    {summary.items.map((item) => {
                        const meta = TYPE_META[item.type] || {
                            label: item.type,
                            short: item.type,
                            icon: FileText,
                            chipClass: 'bg-slate-100 text-slate-700 border-slate-200'
                        };
                        const TypeIcon = meta.icon;
                        const hoursElapsed = getHoursElapsed(item.createdAt);
                        const agingClass = getAgingBadgeClasses(hoursElapsed);
                        const isRowLoading = loadingItemId === item.id;

                        return (
                            <button
                                key={item.id}
                                type="button"
                                onClick={() => handleOpenItem(item)}
                                disabled={Boolean(loadingItemId)}
                                className="w-full text-left bg-white dark:bg-card-bg hover:bg-app-bg/70 border border-border rounded-xl px-3.5 py-2.5 transition-all flex items-center justify-between gap-3 cursor-pointer shadow-2xs hover:border-primary/40 focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-70"
                            >
                                <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold border shrink-0 ${meta.chipClass}`}>
                                        <TypeIcon size={11} />
                                        <span>{meta.short}</span>
                                    </span>

                                    <span className="font-mono font-extrabold text-xs text-amber-700 shrink-0">
                                        {item.referenceNumber}
                                    </span>

                                    <span className="text-xs font-bold text-text-main truncate max-w-[200px] sm:max-w-[260px]">
                                        {item.party}
                                    </span>

                                    <span className="font-mono text-xs font-bold text-text-main shrink-0">
                                        {item.keyValue}
                                    </span>

                                    <span className="text-[11px] text-text-muted truncate max-w-[140px]">
                                        by {item.requestedBy}
                                    </span>
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                    <span
                                        title={formatDateTime(item.createdAt)}
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${agingClass}`}
                                    >
                                        <Clock size={10} />
                                        <span>{formatWaitingDuration(item.createdAt)}</span>
                                    </span>
                                    <ChevronRight
                                        size={15}
                                        className={`text-text-muted transition-transform ${isRowLoading ? 'animate-pulse text-primary' : ''}`}
                                    />
                                </div>
                            </button>
                        );
                    })}
                </div>
            )}

            {/* Reusable Approval Item Detail Modal */}
            <ApprovalItemModal
                record={selectedRecord}
                onClose={() => setSelectedRecord(null)}
                onDecisionSuccess={() => fetchSummary(false)}
                canDecide={canApprove}
                isAdmin={isAdmin}
                isReadOnly={!isAdmin}
            />
        </section>
    );
}
