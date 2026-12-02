import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
    X, Copy, Check, Info, Lock, ExternalLink, AlertTriangle,
    User, FileText, Calendar, MapPin, Hash, Ruler, Layers, Scale,
    Edit2, ChevronDown, ChevronRight
} from 'lucide-react';
import toast from 'react-hot-toast';
import { formatDate, formatDateTime } from '../../utils/dateUtils';

export const ROLL_STOCK_STATUS_BADGE = {
    IN_STOCK: {
        label: 'In stock',
        cls: 'bg-emerald-100 text-emerald-800 border-emerald-200'
    },
    LOW_STOCK: {
        label: 'Low stock',
        cls: 'bg-amber-100 text-amber-800 border-amber-200'
    },
    OUT_OF_STOCK: {
        label: 'Out of stock',
        cls: 'bg-rose-100 text-rose-800 border-rose-200'
    },
    NOT_RECORDED: {
        label: 'Weight not recorded',
        cls: 'bg-slate-100 text-slate-700 border-slate-300',
        showInfoIcon: true
    },
    DAMAGED: {
        label: 'Damaged',
        cls: 'bg-slate-200 text-slate-700 border-slate-300'
    }
};

export function formatRollKg(val) {
    if (val === null || val === undefined || val === '') return null;
    const n = Number(val);
    if (!Number.isFinite(n)) return null;
    return `${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 3 })} Kg`;
}

export function formatRollKgNumber(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return '0.00';
    return n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
}

export function formatRollMeters(val) {
    if (val === null || val === undefined || val === '') return null;
    const n = Number(val);
    if (!Number.isFinite(n)) return null;
    return `${n.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 1 })} m`;
}

function NotRecordedText({ className = '', children = 'Not recorded' }) {
    return (
        <span className={`italic text-text-muted font-normal ${className}`}>
            {children}
        </span>
    );
}

function formatTimeOnly(dateVal) {
    if (!dateVal) return '';
    const full = formatDateTime(dateVal);
    const parts = full.split(',');
    return parts.length > 1 ? parts[1].trim() : '';
}

const EVENT_TYPE_STYLE = {
    RECEIVED: {
        label: 'Received',
        chip: 'bg-purple-100 text-purple-800 border-purple-200',
        dot: 'bg-purple-500'
    },
    ISSUE: {
        label: 'Issued',
        chip: 'bg-amber-100 text-amber-800 border-amber-200',
        dot: 'bg-amber-500'
    },
    RETURN: {
        label: 'Returned',
        chip: 'bg-blue-100 text-blue-800 border-blue-200',
        dot: 'bg-blue-500'
    },
    WASTAGE: {
        label: 'Wastage',
        chip: 'bg-rose-100 text-rose-800 border-rose-200',
        dot: 'bg-rose-500'
    },
    CONSUMPTION: {
        label: 'Consumed',
        chip: 'bg-slate-100 text-slate-800 border-slate-300',
        dot: 'bg-slate-500'
    },
    CONSUMED: {
        label: 'Consumed',
        chip: 'bg-slate-100 text-slate-800 border-slate-300',
        dot: 'bg-slate-500'
    },
    ADJUSTMENT: {
        label: 'Adjustment',
        chip: 'bg-teal-100 text-teal-800 border-teal-200',
        dot: 'bg-teal-500'
    }
};

