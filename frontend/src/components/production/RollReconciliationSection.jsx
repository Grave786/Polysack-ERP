import { useState, useEffect, useMemo } from 'react';
import { Save, Edit2, Ban, CheckCircle2, AlertTriangle, History } from 'lucide-react';
import axiosInstance from '../../api/axiosInstance';
import toast from 'react-hot-toast';
import { formatDate } from '../../utils/dateUtils';

const round3 = (v) => Number((Number(v || 0)).toFixed(3));

export default function RollReconciliationSection({
    workOrderId,
    activeStageName = '',
    isAdmin = false,
    reconciliation = null,
    onReconciliationUpdated
}) {
    const [rowsInput, setRowsInput] = useState({});
    const [reason, setReason] = useState('');
    const [isSaving, setIsSaving] = useState(false);

    // Inline Edit / Void state (Tenant Admin only)
    const [editingMovement, setEditingMovement] = useState(null);
    const [editQty, setEditQty] = useState('');
    const [editReason, setEditReason] = useState('');
    const [voidingMovement, setVoidingMovement] = useState(null);
    const [voidReason, setVoidReason] = useState('');
    const [isMutating, setIsMutating] = useState(false);

    const registerRolls = useMemo(
        () => (reconciliation?.rolls || []).filter((r) => !r.isManualUnregistered),
        [reconciliation]
    );

    useEffect(() => {
        const init = {};
        for (const r of registerRolls) {
            init[String(r.rollId)] = { consumedKg: '', wastageKg: '', returnKg: '' };
        }
        setRowsInput(init);
    }, [workOrderId, registerRolls.length]);

    const handleFieldChange = (roll, field, value) => {
        const rId = String(roll.rollId);
        const cur = rowsInput[rId] || { consumedKg: '', wastageKg: '', returnKg: '' };
        const next = { ...cur, [field]: value };

        if (field === 'consumedKg') {
            const cVal = value === '' ? 0 : Math.max(0, Number(value) || 0);
            const wVal = next.wastageKg === '' ? 0 : Math.max(0, Number(next.wastageKg) || 0);
            const autoRet = Math.max(0, round3(Number(roll.unreconciledKg || 0) - cVal - wVal));
            next.returnKg = value === '' && next.wastageKg === '' ? '' : String(autoRet);
        }

        setRowsInput((prev) => ({ ...prev, [rId]: next }));
    };

    const totals = useMemo(() => {
        let issued = 0;
        let reconciled = 0;
        let unreconciled = 0;
        let consumed = 0;
        let wastage = 0;
        let returned = 0;
        for (const r of registerRolls) {
            issued += Number(r.issuedKg || 0);
            reconciled += Number(r.alreadyReconciledKg || 0);
            unreconciled += Number(r.unreconciledKg || 0);
            const inp = rowsInput[String(r.rollId)] || {};
            consumed += Number(inp.consumedKg || 0);
            wastage += Number(inp.wastageKg || 0);
            returned += Number(inp.returnKg || 0);
        }
        return {
            issued: round3(issued),
            reconciled: round3(reconciled),
            unreconciled: round3(unreconciled),
            consumed: round3(consumed),
            wastage: round3(wastage),
            returned: round3(returned)
        };
    }, [registerRolls, rowsInput]);

    const handleSaveReconciliation = async () => {
        const entries = registerRolls
            .map((r) => {
                const inp = rowsInput[String(r.rollId)] || {};
                const cKg = round3(inp.consumedKg || 0);
                const wKg = round3(inp.wastageKg || 0);
                const rKg = round3(inp.returnKg || 0);
                return {
                    rollId: r.rollId,
                    rollNo: r.rollNo,
                    consumedKg: cKg,
                    wastageKg: wKg,
                    returnKg: rKg,
                    reason: reason.trim()
                };
            })
            .filter((e) => e.consumedKg + e.wastageKg + e.returnKg > 0);

        if (entries.length === 0) {
            toast.error('Enter at least one Consumed, Wastage, or Return quantity.');
            return;
        }

        for (const e of entries) {
            const roll = registerRolls.find((r) => String(r.rollId) === String(e.rollId));
            const sum = round3(e.consumedKg + e.wastageKg + e.returnKg);
            if (roll && sum > Number(roll.unreconciledKg || 0) + 0.001) {
                toast.error(`Roll ${roll.rollNo}: total (${sum} Kg) exceeds unreconciled (${roll.unreconciledKg} Kg).`);
                return;
            }
        }

        try {
            setIsSaving(true);
            const res = await axiosInstance.post(`/work-orders/${workOrderId}/roll-reconciliation`, {
                stage: activeStageName,
                entries
            });
            if (res.data?.success) {
                toast.success(res.data.message || 'Roll reconciliation saved.');
                setReason('');
                const reset = {};
                for (const r of registerRolls) {
                    reset[String(r.rollId)] = { consumedKg: '', wastageKg: '', returnKg: '' };
                }
                setRowsInput(reset);
                if (onReconciliationUpdated) onReconciliationUpdated(res.data.data);
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to save roll reconciliation.');
        } finally {
            setIsSaving(false);
        }
    };

    const handleSubmitEdit = async (e) => {
        e.preventDefault();
        if (!editingMovement) return;
        if (!editReason.trim()) {
            toast.error('Reason is mandatory for editing a roll movement.');
            return;
        }
        try {
            setIsMutating(true);
            const res = await axiosInstance.put(`/work-orders/${workOrderId}/roll-movements/${editingMovement._id}`, {
                quantityKg: Number(editQty),
                reason: editReason.trim()
            });
            if (res.data?.success) {
                toast.success('Roll movement updated (revision recorded).');
                setEditingMovement(null);
                setEditQty('');
                setEditReason('');
                if (onReconciliationUpdated) onReconciliationUpdated(res.data.data);
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to edit roll movement.');
        } finally {
            setIsMutating(false);
        }
    };

    const handleSubmitVoid = async (e) => {
        e.preventDefault();
        if (!voidingMovement) return;
        if (!voidReason.trim()) {
            toast.error('Reason is mandatory for voiding a roll movement.');
            return;
        }
        try {
            setIsMutating(true);
            const res = await axiosInstance.delete(`/work-orders/${workOrderId}/roll-movements/${voidingMovement._id}`, {
                data: { reason: voidReason.trim() }
            });
            if (res.data?.success) {
                toast.success('Roll movement voided.');
                setVoidingMovement(null);
                setVoidReason('');
                if (onReconciliationUpdated) onReconciliationUpdated(res.data.data);
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to void roll movement.');
        } finally {
            setIsMutating(false);
        }
    };

    const movements = reconciliation?.movements || [];

    return (
        <div className="space-y-3 pt-2 border-t border-sidebar-hover/80">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-amber-300">
                    Material Reconciliation (Rolls)
                </h4>
                <span className="text-[10px] text-sidebar-text font-mono">
                    Unreconciled Total: <strong className="text-white">{totals.unreconciled} Kg</strong>
                </span>
            </div>

            <div className="overflow-x-auto rounded-lg border border-sidebar-hover bg-card-bg text-text-main">
                <table className="w-full text-left border-collapse text-[11px]">
                    <thead>
                        <tr className="bg-app-bg border-b border-border text-[10px] font-extrabold uppercase text-text-muted">
                            <th className="p-2">Roll No</th>
                            <th className="p-2 text-right">Issued (Kg)</th>
                            <th className="p-2 text-right">Reconciled</th>
                            <th className="p-2 text-right">Unreconciled</th>
                            <th className="p-2 text-right">Consumed (Kg)</th>
                            <th className="p-2 text-right">Wastage (Kg)</th>
                            <th className="p-2 text-right">Return to Store (Kg)</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60 font-mono">
                        {registerRolls.map((roll) => {
                            const rId = String(roll.rollId);
                            const inp = rowsInput[rId] || { consumedKg: '', wastageKg: '', returnKg: '' };
                            const isFullyReconciled = Number(roll.unreconciledKg || 0) <= 0.01;
                            const estReturnM = roll.tracksLength && Number(inp.returnKg || 0) > 0
                                ? round3(Number(inp.returnKg) * roll.metersPerKg)
                                : null;
                            return (
                                <tr key={rId} className={isFullyReconciled ? 'bg-emerald-50/40 dark:bg-emerald-950/10' : ''}>
                                    <td className="p-2 font-bold text-text-main whitespace-nowrap">
                                        {roll.rollNo}
                                        {isFullyReconciled && (
                                            <CheckCircle2 size={12} className="inline ml-1 text-emerald-600" />
                                        )}
                                    </td>
                                    <td className="p-2 text-right tabular-nums">{roll.issuedKg}</td>
                                    <td className="p-2 text-right tabular-nums text-text-muted">{roll.alreadyReconciledKg}</td>
                                    <td className="p-2 text-right tabular-nums font-bold text-amber-700 dark:text-amber-400">
                                        {roll.unreconciledKg}
                                    </td>
                                    <td className="p-1.5">
                                        <input
                                            type="number"
                                            step="0.001"
                                            min="0"
                                            disabled={isFullyReconciled}
                                            value={inp.consumedKg}
                                            onChange={(e) => handleFieldChange(roll, 'consumedKg', e.target.value)}
                                            placeholder="0.000"
                                            className="w-24 ml-auto block border border-border rounded px-1.5 py-1 bg-app-bg text-right text-xs disabled:opacity-50"
                                        />
                                    </td>
                                    <td className="p-1.5">
                                        <input
                                            type="number"
                                            step="0.001"
                                            min="0"
                                            disabled={isFullyReconciled}
                                            value={inp.wastageKg}
                                            onChange={(e) => handleFieldChange(roll, 'wastageKg', e.target.value)}
                                            placeholder="0.000"
                                            className="w-24 ml-auto block border border-border rounded px-1.5 py-1 bg-app-bg text-right text-xs disabled:opacity-50"
                                        />
                                    </td>
                                    <td className="p-1.5">
                                        <input
                                            type="number"
                                            step="0.001"
                                            min="0"
                                            disabled={isFullyReconciled}
                                            value={inp.returnKg}
                                            onChange={(e) => handleFieldChange(roll, 'returnKg', e.target.value)}
                                            placeholder="0.000"
                                            className="w-24 ml-auto block border border-border rounded px-1.5 py-1 bg-app-bg text-right text-xs disabled:opacity-50"
                                        />
                                        {estReturnM !== null && (
                                            <span className="block text-[9.5px] text-text-muted text-right mt-0.5">
                                                ~{estReturnM} m est.
                                            </span>
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                        <tr className="bg-app-bg/70 font-bold border-t border-border">
                            <td className="p-2 font-sans uppercase text-[10px]">Totals</td>
                            <td className="p-2 text-right tabular-nums">{totals.issued}</td>
                            <td className="p-2 text-right tabular-nums">{totals.reconciled}</td>
                            <td className="p-2 text-right tabular-nums text-amber-700 dark:text-amber-400">{totals.unreconciled}</td>
                            <td className="p-2 text-right tabular-nums">{totals.consumed}</td>
                            <td className="p-2 text-right tabular-nums">{totals.wastage}</td>
                            <td className="p-2 text-right tabular-nums text-emerald-700 dark:text-emerald-400">{totals.returned}</td>
                        </tr>
                    </tbody>
                </table>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <input
                    type="text"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Optional note / reason for this reconciliation batch..."
                    className="flex-1 border border-sidebar-hover rounded-md px-2.5 py-1.5 bg-card-bg text-text-main text-xs focus:outline-none focus:border-primary"
                />
                <button
                    type="button"
                    disabled={isSaving || (totals.consumed + totals.wastage + totals.returned) <= 0}
                    onClick={handleSaveReconciliation}
                    className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-md text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                >
                    <Save size={13} />
                    <span>{isSaving ? 'Saving...' : 'Save Reconciliation'}</span>
                </button>
            </div>

            {/* Saved Roll Movement Ledger History */}
            {movements.length > 0 && (
                <div className="space-y-1.5 pt-2">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-sidebar-text flex items-center gap-1.5">
                        <History size={12} />
                        <span>Saved Roll Movement History ({movements.length})</span>
                    </div>
                    <div className="max-h-48 overflow-y-auto rounded-lg border border-sidebar-hover bg-card-bg text-text-main divide-y divide-border/60 text-[11px]">
                        {movements.map((m) => {
                            const isSuperseded = m.status === 'SUPERSEDED';
                            const canMutate = isAdmin && !isSuperseded && m.type !== 'ISSUE';
                            return (
                                <div key={m._id} className={`p-2 flex flex-wrap items-center justify-between gap-2 ${isSuperseded ? 'opacity-55 line-through bg-app-bg/40' : ''}`}>
                                    <div className="space-y-0.5">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                            <span className={`px-1.5 py-0.2 rounded text-[9.5px] font-extrabold uppercase ${
                                                m.type === 'RETURN'
                                                    ? 'bg-emerald-100 text-emerald-800'
                                                    : m.type === 'ISSUE'
                                                        ? 'bg-blue-100 text-blue-800'
                                                        : m.type === 'WASTAGE'
                                                            ? 'bg-rose-100 text-rose-800'
                                                            : 'bg-slate-100 text-slate-800'
                                            }`}>
                                                {m.type}
                                            </span>
                                            <span className="font-mono font-bold">{m.rollNo}</span>
                                            <span className="font-mono font-bold text-primary">{Number(m.quantityKg).toFixed(3)} Kg</span>
                                            {m.lengthM != null && (
                                                <span className="font-mono text-[10px] text-text-muted">
                                                    ({m.lengthM} m{m.isEstimatedLength ? ' est.' : ''})
                                                </span>
                                            )}
                                            <span className="text-[10px] font-mono text-text-muted">
                                                Bal: {m.balanceBeforeKg} → {m.balanceAfterKg} Kg
                                            </span>
                                            {isSuperseded && (
                                                <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-slate-200 text-slate-700">
                                                    SUPERSEDED
                                                </span>
                                            )}
                                        </div>
                                        <div className="text-[10px] text-text-muted">
                                            {formatDate(m.createdAt)} • {m.createdBy?.name || 'System'}
                                            {m.reason ? ` • ${m.reason}` : ''}
                                            {m.supersededReason ? ` (${m.supersededReason})` : ''}
                                        </div>
                                    </div>
                                    {canMutate && (
                                        <div className="flex items-center gap-1 shrink-0">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setEditingMovement(m);
                                                    setEditQty(String(m.quantityKg));
                                                    setEditReason('');
                                                }}
                                                className="p-1 rounded hover:bg-app-bg text-text-muted hover:text-primary cursor-pointer"
                                                title="Edit movement (creates revision)"
                                            >
                                                <Edit2 size={12} />
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setVoidingMovement(m);
                                                    setVoidReason('');
                                                }}
                                                className="p-1 rounded hover:bg-rose-50 text-text-muted hover:text-rose-600 cursor-pointer"
                                                title="Void movement"
                                            >
                                                <Ban size={12} />
                                            </button>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Edit Movement Inline Modal */}
            {editingMovement && (
                <div className="p-3 rounded-lg bg-card-bg border border-primary text-text-main space-y-2">
                    <div className="text-[11px] font-bold text-primary">
                        Edit {editingMovement.type} for {editingMovement.rollNo} (creates revision, marks old SUPERSEDED)
                    </div>
                    <form onSubmit={handleSubmitEdit} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                            type="number"
                            step="0.001"
                            min="0.001"
                            required
                            value={editQty}
                            onChange={(e) => setEditQty(e.target.value)}
                            placeholder="New Qty (Kg)"
                            className="border border-border rounded p-1.5 bg-app-bg text-xs font-mono"
                        />
                        <input
                            type="text"
                            required
                            value={editReason}
                            onChange={(e) => setEditReason(e.target.value)}
                            placeholder="Mandatory edit reason..."
                            className="border border-border rounded p-1.5 bg-app-bg text-xs"
                        />
                        <div className="flex items-center justify-end gap-1.5">
                            <button type="button" onClick={() => setEditingMovement(null)} className="px-2.5 py-1 border border-border rounded text-xs cursor-pointer">Cancel</button>
                            <button type="submit" disabled={isMutating} className="px-2.5 py-1 bg-primary text-sidebar-bg font-bold rounded text-xs cursor-pointer">
                                {isMutating ? 'Saving...' : 'Save Revision'}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {/* Void Movement Inline Modal */}
            {voidingMovement && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-300 text-text-main space-y-2">
                    <div className="text-[11px] font-bold text-rose-700 dark:text-rose-400">
                        Void {voidingMovement.type} ({voidingMovement.quantityKg} Kg) for {voidingMovement.rollNo}
                    </div>
                    <form onSubmit={handleSubmitVoid} className="flex flex-col sm:flex-row gap-2">
                        <input
                            type="text"
                            required
                            value={voidReason}
                            onChange={(e) => setVoidReason(e.target.value)}
                            placeholder="Mandatory void reason..."
                            className="flex-1 border border-rose-300 rounded p-1.5 bg-card-bg text-xs"
                        />
                        <div className="flex items-center justify-end gap-1.5">
                            <button type="button" onClick={() => setVoidingMovement(null)} className="px-2.5 py-1 border border-border rounded text-xs cursor-pointer">Cancel</button>
                            <button type="submit" disabled={isMutating} className="px-2.5 py-1 bg-rose-600 text-white font-bold rounded text-xs cursor-pointer">
                                {isMutating ? 'Voiding...' : 'Confirm Void'}
                            </button>
                        </div>
                    </form>
                </div>
            )}
        </div>
    );
}
