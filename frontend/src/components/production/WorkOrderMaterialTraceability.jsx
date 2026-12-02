import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
    Download, ChevronDown, ChevronRight, AlertTriangle, CheckCircle2,
    Clock, History, Layers, X, ExternalLink
} from 'lucide-react';
import axiosInstance from '../../api/axiosInstance';
import { formatDate, formatDateTime } from '../../utils/dateUtils';
import SlideOverPanel from '../shared/SlideOverPanel';

const TYPE_CHIP = {
    ISSUE: 'bg-blue-100 text-blue-800 border-blue-200',
    CONSUMPTION: 'bg-slate-100 text-slate-800 border-slate-300',
    WASTAGE: 'bg-rose-100 text-rose-800 border-rose-200',
    RETURN: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    RECEIVED: 'bg-purple-100 text-purple-800 border-purple-200'
};

const TYPE_LABEL = {
    ISSUE: 'Issue',
    CONSUMPTION: 'Consumed',
    WASTAGE: 'Wastage',
    RETURN: 'Return',
    RECEIVED: 'Received'
};

export default function WorkOrderMaterialTraceability({ workOrderId, refreshKey = 0 }) {
    const [data, setData] = useState(null);
    const [isLoading, setIsLoading] = useState(true);
    const [expandedRollIds, setExpandedRollIds] = useState({});
    const [rollLifecycleModal, setRollLifecycleModal] = useState({ isOpen: false, loading: false, data: null });

    useEffect(() => {
        if (!workOrderId) return;
        let cancelled = false;
        setIsLoading(true);
        axiosInstance.get(`/work-orders/${workOrderId}/material-traceability`)
            .then((res) => {
                if (!cancelled && res.data?.success) {
                    setData(res.data.data);
                }
            })
            .catch(() => {
                if (!cancelled) setData(null);
            })
            .finally(() => {
                if (!cancelled) setIsLoading(false);
            });
        return () => { cancelled = true; };
    }, [workOrderId, refreshKey]);

    const openRollLifecycle = async (rollId) => {
        if (!rollId) return;
        setRollLifecycleModal({ isOpen: true, loading: true, data: null });
        try {
            const res = await axiosInstance.get(`/work-orders/rolls/${rollId}/lifecycle`);
            if (res.data?.success) {
                setRollLifecycleModal({ isOpen: true, loading: false, data: res.data.data });
            } else {
                setRollLifecycleModal({ isOpen: false, loading: false, data: null });
            }
        } catch {
            setRollLifecycleModal({ isOpen: false, loading: false, data: null });
        }
    };

    const handleExportCsv = () => {
        if (!data) return;
        const lines = [];
        lines.push(`"Work Order Material Traceability - ${data.workOrder?.workOrderNumber || ''}"`);
        lines.push('');
        lines.push(['Roll No', 'Supplier', 'GRN', 'Received Date', 'Before WO (Kg)', 'Issued (Kg)', 'Issued (m)', 'Consumed (Kg)', 'Wastage (Kg)', 'Returned (Kg)', 'After WO (Kg)', 'Status', 'Last Updated'].map((h) => `"${h}"`).join(','));
        for (const r of (data.rolls || [])) {
            lines.push([
                `"${r.rollNo || ''}"`,
                `"${(r.supplierName || '').replace(/"/g, '""')}"`,
                `"${r.grnNumber || ''}"`,
                `"${formatDate(r.receivedDate)}"`,
                r.balanceBeforeWoKg ?? 0,
                r.issuedKg ?? 0,
                r.issuedM ?? '',
                r.consumedKg ?? 0,
                r.wastageKg ?? 0,
                r.returnedKg ?? 0,
                r.balanceAfterWoKg ?? 0,
                `"${r.status || ''}"`,
                `"${formatDate(r.lastUpdated)}"`
            ].join(','));
        }
        lines.push('');
        lines.push(['Date/Time', 'Type', 'Roll No', 'Qty (Kg)', 'Length (m)', 'Before (Kg)', 'After (Kg)', 'Stage', 'User', 'Reason', 'Status'].map((h) => `"${h}"`).join(','));
        for (const m of (data.timeline || [])) {
            lines.push([
                `"${formatDateTime(m.createdAt)}"`,
                `"${TYPE_LABEL[m.type] || m.type}"`,
                `"${m.rollNo || ''}"`,
                m.quantityKg ?? 0,
                m.lengthM ?? '',
                m.balanceBeforeKg ?? 0,
                m.balanceAfterKg ?? 0,
                `"${m.stage || ''}"`,
                `"${(m.userName || '').replace(/"/g, '""')}"`,
                `"${(m.reason || '').replace(/"/g, '""')}"`,
                `"${m.status || ''}"`
            ].join(','));
        }

        const csv = lines.join('\r\n');
        const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.setAttribute('download', `Material_Traceability_${data.workOrder?.workOrderNumber || 'WO'}.csv`);
        document.body.appendChild(a);
        a.click();
        a.remove();
    };

    if (isLoading) {
        return <div className="p-4 text-xs text-text-muted text-center">Loading Material Traceability...</div>;
    }

    if (!data) {
        return <div className="p-4 text-xs text-text-muted text-center italic">Material traceability unavailable.</div>;
    }

    const { kpi, rolls = [], timeline = [], productionVsMaterial: pvm } = data;
    const statusCls = kpi.reconciliationStatus === 'Fully reconciled'
        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
        : kpi.reconciliationStatus === 'Partial'
            ? 'bg-amber-100 text-amber-800 border-amber-300'
            : 'bg-slate-100 text-slate-700 border-slate-300';

    return (
        <div className="space-y-4 font-sans text-xs">
            {/* Header & Export */}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                    <Layers size={15} className="text-primary" />
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-text-main">
                        Material Traceability
                    </h4>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusCls}`}>
                        {kpi.reconciliationStatus}
                    </span>
                </div>
                <button
                    type="button"
                    onClick={handleExportCsv}
                    className="flex items-center gap-1.5 px-2.5 py-1 bg-card-bg hover:bg-app-bg border border-border rounded-lg text-[11px] font-bold text-text-main cursor-pointer"
                >
                    <Download size={12} />
                    <span>Export CSV</span>
                </button>
            </div>

            {/* KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                <div className="p-2.5 rounded-lg bg-app-bg border border-border">
                    <span className="text-[10px] uppercase text-text-muted block">Rolls Issued</span>
                    <strong className="font-mono text-sm text-text-main">{kpi.rollsIssuedCount}</strong>
                </div>
                <div className="p-2.5 rounded-lg bg-app-bg border border-border">
                    <span className="text-[10px] uppercase text-text-muted block">Total Issued</span>
                    <strong className="font-mono text-sm text-text-main">
                        {kpi.totalIssuedKg} Kg
                    </strong>
                    {kpi.totalIssuedM > 0 && (
                        <span className="text-[10px] font-mono text-text-muted block">{kpi.totalIssuedM} m</span>
                    )}
                </div>
                <div className="p-2.5 rounded-lg bg-app-bg border border-border">
                    <span className="text-[10px] uppercase text-text-muted block">Consumed</span>
                    <strong className="font-mono text-sm text-text-main">{kpi.consumedKg} Kg</strong>
                </div>
                <div className="p-2.5 rounded-lg bg-app-bg border border-border">
                    <span className="text-[10px] uppercase text-text-muted block">Wastage</span>
                    <strong className="font-mono text-sm text-rose-700 dark:text-rose-400">{kpi.wastageKg} Kg</strong>
                </div>
                <div className="p-2.5 rounded-lg bg-app-bg border border-border">
                    <span className="text-[10px] uppercase text-text-muted block">Returned</span>
                    <strong className="font-mono text-sm text-emerald-700 dark:text-emerald-400">{kpi.returnedKg} Kg</strong>
                </div>
                <div className="p-2.5 rounded-lg bg-app-bg border border-border">
                    <span className="text-[10px] uppercase text-text-muted block">Unreconciled</span>
                    <strong className={`font-mono text-sm ${kpi.unreconciledKg > 0.01 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700'}`}>
                        {kpi.unreconciledKg} Kg
                    </strong>
                </div>
            </div>

            {/* Production vs Material */}
            <div className="p-3 rounded-xl bg-app-bg border border-border space-y-2">
                <div className="text-[10.5px] font-extrabold uppercase tracking-wider text-primary">
                    Production vs Material
                </div>
                {!pvm?.hasEnoughData ? (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                        <div><span className="text-text-muted">Bags Produced:</span> <strong className="font-mono">{pvm?.bagsProduced || 0}</strong></div>
                        <div><span className="text-text-muted">Finished Weight:</span> <strong className="font-mono">{pvm?.finishedWeightKg || 0} Kg</strong></div>
                        <div><span className="text-text-muted">Rejected Bags:</span> <strong className="font-mono">{pvm?.rejectedBags || 0}</strong></div>
                        <div className="text-text-muted italic">Not enough data yet (record consumed fabric to view variance).</div>
                    </div>
                ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                        <div><span className="text-text-muted">Bags Produced:</span> <strong className="font-mono">{pvm.bagsProduced.toLocaleString('en-IN')}</strong></div>
                        <div><span className="text-text-muted">Finished Weight:</span> <strong className="font-mono">{pvm.finishedWeightKg} Kg</strong></div>
                        <div><span className="text-text-muted">Rejected Bags:</span> <strong className="font-mono">{pvm.rejectedBags}</strong></div>
                        <div><span className="text-text-muted">Expected Fabric:</span> <strong className="font-mono">{pvm.expectedFabricKg} Kg</strong></div>
                        <div><span className="text-text-muted">Actual Consumed:</span> <strong className="font-mono">{pvm.actualConsumedKg} Kg</strong></div>
                        <div className={pvm.isVarianceAlert ? 'px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 font-bold' : ''}>
                            <span className="text-text-muted">Variance:</span>{' '}
                            <strong className="font-mono">
                                {pvm.varianceKg > 0 ? `+${pvm.varianceKg}` : pvm.varianceKg} Kg ({pvm.variancePercent > 0 ? `+${pvm.variancePercent}` : pvm.variancePercent}%)
                            </strong>
                        </div>
                        <div><span className="text-text-muted">Wastage %:</span> <strong className="font-mono">{pvm.wastagePercent}%</strong></div>
                        <div><span className="text-text-muted">Yield %:</span> <strong className="font-mono">{pvm.yieldPercent}%</strong></div>
                    </div>
                )}
            </div>

            {/* Per-Roll Table */}
            {rolls.length > 0 && (
                <div className="overflow-x-auto border border-border rounded-xl bg-card-bg">
                    <table className="w-full text-left border-collapse text-[11px]">
                        <thead>
                            <tr className="bg-app-bg border-b border-border text-[10px] font-extrabold uppercase text-text-muted">
                                <th className="p-2 w-6"></th>
                                <th className="p-2">Roll No</th>
                                <th className="p-2">Supplier / GRN</th>
                                <th className="p-2">Received</th>
                                <th className="p-2 text-right">Before WO</th>
                                <th className="p-2 text-right">Issued</th>
                                <th className="p-2 text-right">Consumed</th>
                                <th className="p-2 text-right">Wastage</th>
                                <th className="p-2 text-right">Returned</th>
                                <th className="p-2 text-right">After WO</th>
                                <th className="p-2">Status</th>
                                <th className="p-2">Updated</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-border/60 font-mono">
                            {rolls.map((r, idx) => {
                                const rowKey = String(r.rollId || r.rollNo || idx);
                                const isExpanded = Boolean(expandedRollIds[rowKey]);
                                return (
                                    <>
                                        <tr key={rowKey} className="hover:bg-app-bg/50">
                                            <td className="p-2 text-center">
                                                {r.entries?.length > 0 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setExpandedRollIds((p) => ({ ...p, [rowKey]: !p[rowKey] }))}
                                                        className="text-text-muted hover:text-primary cursor-pointer"
                                                    >
                                                        {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                                                    </button>
                                                )}
                                            </td>
                                            <td className="p-2 font-bold">
                                                {r.rollId && !r.isManualUnregistered ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => openRollLifecycle(r.rollId)}
                                                        className="text-primary hover:underline font-mono font-extrabold cursor-pointer flex items-center gap-1"
                                                        title="Open full roll lifecycle"
                                                    >
                                                        <span>{r.rollNo}</span>
                                                        <ExternalLink size={10} />
                                                    </button>
                                                ) : (
                                                    <span>{r.rollNo}</span>
                                                )}
                                            </td>
                                            <td className="p-2 font-sans">
                                                <div className="font-semibold text-text-main">{r.supplierName}</div>
                                                <div className="text-[10px] font-mono text-text-muted">{r.grnNumber}</div>
                                            </td>
                                            <td className="p-2 whitespace-nowrap">{formatDate(r.receivedDate)}</td>
                                            <td className="p-2 text-right tabular-nums">{r.balanceBeforeWoKg} Kg</td>
                                            <td className="p-2 text-right tabular-nums font-bold">
                                                {r.issuedKg} Kg
                                                {r.issuedM != null && <span className="block text-[9.5px] text-text-muted">{r.issuedM} m</span>}
                                            </td>
                                            <td className="p-2 text-right tabular-nums">{r.consumedKg} Kg</td>
                                            <td className="p-2 text-right tabular-nums text-rose-600">{r.wastageKg} Kg</td>
                                            <td className="p-2 text-right tabular-nums text-emerald-700">{r.returnedKg} Kg</td>
                                            <td className="p-2 text-right tabular-nums font-bold">{r.balanceAfterWoKg} Kg</td>
                                            <td className="p-2 font-sans">
                                                <span className={`px-1.5 py-0.5 rounded-full text-[9.5px] font-bold border whitespace-nowrap ${
                                                    r.status === 'Fully reconciled'
                                                        ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                                                        : r.status === 'Partial'
                                                            ? 'bg-amber-100 text-amber-800 border-amber-200'
                                                            : 'bg-slate-100 text-slate-700 border-slate-200'
                                                }`}>
                                                    {r.status}
                                                </span>
                                            </td>
                                            <td className="p-2 whitespace-nowrap">{formatDate(r.lastUpdated)}</td>
                                        </tr>
                                        {isExpanded && r.entries?.length > 0 && (
                                            <tr key={`${rowKey}_exp`} className="bg-app-bg/40">
                                                <td colSpan={12} className="p-2.5 pl-8 font-sans">
                                                    <div className="space-y-1 text-[10.5px]">
                                                        {r.entries.map((e) => (
                                                            <div key={e._id} className={`flex items-center justify-between gap-2 ${e.status === 'SUPERSEDED' ? 'line-through opacity-55' : ''}`}>
                                                                <span>
                                                                    <strong className="uppercase">{TYPE_LABEL[e.type] || e.type}</strong>: {e.quantityKg} Kg
                                                                    {e.stage ? ` (${e.stage})` : ''} • {e.createdBy?.name || 'System'} • {formatDateTime(e.createdAt)}
                                                                    {e.reason ? ` — ${e.reason}` : ''}
                                                                </span>
                                                                <span className="font-mono text-text-muted">Bal: {e.balanceBeforeKg} → {e.balanceAfterKg} Kg</span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </td>
                                            </tr>
                                        )}
                                    </>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}

            {/* Chronological Movement Timeline */}
            <div className="space-y-2">
                <div className="text-[10.5px] font-extrabold uppercase tracking-wider text-text-muted flex items-center gap-1.5">
                    <History size={13} />
                    <span>Movement Timeline ({timeline.length})</span>
                </div>
                {timeline.length === 0 ? (
                    <div className="p-4 border border-dashed border-border rounded-lg text-center text-text-muted italic">
                        No explicit roll movements recorded yet (legacy implicit issue).
                    </div>
                ) : (
                    <div className="divide-y divide-border/60 border border-border rounded-xl bg-card-bg max-h-64 overflow-y-auto">
                        {timeline.map((m) => (
                            <div key={m._id} className={`p-2.5 flex flex-wrap items-center justify-between gap-2 ${m.status === 'SUPERSEDED' ? 'opacity-55 line-through bg-app-bg/40' : ''}`}>
                                <div className="space-y-0.5">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className={`px-1.5 py-0.2 rounded text-[9.5px] font-bold border ${TYPE_CHIP[m.type] || ''}`}>
                                            {TYPE_LABEL[m.type] || m.type}
                                        </span>
                                        <span className="font-mono font-bold text-text-main">{m.rollNo}</span>
                                        <span className="font-mono font-bold text-primary">{m.quantityKg} Kg</span>
                                        {m.lengthM != null && (
                                            <span className="font-mono text-[10px] text-text-muted">
                                                ({m.lengthM} m{m.isEstimatedLength ? ' est.' : ''})
                                            </span>
                                        )}
                                        {m.stage && <span className="text-[10px] text-text-muted">• {m.stage}</span>}
                                    </div>
                                    <div className="text-[10px] text-text-muted">
                                        {formatDateTime(m.createdAt)} • {m.userName} {m.reason ? `• ${m.reason}` : ''}
                                    </div>
                                    {m.editedSummary && (
                                        <div className="text-[10px] text-amber-700 dark:text-amber-400 font-medium">
                                            {m.editedSummary}
                                        </div>
                                    )}
                                </div>
                                <div className="font-mono text-[10.5px] text-text-muted shrink-0">
                                    Bal: {m.balanceBeforeKg} → <strong className="text-text-main">{m.balanceAfterKg} Kg</strong>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* Single Roll Lifecycle Drawer */}
            <SlideOverPanel
                isOpen={rollLifecycleModal.isOpen}
                onClose={() => setRollLifecycleModal({ isOpen: false, loading: false, data: null })}
                title={rollLifecycleModal.data ? `Roll Lifecycle: ${rollLifecycleModal.data.rollNo}` : 'Roll Lifecycle'}
                subtitle="Full running balance across all Work Orders"
                widthClass="w-full max-w-full sm:max-w-lg"
            >
                {rollLifecycleModal.loading ? (
                    <div className="p-6 text-center text-xs text-text-muted">Loading roll lifecycle...</div>
                ) : rollLifecycleModal.data ? (
                    <div className="space-y-4 text-xs font-sans">
                        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-between">
                            <span className="font-bold text-emerald-800 dark:text-emerald-300">Current Store Balance</span>
                            <strong className="font-mono text-base text-emerald-700 dark:text-emerald-400">
                                {rollLifecycleModal.data.currentBalanceKg} Kg
                            </strong>
                        </div>
                        <div className="space-y-2">
                            {(rollLifecycleModal.data.events || []).map((ev) => (
                                <div key={ev._id} className={`p-2.5 rounded-lg border border-border bg-app-bg flex items-center justify-between gap-2 ${ev.status === 'SUPERSEDED' ? 'opacity-55 line-through' : ''}`}>
                                    <div>
                                        <div className="flex items-center gap-1.5">
                                            <span className={`px-1.5 py-0.2 rounded text-[9.5px] font-bold border ${TYPE_CHIP[ev.type] || ''}`}>
                                                {TYPE_LABEL[ev.type] || ev.type}
                                            </span>
                                            {ev.workOrderId ? (
                                                <Link to={`/production?id=${ev.workOrderId}`} className="font-mono font-bold text-primary hover:underline">
                                                    {ev.workOrderNumber}
                                                </Link>
                                            ) : (
                                                <span className="font-mono font-bold">{ev.workOrderNumber}</span>
                                            )}
                                        </div>
                                        <div className="text-[10px] text-text-muted mt-0.5">
                                            {formatDate(ev.date)} • {ev.userName} {ev.reason ? `• ${ev.reason}` : ''}
                                        </div>
                                    </div>
                                    <div className="text-right font-mono shrink-0">
                                        <div className="font-bold">{ev.quantityKg} Kg</div>
                                        <div className="text-[10px] text-text-muted">{ev.balanceBeforeKg} → {ev.balanceAfterKg} Kg</div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                ) : null}
            </SlideOverPanel>
        </div>
    );
}