export default function RollTraceabilityDrawer({
    roll,
    lifecycle,
    isLoadingLifecycle = false,
    canEditManualRoll = true,
    onClose,
    onEditRoll
}) {
    const drawerRef = useRef(null);
    const previousFocusRef = useRef(null);
    const [copiedCode, setCopiedCode] = useState(false);
    const [expandedRevisionIds, setExpandedRevisionIds] = useState({});

    // Focus management, body scroll lock, Esc close, and focus trap
    useEffect(() => {
        if (!roll) return;
        previousFocusRef.current = document.activeElement;
        const prevOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';

        const focusTimer = setTimeout(() => {
            if (!drawerRef.current) return;
            const focusable = drawerRef.current.querySelectorAll(
                'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
            );
            if (focusable.length > 0) {
                focusable[0].focus();
            } else {
                drawerRef.current.focus();
            }
        }, 10);

        const handleKeyDown = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                onClose?.();
                return;
            }
            if (e.key === 'Tab' && drawerRef.current) {
                const focusable = Array.from(
                    drawerRef.current.querySelectorAll(
                        'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
                    )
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
            if (previousFocusRef.current && typeof previousFocusRef.current.focus === 'function') {
                previousFocusRef.current.focus();
            }
        };
    }, [roll, onClose]);

    if (!roll) return null;

    const isGrn = roll.source === 'GRN' || roll.isReadOnly;
    const origNetKg = Number(roll.netWeightKg ?? roll.netWeight ?? 0);
    const origGrossKg = Number(roll.grossWeightKg ?? roll.grossWeight ?? 0);
    const effectiveOrigKg = origNetKg > 0 ? origNetKg : origGrossKg;
    const origMeters = !roll.lengthNotRecorded ? Number(roll.totalMeters ?? roll.lengthM ?? 0) : 0;

    const hasRecordedWeight = effectiveOrigKg > 0;
    const hasRecordedLength = origMeters > 0;
    const isNotRecorded = roll.stockStatus === 'NOT_RECORDED' || (!hasRecordedWeight && !hasRecordedLength);

    const issuedKg = Number(roll.issuedWeightKg ?? roll.usedWeightKg ?? 0);
    const issuedMeters = Number(roll.issuedLengthM ?? roll.usedMeters ?? 0);
    const returnedKg = Number(roll.returnedKg ?? 0);
    const currentBalanceKg = lifecycle?.currentBalanceKg != null
        ? Number(lifecycle.currentBalanceKg)
        : Number(roll.remainingWeightKg ?? 0);

    const statusBadge = isNotRecorded && roll.stockStatus !== 'DAMAGED'
        ? ROLL_STOCK_STATUS_BADGE.NOT_RECORDED
        : (ROLL_STOCK_STATUS_BADGE[roll.stockStatus] || ROLL_STOCK_STATUS_BADGE.IN_STOCK);

    // Breakdown for stacked bar (only when original weight is recorded)
    const events = Array.isArray(lifecycle?.events) ? lifecycle.events : [];
    const activeWastageKg = events
        .filter((ev) => ev.status !== 'SUPERSEDED' && ev.status !== 'VOIDED' && ev.type === 'WASTAGE')
        .reduce((acc, ev) => acc + Number(ev.quantityKg || 0), 0);
    const remainingBarKg = Math.max(0, Math.min(effectiveOrigKg, currentBalanceKg));
    const wastageBarKg = Math.max(0, Math.min(effectiveOrigKg - remainingBarKg, activeWastageKg));
    const withWoBarKg = Math.max(0, effectiveOrigKg - remainingBarKg - wastageBarKg);

    const pctRemaining = effectiveOrigKg > 0 ? (remainingBarKg / effectiveOrigKg) * 100 : 0;
    const pctWithWo = effectiveOrigKg > 0 ? (withWoBarKg / effectiveOrigKg) * 100 : 0;
    const pctWastage = effectiveOrigKg > 0 ? (wastageBarKg / effectiveOrigKg) * 100 : 0;

    const balanceColorClass = isNotRecorded
        ? 'text-text-muted italic font-semibold text-base'
        : roll.stockStatus === 'OUT_OF_STOCK' || roll.stockStatus === 'DAMAGED'
            ? 'text-rose-600 dark:text-rose-400'
            : roll.stockStatus === 'LOW_STOCK'
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-emerald-700 dark:text-emerald-400';

    const handleCopyCode = async () => {
        const text = roll.rollNo || roll.code || '';
        if (!text) return;
        try {
            await navigator.clipboard.writeText(text);
            setCopiedCode(true);
            toast.success(`Copied "${text}"`);
            setTimeout(() => setCopiedCode(false), 1800);
        } catch {
            toast.error('Unable to copy');
        }
    };

    const toggleRevision = (evId) => {
        setExpandedRevisionIds((prev) => ({ ...prev, [evId]: !prev[evId] }));
    };

    const nonReceivedEvents = events.filter((ev) => ev.type !== 'RECEIVED');
    const neverIssued = !isLoadingLifecycle && nonReceivedEvents.length === 0 && (!roll.consumedByWorkOrders || roll.consumedByWorkOrders.length === 0);

    return (
        <div className="fixed inset-0 z-50 flex justify-end font-sans">
            {/* Backdrop */}
            <div
                className="fixed inset-0 bg-black/50 backdrop-blur-[1px] transition-opacity"
                onClick={onClose}
                aria-hidden="true"
            />

            {/* Drawer Shell */}
            <div
                ref={drawerRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="roll-traceability-title"
                tabIndex={-1}
                style={{ width: 'min(720px, 100vw)' }}
                className="relative z-10 h-full max-w-full bg-card-bg border-l border-border shadow-2xl flex flex-col animate-in slide-in-from-right duration-200 focus:outline-none"
            >
                {/* Sticky Dark Navy Header */}
                <div className="bg-sidebar-bg text-sidebar-text-active px-5 py-4 border-b border-sidebar-hover shrink-0 space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                            <span className="block text-[10px] font-extrabold uppercase tracking-widest text-amber-400">
                                ROLL TRACEABILITY
                            </span>
                            <h2
                                id="roll-traceability-title"
                                className="text-lg sm:text-xl font-extrabold text-white tracking-tight truncate"
                            >
                                Roll {roll.rollNo || roll.code || '-'}
                            </h2>
                            <div className="flex items-center gap-2 flex-wrap text-xs text-sidebar-text">
                                <span className="font-semibold text-white/90 truncate max-w-[380px]">
                                    {roll.materialName || 'Raw Material'}
                                </span>
                                {roll.materialCode && (
                                    <span className="px-1.5 py-0.5 rounded bg-white/10 text-white font-mono text-[10px] font-bold">
                                        {roll.materialCode}
                                    </span>
                                )}
                            </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                            <button
                                type="button"
                                onClick={handleCopyCode}
                                title="Copy roll number"
                                aria-label="Copy roll number"
                                className="p-2 text-sidebar-text hover:text-white hover:bg-sidebar-hover rounded-lg transition-colors cursor-pointer"
                            >
                                {copiedCode ? <Check size={16} className="text-emerald-400" /> : <Copy size={16} />}
                            </button>
                            <button
                                type="button"
                                onClick={onClose}
                                title="Close drawer"
                                aria-label="Close drawer"
                                className="p-2 text-sidebar-text hover:text-white hover:bg-sidebar-hover rounded-lg transition-colors cursor-pointer"
                            >
                                <X size={18} />
                            </button>
                        </div>
                    </div>

                    {/* Chips Row */}
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold border ${statusBadge.cls}`}>
                            {statusBadge.showInfoIcon && <Info size={11} />}
                            <span>{statusBadge.label}</span>
                        </span>

                        {isGrn ? (
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/10 text-white border border-white/15 text-[10.5px] font-semibold">
                                <Link
                                    to="/procurement?tab=grns"
                                    className="inline-flex items-center gap-1 hover:underline font-mono"
                                >
                                    <span>From {roll.grnNumber || 'GRN'}</span>
                                    <ExternalLink size={10} />
                                </Link>
                                <span className="text-white/40">•</span>
                                <span className="inline-flex items-center gap-0.5 text-amber-300 font-bold">
                                    <Lock size={10} />
                                    <span>Read-only</span>
                                </span>
                            </div>
                        ) : (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-purple-500/20 text-purple-200 border border-purple-400/30 text-[10.5px] font-bold">
                                Manual
                            </span>
                        )}

                        {roll.code && (
                            <span className="px-2 py-0.5 rounded bg-white/10 text-sidebar-text font-mono text-[10.5px] font-semibold">
                                {roll.code}
                            </span>
                        )}
                    </div>
                </div>

                {/* Scrollable Body */}
                <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
                    {/* Data Completeness Banner */}
                    {(isNotRecorded || roll.isIncomplete) && (
                        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="flex items-start gap-2.5">
                                <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
                                <p className="text-xs font-semibold leading-relaxed">
                                    Weight and length were not recorded for this roll, so stock cannot be tracked.{isGrn ? ' Update them in the GRN.' : ''}
                                </p>
                            </div>
                            {isGrn ? (
                                <Link
                                    to="/procurement?tab=grns"
                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-bold text-[11px] shrink-0 transition-colors"
                                >
                                    <span>Open GRN</span>
                                    <ExternalLink size={12} />
                                </Link>
                            ) : (
                                canEditManualRoll && onEditRoll && (
                                    <button
                                        type="button"
                                        onClick={() => onEditRoll(roll)}
                                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-bold text-[11px] shrink-0 transition-colors cursor-pointer"
                                    >
                                        <Edit2 size={12} />
                                        <span>Edit roll</span>
                                    </button>
                                )
                            )}
                        </div>
                    )}

                    {/* Summary Cards (2x2 mobile, 4-across wide) + Stacked Bar */}
                    <div className="space-y-3">
                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                            {/* Original */}
                            <div className="p-3 rounded-xl bg-app-bg border border-border space-y-1">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-text-muted block">
                                    Original
                                </span>
                                <div className="font-mono font-extrabold text-sm text-text-main tabular-nums">
                                    {hasRecordedWeight ? formatRollKg(effectiveOrigKg) : <NotRecordedText />}
                                </div>
                                <div className="font-mono text-[11px] text-text-muted tabular-nums">
                                    {hasRecordedLength ? formatRollMeters(origMeters) : <NotRecordedText />}
                                </div>
                                <span className="text-[10px] text-text-muted block pt-0.5">Initial intake</span>
                            </div>

                            {/* Issued */}
                            <div className="p-3 rounded-xl bg-app-bg border border-border space-y-1">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-text-muted block">
                                    Issued
                                </span>
                                <div className="font-mono font-extrabold text-sm text-text-main tabular-nums">
                                    {hasRecordedWeight || issuedKg > 0 ? formatRollKg(issuedKg) : <NotRecordedText />}
                                </div>
                                <div className="font-mono text-[11px] text-text-muted tabular-nums">
                                    {hasRecordedLength || issuedMeters > 0 ? formatRollMeters(issuedMeters) : <NotRecordedText />}
                                </div>
                                <span className="text-[10px] text-text-muted block pt-0.5">To Work Orders</span>
                            </div>

                            {/* Returned */}
                            <div className="p-3 rounded-xl bg-app-bg border border-border space-y-1">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-text-muted block">
                                    Returned
                                </span>
                                <div className="font-mono font-extrabold text-sm text-text-main tabular-nums">
                                    {hasRecordedWeight || returnedKg > 0 ? formatRollKg(returnedKg) : <NotRecordedText />}
                                </div>
                                <span className="text-[10px] text-text-muted block pt-0.5">Back to store</span>
                            </div>

                            {/* Current Balance */}
                            <div className="p-3 rounded-xl bg-white dark:bg-card-bg border border-border shadow-2xs space-y-1">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-text-muted block">
                                    Current Balance
                                </span>
                                <div className={`font-mono font-black text-lg sm:text-xl leading-tight tabular-nums ${balanceColorClass}`}>
                                    {hasRecordedWeight ? formatRollKg(currentBalanceKg) : <NotRecordedText className="text-sm" />}
                                </div>
                                <span className="text-[10px] text-text-muted block pt-0.5">
                                    {hasRecordedLength
                                        ? `${formatRollMeters(roll.remainingLengthM ?? roll.remainingMeters ?? 0)} left`
                                        : 'Available in store'}
                                </span>
                            </div>
                        </div>

                        {/* Stacked Progress Bar (hidden when original weight is not recorded) */}
                        {hasRecordedWeight && (
                            <div className="p-3 rounded-xl bg-app-bg border border-border space-y-2">
                                <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden flex">
                                    {pctRemaining > 0 && (
                                        <div
                                            style={{ width: `${pctRemaining}%` }}
                                            className="bg-emerald-500 h-full transition-all"
                                            title={`Remaining: ${formatRollKg(remainingBarKg)} (${pctRemaining.toFixed(1)}%)`}
                                        />
                                    )}
                                    {pctWithWo > 0 && (
                                        <div
                                            style={{ width: `${pctWithWo}%` }}
                                            className="bg-amber-500 h-full transition-all"
                                            title={`With Work Orders / Unreconciled: ${formatRollKg(withWoBarKg)} (${pctWithWo.toFixed(1)}%)`}
                                        />
                                    )}
                                    {pctWastage > 0 && (
                                        <div
                                            style={{ width: `${pctWastage}%` }}
                                            className="bg-rose-500 h-full transition-all"
                                            title={`Wastage: ${formatRollKg(wastageBarKg)} (${pctWastage.toFixed(1)}%)`}
                                        />
                                    )}
                                </div>
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums text-text-muted">
                                    <span className="inline-flex items-center gap-1.5">
                                        <span className="w-2 h-2 rounded-full bg-emerald-500" />
                                        <span>Remaining: <strong className="text-text-main">{formatRollKg(remainingBarKg)}</strong> ({pctRemaining.toFixed(0)}%)</span>
                                    </span>
                                    <span className="inline-flex items-center gap-1.5">
                                        <span className="w-2 h-2 rounded-full bg-amber-500" />
                                        <span>With WOs: <strong className="text-text-main">{formatRollKg(withWoBarKg)}</strong> ({pctWithWo.toFixed(0)}%)</span>
                                    </span>
                                    <span className="inline-flex items-center gap-1.5">
                                        <span className="w-2 h-2 rounded-full bg-rose-500" />
                                        <span>Wastage: <strong className="text-text-main">{formatRollKg(wastageBarKg)}</strong> ({pctWastage.toFixed(0)}%)</span>
                                    </span>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Receipt & Specification Card */}
                    <div className="space-y-2">
                        <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-text-muted">
                            Receipt &amp; Specification
                        </h3>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-white dark:bg-card-bg border border-border rounded-xl p-4 shadow-2xs">
                            <div>
                                <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold text-text-muted mb-0.5">
                                    <User size={11} /> Supplier
                                </span>
                                <div className="font-semibold text-text-main">
                                    {roll.supplierName ? roll.supplierName : <NotRecordedText />}
                                </div>
                            </div>

                            <div>
                                <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold text-text-muted mb-0.5">
                                    <FileText size={11} /> GRN
                                </span>
                                <div className="font-mono font-semibold text-text-main">
                                    {isGrn && roll.grnNumber ? (
                                        <Link to="/procurement?tab=grns" className="text-primary hover:underline inline-flex items-center gap-1">
                                            <span>{roll.grnNumber}</span>
                                            <ExternalLink size={11} />
                                        </Link>
                                    ) : isGrn ? (
                                        <NotRecordedText />
                                    ) : (
                                        <span>Manual Intake</span>
                                    )}
                                </div>
                            </div>

                            <div>
                                <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold text-text-muted mb-0.5">
                                    <Calendar size={11} /> Received Date
                                </span>
                                <div className="font-mono font-semibold text-text-main">
                                    {roll.receivedDate ? (
                                        <>
                                            <span>{formatDate(roll.receivedDate)}</span>
                                            {roll.daysInStock != null && (
                                                <span className="text-text-muted font-sans font-normal ml-1.5">
                                                    ({roll.daysInStock} day{roll.daysInStock === 1 ? '' : 's'} in stock)
                                                </span>
                                            )}
                                        </>
                                    ) : (
                                        <NotRecordedText />
                                    )}
                                </div>
                            </div>

                            <div>
                                <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold text-text-muted mb-0.5">
                                    <MapPin size={11} /> Location
                                </span>
                                <div className="font-semibold text-text-main">
                                    {roll.locationName ? roll.locationName : <NotRecordedText />}
                                </div>
                            </div>

                            <div>
                                <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold text-text-muted mb-0.5">
                                    <Hash size={11} /> Batch / Lot No.
                                </span>
                                <div className="font-mono font-semibold text-text-main">
                                    {roll.batchLotNo ? roll.batchLotNo : <NotRecordedText />}
                                </div>
                            </div>

                            <div>
                                <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold text-text-muted mb-0.5">
                                    <Ruler size={11} /> Width (in)
                                </span>
                                <div className="font-mono font-semibold text-text-main tabular-nums">
                                    {roll.widthIn != null && Number(roll.widthIn) > 0 ? `${roll.widthIn}"` : <NotRecordedText />}
                                </div>
                            </div>

                            <div>
                                <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold text-text-muted mb-0.5">
                                    <Layers size={11} /> Fabric Average
                                </span>
                                <div className="font-mono font-semibold text-text-main tabular-nums">
                                    {roll.fabricAverage != null && roll.fabricAverage !== '' ? roll.fabricAverage : <NotRecordedText />}
                                </div>
                            </div>

                            <div>
                                <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold text-text-muted mb-0.5">
                                    <Ruler size={11} /> Original Length
                                </span>
                                <div className="font-mono font-semibold text-text-main tabular-nums">
                                    {hasRecordedLength ? formatRollMeters(origMeters) : <NotRecordedText />}
                                </div>
                            </div>

                            <div>
                                <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold text-text-muted mb-0.5">
                                    <Scale size={11} /> Gross Weight
                                </span>
                                <div className="font-mono font-semibold text-text-main tabular-nums">
                                    {origGrossKg > 0 ? formatRollKg(origGrossKg) : <NotRecordedText />}
                                </div>
                            </div>

                            <div>
                                <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold text-text-muted mb-0.5">
                                    <Scale size={11} /> Net Weight
                                </span>
                                <div className="font-mono font-semibold text-text-main tabular-nums">
                                    {origNetKg > 0 ? formatRollKg(origNetKg) : <NotRecordedText />}
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Lifecycle & Running Balance Vertical Timeline */}
                    <div className="space-y-3">
                        <div className="flex items-center justify-between">
                            <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-text-muted">
                                Lifecycle &amp; Running Balance
                            </h3>
                            {hasRecordedWeight && (
                                <span className="font-mono text-[11px] font-bold text-text-main tabular-nums">
                                    Balance: {formatRollKg(currentBalanceKg)}
                                </span>
                            )}
                        </div>

                        {isLoadingLifecycle ? (
                            <div className="p-4 rounded-xl bg-app-bg border border-border text-center text-text-muted">
                                Loading roll lifecycle...
                            </div>
                        ) : events.length > 0 ? (
                            <div className="relative pl-5 space-y-3 before:content-[''] before:absolute before:left-[7px] before:top-2 before:bottom-2 before:w-0.5 before:bg-border">
                                {events.map((ev) => {
                                    const style = EVENT_TYPE_STYLE[ev.type] || {
                                        label: ev.type,
                                        chip: 'bg-slate-100 text-slate-800 border-slate-200',
                                        dot: 'bg-slate-400'
                                    };
                                    const isVoided = ev.status === 'SUPERSEDED' || ev.status === 'VOIDED';
                                    const isEdited = Boolean(ev.isEdited || ev.editedAt || (Array.isArray(ev.editHistory) && ev.editHistory.length > 0));
                                    const isExpanded = Boolean(expandedRevisionIds[ev._id]);
                                    const isReceivedUnknown = ev.type === 'RECEIVED' && !hasRecordedWeight && !hasRecordedLength;
                                    const isPositive = ev.type === 'RECEIVED' || ev.type === 'RETURN';
                                    const isNegative = ev.type === 'ISSUE' || ev.type === 'WASTAGE' || ev.type === 'CONSUMPTION' || ev.type === 'CONSUMED';
                                    const timeStr = formatTimeOnly(ev.date);

                                    return (
                                        <div key={ev._id} className="relative">
                                            <span
                                                className={`absolute -left-5 top-3.5 w-3.5 h-3.5 rounded-full border-2 border-card-bg ${style.dot} ${isVoided ? 'opacity-45' : ''}`}
                                                aria-hidden="true"
                                            />
                                            <div
                                                className={`p-3 rounded-xl bg-white dark:bg-card-bg border border-border shadow-2xs space-y-1.5 ${
                                                    isVoided ? 'opacity-55 line-through bg-slate-50/70' : ''
                                                }`}
                                            >
                                                <div className="flex items-start justify-between gap-3">
                                                    <div className="min-w-0 space-y-1">
                                                        <div className="flex items-center gap-2 flex-wrap">
                                                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${style.chip}`}>
                                                                {style.label}
                                                            </span>

                                                            {ev.type === 'RECEIVED' && isGrn ? (
                                                                <Link
                                                                    to="/procurement?tab=grns"
                                                                    className="font-mono font-bold text-primary hover:underline inline-flex items-center gap-1"
                                                                >
                                                                    <span>{ev.workOrderNumber || roll.grnNumber || 'GRN'}</span>
                                                                    <ExternalLink size={10} />
                                                                </Link>
                                                            ) : ev.workOrderId ? (
                                                                <Link
                                                                    to={`/production?id=${ev.workOrderId}`}
                                                                    className="font-mono font-bold text-primary hover:underline inline-flex items-center gap-1"
                                                                >
                                                                    <span>{ev.workOrderNumber}</span>
                                                                    <ExternalLink size={10} />
                                                                </Link>
                                                            ) : (
                                                                <span className="font-mono font-bold text-text-main">
                                                                    {ev.workOrderNumber || '-'}
                                                                </span>
                                                            )}

                                                            {isEdited && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => toggleRevision(ev._id)}
                                                                    title="Edited — click to view revision"
                                                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-bold cursor-pointer"
                                                                >
                                                                    <Edit2 size={10} />
                                                                    {isExpanded ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
                                                                </button>
                                                            )}
                                                        </div>

                                                        <div className="text-[11px] text-text-muted flex flex-wrap items-center gap-x-1.5">
                                                            <span className="font-mono">
                                                                {formatDate(ev.date)}{timeStr ? `, ${timeStr}` : ''}
                                                            </span>
                                                            <span>•</span>
                                                            <span>{ev.userName || 'System'}</span>
                                                            {ev.reason && (
                                                                <>
                                                                    <span>•</span>
                                                                    <span>{ev.reason}</span>
                                                                </>
                                                            )}
                                                        </div>
                                                    </div>

                                                    <div className="text-right font-mono tabular-nums shrink-0">
                                                        {isReceivedUnknown ? (
                                                            <NotRecordedText className="text-[11px] font-sans">Quantity not recorded</NotRecordedText>
                                                        ) : (
                                                            <>
                                                                <div
                                                                    className={`font-extrabold text-xs ${
                                                                        isPositive
                                                                            ? 'text-emerald-700 dark:text-emerald-400'
                                                                            : isNegative
                                                                                ? 'text-rose-600 dark:text-rose-400'
                                                                                : 'text-text-main'
                                                                    }`}
                                                                >
                                                                    {isPositive ? '+' : isNegative ? '-' : ''}
                                                                    {formatRollKg(ev.quantityKg)}
                                                                    {ev.lengthM != null && Number(ev.lengthM) > 0 && (
                                                                        <span className="text-[10.5px] font-semibold ml-1 text-text-muted">
                                                                            ({formatRollMeters(ev.lengthM)})
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                {ev.balanceBeforeKg != null && ev.balanceAfterKg != null && (
                                                                    <div className="text-[10px] text-text-muted mt-0.5">
                                                                        balance {formatRollKgNumber(ev.balanceBeforeKg)} → {formatRollKgNumber(ev.balanceAfterKg)} Kg
                                                                    </div>
                                                                )}
                                                            </>
                                                        )}
                                                    </div>
                                                </div>

                                                {isEdited && isExpanded && (
                                                    <div className="mt-2 pt-2 border-t border-border/60 text-[11px] text-text-muted space-y-1">
                                                        {Array.isArray(ev.editHistory) && ev.editHistory.length > 0 ? (
                                                            ev.editHistory.map((rev, rIdx) => (
                                                                <div key={rIdx} className="font-mono">
                                                                    {formatDateTime(rev.editedAt || rev.date)} — {rev.editedByName || 'User'}: {rev.summary || rev.reason || 'Updated'}
                                                                </div>
                                                            ))
                                                        ) : (
                                                            <div>
                                                                Edited {ev.editedAt ? `on ${formatDateTime(ev.editedAt)}` : ''}{ev.supersededReason ? ` — ${ev.supersededReason}` : ''}
                                                            </div>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        ) : null}

                        {neverIssued && (
                            <p className="text-xs italic text-text-muted pl-1">
                                Not issued to any Work Order yet
                            </p>
                        )}
                    </div>
                </div>

                {/* Sticky Footer */}
                <div className="px-5 py-3.5 border-t border-border bg-app-bg flex items-center justify-between gap-2 shrink-0">
                    <div className="flex items-center gap-2">
                        {isGrn && (
                            <Link
                                to="/procurement?tab=grns"
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-border bg-card-bg hover:bg-app-bg text-text-main font-bold rounded-lg text-xs transition-colors"
                            >
                                <span>Open GRN</span>
                                <ExternalLink size={12} />
                            </Link>
                        )}
                    </div>

                    <div className="flex items-center gap-2">
                        {isGrn ? (
                            <button
                                type="button"
                                disabled
                                title="GRN-sourced rolls must be edited in the GRN"
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-200 text-slate-500 font-bold text-xs cursor-not-allowed opacity-75"
                            >
                                <Lock size={12} />
                                <span>Edit in GRN</span>
                            </button>
                        ) : (
                            canEditManualRoll && onEditRoll && (
                                <button
                                    type="button"
                                    onClick={() => onEditRoll(roll)}
                                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer"
                                >
                                    <Edit2 size={13} />
                                    <span>Edit Roll</span>
                                </button>
                            )
                        )}

                        <button
                            type="button"
                            onClick={onClose}
                            className="px-4 py-2 border border-border bg-card-bg hover:bg-app-bg text-text-main font-semibold rounded-lg text-xs transition-colors cursor-pointer"
                        >
                            Close
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
