import { useState, useEffect, useMemo, forwardRef, useImperativeHandle, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
    Plus, Search, Edit2, Trash2, X, Layers, MapPin,
    Calendar, Package, ArrowUpRight, AlertCircle, CheckCircle2, Clock, FileText, Info
} from 'lucide-react';
import axiosInstance from '../../api/axiosInstance';
import toast from 'react-hot-toast';
import SearchableSelect from '../shared/SearchableSelect';
import FabricRollFormModal from './FabricRollFormModal';
import RollTraceabilityDrawer, { ROLL_STOCK_STATUS_BADGE, formatRollKg, formatRollMeters } from './RollTraceabilityDrawer';
import ClickableRow from '../shared/ClickableRow';
import { formatDate } from '../../utils/dateUtils';

const isFabricRawMaterial = (rm) => {
    const catName = (typeof rm.category === 'object' ? rm.category?.name : rm.category || '').toLowerCase();
    return catName === 'fabric' || catName === 'fabrics' || catName === 'fabric roll' || catName === 'fabric rolls' || (catName.includes('fabric') && !catName.includes('narrow') && !catName.includes('niwar') && !catName.includes('bag'));
};

const FabricRollsRegisterTab = forwardRef(function FabricRollsRegisterTab({ onAddRoll, onEditRoll } = {}, ref) {
    const [rolls, setRolls] = useState([]);
    const [summary, setSummary] = useState({ total: 0, inStock: 0, lowStock: 0, outOfStock: 0, damaged: 0, incomplete: 0 });
    const [nextCode, setNextCode] = useState('ROLL-001');
    const [pagination, setPagination] = useState({ total: 0, page: 1, limit: 25, pages: 1 });
    const [isLoading, setIsLoading] = useState(true);
    const [accessDenied, setAccessDenied] = useState(false);

    // Filters
    const [scopeFilter, setScopeFilter] = useState('FABRIC'); // 'FABRIC' | 'ALL'
    const [search, setSearch] = useState('');
    const [rawMaterialFilter, setRawMaterialFilter] = useState('');
    const [stockStatusFilter, setStockStatusFilter] = useState('ALL');
    const [sourceFilter, setSourceFilter] = useState('ALL');
    const [locationFilter, setLocationFilter] = useState('');
    const [page, setPage] = useState(1);

    // Master options
    const [rawMaterials, setRawMaterials] = useState([]);
    const [locations, setLocations] = useState([]);

    // Modal state (standalone fallback)
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingRoll, setEditingRoll] = useState(null);

    // Detail drawer state
    const [detailRoll, setDetailRoll] = useState(null);
    const [returnToDetailRoll, setReturnToDetailRoll] = useState(null);
    const [rollLifecycle, setRollLifecycle] = useState(null);
    const [isLoadingLifecycle, setIsLoadingLifecycle] = useState(false);

    useEffect(() => {
        if (!detailRoll?._id || detailRoll?.isIncomplete) {
            setRollLifecycle(null);
            return;
        }
        let cancelled = false;
        setIsLoadingLifecycle(true);
        axiosInstance.get(`/fabric-rolls/${detailRoll._id}/lifecycle`)
            .then((res) => {
                if (!cancelled && res.data?.success) {
                    setRollLifecycle(res.data.data);
                }
            })
            .catch(() => {
                if (!cancelled) setRollLifecycle(null);
            })
            .finally(() => {
                if (!cancelled) setIsLoadingLifecycle(false);
            });
        return () => { cancelled = true; };
    }, [detailRoll?._id, detailRoll?.isIncomplete]);

    const fetchRolls = useCallback(async () => {
        setIsLoading(true);
        setAccessDenied(false);
        try {
            const params = { page, limit: 25, scope: scopeFilter };
            if (search.trim()) params.search = search.trim();
            if (rawMaterialFilter) params.rawMaterialId = rawMaterialFilter;
            if (stockStatusFilter !== 'ALL') params.stockStatus = stockStatusFilter;
            if (sourceFilter !== 'ALL') params.source = sourceFilter;
            if (locationFilter) params.locationId = locationFilter;

            const res = await axiosInstance.get('/fabric-rolls', { params });
            if (res.data?.success) {
                setRolls(Array.isArray(res.data.data) ? res.data.data : []);
                if (res.data.summary) setSummary(res.data.summary);
                if (res.data.nextCode) setNextCode(res.data.nextCode);
                if (res.data.pagination) setPagination(res.data.pagination);
            }
        } catch (err) {
            if (err?.response?.status === 403) {
                setAccessDenied(true);
                setRolls([]);
            } else {
                console.error('Failed to fetch fabric rolls:', err);
                toast.error(err.response?.data?.message || 'Failed to load Fabric Rolls');
            }
        } finally {
            setIsLoading(false);
        }
    }, [page, scopeFilter, search, rawMaterialFilter, stockStatusFilter, sourceFilter, locationFilter]);

    useEffect(() => {
        fetchRolls();
    }, [fetchRolls]);

    useEffect(() => {
        const fetchMasters = async () => {
            try {
                const [rmRes, locRes] = await Promise.all([
                    axiosInstance.get('/raw-materials?limit=500'),
                    axiosInstance.get('/locations?limit=200')
                ]);
                setRawMaterials(rmRes.data?.data || []);
                setLocations(locRes.data?.data || []);
            } catch (err) {
                console.error('Failed to fetch roll master dropdowns:', err);
            }
        };
        fetchMasters();
    }, []);

    const fabricRawMaterialOptions = useMemo(() => {
        const fabricOnly = rawMaterials.filter(isFabricRawMaterial);
        const list = fabricOnly.length > 0 ? fabricOnly : rawMaterials;
        return list.map((rm) => ({
            value: String(rm._id),
            label: `${rm.code ? `${rm.code} - ` : ''}${rm.name}`,
            subtitle: [rm.materialQualityFabric, rm.laminationType, rm.materialColour || rm.color, rm.fabricGrammage].filter(Boolean).join(' • ')
        }));
    }, [rawMaterials]);

    const openCreateModal = useCallback(() => {
        if (onAddRoll) {
            onAddRoll();
            return;
        }
        setEditingRoll(null);
        setIsModalOpen(true);
    }, [onAddRoll]);

    useImperativeHandle(ref, () => ({
        openCreateModal,
        openDetailRoll: (roll) => setDetailRoll(roll)
    }), [openCreateModal]);

    const openEditModal = (row, e, fromTraceability = false) => {
        if (e) e.stopPropagation();
        if (row.source === 'GRN' || row.isReadOnly) {
            toast.error(`From ${row.grnNumber || 'GRN'} — edit via the GRN.`);
            return;
        }
        if (onEditRoll) {
            onEditRoll(row, { fromTraceability });
            return;
        }
        if (fromTraceability) {
            setReturnToDetailRoll(row);
        }
        setEditingRoll(row);
        setIsModalOpen(true);
    };

    const handleDeleteRoll = async (row, e) => {
        if (e) e.stopPropagation();
        if (row.source === 'GRN' || row.isReadOnly) return;
        if (Array.isArray(row.consumedByWorkOrders) && row.consumedByWorkOrders.length > 0) {
            toast.error('Cannot delete a roll that has Work Order issues.');
            return;
        }
        if (!window.confirm(`Delete roll "${row.rollNo || row.code}"? This will reverse its manual stock intake.`)) {
            return;
        }
        try {
            const res = await axiosInstance.delete(`/fabric-rolls/${row._id}`);
            if (res.data?.success) {
                toast.success('Fabric roll deleted.');
                if (detailRoll && String(detailRoll._id) === String(row._id)) {
                    setDetailRoll(null);
                }
                fetchRolls();
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to delete Fabric Roll');
        }
    };

    const handleSaveRoll = async (e) => {
        e.preventDefault();
        if (!form.rollNo.trim()) return toast.error('Roll No. is required.');
        if (!form.rawMaterial) return toast.error('Raw Material is required.');
        if (!form.location) return toast.error('Location / Warehouse is required.');
        if (!form.receivedDate) return toast.error('Received Date is required.');

        const widthNum = Number(form.widthIn);
        if (!Number.isFinite(widthNum) || widthNum <= 0) {
            return toast.error('Width (In) must be greater than 0.');
        }

        if (form.lengthM !== '' && form.lengthM != null) {
            const lenNum = Number(form.lengthM);
            if (!Number.isFinite(lenNum) || lenNum < 0.001 || lenNum > 50000) {
                return toast.error('Length (M) must be between 0.001 and 50,000 m.');
            }
        }

        const gwNum = Number(form.grossWeightKg);
        const nwNum = Number(form.netWeightKg);
        if (!Number.isFinite(gwNum) || gwNum < 0.001 || gwNum > 10000) {
            return toast.error('Gross Weight (Kg) must be between 0.001 and 10,000 Kg.');
        }
        if (!Number.isFinite(nwNum) || nwNum < 0.001 || nwNum > 10000) {
            return toast.error('Net Weight (Kg) must be between 0.001 and 10,000 Kg.');
        }
        if (nwNum > gwNum) {
            return toast.error('Net Weight (Kg) cannot exceed Gross Weight (Kg).');
        }

        const payload = {
            code: form.code.trim().toUpperCase(),
            rollNo: form.rollNo.trim().toUpperCase(),
            rawMaterial: form.rawMaterial,
            supplier: form.supplier || null,
            grnNumber: form.grnNumber.trim().toUpperCase(),
            batchLotNo: form.batchLotNo.trim(),
            receivedDate: form.receivedDate,
            location: form.location,
            widthIn: widthNum,
            lengthM: form.lengthM !== '' ? Number(form.lengthM) : null,
            grossWeightKg: gwNum,
            netWeightKg: nwNum,
            fabricAverage: form.fabricAverage !== '' ? Number(form.fabricAverage) : null,
            status: form.status,
            notes: form.notes.trim(),
            isActive: Boolean(form.isActive)
        };

        setIsSaving(true);
        try {
            if (editingRoll?._id) {
                const res = await axiosInstance.put(`/fabric-rolls/${editingRoll._id}`, payload);
                if (res.data?.success) {
                    toast.success('Fabric roll updated.');
                    setIsModalOpen(false);
                    fetchRolls();
                }
            } else {
                const res = await axiosInstance.post('/fabric-rolls', payload);
                if (res.data?.success) {
                    toast.success('Fabric roll saved & stock recorded.');
                    setIsModalOpen(false);
                    fetchRolls();
                }
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to save Fabric Roll');
        } finally {
            setIsSaving(false);
        }
    };

    const renderStockBadge = (row) => {
        if (row.isIncomplete) {
            return (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border bg-amber-100 text-amber-800 border-amber-300 whitespace-nowrap">
                    <Info size={10} />
                    <span>Incomplete - add roll details</span>
                </span>
            );
        }
        const badge = ROLL_STOCK_STATUS_BADGE[row.stockStatus] || ROLL_STOCK_STATUS_BADGE.IN_STOCK;
        return (
            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap ${badge.cls}`}>
                {badge.showInfoIcon && <Info size={10} />}
                <span>{badge.label}</span>
            </span>
        );
    };

    if (accessDenied) {
        return (
            <div className="p-10 bg-card-bg border border-border rounded-xl text-center space-y-2 font-sans shadow-2xs">
                <AlertCircle size={28} className="mx-auto text-amber-500" />
                <h3 className="text-sm font-bold text-text-main">
                    You do not have access to the Fabric Roll register
                </h3>
                <p className="text-xs text-text-muted">
                    Contact your administrator if you need Inventory module permission to view or manage Fabric Rolls.
                </p>
            </div>
        );
    }

    return (
        <div className="space-y-4 font-sans">
            {/* Summary Strip + Add Roll Button */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-card-bg border border-border rounded-xl p-3.5 shadow-2xs">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="px-2.5 py-1 rounded-lg bg-app-bg border border-border font-bold text-text-main">
                        Total Rolls: {summary.total}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/20 font-bold text-emerald-700 dark:text-emerald-400">
                        In Stock: {summary.inStock}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/20 font-bold text-amber-700 dark:text-amber-400">
                        Low Stock: {summary.lowStock}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-rose-500/10 border border-rose-500/20 font-bold text-rose-700 dark:text-rose-400">
                        Out of Stock: {summary.outOfStock}
                    </span>
                    {Number(summary.notRecorded || 0) > 0 && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-300 font-bold text-slate-700">
                            <Info size={11} />
                            <span>Weight not recorded: {summary.notRecorded}</span>
                        </span>
                    )}
                    {summary.incomplete > 0 && (
                        <span className="px-2.5 py-1 rounded-lg bg-amber-100 border border-amber-300 font-bold text-amber-800">
                            Incomplete: {summary.incomplete}
                        </span>
                    )}
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                    <div className="inline-flex items-center rounded-lg border border-border bg-app-bg p-0.5 text-xs">
                        <button
                            type="button"
                            onClick={() => { setScopeFilter('FABRIC'); setPage(1); }}
                            className={`px-2.5 py-1 rounded-md font-bold transition-colors cursor-pointer ${
                                scopeFilter === 'FABRIC'
                                    ? 'bg-primary text-sidebar-bg shadow-2xs'
                                    : 'text-text-muted hover:text-text-main'
                            }`}
                        >
                            Fabric rolls
                        </button>
                        <button
                            type="button"
                            onClick={() => { setScopeFilter('ALL'); setPage(1); }}
                            className={`px-2.5 py-1 rounded-md font-bold transition-colors cursor-pointer ${
                                scopeFilter === 'ALL'
                                    ? 'bg-primary text-sidebar-bg shadow-2xs'
                                    : 'text-text-muted hover:text-text-main'
                            }`}
                        >
                            All materials
                        </button>
                    </div>

                    <button
                        type="button"
                        onClick={openCreateModal}
                        className="flex items-center gap-1.5 px-3.5 py-2 bg-primary hover:bg-primary-hover text-sidebar-bg font-extrabold rounded-lg text-xs transition-all shadow-xs cursor-pointer"
                    >
                        <Plus size={15} />
                        <span>+ Add Fabric Roll</span>
                    </button>
                </div>
            </div>

            {/* Search & Filters */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 bg-card-bg border border-border rounded-xl p-3 shadow-2xs">
                <div className="relative">
                    <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" />
                    <input
                        type="text"
                        placeholder="Search roll no, code, GRN..."
                        value={search}
                        onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                        className="w-full pl-8 pr-3 py-2 border border-border rounded-lg bg-app-bg text-xs text-text-main focus:outline-none focus:border-primary"
                    />
                </div>

                <SearchableSelect
                    value={rawMaterialFilter}
                    onChange={(val) => { setRawMaterialFilter(val || ''); setPage(1); }}
                    options={fabricRawMaterialOptions}
                    placeholder="All Raw Materials"
                    clearable={true}
                />

                <select
                    value={stockStatusFilter}
                    onChange={(e) => { setStockStatusFilter(e.target.value); setPage(1); }}
                    className="border border-border rounded-lg px-2.5 py-2 bg-app-bg text-xs font-semibold text-text-main focus:outline-none focus:border-primary cursor-pointer"
                >
                    <option value="ALL">All Stock Statuses</option>
                    <option value="IN_STOCK">In Stock</option>
                    <option value="LOW_STOCK">Low Stock</option>
                    <option value="OUT_OF_STOCK">Out of Stock</option>
                    <option value="NOT_RECORDED">Data incomplete</option>
                    <option value="DAMAGED">Damaged</option>
                </select>

                <select
                    value={sourceFilter}
                    onChange={(e) => { setSourceFilter(e.target.value); setPage(1); }}
                    className="border border-border rounded-lg px-2.5 py-2 bg-app-bg text-xs font-semibold text-text-main focus:outline-none focus:border-primary cursor-pointer"
                >
                    <option value="ALL">All Sources (GRN & Manual)</option>
                    <option value="GRN">GRN Inward</option>
                    <option value="MANUAL">Manual Intake</option>
                </select>

                <select
                    value={locationFilter}
                    onChange={(e) => { setLocationFilter(e.target.value); setPage(1); }}
                    className="border border-border rounded-lg px-2.5 py-2 bg-app-bg text-xs font-semibold text-text-main focus:outline-none focus:border-primary cursor-pointer"
                >
                    <option value="">All Locations</option>
                    {locations.map((loc) => (
                        <option key={loc._id} value={loc._id}>
                            {loc.code ? `${loc.code} - ` : ''}{loc.name}
                        </option>
                    ))}
                </select>
            </div>

            {/* Roll Register Table */}
            <div className="bg-card-bg border border-border rounded-xl shadow-2xs overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                        <thead>
                            <tr className="bg-app-bg/70 border-b border-border text-[10px] font-extrabold uppercase tracking-wider text-text-muted">
                                <th className="py-3 px-3">Roll No</th>
                                <th className="py-3 px-3">Raw Material</th>
                                <th className="py-3 px-3">Width</th>
                                <th className="py-3 px-3">Received Date</th>
                                <th className="py-3 px-3">Source</th>
                                <th className="py-3 px-3">Remaining (m & Kg)</th>
                                <th className="py-3 px-3">Stock Status</th>
                                <th className="py-3 px-3">Location</th>
                                <th className="py-3 px-3">Active</th>
                                <th className="py-3 px-3 text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-border/60 text-xs">
                            {isLoading ? (
                                <tr>
                                    <td colSpan={10} className="py-12 text-center text-text-muted">
                                        Loading Fabric Roll Register...
                                    </td>
                                </tr>
                            ) : rolls.length === 0 ? (
                                <tr>
                                    <td colSpan={10} className="py-12 text-center text-text-muted">
                                        No fabric rolls match the current filters.
                                    </td>
                                </tr>
                            ) : (
                                rolls.map((row) => {
                                    const hasIssues = Array.isArray(row.consumedByWorkOrders) && row.consumedByWorkOrders.length > 0;
                                    const isGrn = row.source === 'GRN' || row.isReadOnly;
                                    return (
                                        <ClickableRow
                                            key={`${row.source}_${row._id}`}
                                            row={row}
                                            onOpen={(r) => setDetailRoll(r)}
                                            ariaLabel={`Open ${row.rollNo || row.code || 'fabric roll'}`}
                                            className="hover:bg-primary/5 transition-colors"
                                        >
                                            <td className="py-2.5 px-3">
                                                <div className="flex flex-col gap-0.5">
                                                    <span className="font-mono font-extrabold text-xs text-sidebar-bg bg-primary px-2 py-0.5 rounded w-fit">
                                                        {row.rollNo || row.code || '-'}
                                                    </span>
                                                    {row.code && row.rollNo && (
                                                        <span className="text-[10px] font-mono text-text-muted">{row.code}</span>
                                                    )}
                                                </div>
                                            </td>
                                            <td className="py-2.5 px-3 max-w-[220px]">
                                                <div className="font-bold text-text-main truncate">
                                                    {row.materialName || '-'}
                                                </div>
                                                <div className="text-[10px] text-text-muted truncate">
                                                    {[row.materialCode, row.materialQualityFabric, row.laminationType, row.color].filter(Boolean).join(' • ') || '-'}
                                                </div>
                                            </td>
                                            <td className="py-2.5 px-3 font-mono font-semibold text-text-main whitespace-nowrap">
                                                {row.widthIn != null ? `${row.widthIn}"` : '-'}
                                            </td>
                                            <td className="py-2.5 px-3 font-mono text-text-main whitespace-nowrap">
                                                {formatDate(row.receivedDate)}
                                            </td>
                                            <td className="py-2.5 px-3 whitespace-nowrap">
                                                {isGrn ? (
                                                    <Link
                                                        to="/procurement?tab=grns"
                                                        onClick={(e) => e.stopPropagation()}
                                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-500/10 text-blue-700 dark:text-blue-400 border border-blue-500/20 font-mono text-[10.5px] font-bold hover:underline"
                                                        title="GRN-sourced rolls are edited via GRN"
                                                    >
                                                        <span>From {row.grnNumber || 'GRN'}</span>
                                                        <ArrowUpRight size={11} />
                                                    </Link>
                                                ) : (
                                                    <span className="px-2 py-0.5 rounded bg-purple-500/10 text-purple-700 dark:text-purple-400 border border-purple-500/20 text-[10.5px] font-bold">
                                                        Manual
                                                    </span>
                                                )}
                                            </td>
                                            <td className="py-2.5 px-3 font-mono whitespace-nowrap tabular-nums">
                                                {row.isIncomplete ? (
                                                    <span className="text-text-muted italic">Not recorded</span>
                                                ) : row.stockStatus === 'NOT_RECORDED' ? (
                                                    <span className="text-text-muted italic font-sans">Not recorded</span>
                                                ) : (
                                                    <div>
                                                        <div className="font-bold text-text-main">
                                                            {row.lengthNotRecorded ? (
                                                                <span className="italic font-normal text-text-muted font-sans">Not recorded</span>
                                                            ) : formatRollMeters(row.remainingLengthM ?? 0)}
                                                            {' • '}
                                                            {Number(row.netWeightKg ?? row.netWeight ?? 0) > 0
                                                                ? formatRollKg(row.remainingWeightKg ?? 0)
                                                                : <span className="italic font-normal text-text-muted font-sans">Not recorded</span>}
                                                        </div>
                                                        <div className="text-[10px] text-text-muted">
                                                            Orig: {row.lengthNotRecorded ? 'Not recorded' : formatRollMeters(row.totalMeters)} / {Number(row.netWeightKg ?? row.netWeight ?? 0) > 0 ? formatRollKg(row.netWeightKg ?? row.netWeight) : 'Not recorded'}
                                                        </div>
                                                    </div>
                                                )}
                                            </td>
                                            <td className="py-2.5 px-3">
                                                {renderStockBadge(row)}
                                                {row.returnedFromNote && (
                                                    <div className="text-[9.5px] text-blue-600 dark:text-blue-400 font-medium mt-0.5">
                                                        {row.returnedFromNote}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="py-2.5 px-3 text-text-main whitespace-nowrap">
                                                {row.locationName || '-'}
                                            </td>
                                            <td className="py-2.5 px-3">
                                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${row.isActive !== false ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-600'}`}>
                                                    {row.isActive !== false ? 'Active' : 'Inactive'}
                                                </span>
                                            </td>
                                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                                <div className="inline-flex items-center gap-1">
                                                    {!isGrn && (
                                                        <button
                                                            type="button"
                                                            disabled={hasIssues}
                                                            onClick={(e) => handleDeleteRoll(row, e)}
                                                            className={`p-1.5 rounded transition-colors ${
                                                                hasIssues
                                                                    ? 'text-text-muted/40 cursor-not-allowed'
                                                                    : 'text-text-muted hover:text-danger hover:bg-danger/10 cursor-pointer'
                                                            }`}
                                                            title={hasIssues ? 'Cannot delete a roll that has Work Order issues' : 'Delete Manual Roll'}
                                                        >
                                                            <Trash2 size={14} />
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </ClickableRow>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>

                {/* Pagination */}
                {pagination.pages > 1 && (
                    <div className="px-4 py-2.5 border-t border-border bg-app-bg/50 flex items-center justify-between text-xs text-text-muted">
                        <span>
                            Page {pagination.page} of {pagination.pages} ({pagination.total} rolls)
                        </span>
                        <div className="flex items-center gap-1.5">
                            <button
                                type="button"
                                disabled={page <= 1}
                                onClick={() => setPage((p) => Math.max(1, p - 1))}
                                className="px-2.5 py-1 border border-border rounded bg-card-bg disabled:opacity-50 cursor-pointer"
                            >
                                Prev
                            </button>
                            <button
                                type="button"
                                disabled={page >= pagination.pages}
                                onClick={() => setPage((p) => p + 1)}
                                className="px-2.5 py-1 border border-border rounded bg-card-bg disabled:opacity-50 cursor-pointer"
                            >
                                Next
                            </button>
                        </div>
                    </div>
                )}
            </div>

            {/* Create / Edit Manual Roll Modal (standalone fallback when parent does not manage modal) */}
            {!onAddRoll && (
                <FabricRollFormModal
                    isOpen={isModalOpen}
                    onClose={() => {
                        setIsModalOpen(false);
                        if (returnToDetailRoll) {
                            setDetailRoll(returnToDetailRoll);
                            setReturnToDetailRoll(null);
                        }
                    }}
                    editingRoll={editingRoll}
                    onSuccess={(savedRoll) => {
                        fetchRolls();
                        if (returnToDetailRoll) {
                            setDetailRoll(savedRoll || returnToDetailRoll);
                            setReturnToDetailRoll(null);
                        }
                    }}
                />
            )}

            {/* Redesigned Roll Traceability Drawer */}
            <RollTraceabilityDrawer
                roll={detailRoll}
                lifecycle={rollLifecycle}
                isLoadingLifecycle={isLoadingLifecycle}
                canEditManualRoll={detailRoll ? (detailRoll.source !== 'GRN' && !detailRoll.isReadOnly) : false}
                onClose={() => setDetailRoll(null)}
                onEditRoll={(r) => {
                    setDetailRoll(null);
                    openEditModal(r, null, true);
                }}
            />
        </div>
    );
});

export default FabricRollsRegisterTab;
