import { useState } from 'react';
import { Plus, ShieldCheck, ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import TabbedResourcePage from '../components/shared/TabbedResourcePage';
import CreateQCInspectionModal from '../components/quality/CreateQCInspectionModal';
import ViewQCInspectionModal from '../components/quality/ViewQCInspectionModal';
import axiosInstance from '../api/axiosInstance';
import { useAuthStore } from '../store/authStore';
import { isTenantAdmin, checkIsSuperAdmin } from '../utils/permissionUtils';

export default function QualityPage() {
    const user = useAuthStore((state) => state.user);
    const isAdmin = isTenantAdmin(user) || checkIsSuperAdmin(user);

    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
    const [editingQcData, setEditingQcData] = useState(null);
    const [viewingQcData, setViewingQcData] = useState(null);
    const [returnToQcView, setReturnToQcView] = useState(null);
    const [modalType, setModalType] = useState('INBOUND');
    const [refreshKey, setRefreshKey] = useState(0);

    const handleEditQcFromView = (qc) => {
        if (!isAdmin || !qc) return;
        setViewingQcData(null);
        setReturnToQcView(qc);
        setEditingQcData(qc);
        setModalType((qc.inspectionType || 'INBOUND').toUpperCase() === 'OUTBOUND' ? 'OUTBOUND' : 'INBOUND');
        setIsCreateModalOpen(true);
    };

    const tabs = [
        {
            key: 'inbound-qc',
            label: 'Inbound QC (Raw Materials & GRN)',
            icon: ArrowDownLeft,
            resourcePath: '/qc-inspections?inspectionType=INBOUND',
            isEditable: false,
            isDeletable: false,
            onView: (row) => setViewingQcData(row),
            columns: [
                {
                    header: 'QC CERTIFICATE #',
                    exportValue: (row) => row.qcCertificateNumber || '',
                    render: (row) => (
                        <button
                            type="button"
                            onClick={() => setViewingQcData(row)}
                            className="font-mono font-bold text-primary uppercase hover:underline cursor-pointer text-left"
                            title="View QC Certificate"
                        >
                            {row.qcCertificateNumber || '-'}
                        </button>
                    ),
                    sortable: true
                },
                {
                    header: 'GRN / PO #',
                    exportValue: (row) => row.grn?.grnNumber || (row.po ? `PO-${row.po}` : 'Direct Receipt'),
                    render: (row) => (
                        <span className="font-mono font-semibold text-text-main">
                            {row.grn?.grnNumber || (row.po ? `PO-${row.po}` : 'Direct Receipt')}
                        </span>
                    )
                },
                {
                    header: 'RAW MATERIAL',
                    exportValue: (row) => row.rawMaterial?.name || '',
                    render: (row) => (
                        <span className="font-semibold text-xs text-text-main max-w-[220px] truncate block" title={row.rawMaterial?.name || ''}>
                            {row.rawMaterial?.name || '-'}
                        </span>
                    )
                },
                {
                    header: 'RECEIVED QTY',
                    exportValue: (row) => row.receivedQty || (row.passedQty + row.rejectedQty) || 0,
                    render: (row) => <span className="font-mono font-bold">{row.receivedQty || (row.passedQty + row.rejectedQty) || 0}</span>
                },
                {
                    header: 'PASSED QTY',
                    exportValue: (row) => (row.passedQty !== undefined ? row.passedQty : 0),
                    render: (row) => (
                        <span className="font-mono font-bold text-emerald-700">
                            {row.passedQty !== undefined ? row.passedQty : 0}
                        </span>
                    )
                },
                {
                    header: 'REJECTED QTY',
                    exportValue: (row) => (row.rejectedQty !== undefined ? row.rejectedQty : 0),
                    render: (row) => (
                        <span className="font-mono font-bold text-rose-700">
                            {row.rejectedQty !== undefined ? row.rejectedQty : 0}
                        </span>
                    )
                },
                {
                    header: 'GSM TESTED',
                    exportValue: (row) => row.gsmTested || '',
                    render: (row) => (
                        <span className="font-mono font-medium">
                            {row.gsmTested ? `${row.gsmTested} GSM` : '-'}
                        </span>
                    )
                },
                {
                    header: 'QC STATUS',
                    exportValue: (row) => row.qcStatus || 'PASSED',
                    render: (row) => {
                        const status = row.qcStatus || 'PASSED';
                        const isPassed = status === 'PASSED';
                        const isRejected = status === 'FAILED' || status === 'REJECTED';

                        return (
                            <span
                                className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider ${
                                    isPassed
                                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                        : isRejected
                                        ? 'bg-rose-100 text-rose-800 border border-rose-300'
                                        : 'bg-amber-100 text-amber-800 border border-amber-300'
                                }`}
                            >
                                • {status}
                            </span>
                        );
                    }
                }
            ]
        },
        {
            key: 'outbound-qc',
            label: 'Outbound QC (Finished Bags & Production)',
            icon: ArrowUpRight,
            resourcePath: '/qc-inspections?inspectionType=OUTBOUND',
            isEditable: false,
            isDeletable: false,
            onView: (row) => setViewingQcData(row),
            columns: [
                {
                    header: 'QC CERTIFICATE #',
                    exportValue: (row) => row.qcCertificateNumber || '',
                    render: (row) => (
                        <button
                            type="button"
                            onClick={() => setViewingQcData(row)}
                            className="font-mono font-bold text-primary uppercase hover:underline cursor-pointer text-left"
                            title="View QC Certificate"
                        >
                            {row.qcCertificateNumber || '-'}
                        </button>
                    ),
                    sortable: true
                },
                {
                    header: 'WORK ORDER #',
                    exportValue: (row) => row.workOrder?.workOrderNumber || '',
                    render: (row) => (
                        <span className="font-mono font-semibold text-text-main">
                            {row.workOrder?.workOrderNumber || '-'}
                        </span>
                    )
                },
                {
                    header: 'FINISHED GOOD',
                    exportValue: (row) => row.finishedGood?.name || '',
                    render: (row) => (
                        <span className="font-semibold text-xs text-text-main max-w-[220px] truncate block" title={row.finishedGood?.name || ''}>
                            {row.finishedGood?.name || '-'}
                        </span>
                    )
                },
                {
                    header: 'SAMPLE SIZE',
                    exportValue: (row) => row.sampleSize || 0,
                    render: (row) => <span className="font-mono">{row.sampleSize || 0}</span>
                },
                {
                    header: 'PASSED QTY',
                    exportValue: (row) => (row.passedQty !== undefined ? row.passedQty : 0),
                    render: (row) => (
                        <span className="font-mono font-bold text-emerald-700">
                            {row.passedQty !== undefined ? row.passedQty : 0}
                        </span>
                    )
                },
                {
                    header: 'REJECTED QTY',
                    exportValue: (row) => (row.rejectedQty !== undefined ? row.rejectedQty : 0),
                    render: (row) => (
                        <span className="font-mono font-bold text-rose-700">
                            {row.rejectedQty !== undefined ? row.rejectedQty : 0}
                        </span>
                    )
                },
                {
                    header: 'TENSILE STRENGTH',
                    exportValue: (row) => row.tensileStrength || '',
                    render: (row) => (
                        <span className="font-mono font-medium">
                            {row.tensileStrength ? `${row.tensileStrength} N` : '-'}
                        </span>
                    )
                },
                {
                    header: 'QC STATUS',
                    exportValue: (row) => row.qcStatus || 'PASSED',
                    render: (row) => {
                        const status = row.qcStatus || 'PASSED';
                        const isPassed = status === 'PASSED';
                        const isRejected = status === 'FAILED' || status === 'REJECTED';

                        return (
                            <span
                                className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider ${
                                    isPassed
                                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                        : isRejected
                                        ? 'bg-rose-100 text-rose-800 border border-rose-300'
                                        : 'bg-amber-100 text-amber-800 border border-amber-300'
                                }`}
                            >
                                • {status}
                            </span>
                        );
                    }
                }
            ]
        }
    ];

    const createQcButton = (
        <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap w-full sm:w-auto">
            <button
                type="button"
                onClick={() => {
                    setEditingQcData(null);
                    setModalType('INBOUND');
                    setIsCreateModalOpen(true);
                }}
                className="w-full sm:w-auto justify-center flex items-center gap-1.5 px-3 py-2 bg-card-bg hover:bg-app-bg border border-border text-text-main font-bold rounded-lg text-xs transition-all shadow-xs cursor-pointer"
            >
                <Plus size={14} className="text-primary" />
                <span>+ Log Inbound QC</span>
            </button>

            <button
                type="button"
                onClick={() => {
                    setEditingQcData(null);
                    setModalType('OUTBOUND');
                    setIsCreateModalOpen(true);
                }}
                className="w-full sm:w-auto justify-center flex items-center gap-1.5 px-3.5 py-2 bg-primary hover:bg-primary-hover text-sidebar-bg font-extrabold rounded-lg text-xs transition-all shadow-xs cursor-pointer"
            >
                <Plus size={15} />
                <span>+ Log Outbound QC</span>
            </button>
        </div>
    );

    return (
        <>
            <TabbedResourcePage
                key={refreshKey}
                title="Quality Assurance & Inspection Lab"
                description="Unified Quality Control gate: inspect raw material GRN inward (Inbound) and factory production batches (Outbound)."
                tabs={tabs}
                headerActions={createQcButton}
            />

            <CreateQCInspectionModal
                isOpen={isCreateModalOpen}
                defaultType={modalType}
                inspectionToEdit={editingQcData}
                onClose={() => {
                    setIsCreateModalOpen(false);
                    setEditingQcData(null);
                    if (returnToQcView) {
                        setViewingQcData(returnToQcView);
                        setReturnToQcView(null);
                    }
                }}
                onSuccess={async () => {
                    setIsCreateModalOpen(false);
                    const targetId = returnToQcView?._id;
                    setEditingQcData(null);
                    setRefreshKey((prev) => prev + 1);
                    if (targetId) {
                        setReturnToQcView(null);
                        try {
                            const res = await axiosInstance.get(`/qc-inspections/${targetId}`);
                            if (res.data?.success && res.data?.data) {
                                setViewingQcData(res.data.data);
                            }
                        } catch {
                            // Ignore if refresh fetch fails
                        }
                    }
                }}
            />

            <ViewQCInspectionModal
                isOpen={Boolean(viewingQcData)}
                inspection={viewingQcData}
                onClose={() => setViewingQcData(null)}
                canEdit={isAdmin}
                onEdit={isAdmin ? handleEditQcFromView : null}
            />
        </>
    );
}

