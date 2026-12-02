import { useState, useEffect, useMemo } from 'react';
import { RefreshCw, CheckCircle2, Plus, Trash2, AlertTriangle } from 'lucide-react';
import SlideOverPanel from '../shared/SlideOverPanel';
import SearchableSelect from '../shared/SearchableSelect';
import axiosInstance from '../../api/axiosInstance';
import toast from 'react-hot-toast';
import { useAuthStore } from '../../store/authStore';
import { isTenantAdmin, checkIsSuperAdmin } from '../../utils/permissionUtils';
import { formatDate, getTodayLocalDateString } from '../../utils/dateUtils';

const isRollTrackedMaterial = (rm) => {
    if (!rm || !rm.category) return false;
    const catName = (typeof rm.category === 'object' ? rm.category?.name : rm.category || '').trim().toLowerCase();
    if (!catName) return false;
    if (catName === 'fabric' || catName === 'fabrics' || catName === 'fabric roll' || catName === 'fabric rolls') {
        return true;
    }
    return (
        catName.includes('fabric') &&
        !catName.includes('narrow') &&
        !catName.includes('niwar') &&
        !catName.includes('bag')
    );
};

const createEmptyRollRow = (defaultLocation = '') => ({
    rollNo: '',
    widthIn: '',
    lengthM: '',
    grossWeightKg: '',
    netWeightKg: '',
    location: defaultLocation,
    receivedDate: getTodayLocalDateString()
});

