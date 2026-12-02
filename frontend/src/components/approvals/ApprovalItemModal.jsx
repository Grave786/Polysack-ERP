import { useState } from 'react';
import {
    CheckSquare,
    CheckCircle2,
    XCircle,
    Clock,
    Check,
    X,
    Ban
} from 'lucide-react';
import axiosInstance from '../../api/axiosInstance';
import toast from 'react-hot-toast';
import { formatDate, formatDateTime } from '../../utils/dateUtils';

const formatISTDate = (dateVal) => formatDate(dateVal);
const formatISTDateTime = (dateVal) => formatDateTime(dateVal);

const renderStatusBadge = (status) => {
    if (status === 'Pending') {
        return (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-50 text-amber-800 border border-amber-300">
                <Clock size={11} className="animate-spin text-amber-600" /> Pending
            </span>
        );
    }
    if (status === 'Approved') {
        return (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-300">
                <CheckCircle2 size={11} className="text-emerald-600" /> Approved
            </span>
        );
    }
    if (status === 'Rejected') {
        return (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-50 text-rose-800 border border-rose-300">
                <XCircle size={11} className="text-rose-600" /> Rejected
            </span>
        );
    }
    return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-slate-100 text-slate-700 border border-slate-300">
            <Ban size={11} /> Cancelled
        </span>
    );
};

