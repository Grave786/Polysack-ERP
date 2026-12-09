import { useState, useEffect, useMemo } from 'react';
import { ShieldCheck, RefreshCw, AlertCircle, CheckCircle2, PackageCheck, Pencil } from 'lucide-react';
import SlideOverPanel from '../shared/SlideOverPanel';
import SearchableSelect from '../shared/SearchableSelect';
import axiosInstance from '../../api/axiosInstance';
import toast from 'react-hot-toast';

export default function CreateQCInspectionModal({
    isOpen,
    onClose,
    onSuccess,
    defaultType = 'INBOUND',
    inspectionToEdit = null
}) {
    const isEditMode = Boolean(inspectionToEdit);
    const [inspectionType, setInspectionType] = useState(defaultType);
    const [pendingInbound, setPendingInbound] = useState([]);
    const [pendingOutbound, setPendingOutbound] = useState([]);
    const [rawMaterials, setRawMaterials] = useState([]);
    const [isLoadingOptions, setIsLoadingOptions] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);

    // Selected target keys
    const [selectedInboundKey, setSelectedInboundKey] = useState(''); // `${grnId}_${rmId}` or 'DIRECT'
    const [selectedDirectRmId, setSelectedDirectRmId] = useState('');
    const [selectedWorkOrderId, setSelectedWorkOrderId] = useState('');

    const [formData, setFormData] = useState({
        sampleSize: 50,
        passedQty: 50,
        rejectedQty: 0,
        tensileStrength: 250,
        gsmTested: 65,
        defects: ''
    });

    // Fetch pending QC targets on open
    const fetchPendingTargets = () => {
        setIsLoadingOptions(true);
        Promise.all([
            axiosInstance.get('/qc-inspections/pending-targets').catch(() => ({ data: { data: { inbound: [], outbound: [] } } })),
            axiosInstance.get('/raw-materials?limit=100').catch(() => ({ data: { data: [] } }))
        ])
            .then(([targetsRes, rmRes]) => {
                const inboundList = targetsRes.data?.data?.inbound || [];
                const outboundList = targetsRes.data?.data?.outbound || [];
                const rmList = rmRes.data?.data || [];

                setPendingInbound(inboundList);
                setPendingOutbound(outboundList);
                setRawMaterials(rmList);

                // Initialize defaults for create mode only
                if (!inspectionToEdit) {
                    if (inboundList.length > 0) {
                        const first = inboundList[0];
                        setSelectedInboundKey(`${first.grnId}_${first.rawMaterial._id}`);
                        setFormData((prev) => ({
                            ...prev,
                            passedQty: Math.min(prev.passedQty, first.remainingQuantity),
                            sampleSize: Math.min(prev.sampleSize, first.remainingQuantity)
                        }));
                    } else if (rmList.length > 0) {
                        setSelectedInboundKey('DIRECT');
                        setSelectedDirectRmId(rmList[0]._id);
                    }

                    if (outboundList.length > 0) {
                        const firstWo = outboundList[0];
                        setSelectedWorkOrderId(firstWo.workOrderId);
                        if ((defaultType || inspectionType) === 'OUTBOUND') {
                            setFormData((prev) => ({
                                ...prev,
                                passedQty: Math.min(prev.passedQty, firstWo.remainingQuantity),
                                sampleSize: Math.min(prev.sampleSize, firstWo.remainingQuantity)
                            }));
                        }
                    }
                }
            })
            .finally(() => setIsLoadingOptions(false));
    };

    useEffect(() => {
        if (isOpen) {
            if (inspectionToEdit) {
                const type = inspectionToEdit.inspectionType || defaultType;
                setInspectionType(type);
                setFormData({
                    sampleSize: inspectionToEdit.sampleSize !== undefined ? inspectionToEdit.sampleSize : 1,
                    passedQty: inspectionToEdit.passedQty !== undefined ? inspectionToEdit.passedQty : 0,
                    rejectedQty: inspectionToEdit.rejectedQty !== undefined ? inspectionToEdit.rejectedQty : 0,
                    tensileStrength: inspectionToEdit.tensileStrength !== undefined ? inspectionToEdit.tensileStrength : '',
                    gsmTested: inspectionToEdit.gsmTested !== undefined ? inspectionToEdit.gsmTested : '',
                    defects: inspectionToEdit.defects || ''
                });

                if (type === 'INBOUND') {
                    const grnId = typeof inspectionToEdit.grn === 'object' ? inspectionToEdit.grn?._id : inspectionToEdit.grn;
                    const rmId = typeof inspectionToEdit.rawMaterial === 'object' ? inspectionToEdit.rawMaterial?._id : inspectionToEdit.rawMaterial;
                    if (grnId && rmId) {
                        setSelectedInboundKey(`${grnId}_${rmId}`);
                    } else if (rmId) {
                        setSelectedInboundKey('DIRECT');
                        setSelectedDirectRmId(rmId);
                    }
                } else {
                    const woId = typeof inspectionToEdit.workOrder === 'object' ? inspectionToEdit.workOrder?._id : inspectionToEdit.workOrder;
                    setSelectedWorkOrderId(woId || '');
                }
            } else {
                setInspectionType(defaultType);
                setFormData({
                    sampleSize: 50,
                    passedQty: 50,
                    rejectedQty: 0,
                    tensileStrength: 250,
                    gsmTested: 65,
                    defects: ''
                });
            }
            fetchPendingTargets();
        }
    }, [isOpen, defaultType, inspectionToEdit]);

    // Active selected inbound item metadata
    const activeInboundItem = useMemo(() => {
        if (selectedInboundKey === 'DIRECT' || !selectedInboundKey) return null;
        return pendingInbound.find((item) => `${item.grnId}_${item.rawMaterial._id}` === selectedInboundKey) || null;
    }, [selectedInboundKey, pendingInbound]);

    // Active selected outbound work order metadata
    const activeOutboundItem = useMemo(() => {
        if (!selectedWorkOrderId) return null;
        return pendingOutbound.find((wo) => String(wo.workOrderId) === String(selectedWorkOrderId)) || null;
    }, [selectedWorkOrderId, pendingOutbound]);

    // Calculate max allowed inspectable quantity for current selection
    const maxAllowedQty = useMemo(() => {
        const thisQcOriginalTested = isEditMode && inspectionToEdit
            ? (Number(inspectionToEdit.passedQty || 0) + Number(inspectionToEdit.rejectedQty || 0))
            : 0;

        if (inspectionType === 'INBOUND') {
            if (activeInboundItem) {
                return Number((activeInboundItem.remainingQuantity + thisQcOriginalTested).toFixed(3));
            } else if (isEditMode && inspectionToEdit) {
                return Number((inspectionToEdit.receivedQty || thisQcOriginalTested).toFixed(3));
            }
            return null;
        } else {
            if (activeOutboundItem) {
                return Number((activeOutboundItem.remainingQuantity + thisQcOriginalTested).toFixed(3));
            } else if (isEditMode && inspectionToEdit) {
                return Number((inspectionToEdit.receivedQty || thisQcOriginalTested).toFixed(3));
            }
            return null;
        }
    }, [inspectionType, activeInboundItem, activeOutboundItem, isEditMode, inspectionToEdit]);

    const totalTested = Number((Number(formData.passedQty || 0) + Number(formData.rejectedQty || 0)).toFixed(3));
    const isExceedingRemaining = maxAllowedQty !== null && totalTested > (maxAllowedQty + 0.0001);

    const handleSubmit = async (e) => {
        e.preventDefault();

        const sampleSizeNum = Number(formData.sampleSize || 1);
        const passedQtyNum = Number(formData.passedQty || 0);
        const rejectedQtyNum = Number(formData.rejectedQty || 0);
        const sumTested = Number((passedQtyNum + rejectedQtyNum).toFixed(3));

        if (sumTested <= 0) {
            toast.error('Passed Qty + Rejected Qty must be greater than 0');
            return;
        }

        if (maxAllowedQty !== null && sumTested > (maxAllowedQty + 0.0001)) {
            toast.error(`Cannot inspect ${sumTested} units. Max remaining inspectable quantity is ${maxAllowedQty}.`);
            return;
        }

        try {
            setIsSubmitting(true);
            const payload = {
                inspectionType,
                sampleSize: sampleSizeNum,
                passedQty: passedQtyNum,
                rejectedQty: rejectedQtyNum,
                tensileStrength: formData.tensileStrength !== '' && formData.tensileStrength !== undefined ? Number(formData.tensileStrength) : undefined,
                gsmTested: formData.gsmTested !== '' && formData.gsmTested !== undefined ? Number(formData.gsmTested) : undefined,
                defects: formData.defects || undefined
            };

            if (isEditMode) {
                const res = await axiosInstance.put(`/qc-inspections/${inspectionToEdit._id}`, payload);
                if (res.data?.success) {
                    toast.success(`QC Inspection '${inspectionToEdit.qcCertificateNumber}' updated successfully!`);
                    if (onSuccess) onSuccess();
                    onClose();
                }
            } else {
                if (inspectionType === 'INBOUND') {
                    if (activeInboundItem) {
                        payload.grn = activeInboundItem.grnId;
                        payload.rawMaterial = activeInboundItem.rawMaterial._id;
                    } else if (selectedDirectRmId) {
                        payload.rawMaterial = selectedDirectRmId;
                    } else {
                        toast.error('Please select a target Raw Material or GRN line item.');
                        return;
                    }
                } else {
                    if (!selectedWorkOrderId) {
                        toast.error('Please select a Work Order.');
                        return;
                    }
                    payload.workOrder = selectedWorkOrderId;
                }

                const res = await axiosInstance.post('/qc-inspections', payload);

                if (res.data?.success) {
                    toast.success(`QC Inspection logged & certified (${inspectionType}) successfully!`);
                    if (onSuccess) onSuccess();
                    onClose();
                }
            }
        } catch (err) {
            console.error('Error saving QC Inspection:', err);
            toast.error(err.response?.data?.message || 'Failed to save QC Inspection');
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <SlideOverPanel
            isOpen={isOpen}
            onClose={onClose}
            title={
                <div className="flex items-center gap-2">
                    <ShieldCheck className="text-primary" size={20} />
                    <span>{isEditMode ? `Edit QC Certificate (${inspectionToEdit?.qcCertificateNumber})` : 'New Quality Control (QC) Certificate'}</span>
                </div>
            }
            subtitle={isEditMode ? "Modify laboratory testing metrics, passed/rejected batches, and re-adjust inventory stock" : "Record laboratory testing metrics, passed/rejected batches, and release stock"}
        >
            <form onSubmit={handleSubmit} className="space-y-4 text-xs font-sans p-1">
                {/* Inspection Type Selector */}
                <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                        Inspection Gate Category *
                    </label>
                    {isEditMode ? (
                        <div className="p-2.5 bg-app-bg border border-border rounded-lg flex items-center justify-between">
                            <span className="font-bold text-xs text-text-muted uppercase tracking-wider">Gate:</span>
                            <span className="font-extrabold text-xs text-primary px-3 py-1 rounded-full bg-primary/10 border border-primary/20">
                                {inspectionType === 'INBOUND' ? 'Inbound (Raw Materials & GRN)' : 'Outbound (Finished Goods & Production)'}
                            </span>
                        </div>
                    ) : (
                        <div className="grid grid-cols-2 gap-2 p-1 bg-app-bg rounded-lg border border-border">
                            <button
                                type="button"
                                onClick={() => setInspectionType('INBOUND')}
                                className={`py-2 px-3 text-xs font-extrabold rounded-md transition-all cursor-pointer ${
                                    inspectionType === 'INBOUND'
                                        ? 'bg-primary text-sidebar-bg shadow-xs'
                                        : 'text-text-muted hover:text-text-main'
                                }`}
                            >
                                Inbound (Raw Materials)
                            </button>
                            <button
                                type="button"
                                onClick={() => setInspectionType('OUTBOUND')}
                                className={`py-2 px-3 text-xs font-extrabold rounded-md transition-all cursor-pointer ${
                                    inspectionType === 'OUTBOUND'
                                        ? 'bg-primary text-sidebar-bg shadow-xs'
                                        : 'text-text-muted hover:text-text-main'
                                }`}
                            >
                                Outbound (Finished Goods)
                            </button>
                        </div>
                    )}
                </div>

                {inspectionType === 'INBOUND' ? (
                    <>
                        {isEditMode ? (
                            <div className="p-3 bg-blue-50/90 border border-blue-200 rounded-lg space-y-1 text-xs">
                                <div className="text-[10px] font-bold text-blue-800 uppercase tracking-wider">Target Inbound GRN / Raw Material</div>
                                <div className="font-extrabold text-blue-950">
                                    {inspectionToEdit?.grn?.grnNumber ? `GRN: ${inspectionToEdit.grn.grnNumber}` : 'Direct Receipt'} — {inspectionToEdit?.rawMaterial?.name || 'Raw Material'}
                                </div>
                                <div className="text-[11px] text-blue-900">
                                    Total Available Inspectable Capacity: <strong className="text-blue-950 font-mono font-bold">{maxAllowedQty}</strong>
                                </div>
                            </div>
                        ) : (
                            <>
                                <div>
                                    <div className="flex items-center justify-between mb-1">
                                        <label className="block text-xs font-bold uppercase tracking-wider text-text-main">
                                            Target Inbound GRN Line Item *
                                        </label>
                                        <span className="text-[10px] text-text-muted">
                                            {pendingInbound.length} pending line item(s)
                                        </span>
                                    </div>
                                    <SearchableSelect
                                        required
                                        value={selectedInboundKey}
                                        onChange={(val) => {
                                            setSelectedInboundKey(val);
                                            const match = pendingInbound.find((item) => `${item.grnId}_${item.rawMaterial._id}` === val);
                                            if (match) {
                                                setFormData((prev) => ({
                                                    ...prev,
                                                    passedQty: Math.min(prev.passedQty || match.remainingQuantity, match.remainingQuantity),
                                                    sampleSize: Math.min(prev.sampleSize || 50, match.remainingQuantity)
                                                }));
                                            }
                                        }}
                                        placeholder="-- Select Pending GRN Line Item --"
                                        searchPlaceholder="Search by GRN#, RM code, or material name..."
                                        emptyMessage="No pending line items"
                                        options={[
                                            ...pendingInbound.map((item) => ({
                                                value: `${item.grnId}_${item.rawMaterial._id}`,
                                                code: item.grnNumber,
                                                label: `${item.rawMaterial.code ? `${item.rawMaterial.code} - ` : ''}${item.rawMaterial.name}`,
                                                subLabel: `${item.remainingQuantity} ${item.rawMaterial.uom || 'KG'} remaining of ${item.receivedQuantity}`,
                                                badge: `Rem: ${item.remainingQuantity}`,
                                                badgeTone: 'amber',
                                                searchText: `${item.grnNumber || ''} ${item.poNumber || ''} ${item.rawMaterial.code || ''} ${item.rawMaterial.name || ''}`
                                            })),
                                            {
                                                value: 'DIRECT',
                                                label: '-- Direct Inward / No GRN --',
                                                subLabel: 'Inspect a raw material received without a GRN',
                                                searchText: 'Direct Inward No GRN'
                                            }
                                        ]}
                                    />
                                </div>

                                {selectedInboundKey === 'DIRECT' && (
                                    <div>
                                        <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                                            Select Raw Material *
                                        </label>
                                        <SearchableSelect
                                            required
                                            value={selectedDirectRmId}
                                            onChange={(val) => setSelectedDirectRmId(val)}
                                            placeholder="-- Select Raw Material --"
                                            searchPlaceholder="Search raw material by code or name..."
                                            emptyMessage="No raw materials found"
                                            options={rawMaterials.map((rm) => ({
                                                value: rm._id,
                                                code: rm.code || 'RM',
                                                label: rm.name,
                                                subLabel: `UOM: ${rm.uom?.name || rm.uom?.symbol || 'KG'}`,
                                                searchText: `${rm.code || ''} ${rm.name || ''}`
                                            }))}
                                        />
                                    </div>
                                )}

                                {activeInboundItem && (
                                    <div className="p-3.5 bg-blue-50/90 border border-blue-200 rounded-lg flex items-center justify-between text-xs shadow-2xs">
                                        <div className="space-y-0.5">
                                            <div>
                                                <span className="text-blue-800 font-semibold">GRN / PO Ref: </span>
                                                <span className="font-extrabold text-blue-950 font-mono">{activeInboundItem.grnNumber} ({activeInboundItem.poNumber})</span>
                                            </div>
                                            <div className="text-[11px] text-blue-900">
                                                Received: <strong className="text-blue-950 font-bold">{activeInboundItem.receivedQuantity}</strong> | Already Inspected: <strong className="text-blue-950 font-bold">{activeInboundItem.alreadyInspected}</strong>
                                            </div>
                                        </div>
                                        <div className="text-right pl-3 border-l border-blue-200">
                                            <span className="text-[10px] uppercase font-bold text-blue-800 tracking-wider block">Remaining to QC</span>
                                            <span className="text-sm font-black font-mono text-blue-950">
                                                {activeInboundItem.remainingQuantity} {activeInboundItem.rawMaterial.uom || 'KG'}
                                            </span>
                                        </div>
                                    </div>
                                )}
                            </>
                        )}
                    </>
                ) : (
                    <>
                        {isEditMode ? (
                            <div className="p-3 bg-blue-50/90 border border-blue-200 rounded-lg space-y-1 text-xs">
                                <div className="text-[10px] font-bold text-blue-800 uppercase tracking-wider">Target Outbound Work Order</div>
                                <div className="font-extrabold text-blue-950 font-mono">
                                    {inspectionToEdit?.workOrder?.workOrderNumber || 'Work Order'} — {inspectionToEdit?.finishedGood?.name || 'Finished Good'}
                                </div>
                                <div className="text-[11px] text-blue-900">
                                    Total Available Inspectable Capacity: <strong className="text-blue-950 font-mono font-bold">{maxAllowedQty}</strong>
                                </div>
                            </div>
                        ) : (
                            <>
                                <div>
                                    <div className="flex items-center justify-between mb-1">
                                        <label className="block text-xs font-bold uppercase tracking-wider text-text-main">
                                            Target Work Order *
                                        </label>
                                        <span className="text-[10px] text-text-muted">
                                            {pendingOutbound.length} pending Work Order(s)
                                        </span>
                                    </div>
                                    <SearchableSelect
                                        required
                                        value={selectedWorkOrderId}
                                        onChange={(val) => {
                                            setSelectedWorkOrderId(val);
                                            const match = pendingOutbound.find((wo) => String(wo.workOrderId) === String(val));
                                            if (match) {
                                                setFormData((prev) => ({
                                                    ...prev,
                                                    passedQty: Math.min(prev.passedQty || match.remainingQuantity, match.remainingQuantity),
                                                    sampleSize: Math.min(prev.sampleSize || 50, match.remainingQuantity)
                                                }));
                                            }
                                        }}
                                        placeholder="-- Select Pending Work Order --"
                                        searchPlaceholder="Search by WO#, FG code, or product name..."
                                        emptyMessage="No pending work orders"
                                        options={pendingOutbound.map((wo) => ({
                                            value: wo.workOrderId,
                                            code: wo.workOrderNumber,
                                            label: `${wo.finishedGood?.code ? `${wo.finishedGood.code} - ` : ''}${wo.finishedGood?.name || 'Finished Good'}`,
                                            subLabel: `${wo.remainingQuantity} remaining of ${wo.totalProduced}${wo.customerName ? ` • ${wo.customerName}` : ''}`,
                                            badge: `Rem: ${wo.remainingQuantity}`,
                                            badgeTone: 'amber',
                                            searchText: `${wo.workOrderNumber || ''} ${wo.finishedGood?.code || ''} ${wo.finishedGood?.name || ''} ${wo.customerName || ''}`
                                        }))}
                                    />
                                </div>

                                {activeOutboundItem && (
                                    <div className="p-3.5 bg-blue-50/90 border border-blue-200 rounded-lg flex items-center justify-between text-xs shadow-2xs">
                                        <div className="space-y-0.5">
                                            <div>
                                                <span className="text-blue-800 font-semibold">Customer / WO: </span>
                                                <span className="font-extrabold text-blue-950 font-mono">{activeOutboundItem.workOrderNumber} ({activeOutboundItem.customerName})</span>
                                            </div>
                                            <div className="text-[11px] text-blue-900">
                                                Total Produced: <strong className="text-blue-950 font-bold">{activeOutboundItem.totalProduced}</strong> | Already Inspected: <strong className="text-blue-950 font-bold">{activeOutboundItem.alreadyInspected}</strong>
                                            </div>
                                        </div>
                                        <div className="text-right pl-3 border-l border-blue-200">
                                            <span className="text-[10px] uppercase font-bold text-blue-800 tracking-wider block">Remaining to QC</span>
                                            <span className="text-sm font-black font-mono text-blue-950">
                                                {activeOutboundItem.remainingQuantity} {activeOutboundItem.finishedGood.uom || 'BAGS'}
                                            </span>
                                        </div>
                                    </div>
                                )}
                            </>
                        )}
                    </>
                )}

                <div className="grid grid-cols-3 gap-3">
                    <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                            Sample Size
                        </label>
                        <input
                            type="number"
                            required
                            step="0.001"
                            min="0.001"
                            max={maxAllowedQty || undefined}
                            value={formData.sampleSize}
                            onChange={(e) => setFormData({ ...formData, sampleSize: e.target.value })}
                            className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-mono"
                        />
                    </div>
                    <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-emerald-800 mb-1">
                            Passed Qty *
                        </label>
                        <input
                            type="number"
                            required
                            step="0.001"
                            min="0"
                            max={maxAllowedQty || undefined}
                            value={formData.passedQty}
                            onChange={(e) => setFormData({ ...formData, passedQty: e.target.value })}
                            className="w-full border border-emerald-300 rounded-md p-2.5 bg-emerald-50/50 text-xs font-bold text-emerald-900 focus:outline-none focus:border-emerald-500 font-mono"
                        />
                    </div>
                    <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-rose-800 mb-1">
                            Rejected Qty *
                        </label>
                        <input
                            type="number"
                            required
                            step="0.001"
                            min="0"
                            max={maxAllowedQty || undefined}
                            value={formData.rejectedQty}
                            onChange={(e) => setFormData({ ...formData, rejectedQty: e.target.value })}
                            className="w-full border border-rose-300 rounded-md p-2.5 bg-rose-50/50 text-xs font-bold text-rose-900 focus:outline-none focus:border-rose-500 font-mono"
                        />
                    </div>
                </div>

                {isExceedingRemaining && (
                    <div className="p-3 bg-rose-50 border border-rose-300 rounded-lg flex items-center gap-2 text-rose-800 text-xs font-bold">
                        <AlertCircle size={16} className="text-rose-600 shrink-0" />
                        <span>
                            Inspection total ({totalTested}) exceeds remaining un-inspected quantity ({maxAllowedQty})! Please reduce Passed or Rejected quantity.
                        </span>
                    </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                    <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                            Tensile Strength (N)
                        </label>
                        <input
                            type="number"
                            step="0.001"
                            placeholder="e.g. 250"
                            value={formData.tensileStrength}
                            onChange={(e) => setFormData({ ...formData, tensileStrength: e.target.value })}
                            className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-mono"
                        />
                    </div>
                    <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                            GSM Tested
                        </label>
                        <input
                            type="number"
                            step="0.001"
                            placeholder="e.g. 65"
                            value={formData.gsmTested}
                            onChange={(e) => setFormData({ ...formData, gsmTested: e.target.value })}
                            className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-mono"
                        />
                    </div>
                </div>

                <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                        Defects / Failure Notes
                    </label>
                    <textarea
                        rows={2}
                        placeholder="Log any weave defects, color mismatch, or tensile failure details..."
                        value={formData.defects}
                        onChange={(e) => setFormData({ ...formData, defects: e.target.value })}
                        className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-sans"
                    />
                </div>

                <div className="pt-4 flex items-center justify-end gap-2 border-t border-border">
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-4 py-2 border border-border text-text-muted hover:text-text-main rounded-md text-xs font-bold cursor-pointer"
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        disabled={isSubmitting || isExceedingRemaining}
                        className={`px-4 py-2 rounded-md text-xs font-extrabold flex items-center gap-1.5 transition-all shadow-xs ${
                            isSubmitting || isExceedingRemaining
                                ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
                                : 'bg-primary hover:bg-primary-hover text-sidebar-bg cursor-pointer'
                        }`}
                    >
                        {isSubmitting ? (
                            <>
                                <RefreshCw size={14} className="animate-spin" />
                                <span>{isEditMode ? 'Updating...' : 'Certifying...'}</span>
                            </>
                        ) : (
                            <>
                                {isEditMode ? <Pencil size={14} /> : <ShieldCheck size={14} />}
                                <span>{isEditMode ? 'Update QC Inspection' : 'Save & Certify QC Inspection'}</span>
                            </>
                        )}
                    </button>
                </div>
            </form>
        </SlideOverPanel>
    );
}
