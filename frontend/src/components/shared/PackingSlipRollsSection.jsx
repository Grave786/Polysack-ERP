import { useState, useEffect, useRef } from 'react';
import { Plus, Trash2, Layers, AlertCircle, Search, ChevronDown, X, Loader2 } from 'lucide-react';
import axiosInstance from '../../api/axiosInstance';
import { resolveBagWeightSpec } from '../../utils/bagWeightHelper';
import { formatDate } from '../../utils/dateUtils';

/**
 * Empty roll template
 */
export const createEmptyRoll = (index = 1) => ({
    rollNo: '',
    rollNumber: '',
    length: '',
    fabricLength: '',
    width: '',
    grossWeight: '',
    netWeight: '',
    fabricAverage: '',
    qtyKgs: '',
    totalQuantityKg: '',
    qtyPcs: '',
    totalQuantityPcs: ''
});

/**
 * Searchable Combobox for Available Inventory Rolls.
 * Queries /work-orders/available-rolls with debounce or filters provided availableRolls.
 */
function SearchableRollPicker({
    roll,
    idx,
    required,
    onSelectRoll,
    onClearRoll,
    availableRolls = [],
    rawMaterialId = null,
    rawMaterialLabel = '',
    sortBy = 'width_fifo',
    allSelectedRolls = []
}) {
    const [isOpen, setIsOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [inputValue, setInputValue] = useState(roll.rollNumber || roll.rollNo || '');
    const [options, setOptions] = useState([]);
    const [counts, setCounts] = useState({ inStock: 0, lowStock: 0, outOfStock: 0, total: 0, otherMaterialsCount: 0 });
    const [showingOtherMaterials, setShowingOtherMaterials] = useState(false);
    const [hideOutOfStock, setHideOutOfStock] = useState(false);
    const [includeOtherMaterials, setIncludeOtherMaterials] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const containerRef = useRef(null);
    const inputRef = useRef(null);

    useEffect(() => {
        setIncludeOtherMaterials(false);
    }, [rawMaterialId]);

    // Sync input value with current roll
    useEffect(() => {
        setInputValue(roll.rollNumber || roll.rollNo || '');
    }, [roll.rollNumber, roll.rollNo]);

    // Handle outside clicks to close dropdown
    useEffect(() => {
        const handleClickOutside = (e) => {
            if (containerRef.current && !containerRef.current.contains(e.target)) {
                setIsOpen(false);
                setInputValue(roll.rollNumber || roll.rollNo || '');
                setSearchQuery('');
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [roll.rollNumber, roll.rollNo]);

    // Query available rolls with debounce or in-memory if availableRolls is provided
    useEffect(() => {
        if (!isOpen) return;

        if (availableRolls && availableRolls.length > 0) {
            const q = searchQuery.trim().toLowerCase();
            const filtered = q
                ? availableRolls.filter((r) => {
                    const terms = q.split(/\s+/).filter(Boolean);
                    const combined = `${r.rollNo || r.rollNumber || ''} ${r.materialName || ''} ${r.color || ''} ${r.materialQualityFabric || ''} ${r.laminationType || ''} ${r.fabricGrammage || ''} ${r.fabricAverage != null ? `${r.fabricAverage} gsm ${r.fabricAverage}` : ''} ${r.width != null ? `${r.width} inch ${r.width}" ${r.width}` : ''} ${r.grossWeight != null ? `${r.grossWeight} kg ${r.grossWeight}` : ''} ${r.grnNumber || ''}`.toLowerCase();
                    return terms.every((t) => combined.includes(t));
                })
                : availableRolls;
            const visible = hideOutOfStock
                ? filtered.filter((r) => r.stockStatus !== 'OUT_OF_STOCK' && r.stockStatus !== 'DAMAGED')
                : filtered;
            setOptions(visible.slice(0, 30));
            return;
        }

        setIsLoading(true);
        const timer = setTimeout(async () => {
            try {
                const params = { limit: 50, sortBy };
                if (rawMaterialId) {
                    params.rawMaterialId = rawMaterialId;
                }
                if (hideOutOfStock) {
                    params.hideOutOfStock = true;
                }
                if (includeOtherMaterials) {
                    params.includeOtherMaterials = true;
                }
                if (searchQuery.trim()) {
                    params.search = searchQuery.trim();
                }
                const res = await axiosInstance.get('/work-orders/available-rolls', { params });
                if (res.data?.success && Array.isArray(res.data?.data)) {
                    setOptions(res.data.data);
                    setCounts(res.data?.counts || { inStock: 0, lowStock: 0, outOfStock: 0, total: res.data.data.length, otherMaterialsCount: 0 });
                    setShowingOtherMaterials(Boolean(res.data?.showingOtherMaterials));
                } else {
                    setOptions([]);
                    setCounts({ inStock: 0, lowStock: 0, outOfStock: 0, total: 0, otherMaterialsCount: 0 });
                    setShowingOtherMaterials(false);
                }
            } catch (err) {
                console.error('Failed to fetch available rolls:', err);
                setOptions([]);
            } finally {
                setIsLoading(false);
            }
        }, 200);

        return () => clearTimeout(timer);
    }, [isOpen, searchQuery, availableRolls, rawMaterialId, sortBy, hideOutOfStock, includeOtherMaterials]);

    const handleFocus = (e) => {
        setIsOpen(true);
        e.target.select();
        setSearchQuery('');
    };

    const handleChange = (e) => {
        const val = e.target.value;
        setInputValue(val);
        setSearchQuery(val);
        if (!isOpen) setIsOpen(true);
    };

    const handleSelectOption = (item) => {
        if (item.stockStatus === 'OUT_OF_STOCK' || item.stockStatus === 'DAMAGED') {
            return;
        }
        const rNo = item.rollNo || item.rollNumber || '';
        const selectedIds = new Set(
            (allSelectedRolls || [])
                .filter((_, i) => i !== idx)
                .map((r) => String(r.rollId || r._id || ''))
                .filter(Boolean)
        );
        const itemWidth = item.width != null ? Number(item.width) : null;
        const itemTime = item.receivedDate ? new Date(item.receivedDate).getTime() : Number.MAX_SAFE_INTEGER;
        const olderUnpicked = options.find((other) => {
            if (other.stockStatus === 'OUT_OF_STOCK' || other.stockStatus === 'DAMAGED') return false;
            if (String(other._id) === String(item._id)) return false;
            if (selectedIds.has(String(other._id))) return false;
            if (itemWidth !== null && (other.width == null || Number(other.width) !== itemWidth)) return false;
            const otherTime = other.receivedDate ? new Date(other.receivedDate).getTime() : Number.MAX_SAFE_INTEGER;
            if (otherTime < itemTime) return true;
            if (otherTime === itemTime && (other.pickOrder || 9999) < (item.pickOrder || 9999)) return true;
            return false;
        });

        setInputValue(rNo);
        setSearchQuery('');
        setIsOpen(false);
        onSelectRoll(idx, {
            ...item,
            fifoOverride: Boolean(olderUnpicked),
            olderRollInStock: olderUnpicked ? (olderUnpicked.rollNo || olderUnpicked.rollNumber || '') : ''
        });
    };

    const handleClear = (e) => {
        e.stopPropagation();
        setInputValue('');
        setSearchQuery('');
        onClearRoll(idx);
        inputRef.current?.focus();
    };

    const hasSelection = Boolean(roll.rollId || roll.rollNumber || roll.rollNo);

    const getStatusBadge = (item) => {
        switch (item.stockStatus) {
            case 'IN_STOCK':
                return { label: 'In stock', cls: 'text-emerald-700 dark:text-emerald-400 bg-emerald-500/15 border-emerald-500/30' };
            case 'LOW_STOCK':
                return { label: 'Low stock', cls: 'text-amber-700 dark:text-amber-400 bg-amber-500/15 border-amber-500/30' };
            case 'OUT_OF_STOCK':
                return { label: 'Out of stock', cls: 'text-rose-700 dark:text-rose-400 bg-rose-500/15 border-rose-500/30' };
            case 'DAMAGED':
                return { label: 'Damaged', cls: 'text-slate-700 dark:text-slate-300 bg-slate-500/15 border-slate-500/30' };
            default:
                return { label: 'In stock', cls: 'text-emerald-700 dark:text-emerald-400 bg-emerald-500/15 border-emerald-500/30' };
        }
    };

    return (
        <div className="relative w-full" ref={containerRef}>
            <div className="relative flex items-center">
                <Search size={13} className="absolute left-2 text-text-muted pointer-events-none" />
                <input
                    ref={inputRef}
                    type="text"
                    required={required && !hasSelection}
                    placeholder="Search roll #, spec, color..."
                    value={inputValue}
                    onFocus={handleFocus}
                    onChange={handleChange}
                    className="w-full pl-7 pr-12 py-1.5 bg-card-bg border border-border rounded text-xs font-mono font-bold text-text-main placeholder:font-sans placeholder:font-normal placeholder:text-text-muted focus:outline-none focus:border-primary truncate"
                />
                <div className="absolute right-1.5 flex items-center gap-0.5">
                    {isLoading && (
                        <Loader2 size={12} className="animate-spin text-primary" />
                    )}
                    {hasSelection && !isLoading && (
                        <button
                            type="button"
                            onClick={handleClear}
                            className="p-1 text-text-muted hover:text-danger rounded hover:bg-danger/10 transition-colors cursor-pointer"
                            title="Clear roll selection"
                        >
                            <X size={12} />
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={() => {
                            if (!isOpen) {
                                setIsOpen(true);
                                inputRef.current?.focus();
                            } else {
                                setIsOpen(false);
                            }
                        }}
                        className="p-1 text-text-muted hover:text-text-main rounded transition-colors cursor-pointer"
                    >
                        <ChevronDown size={13} className={`transition-transform duration-150 ${isOpen ? 'rotate-180 text-primary' : ''}`} />
                    </button>
                </div>
            </div>

            {/* Dropdown Options List */}
            {isOpen && (
                <div className="absolute left-0 top-full mt-1 w-80 sm:w-96 max-w-[92vw] bg-card-bg border border-border rounded-lg shadow-2xl z-50 overflow-hidden font-sans animate-in fade-in zoom-in-95 duration-100">
                    <div className="px-2.5 py-1.5 border-b border-border bg-app-bg/70 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[10px] font-bold text-text-main">
                            <span className="truncate">
                                {rawMaterialId
                                    ? `Rolls for ${rawMaterialLabel || 'Selected Fabric'}`
                                    : 'Select primary raw material first'}
                            </span>
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setHideOutOfStock((prev) => !prev);
                                }}
                                className={`shrink-0 px-1.5 py-0.5 rounded border text-[9.5px] font-semibold transition-colors cursor-pointer ${
                                    hideOutOfStock
                                        ? 'bg-primary text-sidebar-bg border-primary'
                                        : 'bg-card-bg text-text-muted border-border hover:border-primary/50'
                                }`}
                            >
                                {hideOutOfStock ? 'Hiding out of stock' : 'Hide out of stock'}
                            </button>
                        </div>
                        <div className="text-[9.5px] text-text-muted flex items-center justify-between">
                            <span>
                                {isLoading
                                    ? 'Searching rolls...'
                                    : `${counts.inStock} in stock, ${counts.lowStock} low, ${counts.outOfStock} out of stock`}
                            </span>
                            {showingOtherMaterials && (
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setIncludeOtherMaterials(false);
                                    }}
                                    className="text-primary hover:underline font-semibold cursor-pointer"
                                >
                                    Selected fabric only
                                </button>
                            )}
                        </div>
                    </div>

                    <ul className="max-h-60 overflow-y-auto divide-y divide-border/50 text-xs">
                        {isLoading && options.length === 0 ? (
                            <li className="p-4 text-center text-text-muted text-[11px] flex items-center justify-center gap-2">
                                <Loader2 size={14} className="animate-spin text-primary" />
                                <span>Searching rolls...</span>
                            </li>
                        ) : options.length === 0 ? (
                            <li className="p-4 text-center text-text-muted text-[11px] space-y-2">
                                <div>
                                    {!rawMaterialId
                                        ? 'Select the primary raw material first, or search by roll number.'
                                        : searchQuery
                                            ? `No rolls match "${searchQuery}" for ${rawMaterialLabel || 'selected fabric'}.`
                                            : `No rolls recorded for ${rawMaterialLabel || 'selected fabric'}.`}
                                </div>
                                {rawMaterialId && counts.otherMaterialsCount > 0 && !includeOtherMaterials && (
                                    <div className="space-y-1">
                                        <p className="text-[10px] text-text-muted/90">
                                            {counts.otherMaterialsCount} roll{counts.otherMaterialsCount === 1 ? '' : 's'} of other materials exist.
                                        </p>
                                        <button
                                            type="button"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setIncludeOtherMaterials(true);
                                            }}
                                            className="px-2.5 py-1 bg-primary/10 hover:bg-primary/20 text-primary border border-primary/30 rounded text-[10.5px] font-bold cursor-pointer"
                                        >
                                            Show rolls of other materials
                                        </button>
                                    </div>
                                )}
                            </li>
                        ) : (
                            options.map((item) => {
                                const isCurrent = String(roll.rollId || roll._id) === String(item._id);
                                const isDisabled = item.stockStatus === 'OUT_OF_STOCK' || item.stockStatus === 'DAMAGED';
                                const statusBadge = getStatusBadge(item);
                                const isDifferentMaterial = Boolean(
                                    showingOtherMaterials &&
                                    rawMaterialId &&
                                    Array.isArray(item.rawMaterialIds) &&
                                    !item.rawMaterialIds.includes(String(rawMaterialId))
                                );
                                const specParts = [
                                    item.materialName,
                                    item.color,
                                    item.materialQualityFabric,
                                    item.width != null ? `${item.width}"` : '',
                                    item.fabricAverage != null ? `${item.fabricAverage} GSM` : (item.fabricGrammage ? `${item.fabricGrammage} GSM` : ''),
                                    item.laminationType
                                ].filter(Boolean);

                                return (
                                    <li
                                        key={item._id}
                                        onClick={() => handleSelectOption(item)}
                                        title={isDisabled ? (item.statusReason || 'Roll cannot be issued') : undefined}
                                        className={`p-2 transition-colors flex flex-col gap-0.5 ${
                                            isDisabled
                                                ? 'opacity-55 cursor-not-allowed bg-app-bg/40'
                                                : 'hover:bg-primary/10 cursor-pointer'
                                        } ${
                                            isCurrent ? 'bg-primary/15 border-l-2 border-primary' : ''
                                        }`}
                                    >
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-1 min-w-0 flex-wrap">
                                                {item.pickOrder && (
                                                    <span className="text-[9px] font-mono font-extrabold bg-slate-200 dark:bg-slate-700 text-text-main px-1.5 py-0.2 rounded shrink-0">
                                                        #{item.pickOrder}
                                                    </span>
                                                )}
                                                <span className="font-mono font-bold text-text-main text-xs truncate">
                                                    {item.rollNo || item.rollNumber}
                                                </span>
                                                <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded border shrink-0 ${statusBadge.cls}`}>
                                                    {statusBadge.label}
                                                </span>
                                                {item.lengthNotRecorded && (
                                                    <span className="text-[9px] font-semibold px-1.5 py-0.2 rounded bg-slate-200/80 dark:bg-slate-700/80 text-text-muted shrink-0">
                                                        Length not recorded
                                                    </span>
                                                )}
                                                {isDifferentMaterial && (
                                                    <span className="text-[9px] font-semibold px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-700 dark:text-amber-400 shrink-0">
                                                        Different from selected fabric
                                                    </span>
                                                )}
                                                {isCurrent && (
                                                    <span className="text-[9px] bg-primary text-sidebar-bg font-extrabold px-1.5 py-0.2 rounded shrink-0">
                                                        SELECTED
                                                    </span>
                                                )}
                                            </div>
                                            <span className="shrink-0 text-[10px] font-bold text-text-main bg-app-bg px-1.5 py-0.5 rounded border border-border/60">
                                                {item.lengthNotRecorded
                                                    ? `${Number(item.remainingWeightKg || 0).toLocaleString('en-IN')} Kg`
                                                    : `${Number(item.remainingMeters || 0).toLocaleString('en-IN')}m • ${Number(item.remainingWeightKg || 0).toLocaleString('en-IN')} Kg`}
                                            </span>
                                        </div>

                                        <div className="text-[10px] text-text-muted truncate">
                                            {specParts.length > 0 ? specParts.join(' • ') : 'Standard Fabric Roll'}
                                        </div>

                                        <div className="text-[9px] text-text-muted/85 flex items-center gap-2 flex-wrap font-mono">
                                            {item.width != null && <span>W: {item.width}"</span>}
                                            {item.netWeight != null && <span>NW: {item.netWeight} kg</span>}
                                            {item.grnNumber && <span>GRN: {item.grnNumber}</span>}
                                            {item.receivedDate && <span>Rcvd: {formatDate(item.receivedDate)}</span>}
                                            {item.daysInStock !== undefined && <span>({item.daysInStock}d)</span>}
                                        </div>

                                        {isDisabled && item.statusReason && (
                                            <div className="text-[9.5px] text-rose-600 dark:text-rose-400 font-medium">
                                                {item.statusReason}
                                            </div>
                                        )}
                                        {!isDisabled && item.returnedFromNote && (
                                            <div className="text-[9.5px] text-blue-600 dark:text-blue-400 font-medium">
                                                {item.returnedFromNote}
                                            </div>
                                        )}
                                    </li>
                                );
                            })
                        )}
                    </ul>
                </div>
            )}
        </div>
    );
}

/**
 * Reusable Packing Slip & Roll Specifications Component.
 * Supports multiple rolls per GRN / Work Order with inline validation hints and live tally.
 */
export default function PackingSlipRollsSection({
    rolls = [],
    onChange,
    availableRolls = [],
    allowRollSelection = false,
    selectedFinishedGood = null,
    rawMaterialId = null,
    rawMaterialLabel = '',
    title = 'Packing Slip & Roll Specifications',
    subtitle = 'Inward roll specifications from paper packing list',
    required = false
}) {
    const [sortBy, setSortBy] = useState('width_fifo');
    const computeRollQtyPcs = (rollObj) => {
        if (!selectedFinishedGood) return '';
        const spec = resolveBagWeightSpec(selectedFinishedGood);
        if (!spec?.weightGrams || spec.weightGrams <= 0 || spec.isUnrealistic) return '';
        const kg = Number(rollObj.totalQuantityKg || rollObj.qtyKgs || rollObj.netWeight || rollObj.grossWeight || 0);
        if (!Number.isFinite(kg) || kg <= 0) return '';
        return String(Math.round((kg * 1000) / spec.weightGrams));
    };
    const handleAddRoll = () => {
        onChange([...rolls, createEmptyRoll(rolls.length + 1)]);
    };

    const handleRemoveRoll = (indexToRemove) => {
        if (rolls.length <= 1 && required) {
            onChange([createEmptyRoll(1)]);
            return;
        }
        onChange(rolls.filter((_, idx) => idx !== indexToRemove));
    };

    const handleSelectAvailableRoll = (idx, selectedRoll) => {
        const updated = rolls.map((roll, i) => {
            if (i !== idx) return roll;
            const lenNotRecorded = Boolean(selectedRoll.lengthNotRecorded);
            const initMeters = lenNotRecorded ? '' : (selectedRoll.remainingMeters ?? '');
            const initKg = selectedRoll.remainingWeightKg != null && Number(selectedRoll.remainingWeightKg) > 0
                ? selectedRoll.remainingWeightKg
                : (selectedRoll.netWeight != null ? selectedRoll.netWeight : roll.netWeight);
            const nextRoll = {
                ...roll,
                _id: selectedRoll._id,
                rollId: selectedRoll._id,
                sourceRoll: { id: selectedRoll._id, source: selectedRoll.source || 'GRN' },
                rollNo: selectedRoll.rollNo,
                rollNumber: selectedRoll.rollNo,
                materialName: selectedRoll.materialName || '',
                stockStatus: selectedRoll.stockStatus || 'IN_STOCK',
                statusReason: selectedRoll.statusReason || '',
                lengthNotRecorded: lenNotRecorded,
                remainingMeters: selectedRoll.remainingMeters,
                remainingWeightKg: selectedRoll.remainingWeightKg,
                usedMeters: selectedRoll.usedMeters,
                fabricLength: initMeters,
                length: initMeters,
                width: selectedRoll.width != null ? selectedRoll.width : roll.width,
                grossWeight: selectedRoll.grossWeight != null ? selectedRoll.grossWeight : roll.grossWeight,
                netWeight: initKg,
                fabricAverage: selectedRoll.fabricAverage != null ? selectedRoll.fabricAverage : roll.fabricAverage,
                totalQuantityKg: initKg != null ? initKg : (selectedRoll.totalQuantityKg != null ? selectedRoll.totalQuantityKg : roll.totalQuantityKg),
                fifoOverride: Boolean(selectedRoll.fifoOverride),
                olderRollInStock: selectedRoll.olderRollInStock || ''
            };
            const computedPcs = selectedFinishedGood
                ? computeRollQtyPcs(nextRoll)
                : (selectedRoll.totalQuantityPcs != null ? selectedRoll.totalQuantityPcs : roll.totalQuantityPcs);
            nextRoll.totalQuantityPcs = computedPcs;
            nextRoll.qtyPcs = computedPcs;
            return nextRoll;
        });
        onChange(updated);
    };

    const handleClearRoll = (idx) => {
        const updated = rolls.map((roll, i) => {
            if (i !== idx) return roll;
            return {
                ...roll,
                _id: undefined,
                rollId: '',
                sourceRoll: undefined,
                rollNo: '',
                rollNumber: '',
                materialName: '',
                stockStatus: '',
                statusReason: '',
                lengthNotRecorded: false,
                remainingMeters: '',
                remainingWeightKg: '',
                usedMeters: '',
                fabricLength: '',
                length: ''
            };
        });
        onChange(updated);
    };

    const canSelectFromInventory = Boolean(
        allowRollSelection ||
        (availableRolls && availableRolls.length > 0) ||
        title?.toLowerCase().includes('job order') ||
        title?.toLowerCase().includes('work order')
    );

    const handleRollChange = (index, field, value) => {
        const updated = rolls.map((roll, idx) => {
            if (idx !== index) return roll;
            let nextValue = value;
            if (roll.rollId && nextValue !== '' && !isNaN(Number(nextValue))) {
                const numVal = Number(nextValue);
                if ((field === 'fabricLength' || field === 'length') && !roll.lengthNotRecorded && roll.remainingMeters != null && numVal > Number(roll.remainingMeters)) {
                    nextValue = String(roll.remainingMeters);
                }
                if ((field === 'netWeight' || field === 'qtyKgs' || field === 'totalQuantityKg') && roll.remainingWeightKg != null && Number(roll.remainingWeightKg) > 0 && numVal > Number(roll.remainingWeightKg)) {
                    nextValue = String(roll.remainingWeightKg);
                }
            }
            const updatedRoll = {
                ...roll,
                [field]: nextValue
            };
            if (field === 'rollNumber' || field === 'rollNo') {
                updatedRoll.rollNumber = nextValue;
                updatedRoll.rollNo = nextValue;
            }
            if (field === 'fabricLength' || field === 'length') {
                updatedRoll.fabricLength = nextValue;
                updatedRoll.length = nextValue;
            }
            if (field === 'totalQuantityKg' || field === 'qtyKgs' || field === 'netWeight' || field === 'grossWeight') {
                if (field === 'totalQuantityKg' || field === 'qtyKgs') {
                    updatedRoll.totalQuantityKg = nextValue;
                    updatedRoll.qtyKgs = nextValue;
                }
                if (selectedFinishedGood) {
                    const computedPcs = computeRollQtyPcs(updatedRoll);
                    updatedRoll.totalQuantityPcs = computedPcs;
                    updatedRoll.qtyPcs = computedPcs;
                }
            }
            if (field === 'totalQuantityPcs' || field === 'qtyPcs') {
                updatedRoll.totalQuantityPcs = nextValue;
                updatedRoll.qtyPcs = nextValue;
            }
            return updatedRoll;
        });
        onChange(updated);
    };

    // Live tallies
    const totalRolls = rolls.length;
    const totalGrossWeight = rolls.reduce((acc, r) => acc + (Number(r.grossWeight) || 0), 0);
    const totalNetWeight = rolls.reduce((acc, r) => acc + (Number(r.netWeight) || 0), 0);
    const totalKg = rolls.reduce((acc, r) => acc + (Number(r.totalQuantityKg ?? r.qtyKgs) || 0), 0);
    const totalPcs = rolls.reduce((acc, r) => acc + (Number(r.totalQuantityPcs ?? r.qtyPcs) || 0), 0);

    return (
        <div className="space-y-3 pt-3 border-t border-border font-sans">
            {/* Header with Title, Sort Control, and + Add Roll Button */}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                    <div className="p-1 rounded bg-primary/10 text-primary">
                        <Layers size={15} />
                    </div>
                    <div>
                        <h4 className="text-xs font-bold uppercase tracking-wider text-text-main flex items-center gap-1.5">
                            <span>{title}</span>
                            {required && <span className="text-danger">*</span>}
                        </h4>
                        <p className="text-[10px] text-text-muted">{subtitle}</p>
                    </div>
                </div>
                <div className="flex items-center gap-2">
                    {canSelectFromInventory && (
                        <select
                            value={sortBy}
                            onChange={(e) => setSortBy(e.target.value)}
                            className="border border-border rounded-md px-2 py-1 bg-card-bg text-[10.5px] font-semibold text-text-main focus:outline-none focus:border-primary cursor-pointer"
                            title="Roll picker sort order"
                        >
                            <option value="width_fifo">Width ascending + FIFO</option>
                            <option value="fifo">FIFO only</option>
                        </select>
                    )}

                    <button
                        type="button"
                        onClick={handleAddRoll}
                        className="flex items-center gap-1 px-2.5 py-1 bg-primary/10 hover:bg-primary/20 text-primary border border-primary/30 rounded-md text-[11px] font-bold transition-all cursor-pointer shadow-2xs"
                    >
                        <Plus size={13} />
                        <span>+ Add Roll</span>
                    </button>
                </div>
            </div>

            {/* Empty State */}
            {rolls.length === 0 ? (
                <div className="p-4 border border-dashed border-border rounded-lg text-center bg-app-bg/50">
                    <p className="text-xs text-text-muted">No rolls added yet.</p>
                    <button
                        type="button"
                        onClick={handleAddRoll}
                        className="mt-2 text-xs font-bold text-primary hover:underline cursor-pointer"
                    >
                        + Add First Roll
                    </button>
                </div>
            ) : (
                <div className="space-y-3">
                    {rolls.map((roll, idx) => {
                        const gwNum = Number(roll.grossWeight);
                        const nwNum = Number(roll.netWeight);
                        const isNwExceeded = !isNaN(gwNum) && !isNaN(nwNum) && gwNum > 0 && nwNum > gwNum;

                        return (
                            <div
                                key={idx}
                                className="bg-app-bg border border-border/80 rounded-lg p-3 space-y-2.5 shadow-2xs hover:border-primary/40 transition-colors"
                            >
                                {/* Row Top: Identifier and Remove button */}
                                <div className="flex items-center justify-between border-b border-border/60 pb-1.5">
                                    <div className="flex items-center gap-2">
                                        <span className="text-[10px] font-extrabold uppercase bg-primary text-sidebar-bg px-2 py-0.5 rounded">
                                            Roll #{idx + 1}
                                        </span>
                                        {(roll.rollNumber || roll.rollNo) && (
                                            <span className="text-xs font-mono font-bold text-text-main">
                                                {roll.rollNumber || roll.rollNo}
                                            </span>
                                        )}
                                    </div>

                                    <button
                                        type="button"
                                        onClick={() => handleRemoveRoll(idx)}
                                        className="text-text-muted hover:text-danger p-1 rounded hover:bg-danger/10 transition-colors cursor-pointer"
                                        title="Remove roll"
                                        aria-label={`Remove roll ${idx + 1}`}
                                    >
                                        <Trash2 size={13} />
                                    </button>
                                </div>

                                {/* Inputs Grid */}
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                    {/* Roll No. */}
                                    <div className="col-span-2 sm:col-span-1">
                                        <div className="flex items-center justify-between mb-0.5">
                                            <label className="block text-[10px] font-bold uppercase tracking-wide text-text-main">
                                                Roll No. <span className="text-danger">*</span>
                                            </label>
                                            {canSelectFromInventory && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const toggled = !roll.isManualEntry;
                                                        handleRollChange(idx, 'isManualEntry', toggled);
                                                    }}
                                                    className="text-[9px] text-primary hover:underline font-semibold cursor-pointer"
                                                >
                                                    {roll.isManualEntry ? 'Select Roll' : 'Manual'}
                                                </button>
                                            )}
                                        </div>

                                        {canSelectFromInventory && !roll.isManualEntry ? (
                                            <SearchableRollPicker
                                                roll={roll}
                                                idx={idx}
                                                required={required}
                                                onSelectRoll={handleSelectAvailableRoll}
                                                onClearRoll={handleClearRoll}
                                                availableRolls={availableRolls}
                                                rawMaterialId={rawMaterialId}
                                                rawMaterialLabel={rawMaterialLabel}
                                                sortBy={sortBy}
                                                allSelectedRolls={rolls}
                                            />
                                        ) : (
                                            <input
                                                type="text"
                                                required={required}
                                                maxLength={50}
                                                placeholder="e.g. 1388/27"
                                                value={roll.rollNumber || roll.rollNo || ''}
                                                onChange={(e) => handleRollChange(idx, 'rollNo', e.target.value)}
                                                className="w-full border border-border rounded p-1.5 bg-card-bg text-xs font-mono font-bold text-text-main focus:outline-none focus:border-primary uppercase"
                                            />
                                        )}
                                        {roll.materialName && (
                                            <p className="text-[9.5px] text-primary font-medium truncate mt-0.5">
                                                {roll.materialName}
                                                {roll.lengthNotRecorded
                                                    ? ` • Length not recorded • ${roll.remainingWeightKg ?? roll.netWeight ?? 0} Kg`
                                                    : (roll.remainingMeters != null ? ` • Stock: ${roll.remainingMeters}m${roll.remainingWeightKg != null ? ` (${roll.remainingWeightKg} Kg)` : ''}` : '')}
                                            </p>
                                        )}
                                    </div>

                                    {/* Fabric Length (Meters) */}
                                    <div>
                                        <label className="block text-[10px] font-bold uppercase tracking-wide text-text-main mb-0.5">
                                            Length (M)
                                        </label>
                                        <input
                                            type="number"
                                            step="0.001"
                                            min="0.001"
                                            max="50000"
                                            placeholder="0.001–50,000"
                                            value={(roll.fabricLength !== undefined && roll.fabricLength !== null && roll.fabricLength !== '') ? roll.fabricLength : (roll.length ?? '')}
                                            onChange={(e) => handleRollChange(idx, 'length', e.target.value)}
                                            className="w-full border border-border rounded p-1.5 bg-card-bg text-xs font-mono text-text-main focus:outline-none focus:border-primary"
                                        />
                                    </div>

                                    {/* Width (Inches) */}
                                    <div>
                                        <label className="block text-[10px] font-bold uppercase tracking-wide text-text-main mb-0.5">
                                            Width (In)
                                        </label>
                                        <input
                                            type="number"
                                            step="0.001"
                                            min="0.001"
                                            placeholder="e.g. 58"
                                            value={roll.width !== undefined && roll.width !== null ? roll.width : ''}
                                            onChange={(e) => handleRollChange(idx, 'width', e.target.value)}
                                            className="w-full border border-border rounded p-1.5 bg-card-bg text-xs font-mono text-text-main focus:outline-none focus:border-primary"
                                        />
                                    </div>

                                    {/* Gross Weight (Kg) */}
                                    <div>
                                        <label className="block text-[10px] font-bold uppercase tracking-wide text-text-main mb-0.5">
                                            G.W. (Kg)
                                        </label>
                                        <input
                                            type="number"
                                            step="0.001"
                                            min="0.001"
                                            max="10000"
                                            placeholder="Max 10,000"
                                            value={roll.grossWeight !== undefined && roll.grossWeight !== null ? roll.grossWeight : ''}
                                            onChange={(e) => handleRollChange(idx, 'grossWeight', e.target.value)}
                                            className="w-full border border-border rounded p-1.5 bg-card-bg text-xs font-mono text-text-main focus:outline-none focus:border-primary"
                                        />
                                    </div>

                                    {/* Net Weight (Kg) */}
                                    <div>
                                        <div className="flex items-center justify-between mb-0.5">
                                            <label className="block text-[10px] font-bold uppercase tracking-wide text-text-main">
                                                N.W. (Kg)
                                            </label>
                                            <span className="text-[9px] text-text-muted">≤ G.W.</span>
                                        </div>
                                        <input
                                            type="number"
                                            step="0.001"
                                            min="0.001"
                                            max="10000"
                                            placeholder="Net Wt"
                                            value={roll.netWeight !== undefined && roll.netWeight !== null ? roll.netWeight : ''}
                                            onChange={(e) => handleRollChange(idx, 'netWeight', e.target.value)}
                                            className={`w-full border rounded p-1.5 bg-card-bg text-xs font-mono text-text-main focus:outline-none ${
                                                isNwExceeded ? 'border-amber-500 focus:border-amber-600 bg-amber-50/20' : 'border-border focus:border-primary'
                                            }`}
                                        />
                                    </div>

                                    {/* Total Quantity in Kgs */}
                                    <div>
                                        <label className="block text-[10px] font-bold uppercase tracking-wide text-text-main mb-0.5">
                                            Qty (Kgs)
                                        </label>
                                        <input
                                            type="number"
                                            step="0.001"
                                            min="0"
                                            placeholder="Roll Wt"
                                            value={(roll.totalQuantityKg !== undefined && roll.totalQuantityKg !== null && roll.totalQuantityKg !== '') ? roll.totalQuantityKg : (roll.qtyKgs ?? '')}
                                            onChange={(e) => handleRollChange(idx, 'qtyKgs', e.target.value)}
                                            className="w-full border border-border rounded p-1.5 bg-card-bg text-xs font-mono text-text-main focus:outline-none focus:border-primary"
                                        />
                                    </div>

                                    {/* Total Quantity in Pcs */}
                                    <div className="col-span-1 sm:col-span-1">
                                        <label className="block text-[10px] font-bold uppercase tracking-wide text-text-main mb-0.5">
                                            Qty (Pcs)
                                        </label>
                                        <input
                                            type="number"
                                            step="1"
                                            min="0"
                                            placeholder="Piece count"
                                            value={(roll.totalQuantityPcs !== undefined && roll.totalQuantityPcs !== null && roll.totalQuantityPcs !== '') ? roll.totalQuantityPcs : (roll.qtyPcs ?? '')}
                                            onChange={(e) => handleRollChange(idx, 'qtyPcs', e.target.value)}
                                            className="w-full border border-border rounded p-1.5 bg-card-bg text-xs font-mono text-text-main focus:outline-none focus:border-primary"
                                        />
                                    </div>

                                    {/* Fabric Average */}
                                    <div className="col-span-1 sm:col-span-1">
                                        <label className="block text-[10px] font-bold text-text-muted mb-1 uppercase tracking-wider">
                                            Fabric Average
                                        </label>
                                        <input
                                            type="number"
                                            step="0.001"
                                            placeholder="e.g. 120.5"
                                            value={roll.fabricAverage || ''}
                                            onChange={(e) => handleRollChange(idx, 'fabricAverage', e.target.value)}
                                            className="w-full border border-border rounded-md p-2 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary"
                                        />
                                    </div>
                                </div>

                                {/* Low stock warning for selected inventory roll */}
                                {roll.stockStatus === 'LOW_STOCK' && (
                                    <div className="flex items-center gap-1.5 text-[10.5px] text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded px-2 py-1">
                                        <AlertCircle size={12} className="shrink-0" />
                                        <span>
                                            Low stock: only {roll.lengthNotRecorded ? '— m' : `${roll.remainingMeters ?? 0} m`} / {roll.remainingWeightKg ?? 0} Kg left.
                                        </span>
                                    </div>
                                )}

                                {/* Soft validation hint if Net Weight > Gross Weight */}
                                {isNwExceeded && (
                                    <div className="flex items-center gap-1.5 text-[10.5px] text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded px-2 py-1">
                                        <AlertCircle size={12} className="shrink-0" />
                                        <span>Soft check: Net Weight ({nwNum} Kg) exceeds Gross Weight ({gwNum} Kg). Please verify paper slip.</span>
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Tally Summary Bar */}
            {rolls.length > 0 && (
                <div className="bg-primary/5 border border-primary/20 rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-3">
                        <span className="text-[11px] font-extrabold text-primary uppercase">
                            Total: {totalRolls} Roll{totalRolls > 1 ? 's' : ''}
                        </span>
                        {totalGrossWeight > 0 && (
                            <span className="text-[11px] text-text-muted">
                                G.W.: <strong className="text-text-main">{totalGrossWeight.toFixed(2)} Kg</strong>
                            </span>
                        )}
                        {totalNetWeight > 0 && (
                            <span className="text-[11px] text-text-muted">
                                N.W.: <strong className="text-text-main">{totalNetWeight.toFixed(2)} Kg</strong>
                            </span>
                        )}
                    </div>

                    <div className="flex items-center gap-3 text-[11px]">
                        {totalKg > 0 && (
                            <span className="text-text-muted">
                                Total Wt: <strong className="text-emerald-700 font-bold">{totalKg.toFixed(2)} Kg</strong>
                            </span>
                        )}
                        {totalPcs > 0 && (
                            <span className="text-text-muted">
                                Total Pcs: <strong className="text-emerald-700 font-bold">{totalPcs.toLocaleString()}</strong>
                            </span>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