export default function ApprovalItemModal({
    record,
    onClose,
    onDecisionSuccess,
    canDecide = false,
    isAdmin = false,
    isReadOnly = false
}) {
    const [rejectModalRecord, setRejectModalRecord] = useState(null);
    const [rejectRemarks, setRejectRemarks] = useState('');
    const [isSubmittingReject, setIsSubmittingReject] = useState(false);
    const [isActionLoading, setIsActionLoading] = useState(false);

    if (!record) return null;

    const triggerGlobalCountSync = () => {
        window.dispatchEvent(new CustomEvent('approval-count-changed'));
        window.dispatchEvent(new CustomEvent('notification-read'));
    };

    const handleApprove = async () => {
        try {
            setIsActionLoading(true);
            const res = await axiosInstance.post(`/approvals/${record._id}/approve`, { remarks: 'Approved' });
            if (res.data?.success) {
                toast.success(`Approval ${record.approvalNo} approved successfully!`);
                triggerGlobalCountSync();
                onDecisionSuccess?.('Approved', record);
                onClose?.();
            }
        } catch (err) {
            console.error('Approve failed:', err);
            toast.error(err.response?.data?.message || 'Failed to approve request');
        } finally {
            setIsActionLoading(false);
        }
    };

    const handleConfirmReject = async (e) => {
        if (e) e.preventDefault();
        if (!rejectRemarks.trim()) {
            toast.error('Remarks are mandatory when rejecting.');
            return;
        }
        try {
            setIsSubmittingReject(true);
            const res = await axiosInstance.post(`/approvals/${rejectModalRecord._id}/reject`, {
                remarks: rejectRemarks.trim()
            });
            if (res.data?.success) {
                toast.success(`Approval ${rejectModalRecord.approvalNo} rejected.`);
                triggerGlobalCountSync();
                setRejectModalRecord(null);
                onDecisionSuccess?.('Rejected', rejectModalRecord);
                onClose?.();
            }
        } catch (err) {
            console.error('Reject failed:', err);
            toast.error(err.response?.data?.message || 'Failed to reject request');
        } finally {
            setIsSubmittingReject(false);
        }
    };

    const canShowDecisionButtons = !isReadOnly
        && record.status === 'Pending'
        && (record.type === 'WO' ? isAdmin : canDecide);

    return (
        <>
            <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150 font-sans">
                <div className="fixed inset-0" onClick={onClose} />
                <div className="relative z-10 w-full max-w-2xl bg-card-bg border border-border rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150 max-h-[90vh] flex flex-col">
                    <div className="px-5 py-4 bg-sidebar-bg text-sidebar-text-active border-b border-sidebar-hover flex items-center justify-between shrink-0">
                        <div className="flex items-center gap-2.5">
                            <div className="p-2 bg-primary/20 text-primary-light rounded-xl">
                                <CheckSquare size={18} className="text-white" />
                            </div>
                            <div>
                                <h3 className="text-sm font-extrabold text-sidebar-text-active flex items-center gap-2">
                                    <span>{record.approvalNo}</span>
                                    <span className="text-xs font-normal text-sidebar-text">({record.referenceNo})</span>
                                </h3>
                                <p className="text-[11px] text-sidebar-text">
                                    Approval Type: {record.type} • Requested by {record.requestedBy?.name || 'Staff'} on {formatISTDateTime(record.createdAt)}
                                </p>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={onClose}
                            className="p-1.5 text-sidebar-text hover:text-white rounded-lg hover:bg-sidebar-hover transition-colors cursor-pointer"
                        >
                            <X size={16} />
                        </button>
                    </div>

                    <div className="p-5 overflow-y-auto space-y-4 text-xs font-sans flex-1">
                        {/* Status & Timing Banner */}
                        <div className="p-3 bg-app-bg border border-border rounded-xl flex items-center justify-between flex-wrap gap-2">
                            <div className="flex items-center gap-2">
                                <span className="text-text-muted font-bold">Current Status:</span>
                                {renderStatusBadge(record.status)}
                            </div>
                            {record.decidedAt && (
                                <div className="text-[11px] text-text-muted">
                                    Decided by <span className="font-bold text-text-main">{record.decidedBy?.name || 'Admin'}</span> on {formatISTDateTime(record.decidedAt)}
                                </div>
                            )}
                        </div>

                        {/* Remarks / Rejection Reason Banner if decided */}
                        {record.remarks && (
                            <div className={`p-3 rounded-xl border text-xs ${record.status === 'Rejected' ? 'bg-rose-50 border-rose-200 text-rose-900' : 'bg-emerald-50 border-emerald-200 text-emerald-900'}`}>
                                <span className="font-extrabold uppercase tracking-wider block text-[10px] mb-0.5">
                                    {record.status === 'Rejected' ? 'Rejection Reason' : 'Decision Remarks'}:
                                </span>
                                <p className="font-semibold">{record.remarks}</p>
                            </div>
                        )}

                        {/* PO Reference Details */}
                        {record.type === 'PO' && record.referenceId && (
                            <div className="space-y-3">
                                <div className="text-[11px] font-extrabold uppercase tracking-widest text-text-muted border-b border-border pb-1">
                                    Purchase Order Details
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-app-bg p-3.5 rounded-xl border border-border">
                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Supplier</span>
                                        <span className="font-extrabold text-text-main text-sm">
                                            {record.referenceId.supplier?.companyName || record.referenceId.supplier?.name || 'Assigned Supplier'}
                                        </span>
                                        {(record.referenceId.supplier?.contactPerson || record.referenceId.supplier?.phone) && (
                                            <div className="text-[11px] text-text-muted">
                                                {record.referenceId.supplier?.contactPerson} {record.referenceId.supplier?.phone ? `(${record.referenceId.supplier?.phone})` : ''}
                                            </div>
                                        )}
                                    </div>

                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Total Order Value</span>
                                        <span className="font-mono font-extrabold text-primary text-sm">
                                            ₹{Number(record.referenceId.grandTotal ?? record.referenceId.totalValue ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                        </span>
                                    </div>

                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">PO Date</span>
                                        <span className="font-mono text-text-main font-semibold">
                                            {formatISTDate(record.referenceId.poDate || record.referenceId.createdAt)}
                                        </span>
                                    </div>

                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Expected Delivery</span>
                                        <span className="font-mono text-text-main font-semibold">
                                            {formatISTDate(record.referenceId.expectedDelivery)}
                                        </span>
                                    </div>

                                    {record.referenceId.deliveryLocation && (
                                        <div className="sm:col-span-2">
                                            <span className="text-[10px] uppercase font-bold text-text-muted block">Delivery Location</span>
                                            <span className="text-text-main font-semibold">
                                                {record.referenceId.deliveryLocation?.name || record.referenceId.deliveryLocation?.code || '-'}
                                            </span>
                                        </div>
                                    )}
                                </div>

                                {Array.isArray(record.referenceId.items) && record.referenceId.items.length > 0 && (
                                    <div className="bg-app-bg rounded-xl border border-border overflow-hidden">
                                        <div className="px-3 py-2 bg-card-bg border-b border-border text-[10px] font-bold uppercase tracking-wider text-text-muted">
                                            Purchased Materials ({record.referenceId.items.length})
                                        </div>
                                        <table className="w-full text-left text-xs">
                                            <thead>
                                                <tr className="border-b border-border text-[10px] uppercase text-text-muted font-bold">
                                                    <th className="py-1.5 px-3">Item / Material</th>
                                                    <th className="py-1.5 px-3">Qty</th>
                                                    <th className="py-1.5 px-3">Rate (₹)</th>
                                                    <th className="py-1.5 px-3 text-right">Amount (₹)</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-border">
                                                {record.referenceId.items.map((it, idx) => (
                                                    <tr key={idx} className="hover:bg-card-bg/40">
                                                        <td className="py-1.5 px-3 font-semibold text-text-main">
                                                            {it.rawMaterial?.name || it.rawMaterial?.code || 'Raw Material'}
                                                        </td>
                                                        <td className="py-1.5 px-3 font-mono">
                                                            {it.orderedQuantity} {it.unit || 'Kg'}
                                                        </td>
                                                        <td className="py-1.5 px-3 font-mono">
                                                            ₹{Number(it.ratePerUnit || 0).toLocaleString('en-IN')}
                                                        </td>
                                                        <td className="py-1.5 px-3 font-mono text-right font-bold">
                                                            ₹{Number((it.orderedQuantity || 0) * (it.ratePerUnit || 0)).toLocaleString('en-IN')}
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                )}

                                {record.referenceId.notes && (
                                    <div className="bg-app-bg p-3 rounded-xl border border-border">
                                        <span className="text-[10px] uppercase font-bold text-text-muted block mb-1">Notes & Terms</span>
                                        <p className="text-xs text-text-main whitespace-pre-wrap font-sans">
                                            {record.referenceId.notes}
                                        </p>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* NSL Reference Details */}
                        {record.type === 'NSL' && record.referenceId && (
                            <div className="space-y-3">
                                <div className="text-[11px] font-extrabold uppercase tracking-widest text-text-muted border-b border-border pb-1">
                                    Order Enquiry / Sales Lead Details
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-app-bg p-3.5 rounded-xl border border-border">
                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Customer / Prospect</span>
                                        <span className="font-extrabold text-text-main text-sm">
                                            {record.referenceId.newCustomerDetails?.company || record.referenceId.customer?.companyName || record.referenceId.customer?.name || record.referenceId.newCustomerDetails?.name || 'Prospect'}
                                        </span>
                                        {(record.referenceId.customer?.code || record.referenceId.newCustomerDetails?.phone) && (
                                            <div className="text-[11px] text-text-muted">
                                                {record.referenceId.customer?.code || record.referenceId.newCustomerDetails?.phone}
                                            </div>
                                        )}
                                    </div>

                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Source & Enquiry Date</span>
                                        <span className="font-semibold text-text-main">
                                            {record.referenceId.source === 'Website' ? 'Website' : 'NSL'} • {formatISTDate(record.referenceId.enquiryDate || record.referenceId.createdAt)}
                                        </span>
                                    </div>

                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Product Category</span>
                                        <span className="font-extrabold text-text-main">
                                            {record.referenceId.productCategory || 'N/A'}
                                        </span>
                                    </div>

                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Total Quantity</span>
                                        <span className="font-mono font-bold text-text-main">
                                            {record.referenceId.totalOrderQuantity != null ? record.referenceId.totalOrderQuantity.toLocaleString('en-IN') : '-'} {record.referenceId.quantityUnit || 'Kg'}
                                        </span>
                                    </div>

                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Fabric & Lamination</span>
                                        <span className="font-semibold text-text-main">
                                            {[record.referenceId.materialQualityFabric, record.referenceId.fabricLaminationType].filter(Boolean).join(' | ') || '-'}
                                        </span>
                                    </div>

                                    {record.referenceId.fabricGrammage && (
                                        <div>
                                            <span className="text-[10px] uppercase font-bold text-text-muted block">Grammage & Specs</span>
                                            <span className="text-text-main font-semibold">
                                                {record.referenceId.fabricGrammage} GSM {record.referenceId.fabricWidthInch && record.referenceId.fabricLengthInch ? `(${record.referenceId.fabricWidthInch}" x ${record.referenceId.fabricLengthInch}")` : ''}
                                            </span>
                                        </div>
                                    )}

                                    {record.referenceId.expectedDeliveryDate && (
                                        <div>
                                            <span className="text-[10px] uppercase font-bold text-text-muted block">Expected Delivery</span>
                                            <span className="font-mono text-text-main font-semibold">
                                                {formatISTDate(record.referenceId.expectedDeliveryDate)}
                                            </span>
                                        </div>
                                    )}
                                </div>

                                {(record.referenceId.description || record.referenceId.remarks) && (
                                    <div className="bg-app-bg p-3 rounded-xl border border-border">
                                        <span className="text-[10px] uppercase font-bold text-text-muted block mb-1">Requirement Notes & Specs</span>
                                        <p className="text-xs text-text-main whitespace-pre-wrap font-sans">
                                            {record.referenceId.description || record.referenceId.remarks}
                                        </p>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Sales Order Reference Details */}
                        {record.type === 'SO' && record.referenceId && (
                            <div className="space-y-3">
                                <div className="text-[11px] font-extrabold uppercase tracking-widest text-text-muted border-b border-border pb-1">
                                    Sales Order Details
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-app-bg p-3.5 rounded-xl border border-border">
                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Customer</span>
                                        <span className="font-extrabold text-text-main text-sm">
                                            {record.referenceId.customer?.companyName || record.referenceId.customer?.name || 'Customer'}
                                        </span>
                                        {record.referenceId.customer?.code && (
                                            <div className="text-[11px] text-text-muted font-mono">
                                                {record.referenceId.customer.code}
                                            </div>
                                        )}
                                    </div>

                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Grand Total</span>
                                        <span className="font-mono font-extrabold text-primary text-sm">
                                            ₹{Number(record.referenceId.grandTotal ?? record.referenceId.totalValue ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                        </span>
                                    </div>

                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Order Date</span>
                                        <span className="font-mono text-text-main font-semibold">
                                            {formatISTDate(record.referenceId.orderDate || record.referenceId.createdAt)}
                                        </span>
                                    </div>

                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Delivery Due</span>
                                        <span className="font-mono text-text-main font-semibold">
                                            {formatISTDate(record.referenceId.deliveryDue)}
                                        </span>
                                    </div>
                                </div>

                                {Array.isArray(record.referenceId.items) && record.referenceId.items.length > 0 && (
                                    <div className="bg-app-bg rounded-xl border border-border overflow-hidden">
                                        <div className="px-3 py-2 bg-card-bg border-b border-border text-[10px] font-bold uppercase tracking-wider text-text-muted">
                                            Ordered Items ({record.referenceId.items.length})
                                        </div>
                                        <table className="w-full text-left text-xs">
                                            <thead>
                                                <tr className="border-b border-border text-[10px] uppercase text-text-muted font-bold">
                                                    <th className="py-1.5 px-3">Item</th>
                                                    <th className="py-1.5 px-3">Qty</th>
                                                    <th className="py-1.5 px-3">Rate (₹)</th>
                                                    <th className="py-1.5 px-3 text-right">Amount (₹)</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-border">
                                                {record.referenceId.items.map((it, idx) => (
                                                    <tr key={idx} className="hover:bg-card-bg/40">
                                                        <td className="py-1.5 px-3 font-semibold text-text-main">
                                                            {it.finishedGood?.name || it.finishedGood?.code || 'Finished Good'}
                                                        </td>
                                                        <td className="py-1.5 px-3 font-mono">
                                                            {Number(it.quantity || 0).toLocaleString('en-IN')} {it.unit || 'Pcs'}
                                                        </td>
                                                        <td className="py-1.5 px-3 font-mono">
                                                            ₹{Number(it.ratePerUnit || 0).toLocaleString('en-IN')}
                                                        </td>
                                                        <td className="py-1.5 px-3 font-mono text-right font-bold">
                                                            ₹{Number((it.quantity || 0) * (it.ratePerUnit || 0)).toLocaleString('en-IN')}
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                )}

                                {record.referenceId.notes && (
                                    <div className="bg-app-bg p-3 rounded-xl border border-border">
                                        <span className="text-[10px] uppercase font-bold text-text-muted block mb-1">Notes</span>
                                        <p className="text-xs text-text-main whitespace-pre-wrap font-sans">
                                            {record.referenceId.notes}
                                        </p>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Work Order Reference Details */}
                        {record.type === 'WO' && record.referenceId && (
                            <div className="space-y-3">
                                <div className="text-[11px] font-extrabold uppercase tracking-widest text-text-muted border-b border-border pb-1">
                                    Work Order Details
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-app-bg p-3.5 rounded-xl border border-border">
                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Work Order #</span>
                                        <span className="font-mono font-extrabold text-primary text-sm">
                                            {record.referenceId.workOrderNumber || record.referenceNo}
                                        </span>
                                    </div>

                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Customer</span>
                                        <span className="font-extrabold text-text-main text-sm">
                                            {record.referenceId.customer?.companyName || record.referenceId.customer?.name || 'Customer'}
                                        </span>
                                    </div>

                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Finished Good</span>
                                        <span className="font-bold text-text-main">
                                            {record.referenceId.finishedGood?.name || record.referenceId.finishedGood?.code || 'Finished Good'}
                                        </span>
                                    </div>

                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Linked Sales Order</span>
                                        <span className="font-mono font-semibold text-text-main">
                                            {record.referenceId.salesOrder?.soNumber || record.referenceId.salesOrderNumber || 'Unlinked'}
                                        </span>
                                    </div>

                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Target Quantity</span>
                                        <span className="font-mono font-extrabold text-text-main">
                                            {Number(record.referenceId.targetPcs ?? record.referenceId.targetQuantity ?? 0).toLocaleString('en-IN')} Bags
                                            {Number(record.referenceId.targetKg || 0) > 0 && (
                                                <span className="text-text-muted font-normal ml-1">
                                                    ({Number(record.referenceId.targetKg).toLocaleString('en-IN', { maximumFractionDigits: 2 })} Kg)
                                                </span>
                                            )}
                                        </span>
                                    </div>

                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Priority / Due Date</span>
                                        <span className="font-semibold text-text-main">
                                            {record.referenceId.priority || 'MEDIUM'}
                                            {(record.referenceId.jobOrderDetails?.expectedDeliveryDate || record.referenceId.salesOrder?.deliveryDue) && (
                                                <span className="font-mono text-text-muted ml-2">
                                                    • Due {formatISTDate(record.referenceId.jobOrderDetails?.expectedDeliveryDate || record.referenceId.salesOrder?.deliveryDue)}
                                                </span>
                                            )}
                                        </span>
                                    </div>
                                </div>

                                {(record.referenceId.description || record.referenceId.remarks) && (
                                    <div className="bg-app-bg p-3 rounded-xl border border-border">
                                        <span className="text-[10px] uppercase font-bold text-text-muted block mb-1">Work Order Description & Remarks</span>
                                        <p className="text-xs text-text-main whitespace-pre-wrap font-sans">
                                            {record.referenceId.description || record.referenceId.remarks}
                                        </p>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Continuation WO Reference Details */}
                        {record.type === 'CONTINUATION_WO' && record.referenceId && (
                            <div className="space-y-3">
                                <div className="text-[11px] font-extrabold uppercase tracking-widest text-text-muted border-b border-border pb-1">
                                    Continuation Work Order Request Details
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-app-bg p-3.5 rounded-xl border border-border">
                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Original Work Order</span>
                                        <span className="font-mono font-extrabold text-primary text-sm">
                                            {record.referenceId.workOrderNumber || record.referenceNo}
                                        </span>
                                    </div>

                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Customer</span>
                                        <span className="font-extrabold text-text-main">
                                            {record.referenceId.customer?.companyName || record.referenceId.customer?.name || 'Assigned Customer'}
                                        </span>
                                    </div>

                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Finished Good</span>
                                        <span className="font-bold text-text-main">
                                            {record.referenceId.finishedGood?.name || record.referenceId.finishedGood?.code || 'Finished Good'}
                                        </span>
                                    </div>

                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Pending Balance to Produce</span>
                                        <span className="font-mono font-extrabold text-rose-600 text-sm">
                                            {Number(record.referenceId.balanceQuantity || 0).toLocaleString('en-IN')} {record.referenceId.unit || 'Bags'}
                                        </span>
                                    </div>

                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Completed vs Original Target</span>
                                        <span className="font-mono text-text-main font-semibold">
                                            {Number(record.referenceId.completedQuantity || 0).toLocaleString('en-IN')} / {Number(record.referenceId.targetQuantity || 0).toLocaleString('en-IN')} {record.referenceId.unit || 'Bags'}
                                        </span>
                                    </div>

                                    <div>
                                        <span className="text-[10px] uppercase font-bold text-text-muted block">Assigned Machine</span>
                                        <span className="text-text-main font-semibold">
                                            {record.referenceId.assignedMachine?.name || record.referenceId.assignedMachine?.code || 'None'}
                                        </span>
                                    </div>
                                </div>

                                {(record.referenceId.description || record.referenceId.remarks) && (
                                    <div className="bg-app-bg p-3 rounded-xl border border-border">
                                        <span className="text-[10px] uppercase font-bold text-text-muted block mb-1">Work Order Description & Remarks</span>
                                        <p className="text-xs text-text-main whitespace-pre-wrap font-sans">
                                            {record.referenceId.description || record.referenceId.remarks}
                                        </p>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {/* Modal Action Bar */}
                    <div className="p-4 border-t border-border bg-app-bg flex items-center justify-between shrink-0">
                        <button
                            type="button"
                            onClick={onClose}
                            className="px-4 py-2 border border-border rounded-lg text-xs font-semibold text-text-muted hover:text-text-main cursor-pointer"
                        >
                            Close
                        </button>

                        {canShowDecisionButtons && (
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setRejectModalRecord(record);
                                        setRejectRemarks('');
                                    }}
                                    disabled={isActionLoading}
                                    className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-extrabold rounded-lg text-xs flex items-center gap-1.5 transition-all shadow-md cursor-pointer disabled:opacity-50"
                                >
                                    <X size={14} />
                                    <span>Reject Request</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={handleApprove}
                                    disabled={isActionLoading}
                                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-lg text-xs flex items-center gap-1.5 transition-all shadow-md cursor-pointer disabled:opacity-50"
                                >
                                    <Check size={14} />
                                    <span>Approve Request</span>
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Reject Reason Sub-Modal */}
            {rejectModalRecord && (
                <div className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150 font-sans">
                    <div className="fixed inset-0" onClick={() => setRejectModalRecord(null)} />
                    <div className="relative z-10 w-full max-w-md bg-card-bg border border-border rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
                        <div className="px-5 py-4 bg-slate-900/30 text-text-main border-b border-border flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <XCircle size={18} className="text-rose-500" />
                                <h3 className="text-sm font-extrabold text-text-main">
                                    Reject Approval Request
                                </h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => setRejectModalRecord(null)}
                                className="p-1 text-text-muted hover:text-text-main cursor-pointer"
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <form onSubmit={handleConfirmReject} className="p-5 space-y-4 text-xs">
                            <div>
                                <div className="text-text-muted mb-1">
                                    Rejecting: <span className="font-mono font-bold text-text-main">{rejectModalRecord.approvalNo}</span> ({rejectModalRecord.referenceNo})
                                </div>
                                <div className="text-[11px] text-text-muted mb-3">
                                    {rejectModalRecord.summary}
                                </div>

                                <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                                    Rejection Reason / Mandatory Remarks *
                                </label>
                                <textarea
                                    required
                                    rows={4}
                                    placeholder="Enter mandatory reason for rejection (e.g. Unviable pricing, customer credit check failed, incorrect delivery commitment...)"
                                    value={rejectRemarks}
                                    onChange={(e) => setRejectRemarks(e.target.value)}
                                    className="w-full border border-border rounded-md p-2.5 bg-app-bg text-xs font-semibold text-text-main focus:outline-none focus:border-rose-500 resize-y"
                                />
                            </div>

                            <div className="pt-3 border-t border-border flex justify-end gap-2.5">
                                <button
                                    type="button"
                                    onClick={() => setRejectModalRecord(null)}
                                    className="px-4 py-2 bg-app-bg border border-border text-text-muted hover:text-text-main font-semibold rounded-lg text-xs cursor-pointer"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={isSubmittingReject || !rejectRemarks.trim()}
                                    className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white font-extrabold rounded-lg text-xs transition-all shadow-md flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                >
                                    <X size={14} />
                                    <span>{isSubmittingReject ? 'Rejecting...' : 'Confirm Rejection'}</span>
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </>
    );
}