export default function StockAdjustmentPanel({ isOpen, onClose, onSuccess }) {
    const user = useAuthStore((state) => state.user);
    const isAdmin = isTenantAdmin(user) || checkIsSuperAdmin(user);

    const [itemType, setItemType] = useState('RAW_MATERIAL'); // 'RAW_MATERIAL' | 'FINISHED_GOOD'
    const [itemsList, setItemsList] = useState([]);
    const [selectedItem, setSelectedItem] = useState('');
    const [enteredQuantity, setEnteredQuantity] = useState('');
    const [notes, setNotes] = useState('');

    // Roll-tracked adjustment state
    const [adjustMode, setAdjustMode] = useState('INCREASE'); // 'INCREASE' | 'DECREASE'
    const [locations, setLocations] = useState([]);
    const [itemRolls, setItemRolls] = useState([]);
    const [isLoadingRolls, setIsLoadingRolls] = useState(false);
    const [rollsToAdd, setRollsToAdd] = useState([createEmptyRollRow('')]);
    const [deductMap, setDeductMap] = useState({});
    const [isStockOnlyCorrection, setIsStockOnlyCorrection] = useState(false);

    const [isLoadingItems, setIsLoadingItems] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);

    // Fetch locations once when panel opens
    useEffect(() => {
        if (!isOpen) return;
        axiosInstance.get('/locations?limit=200')
            .then((res) => {
                if (res.data?.success && Array.isArray(res.data.data)) {
                    setLocations(res.data.data);
                }
            })
            .catch(() => { });
    }, [isOpen]);

    // Fetch items list based on selected itemType
    useEffect(() => {
        if (!isOpen) return;

        setIsLoadingItems(true);
        setSelectedItem('');
        const endpoint = itemType === 'RAW_MATERIAL' ? '/raw-materials?isActive=true&limit=200' : '/finished-goods?isActive=true&limit=200';

        axiosInstance.get(endpoint)
            .then((res) => {
                if (res.data?.success && Array.isArray(res.data.data)) {
                    const list = res.data.data;
                    setItemsList(list);
                    if (list.length > 0) {
                        setSelectedItem(list[0]._id);
                    }
                }
            })
            .catch((err) => {
                console.error('Error fetching inventory items for stock adjustment:', err);
                toast.error('Failed to load inventory items');
            })
            .finally(() => {
                setIsLoadingItems(false);
            });
    }, [isOpen, itemType]);

    const selectedItemObj = useMemo(() => (
        itemsList.find((it) => String(it._id) === String(selectedItem)) || null
    ), [itemsList, selectedItem]);

    const isRollTracked = itemType === 'RAW_MATERIAL' && isRollTrackedMaterial(selectedItemObj);

    // Fetch rolls of selected roll-tracked raw material
    useEffect(() => {
        if (!isOpen || !isRollTracked || !selectedItem) {
            setItemRolls([]);
            setDeductMap({});
            return;
        }
        setIsLoadingRolls(true);
        setDeductMap({});
        setIsStockOnlyCorrection(false);
        const defaultLoc = selectedItemObj?.defaultLocation?._id || selectedItemObj?.defaultLocation || locations[0]?._id || '';
        setRollsToAdd([createEmptyRollRow(defaultLoc)]);

        axiosInstance.get('/fabric-rolls', { params: { rawMaterialId: selectedItem, limit: 200 } })
            .then((res) => {
                if (res.data?.success && Array.isArray(res.data.data)) {
                    setItemRolls(res.data.data);
                } else {
                    setItemRolls([]);
                }
            })
            .catch(() => setItemRolls([]))
            .finally(() => setIsLoadingRolls(false));
    }, [isOpen, isRollTracked, selectedItem, selectedItemObj, locations]);

    const stockKg = Number(selectedItemObj?.currentStock || 0);
    const rollsTotalKg = useMemo(() => (
        Number(itemRolls.reduce((sum, r) => sum + (Number(r.remainingWeightKg) || 0), 0).toFixed(3))
    ), [itemRolls]);
    const hasStockRollDiff = isRollTracked && Math.abs(stockKg - rollsTotalKg) > 0.01;

    const totalAddedKg = useMemo(() => (
        Number(rollsToAdd.reduce((sum, r) => sum + (Number(r.netWeightKg) || 0), 0).toFixed(3))
    ), [rollsToAdd]);

    const totalDeductedKg = useMemo(() => (
        Number(Object.values(deductMap).reduce((sum, v) => sum + (Number(v) || 0), 0).toFixed(3))
    ), [deductMap]);

    const handleRollRowChange = (idx, field, value) => {
        setRollsToAdd((prev) => prev.map((row, i) => (i === idx ? { ...row, [field]: value } : row)));
    };

    const handleDeductChange = (roll, value) => {
        const rollId = String(roll._id);
        if (value === '') {
            setDeductMap((prev) => ({ ...prev, [rollId]: '' }));
            return;
        }
        let num = Number(value);
        if (isNaN(num) || num < 0) num = 0;
        const maxRem = Number(roll.remainingWeightKg || 0);
        if (num > maxRem) num = maxRem;
        setDeductMap((prev) => ({ ...prev, [rollId]: String(num) }));
    };

    const handleSubmit = async (e) => {
        e.preventDefault();

        if (!selectedItem) {
            toast.error('Please select an inventory item');
            return;
        }

        if (!notes.trim()) {
            toast.error('Reason / Notes are required for stock adjustments');
            return;
        }

        let payload = null;

        if (isRollTracked) {
            if (adjustMode === 'INCREASE') {
                if (rollsToAdd.length === 0) {
                    toast.error('Please add at least one roll.');
                    return;
                }
                for (let i = 0; i < rollsToAdd.length; i++) {
                    const r = rollsToAdd[i];
                    if (!String(r.rollNo || '').trim()) {
                        return toast.error(`Roll #${i + 1}: Roll No. is required.`);
                    }
                    const w = Number(r.widthIn);
                    if (!Number.isFinite(w) || w <= 0) {
                        return toast.error(`Roll #${i + 1}: Width (In) must be greater than 0.`);
                    }
                    if (r.lengthM !== '' && r.lengthM != null) {
                        const l = Number(r.lengthM);
                        if (!Number.isFinite(l) || l < 0.001 || l > 50000) {
                            return toast.error(`Roll #${i + 1}: Length (M) must be between 0.001 and 50,000.`);
                        }
                    }
                    const gw = Number(r.grossWeightKg);
                    const nw = Number(r.netWeightKg);
                    if (!Number.isFinite(gw) || gw < 0.001 || gw > 10000) {
                        return toast.error(`Roll #${i + 1}: G.W. must be between 0.001 and 10,000 Kg.`);
                    }
                    if (!Number.isFinite(nw) || nw < 0.001 || nw > 10000) {
                        return toast.error(`Roll #${i + 1}: N.W. must be between 0.001 and 10,000 Kg.`);
                    }
                    if (nw > gw) {
                        return toast.error(`Roll #${i + 1}: N.W. cannot exceed G.W.`);
                    }
                    if (!r.location) {
                        return toast.error(`Roll #${i + 1}: Location is required.`);
                    }
                    if (!r.receivedDate) {
                        return toast.error(`Roll #${i + 1}: Received Date is required.`);
                    }
                }
                if (totalAddedKg <= 0) {
                    return toast.error('Total Net Weight must be greater than 0.');
                }
                payload = {
                    referenceNumber: `ADJ-${Date.now().toString().slice(-6)}`,
                    itemType,
                    item: selectedItem,
                    transactionType: 'ADJUSTMENT',
                    quantity: totalAddedKg,
                    rollsToAdd: rollsToAdd.map((r) => ({
                        rollNo: String(r.rollNo).trim().toUpperCase(),
                        widthIn: Number(r.widthIn),
                        lengthM: r.lengthM !== '' ? Number(r.lengthM) : null,
                        grossWeightKg: Number(r.grossWeightKg),
                        netWeightKg: Number(r.netWeightKg),
                        location: r.location,
                        receivedDate: r.receivedDate
                    })),
                    notes: notes.trim()
                };
            } else {
                // DECREASE (-)
                if (isStockOnlyCorrection) {
                    const absQty = Math.abs(Number(enteredQuantity));
                    if (!absQty || isNaN(absQty) || absQty <= 0) {
                        return toast.error('Please enter a valid deduction quantity');
                    }
                    payload = {
                        referenceNumber: `ADJ-${Date.now().toString().slice(-6)}`,
                        itemType,
                        item: selectedItem,
                        transactionType: 'STOCK_OUT',
                        quantity: absQty,
                        isStockOnlyCorrection: true,
                        notes: notes.trim()
                    };
                } else {
                    const rollDeductions = Object.entries(deductMap)
                        .map(([rollId, qty]) => {
                            const matched = itemRolls.find((r) => String(r._id) === rollId);
                            return {
                                rollId,
                                source: matched?.source || 'GRN',
                                rollNo: matched?.rollNo || '',
                                quantityKg: Number(qty) || 0
                            };
                        })
                        .filter((d) => d.quantityKg > 0);

                    if (rollDeductions.length === 0 || totalDeductedKg <= 0) {
                        return toast.error('Enter deduction weight (Kg) for at least one roll.');
                    }

                    payload = {
                        referenceNumber: `ADJ-${Date.now().toString().slice(-6)}`,
                        itemType,
                        item: selectedItem,
                        transactionType: 'STOCK_OUT',
                        quantity: totalDeductedKg,
                        rollDeductions,
                        isStockOnlyCorrection: false,
                        notes: notes.trim()
                    };
                }
            }
        } else {
            const numQty = Number(enteredQuantity);
            if (isNaN(numQty) || numQty === 0) {
                toast.error('Please enter a valid non-zero adjustment quantity');
                return;
            }
            const transactionType = numQty > 0 ? 'ADJUSTMENT' : 'STOCK_OUT';
            payload = {
                referenceNumber: `ADJ-${Date.now().toString().slice(-6)}`,
                itemType,
                item: selectedItem,
                transactionType,
                quantity: Math.abs(numQty),
                notes: notes.trim()
            };
        }

        try {
            setIsSubmitting(true);
            const res = await axiosInstance.post('/stock-transactions', { ...payload, source: 'MANUAL_ADJUSTMENT' });

            if (res.data?.success) {
                const signedQty = payload.transactionType === 'ADJUSTMENT' ? `+${payload.quantity}` : `-${payload.quantity}`;
                toast.success(`Stock adjustment recorded (${signedQty})!`);
                setEnteredQuantity('');
                setNotes('');
                setDeductMap({});
                if (onSuccess) onSuccess();
                onClose();
            }
        } catch (err) {
            console.error('Error recording stock adjustment:', err);
            toast.error(err.response?.data?.message || 'Failed to record stock adjustment');
        } finally {
            setIsSubmitting(false);
        }
    };

    const selectableRolls = itemRolls.filter((r) => r.stockStatus !== 'OUT_OF_STOCK' && r.stockStatus !== 'DAMAGED' && Number(r.remainingWeightKg || 0) > 0);

    return (
        <SlideOverPanel
            isOpen={isOpen}
            onClose={onClose}
            title="Manual Stock Adjustment"
            subtitle="Adjust stock counts or record manual inventory issues with audit log tracking"
            widthClass={isRollTracked ? 'w-full max-w-full sm:max-w-3xl' : 'w-full max-w-full sm:max-w-2xl'}
        >
            <form onSubmit={handleSubmit} className="space-y-4 font-sans text-xs">
                {/* Item Type Selector */}
                <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                        Item Type *
                    </label>
                    <select
                        value={itemType}
                        onChange={(e) => setItemType(e.target.value)}
                        className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main font-semibold focus:outline-none focus:border-primary cursor-pointer"
                    >
                        <option value="RAW_MATERIAL">Raw Material</option>
                        <option value="FINISHED_GOOD">Finished Bag Specification</option>
                    </select>
                </div>

                {/* Select Item */}
                <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                        Select Inventory Item *
                    </label>
                    {isLoadingItems ? (
                        <div className="flex items-center gap-2 text-xs text-text-muted p-2.5 border border-border rounded-md">
                            <RefreshCw size={14} className="animate-spin text-primary" />
                            <span>Loading {itemType === 'RAW_MATERIAL' ? 'Raw Materials' : 'Finished Goods'}...</span>
                        </div>
                    ) : (
                        <SearchableSelect
                            required
                            value={selectedItem}
                            onChange={(val) => setSelectedItem(val)}
                            placeholder="-- Select Item --"
                            searchPlaceholder={`Search ${itemType === 'RAW_MATERIAL' ? 'raw material' : 'finished bag'} by code or name...`}
                            emptyMessage="No inventory items found"
                            options={itemsList.map((item) => ({
                                value: item._id,
                                code: item.code || 'ITEM',
                                label: item.name,
                                subLabel: `In stock: ${Number(item.currentStock || 0).toLocaleString('en-IN')}`,
                                badge: `Stock: ${Number(item.currentStock || 0).toLocaleString('en-IN')}`,
                                badgeTone: Number(item.currentStock || 0) > 0 ? 'emerald' : 'rose',
                                searchText: `${item.code || ''} ${item.name || ''}`
                            }))}
                        />
                    )}
                </div>

                {/* Roll-Tracked Fabric Info & Mode */}
                {isRollTracked && (
                    <div className="space-y-3 p-3.5 rounded-xl bg-app-bg border border-border">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-[11px] font-mono font-bold text-text-main">
                                Stock: {stockKg.toLocaleString('en-IN')} Kg | Rolls total: {rollsTotalKg.toLocaleString('en-IN')} Kg
                            </div>
                            <div className="inline-flex rounded-lg border border-border bg-card-bg p-0.5">
                                <button
                                    type="button"
                                    onClick={() => setAdjustMode('INCREASE')}
                                    className={`px-3 py-1 rounded-md text-[11px] font-bold cursor-pointer transition-colors ${
                                        adjustMode === 'INCREASE'
                                            ? 'bg-emerald-600 text-white'
                                            : 'text-text-muted hover:text-text-main'
                                    }`}
                                >
                                    Increase (+)
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setAdjustMode('DECREASE')}
                                    className={`px-3 py-1 rounded-md text-[11px] font-bold cursor-pointer transition-colors ${
                                        adjustMode === 'DECREASE'
                                            ? 'bg-rose-600 text-white'
                                            : 'text-text-muted hover:text-text-main'
                                    }`}
                                >
                                    Decrease (-)
                                </button>
                            </div>
                        </div>

                        {hasStockRollDiff && (
                            <div className="flex items-center gap-1.5 text-[10.5px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded px-2.5 py-1.5">
                                <AlertTriangle size={13} className="shrink-0" />
                                <span>
                                    Stock ({stockKg} Kg) and Rolls total ({rollsTotalKg} Kg) differ by {Math.abs(stockKg - rollsTotalKg).toFixed(2)} Kg.
                                </span>
                            </div>
                        )}

                        {adjustMode === 'INCREASE' ? (
                            <div className="space-y-2.5">
                                <div className="flex items-center justify-between">
                                    <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-primary">
                                        Rolls being added
                                    </h4>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const defaultLoc = selectedItemObj?.defaultLocation?._id || selectedItemObj?.defaultLocation || locations[0]?._id || '';
                                            setRollsToAdd((prev) => [...prev, createEmptyRollRow(defaultLoc)]);
                                        }}
                                        className="flex items-center gap-1 px-2.5 py-1 bg-primary/10 hover:bg-primary/20 text-primary border border-primary/30 rounded text-[10.5px] font-bold cursor-pointer"
                                    >
                                        <Plus size={12} />
                                        <span>+ Add Roll</span>
                                    </button>
                                </div>

                                <div className="space-y-2 max-h-64 overflow-y-auto pr-0.5">
                                    {rollsToAdd.map((row, idx) => (
                                        <div key={idx} className="p-2.5 rounded-lg bg-card-bg border border-border space-y-2">
                                            <div className="flex items-center justify-between">
                                                <span className="text-[10px] font-extrabold uppercase text-primary">Roll #{idx + 1}</span>
                                                {rollsToAdd.length > 1 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setRollsToAdd((prev) => prev.filter((_, i) => i !== idx))}
                                                        className="text-text-muted hover:text-danger p-0.5 cursor-pointer"
                                                    >
                                                        <Trash2 size={13} />
                                                    </button>
                                                )}
                                            </div>
                                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                                <div>
                                                    <label className="block text-[9.5px] font-bold uppercase text-text-muted mb-0.5">Roll No. *</label>
                                                    <input
                                                        type="text"
                                                        required
                                                        value={row.rollNo}
                                                        onChange={(e) => handleRollRowChange(idx, 'rollNo', e.target.value.toUpperCase())}
                                                        placeholder="e.g. R-101"
                                                        className="w-full border border-border rounded p-1.5 bg-app-bg text-xs font-mono font-bold uppercase"
                                                    />
                                                </div>
                                                <div>
                                                    <label className="block text-[9.5px] font-bold uppercase text-text-muted mb-0.5">Width (In) *</label>
                                                    <input
                                                        type="number"
                                                        step="0.001"
                                                        min="0.001"
                                                        required
                                                        value={row.widthIn}
                                                        onChange={(e) => handleRollRowChange(idx, 'widthIn', e.target.value)}
                                                        placeholder="e.g. 24"
                                                        className="w-full border border-border rounded p-1.5 bg-app-bg text-xs font-mono"
                                                    />
                                                </div>
                                                <div>
                                                    <label className="block text-[9.5px] font-bold uppercase text-text-muted mb-0.5">Length (M)</label>
                                                    <input
                                                        type="number"
                                                        step="0.001"
                                                        min="0.001"
                                                        max="50000"
                                                        value={row.lengthM}
                                                        onChange={(e) => handleRollRowChange(idx, 'lengthM', e.target.value)}
                                                        placeholder="Optional"
                                                        className="w-full border border-border rounded p-1.5 bg-app-bg text-xs font-mono"
                                                    />
                                                </div>
                                                <div>
                                                    <label className="block text-[9.5px] font-bold uppercase text-text-muted mb-0.5">G.W. (Kg) *</label>
                                                    <input
                                                        type="number"
                                                        step="0.001"
                                                        min="0.001"
                                                        max="10000"
                                                        required
                                                        value={row.grossWeightKg}
                                                        onChange={(e) => handleRollRowChange(idx, 'grossWeightKg', e.target.value)}
                                                        placeholder="Gross Kg"
                                                        className="w-full border border-border rounded p-1.5 bg-app-bg text-xs font-mono"
                                                    />
                                                </div>
                                                <div>
                                                    <label className="block text-[9.5px] font-bold uppercase text-text-muted mb-0.5">N.W. (Kg) *</label>
                                                    <input
                                                        type="number"
                                                        step="0.001"
                                                        min="0.001"
                                                        max="10000"
                                                        required
                                                        value={row.netWeightKg}
                                                        onChange={(e) => handleRollRowChange(idx, 'netWeightKg', e.target.value)}
                                                        placeholder="≤ G.W."
                                                        className="w-full border border-border rounded p-1.5 bg-app-bg text-xs font-mono"
                                                    />
                                                </div>
                                                <div>
                                                    <label className="block text-[9.5px] font-bold uppercase text-text-muted mb-0.5">Location *</label>
                                                    <select
                                                        required
                                                        value={row.location}
                                                        onChange={(e) => handleRollRowChange(idx, 'location', e.target.value)}
                                                        className="w-full border border-border rounded p-1.5 bg-app-bg text-xs"
                                                    >
                                                        <option value="">-- Location --</option>
                                                        {locations.map((l) => (
                                                            <option key={l._id} value={l._id}>{l.name}</option>
                                                        ))}
                                                    </select>
                                                </div>
                                                <div className="col-span-2 sm:col-span-2">
                                                    <label className="block text-[9.5px] font-bold uppercase text-text-muted mb-0.5">
                                                        Received Date * ({formatDate(row.receivedDate)})
                                                    </label>
                                                    <input
                                                        type="date"
                                                        required
                                                        value={row.receivedDate}
                                                        onChange={(e) => handleRollRowChange(idx, 'receivedDate', e.target.value)}
                                                        className="w-full border border-border rounded p-1.5 bg-app-bg text-xs font-mono"
                                                    />
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ) : (
                            <div className="space-y-2.5">
                                {isAdmin && (
                                    <label className="inline-flex items-center gap-2 cursor-pointer text-[11px] font-semibold text-text-main">
                                        <input
                                            type="checkbox"
                                            checked={isStockOnlyCorrection}
                                            onChange={(e) => setIsStockOnlyCorrection(e.target.checked)}
                                            className="rounded border-border text-primary"
                                        />
                                        <span>Not roll specific (stock-only correction)</span>
                                    </label>
                                )}

                                {!isStockOnlyCorrection && (
                                    isLoadingRolls ? (
                                        <div className="p-3 text-center text-text-muted text-[11px]">Loading rolls...</div>
                                    ) : selectableRolls.length === 0 ? (
                                        <div className="p-3 rounded-lg border border-dashed border-border text-center text-text-muted text-[11px]">
                                            No rolls with remaining stock found for this raw material.
                                        </div>
                                    ) : (
                                        <div className="max-h-56 overflow-y-auto border border-border rounded-lg bg-card-bg divide-y divide-border/60">
                                            {selectableRolls.map((roll) => (
                                                <div key={roll._id} className="p-2 flex items-center justify-between gap-2">
                                                    <div className="min-w-0">
                                                        <div className="flex items-center gap-1.5">
                                                            <span className="font-mono font-bold text-text-main">{roll.rollNo}</span>
                                                            {roll.widthIn != null && <span className="text-[10px] text-text-muted">{roll.widthIn}"</span>}
                                                            <span className="text-[10px] text-text-muted">• {formatDate(roll.receivedDate)}</span>
                                                        </div>
                                                        <div className="text-[10px] text-emerald-700 dark:text-emerald-400 font-mono">
                                                            Remaining: {roll.remainingWeightKg} Kg
                                                            {!roll.lengthNotRecorded && roll.remainingLengthM != null ? ` (${roll.remainingLengthM} m)` : ''}
                                                        </div>
                                                    </div>
                                                    <div className="w-28 shrink-0">
                                                        <input
                                                            type="number"
                                                            step="0.001"
                                                            min="0"
                                                            max={roll.remainingWeightKg}
                                                            placeholder="Deduct Kg"
                                                            value={deductMap[String(roll._id)] ?? ''}
                                                            onChange={(e) => handleDeductChange(roll, e.target.value)}
                                                            className="w-full border border-border rounded p-1.5 bg-app-bg text-xs font-mono text-right"
                                                        />
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )
                                )}
                            </div>
                        )}
                    </div>
                )}

                {/* Adjustment Quantity Input */}
                <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                        Adjustment Quantity {isRollTracked ? '(Kg)' : ''} *
                    </label>
                    {isRollTracked && !(adjustMode === 'DECREASE' && isStockOnlyCorrection) ? (
                        <input
                            type="text"
                            readOnly
                            value={adjustMode === 'INCREASE' ? `+${totalAddedKg} Kg` : `-${totalDeductedKg} Kg`}
                            className="w-full border border-border rounded-md p-2.5 bg-app-bg text-xs font-mono font-bold text-text-main cursor-not-allowed"
                        />
                    ) : (
                        <>
                            <input
                                type="number"
                                step="any"
                                required
                                placeholder={isRollTracked ? 'e.g. 25 (Kg to deduct)' : 'e.g. +50 to increase or -20 to decrease'}
                                value={enteredQuantity}
                                onChange={(e) => setEnteredQuantity(e.target.value)}
                                className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs font-mono font-bold text-text-main focus:outline-none focus:border-primary"
                            />
                            {!isRollTracked && (
                                <span className="block text-[11px] text-text-muted mt-1">
                                    Enter a <strong>positive number</strong> (e.g. <code>+50</code>) to add stock, or a <strong>negative number</strong> (e.g. <code>-20</code>) to deduct stock.
                                </span>
                            )}
                        </>
                    )}
                </div>

                {/* Reason / Notes */}
                <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                        Reason / Notes *
                    </label>
                    <textarea
                        rows={3}
                        required
                        placeholder="e.g. Physical audit count discrepancy, damaged material scrap, manual stock intake..."
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-sans"
                    />
                </div>

                {/* Actions */}
                <div className="pt-3 border-t border-border flex justify-end gap-3">
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-4 py-2 bg-app-bg border border-border text-text-muted hover:text-text-main font-semibold rounded-lg text-xs transition-colors cursor-pointer"
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        disabled={isSubmitting}
                        className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white font-extrabold rounded-lg text-xs transition-all shadow-md flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                        <CheckCircle2 size={15} />
                        <span>{isSubmitting ? 'Recording Adjustment...' : 'Record Adjustment'}</span>
                    </button>
                </div>
            </form>
        </SlideOverPanel>
    );
}
