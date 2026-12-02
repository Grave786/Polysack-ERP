import { useState, useEffect, useMemo } from 'react';
import { X } from 'lucide-react';
import axiosInstance from '../../api/axiosInstance';
import toast from 'react-hot-toast';
import SearchableSelect from '../shared/SearchableSelect';
import { formatDate, formatToLocalDateString, getTodayLocalDateString } from '../../utils/dateUtils';

const STOCK_STATUS_BADGE = {
    IN_STOCK: { label: 'In stock', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
    LOW_STOCK: { label: 'Low stock', cls: 'bg-amber-100 text-amber-800 border-amber-200' },
    OUT_OF_STOCK: { label: 'Out of stock', cls: 'bg-rose-100 text-rose-800 border-rose-200' },
    DAMAGED: { label: 'Damaged', cls: 'bg-slate-200 text-slate-700 border-slate-300' }
};

const getEmptyForm = (nextCode = '') => ({
    code: nextCode,
    rollNo: '',
    rawMaterial: '',
    supplier: '',
    grnNumber: '',
    batchLotNo: '',
    receivedDate: getTodayLocalDateString(),
    location: '',
    widthIn: '',
    lengthM: '',
    grossWeightKg: '',
    netWeightKg: '',
    fabricAverage: '',
    status: 'AVAILABLE',
    notes: '',
    isActive: true
});

const isFabricRawMaterial = (rm) => {
    const catName = (typeof rm.category === 'object' ? rm.category?.name : rm.category || '').toLowerCase();
    return catName === 'fabric' || catName === 'fabrics' || catName === 'fabric roll' || catName === 'fabric rolls' || (catName.includes('fabric') && !catName.includes('narrow') && !catName.includes('niwar') && !catName.includes('bag'));
};

export default function FabricRollFormModal({
    isOpen,
    onClose,
    editingRoll = null,
    onSuccess
}) {
    const [nextCode, setNextCode] = useState('ROLL-001');
    const [form, setForm] = useState(getEmptyForm('ROLL-001'));
    const [isSaving, setIsSaving] = useState(false);

    const [rawMaterials, setRawMaterials] = useState([]);
    const [suppliers, setSuppliers] = useState([]);
    const [locations, setLocations] = useState([]);

    useEffect(() => {
        if (!isOpen) return;
        const fetchMasters = async () => {
            try {
                const [rmRes, supRes, locRes, codeRes] = await Promise.all([
                    axiosInstance.get('/raw-materials?limit=500'),
                    axiosInstance.get('/suppliers?limit=500'),
                    axiosInstance.get('/locations?limit=200'),
                    editingRoll ? Promise.resolve(null) : axiosInstance.get('/fabric-rolls/next-code').catch(() => null)
                ]);
                setRawMaterials(rmRes.data?.data || []);
                setSuppliers(supRes.data?.data || []);
                setLocations(locRes.data?.data || []);
                const suggested = codeRes?.data?.data?.code || 'ROLL-001';
                setNextCode(suggested);
                if (!editingRoll) {
                    setForm(getEmptyForm(suggested));
                }
            } catch (err) {
                console.error('Failed to fetch roll master dropdowns:', err);
            }
        };
        fetchMasters();
    }, [isOpen, editingRoll]);

    useEffect(() => {
        if (!isOpen) return;
        if (editingRoll) {
            setForm({
                code: editingRoll.code || '',
                rollNo: editingRoll.rollNo || '',
                rawMaterial: editingRoll.rawMaterialId ? String(editingRoll.rawMaterialId) : '',
                supplier: editingRoll.supplierId ? String(editingRoll.supplierId) : '',
                grnNumber: editingRoll.grnNumber || '',
                batchLotNo: editingRoll.batchLotNo || '',
                receivedDate: editingRoll.receivedDate ? formatToLocalDateString(editingRoll.receivedDate) : getTodayLocalDateString(),
                location: editingRoll.locationId ? String(editingRoll.locationId) : '',
                widthIn: editingRoll.widthIn != null ? String(editingRoll.widthIn) : '',
                lengthM: editingRoll.lengthM != null ? String(editingRoll.lengthM) : '',
                grossWeightKg: editingRoll.grossWeightKg != null ? String(editingRoll.grossWeightKg) : '',
                netWeightKg: editingRoll.netWeightKg != null ? String(editingRoll.netWeightKg) : '',
                fabricAverage: editingRoll.fabricAverage != null ? String(editingRoll.fabricAverage) : '',
                status: editingRoll.rollConditionStatus || 'AVAILABLE',
                notes: editingRoll.notes || '',
                isActive: editingRoll.isActive !== false
            });
        }
    }, [isOpen, editingRoll]);

    const fabricRawMaterialOptions = useMemo(() => {
        const fabricOnly = rawMaterials.filter(isFabricRawMaterial);
        const list = fabricOnly.length > 0 ? fabricOnly : rawMaterials;
        return list.map((rm) => ({
            value: String(rm._id),
            label: `${rm.code ? `${rm.code} - ` : ''}${rm.name}`,
            subtitle: [rm.materialQualityFabric, rm.laminationType, rm.materialColour || rm.color, rm.fabricGrammage].filter(Boolean).join(' • ')
        }));
    }, [rawMaterials]);

    const supplierOptions = useMemo(() => (
        suppliers.map((s) => ({
            value: String(s._id),
            label: `${s.code ? `${s.code} - ` : ''}${s.name || s.companyName || ''}`
        }))
    ), [suppliers]);

    const locationOptions = useMemo(() => (
        locations.map((l) => ({
            value: String(l._id),
            label: `${l.code ? `${l.code} - ` : ''}${l.name}`,
            subtitle: l.type || ''
        }))
    ), [locations]);

    const selectedRawMaterialObj = useMemo(() => (
        rawMaterials.find((rm) => String(rm._id) === String(form.rawMaterial)) || null
    ), [rawMaterials, form.rawMaterial]);

    if (!isOpen) return null;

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
                    onClose();
                    if (onSuccess) onSuccess();
                }
            } else {
                const res = await axiosInstance.post('/fabric-rolls', payload);
                if (res.data?.success) {
                    toast.success('Fabric roll saved & stock recorded.');
                    onClose();
                    if (onSuccess) onSuccess();
                }
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to save Fabric Roll');
        } finally {
            setIsSaving(false);
        }
    };

    const statusBadge = editingRoll
        ? (STOCK_STATUS_BADGE[editingRoll.stockStatus] || STOCK_STATUS_BADGE.IN_STOCK)
        : null;

    return (
        <div className="fixed inset-0 bg-black/60 z-[70] flex items-center justify-center p-4 animate-in fade-in duration-150">
            <div className="fixed inset-0" onClick={onClose} />
            <div className="relative z-10 bg-card-bg rounded-xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col border border-border font-sans overflow-hidden">
                <div className="bg-sidebar-bg text-white px-5 py-4 flex items-center justify-between border-b border-sidebar-hover shrink-0">
                    <div>
                        <h3 className="text-sm font-extrabold uppercase tracking-wider">
                            {editingRoll ? `Edit Fabric Roll (${editingRoll.rollNo || editingRoll.code})` : 'Add New Fabric Roll (Manual Intake)'}
                        </h3>
                        <p className="text-[11px] text-sidebar-text mt-0.5">
                            Saving a manual roll posts an atomic raw material stock intake (Net Weight in Kg).
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="p-1 text-sidebar-text hover:text-white rounded-md cursor-pointer"
                    >
                        <X size={18} />
                    </button>
                </div>

                <form onSubmit={handleSaveRoll} className="overflow-y-auto p-5 space-y-5">
                    {/* Section 1: Roll Identification */}
                    <div className="space-y-3">
                        <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-primary border-b border-border pb-1">
                            Roll Identification
                        </h4>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                                <label className="block text-[10.5px] font-bold uppercase text-text-main mb-1">
                                    Traceability Code
                                </label>
                                <input
                                    type="text"
                                    value={form.code}
                                    onChange={(e) => setForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                                    placeholder={nextCode}
                                    className="w-full border border-border rounded-md p-2 bg-app-bg text-xs font-mono font-bold text-text-main uppercase focus:outline-none focus:border-primary"
                                />
                            </div>
                            <div>
                                <label className="block text-[10.5px] font-bold uppercase text-text-main mb-1">
                                    Roll No. <span className="text-danger">*</span>
                                </label>
                                <input
                                    type="text"
                                    required
                                    maxLength={50}
                                    value={form.rollNo}
                                    onChange={(e) => setForm((p) => ({ ...p, rollNo: e.target.value.toUpperCase() }))}
                                    placeholder="e.g. R-1045-01"
                                    className="w-full border border-border rounded-md p-2 bg-card-bg text-xs font-mono font-bold text-text-main uppercase focus:outline-none focus:border-primary"
                                />
                            </div>
                            <div className="sm:col-span-2">
                                <label className="block text-[10.5px] font-bold uppercase text-text-main mb-1">
                                    Raw Material (Fabric) <span className="text-danger">*</span>
                                </label>
                                <SearchableSelect
                                    value={form.rawMaterial}
                                    onChange={(val) => setForm((p) => ({ ...p, rawMaterial: val || '' }))}
                                    options={fabricRawMaterialOptions}
                                    placeholder="Select fabric raw material..."
                                    required={true}
                                />
                            </div>
                            <div>
                                <label className="block text-[10.5px] font-bold uppercase text-text-main mb-1">
                                    Supplier
                                </label>
                                <SearchableSelect
                                    value={form.supplier}
                                    onChange={(val) => setForm((p) => ({ ...p, supplier: val || '' }))}
                                    options={supplierOptions}
                                    placeholder="Select supplier (optional)..."
                                    clearable={true}
                                />
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                                <div>
                                    <label className="block text-[10.5px] font-bold uppercase text-text-main mb-1">
                                        GRN No.
                                    </label>
                                    <input
                                        type="text"
                                        value={form.grnNumber}
                                        onChange={(e) => setForm((p) => ({ ...p, grnNumber: e.target.value.toUpperCase() }))}
                                        placeholder="Optional ref"
                                        className="w-full border border-border rounded-md p-2 bg-card-bg text-xs font-mono text-text-main uppercase focus:outline-none focus:border-primary"
                                    />
                                </div>
                                <div>
                                    <label className="block text-[10.5px] font-bold uppercase text-text-main mb-1">
                                        Batch / Lot No.
                                    </label>
                                    <input
                                        type="text"
                                        value={form.batchLotNo}
                                        onChange={(e) => setForm((p) => ({ ...p, batchLotNo: e.target.value }))}
                                        placeholder="Optional lot"
                                        className="w-full border border-border rounded-md p-2 bg-card-bg text-xs font-mono text-text-main focus:outline-none focus:border-primary"
                                    />
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Section 2: Receipt */}
                    <div className="space-y-3">
                        <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-primary border-b border-border pb-1">
                            Receipt
                        </h4>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                                <div className="flex items-center justify-between mb-1">
                                    <label className="block text-[10.5px] font-bold uppercase text-text-main">
                                        Received Date <span className="text-danger">*</span>
                                    </label>
                                    <span className="text-[10px] font-mono text-text-muted">
                                        {formatDate(form.receivedDate)}
                                    </span>
                                </div>
                                <input
                                    type="date"
                                    required
                                    value={form.receivedDate}
                                    onChange={(e) => setForm((p) => ({ ...p, receivedDate: e.target.value }))}
                                    className="w-full border border-border rounded-md p-2 bg-card-bg text-xs font-mono text-text-main focus:outline-none focus:border-primary"
                                />
                            </div>
                            <div>
                                <label className="block text-[10.5px] font-bold uppercase text-text-main mb-1">
                                    Location / Warehouse <span className="text-danger">*</span>
                                </label>
                                <SearchableSelect
                                    value={form.location}
                                    onChange={(val) => setForm((p) => ({ ...p, location: val || '' }))}
                                    options={locationOptions}
                                    placeholder="Select warehouse / godown..."
                                    required={true}
                                />
                            </div>
                        </div>
                    </div>

                    {/* Section 3: Roll Specification */}
                    <div className="space-y-3">
                        <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-primary border-b border-border pb-1">
                            Roll Specification
                        </h4>
                        {selectedRawMaterialObj && (
                            <div className="flex flex-wrap items-center gap-1.5 p-2 rounded-lg bg-app-bg border border-border text-[10.5px]">
                                <span className="font-bold text-text-muted uppercase mr-1">Material Specs:</span>
                                {selectedRawMaterialObj.materialQualityFabric && (
                                    <span className="px-2 py-0.5 rounded bg-card-bg border border-border font-semibold text-text-main">
                                        Quality: {selectedRawMaterialObj.materialQualityFabric}
                                    </span>
                                )}
                                {selectedRawMaterialObj.laminationType && (
                                    <span className="px-2 py-0.5 rounded bg-card-bg border border-border font-semibold text-text-main">
                                        Lamination: {selectedRawMaterialObj.laminationType}
                                    </span>
                                )}
                                {(selectedRawMaterialObj.materialColour || selectedRawMaterialObj.color) && (
                                    <span className="px-2 py-0.5 rounded bg-card-bg border border-border font-semibold text-text-main">
                                        Colour: {selectedRawMaterialObj.materialColour || selectedRawMaterialObj.color}
                                    </span>
                                )}
                                {selectedRawMaterialObj.fabricGrammage && (
                                    <span className="px-2 py-0.5 rounded bg-card-bg border border-border font-semibold text-text-main">
                                        GSM: {selectedRawMaterialObj.fabricGrammage}
                                    </span>
                                )}
                            </div>
                        )}

                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                            <div>
                                <label className="block text-[10.5px] font-bold uppercase text-text-main mb-1">
                                    Width (In) <span className="text-danger">*</span>
                                </label>
                                <input
                                    type="number"
                                    step="0.001"
                                    min="0.001"
                                    required
                                    value={form.widthIn}
                                    onChange={(e) => setForm((p) => ({ ...p, widthIn: e.target.value }))}
                                    placeholder="e.g. 24"
                                    className="w-full border border-border rounded-md p-2 bg-card-bg text-xs font-mono text-text-main focus:outline-none focus:border-primary"
                                />
                            </div>
                            <div>
                                <label className="block text-[10.5px] font-bold uppercase text-text-main mb-1">
                                    Length (M)
                                </label>
                                <input
                                    type="number"
                                    step="0.001"
                                    min="0.001"
                                    max="50000"
                                    value={form.lengthM}
                                    onChange={(e) => setForm((p) => ({ ...p, lengthM: e.target.value }))}
                                    placeholder="0.001–50,000"
                                    className="w-full border border-border rounded-md p-2 bg-card-bg text-xs font-mono text-text-main focus:outline-none focus:border-primary"
                                />
                            </div>
                            <div>
                                <label className="block text-[10.5px] font-bold uppercase text-text-main mb-1">
                                    Gross Weight (Kg) <span className="text-danger">*</span>
                                </label>
                                <input
                                    type="number"
                                    step="0.001"
                                    min="0.001"
                                    max="10000"
                                    required
                                    value={form.grossWeightKg}
                                    onChange={(e) => setForm((p) => ({ ...p, grossWeightKg: e.target.value }))}
                                    placeholder="Max 10,000"
                                    className="w-full border border-border rounded-md p-2 bg-card-bg text-xs font-mono text-text-main focus:outline-none focus:border-primary"
                                />
                            </div>
                            <div>
                                <label className="block text-[10.5px] font-bold uppercase text-text-main mb-1">
                                    Net Weight (Kg) <span className="text-danger">*</span>
                                </label>
                                <input
                                    type="number"
                                    step="0.001"
                                    min="0.001"
                                    max="10000"
                                    required
                                    value={form.netWeightKg}
                                    onChange={(e) => setForm((p) => ({ ...p, netWeightKg: e.target.value }))}
                                    placeholder="≤ G.W."
                                    className="w-full border border-border rounded-md p-2 bg-card-bg text-xs font-mono text-text-main focus:outline-none focus:border-primary"
                                />
                            </div>
                            <div>
                                <label className="block text-[10.5px] font-bold uppercase text-text-main mb-1">
                                    Fabric Average
                                </label>
                                <input
                                    type="number"
                                    step="0.001"
                                    min="0"
                                    value={form.fabricAverage}
                                    onChange={(e) => setForm((p) => ({ ...p, fabricAverage: e.target.value }))}
                                    placeholder="e.g. 120.5"
                                    className="w-full border border-border rounded-md p-2 bg-card-bg text-xs font-mono text-text-main focus:outline-none focus:border-primary"
                                />
                            </div>
                            <div>
                                <label className="block text-[10.5px] font-bold uppercase text-text-main mb-1">
                                    Condition Status
                                </label>
                                <select
                                    value={form.status}
                                    onChange={(e) => setForm((p) => ({ ...p, status: e.target.value }))}
                                    className="w-full border border-border rounded-md p-2 bg-card-bg text-xs font-semibold text-text-main focus:outline-none focus:border-primary"
                                >
                                    <option value="AVAILABLE">Available</option>
                                    <option value="DAMAGED">Damaged</option>
                                    <option value="SCRAPPED">Scrapped</option>
                                </select>
                            </div>
                        </div>
                    </div>

                    {/* Section 4: Read-only Stock on Edit */}
                    {editingRoll && (
                        <div className="space-y-2 p-3 rounded-lg bg-app-bg border border-border">
                            <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-text-muted">
                                Current Stock (Server-Calculated)
                            </h4>
                            <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
                                <div>
                                    <span className="text-text-muted">Remaining Length: </span>
                                    <strong className="text-text-main">
                                        {editingRoll.lengthNotRecorded ? '— m' : `${editingRoll.remainingLengthM ?? 0} m`}
                                    </strong>
                                </div>
                                <div>
                                    <span className="text-text-muted">Remaining Kg: </span>
                                    <strong className="text-text-main">{editingRoll.remainingWeightKg ?? 0} Kg</strong>
                                </div>
                                {statusBadge && (
                                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap ${statusBadge.cls}`}>
                                        {statusBadge.label}
                                    </span>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Notes & Active Toggle */}
                    <div className="space-y-3">
                        <div>
                            <label className="block text-[10.5px] font-bold uppercase text-text-main mb-1">
                                Notes
                            </label>
                            <textarea
                                rows={2}
                                value={form.notes}
                                onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                                placeholder="Optional notes or remarks..."
                                className="w-full border border-border rounded-md p-2 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary"
                            />
                        </div>
                        <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold text-text-main">
                            <input
                                type="checkbox"
                                checked={form.isActive}
                                onChange={(e) => setForm((p) => ({ ...p, isActive: e.target.checked }))}
                                className="rounded border-border text-primary focus:ring-primary"
                            />
                            <span>Record Active</span>
                        </label>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
                        <button
                            type="button"
                            onClick={onClose}
                            className="px-4 py-2 border border-border rounded-lg text-xs font-semibold text-text-main hover:bg-app-bg cursor-pointer"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={isSaving}
                            className="px-4 py-2 bg-primary hover:bg-primary-hover text-sidebar-bg font-extrabold rounded-lg text-xs disabled:opacity-50 cursor-pointer"
                        >
                            {isSaving ? 'Saving...' : (editingRoll ? 'Update Roll' : 'Save Roll & Post Stock')}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
