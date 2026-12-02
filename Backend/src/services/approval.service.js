const mongoose = require('mongoose');
const Approval = require('../models/approval.model');
const Notification = require('../models/notification.model');
const User = require('../models/user.model');
const OrderEnquiry = require('../models/orderEnquiry.model');

// Default reminder interval (2 hours)
const REMINDER_INTERVAL_HOURS = 2;

/**
 * Approval Handler Registry
 * Extensible for new approval types (e.g., PO, Discount, WorkOrder)
 */
const approvalRegistry = {
    NSL: {
        onApprove: async (approval, session) => {
            const query = { _id: approval.referenceId, tenant: approval.tenant };
            const update = {
                $set: {
                    status: 'Approved',
                    soApprovalStatus: 'Approved',
                    approvalRemarks: approval.remarks || 'Approved by Admin'
                }
            };
            if (session) {
                await OrderEnquiry.updateOne(query, update, { session });
            } else {
                await OrderEnquiry.updateOne(query, update);
            }
        },
        onReject: async (approval, session) => {
            const query = { _id: approval.referenceId, tenant: approval.tenant };
            const updateDoc = {
                status: 'Rejected',
                soApprovalStatus: 'Rejected',
                approvalRemarks: approval.remarks || 'Rejected by Admin'
            };
            if (approval.remarks) {
                updateDoc.remarks = `Rejected: ${approval.remarks}`;
            }
            const update = { $set: updateDoc };
            if (session) {
                await OrderEnquiry.updateOne(query, update, { session });
            } else {
                await OrderEnquiry.updateOne(query, update);
            }
            await notifyRequesterDecision(approval, 'Rejected');
        }
    },
    SO: {
        onApprove: async (approval, session) => {
            const SalesOrder = require('../models/salesOrder.model');
            const { notifyProductionOnSoConfirm } = require('./soProduction.service');
            const deciderDoc = approval.decidedBy
                ? await User.findById(approval.decidedBy).select('name email').lean()
                : null;
            const deciderName = deciderDoc?.name || deciderDoc?.email || 'Approver';
            const query = { _id: approval.referenceId, tenant: approval.tenant };
            const update = {
                $set: {
                    status: 'CONFIRMED',
                    soApprovalStatus: 'Approved',
                    approvedBy: approval.decidedBy || null,
                    approvedAt: approval.decidedAt || new Date(),
                    approvalRemarks: approval.remarks || 'Approved'
                },
                $push: {
                    statusHistory: {
                        from: 'Pending Approval',
                        to: 'CONFIRMED',
                        changedBy: approval.decidedBy || null,
                        changedByName: deciderName,
                        changedAt: approval.decidedAt || new Date(),
                        remark: approval.remarks || 'Approved'
                    }
                }
            };
            const updatedSo = session
                ? await SalesOrder.findOneAndUpdate(query, update, { new: true, session })
                : await SalesOrder.findOneAndUpdate(query, update, { new: true });

            if (updatedSo) {
                await notifyProductionOnSoConfirm(updatedSo, String(approval.tenant));
            }
            await notifyRequesterDecision(approval, 'Approved');
        },
        onReject: async (approval, session) => {
            const SalesOrder = require('../models/salesOrder.model');
            const deciderDoc = approval.decidedBy
                ? await User.findById(approval.decidedBy).select('name email').lean()
                : null;
            const deciderName = deciderDoc?.name || deciderDoc?.email || 'Approver';
            const query = { _id: approval.referenceId, tenant: approval.tenant };
            const update = {
                $set: {
                    soApprovalStatus: 'Rejected',
                    approvalRemarks: approval.remarks || 'Rejected'
                },
                $push: {
                    statusHistory: {
                        from: 'Pending Approval',
                        to: 'Rejected',
                        changedBy: approval.decidedBy || null,
                        changedByName: deciderName,
                        changedAt: approval.decidedAt || new Date(),
                        remark: approval.remarks || 'Rejected'
                    }
                }
            };
            if (session) {
                await SalesOrder.updateOne(query, update, { session });
            } else {
                await SalesOrder.updateOne(query, update);
            }
            await notifyRequesterDecision(approval, 'Rejected');
        }
    },
    PO: {
        onApprove: async (approval, session) => {
            const PurchaseOrder = require('../models/purchaseOrder.model');
            const query = { _id: approval.referenceId, tenant: approval.tenant };
            const update = {
                $set: {
                    status: 'SENT_TO_SUPPLIER',
                    approvalRemarks: approval.remarks || 'Approved'
                }
            };
            if (session) {
                await PurchaseOrder.updateOne(query, update, { session });
            } else {
                await PurchaseOrder.updateOne(query, update);
            }
        },
        onReject: async (approval, session) => {
            const PurchaseOrder = require('../models/purchaseOrder.model');
            const query = { _id: approval.referenceId, tenant: approval.tenant };
            const updateDoc = {
                status: 'CANCELLED',
                approvalRemarks: approval.remarks || 'Rejected'
            };
            if (approval.remarks) {
                updateDoc.notes = `Rejected: ${approval.remarks}`;
            }
            const update = { $set: updateDoc };
            if (session) {
                await PurchaseOrder.updateOne(query, update, { session });
            } else {
                await PurchaseOrder.updateOne(query, update);
            }
        }
    },
    CONTINUATION_WO: {
        onApprove: async (approval) => {
            const { createContinuationWorkOrderCore } = require('../controllers/workOrder.controller');
            const WorkOrder = require('../models/workOrder.model');
            const tenantId = String(approval.tenant);
            const parentWoId = String(approval.referenceId);
            // Create the continuation WO — this is the ONLY place it is ever actually created
            await createContinuationWorkOrderCore(parentWoId, tenantId, null);
        },
        onReject: async (approval) => {
            const WorkOrder = require('../models/workOrder.model');
            await WorkOrder.updateOne(
                { _id: approval.referenceId, tenant: approval.tenant },
                {
                    $set: {
                        balanceStatus: 'REJECTED',
                        continuationApprovalRemarks: approval.remarks || 'Continuation rejected by Tenant Admin'
                    }
                }
            );
        }
    },
    WO: {
        onApprove: async (approval, externalSession = null) => {
            const WorkOrder = require('../models/workOrder.model');
            const BOM = require('../models/bom.model');
            const { executeStockTransactionCore } = require('../controllers/stockTransaction.controller');

            const tenantId = String(approval.tenant);
            let session = externalSession;
            let ownSession = false;
            let useTransaction = true;

            if (!session) {
                try {
                    session = await mongoose.startSession();
                    session.startTransaction();
                    ownSession = true;
                } catch (err) {
                    useTransaction = false;
                    session = null;
                }
            }

            const sessionOption = session ? { session } : {};

            try {
                const woQuery = WorkOrder.findOne({ _id: approval.referenceId, tenant: approval.tenant });
                if (session) woQuery.session(session);
                const workOrder = await woQuery;

                if (!workOrder) {
                    const notFoundErr = new Error('Work Order not found.');
                    notFoundErr.statusCode = 404;
                    throw notFoundErr;
                }

                const currentApprovalStatus = workOrder.approvalStatus || 'APPROVED';
                if (currentApprovalStatus !== 'PENDING_APPROVAL') {
                    const invalidErr = new Error(`Only PENDING_APPROVAL Work Orders can be approved (current: ${currentApprovalStatus}).`);
                    invalidErr.statusCode = 400;
                    throw invalidErr;
                }

                const bomQuery = BOM.findById(workOrder.bom);
                if (session) bomQuery.session(session);
                const activeBom = await bomQuery;
                if (!activeBom) {
                    const bomErr = new Error('Active Bill of Materials (BOM) not found for this Work Order.');
                    bomErr.statusCode = 400;
                    throw bomErr;
                }

                const numTargetQty = Number(workOrder.targetPcs ?? workOrder.targetQuantity ?? 0);
                const {
                    isRegisterTrackedRollEntry,
                    createWoIssueMovementsCore
                } = require('./rollMovement.service');
                const woRolls = workOrder.jobOrderDetails?.rolls || [];
                const registerRolls = woRolls.filter((r) => isRegisterTrackedRollEntry(r));
                const issuedRollTotalKg = Number(registerRolls.reduce((sum, r) => sum + Number(r.consumedWeightKg ?? r.netWeight ?? r.totalQuantityKg ?? 0), 0).toFixed(3));
                const primaryMatEntry = (workOrder.materials || []).find((m) => m.role === 'PRIMARY_FABRIC') || (workOrder.materials || [])[0] || null;
                const primaryRmId = primaryMatEntry?.rawMaterial ? String(primaryMatEntry.rawMaterial) : null;

                const consumptionItems = (Array.isArray(workOrder.materials) && workOrder.materials.length > 0)
                    ? workOrder.materials.map((m) => {
                        const isPrimary = m.role === 'PRIMARY_FABRIC' || (primaryRmId && String(m.rawMaterial) === primaryRmId);
                        const bomQty = Number(m.requiredQty || 0) > 0
                            ? Number(m.requiredQty)
                            : Number(m.qtyPerBag || 0) * numTargetQty;
                        return {
                            rawMaterial: m.rawMaterial,
                            requiredQty: (isPrimary && issuedRollTotalKg > 0) ? issuedRollTotalKg : bomQty
                        };
                    })
                    : (activeBom.items || []).map((item, idx) => {
                        const bomQty = Number(item.quantityPerUnit || 0) * numTargetQty;
                        return {
                            rawMaterial: item.rawMaterial,
                            requiredQty: (idx === 0 && issuedRollTotalKg > 0) ? issuedRollTotalKg : bomQty
                        };
                    });

                for (const item of consumptionItems) {
                    const requiredQty = Number(item.requiredQty || 0);
                    if (requiredQty > 0) {
                        await executeStockTransactionCore({
                            tenantId,
                            referenceNumber: workOrder.workOrderNumber,
                            itemType: 'RAW_MATERIAL',
                            item: item.rawMaterial,
                            transactionType: 'PRODUCTION_CONSUMPTION',
                            quantity: requiredQty,
                            notes: `Consumed on approval for WorkOrder ${workOrder.workOrderNumber}`,
                            performedBy: approval.decidedBy
                        }, sessionOption);
                    }
                }

                await createWoIssueMovementsCore({
                    tenantId,
                    workOrder,
                    userId: approval.decidedBy,
                    sessionOption
                });

                const now = approval.decidedAt || new Date();
                const hasActiveStage = (workOrder.stages || []).some((s) => s.status === 'ACTIVE' || s.status === 'COMPLETED');
                if (!hasActiveStage && Array.isArray(workOrder.stages)) {
                    const firstPending = workOrder.stages.find((s) => s.status === 'PENDING');
                    if (firstPending) {
                        firstPending.status = 'ACTIVE';
                        firstPending.startedAt = now;
                        firstPending.machine = workOrder.assignedMachine || null;
                    }
                }

                workOrder.approvalStatus = 'APPROVED';
                workOrder.approvedBy = approval.decidedBy || null;
                workOrder.approvedAt = now;
                workOrder.rejectedBy = null;
                workOrder.rejectedAt = null;
                workOrder.rejectionReason = '';
                if (!workOrder.status || workOrder.status === 'PENDING') {
                    workOrder.status = 'IN_PROGRESS';
                }

                await workOrder.save(sessionOption);

                if (ownSession && session) {
                    await session.commitTransaction();
                    session.endSession();
                }

                await notifyRequesterDecision(approval, 'Approved');
            } catch (err) {
                if (ownSession && session) {
                    if (session.inTransaction()) {
                        await session.abortTransaction();
                    }
                    session.endSession();
                }
                throw err;
            }
        },
        onReject: async (approval, session = null) => {
            const WorkOrder = require('../models/workOrder.model');
            const { recomputeSalesOrderProductionStatus } = require('./soProduction.service');

            const woQuery = WorkOrder.findOne({ _id: approval.referenceId, tenant: approval.tenant });
            if (session) woQuery.session(session);
            const workOrder = await woQuery;

            if (!workOrder) {
                const notFoundErr = new Error('Work Order not found.');
                notFoundErr.statusCode = 404;
                throw notFoundErr;
            }

            const currentApprovalStatus = workOrder.approvalStatus || 'APPROVED';
            if (currentApprovalStatus !== 'PENDING_APPROVAL') {
                const invalidErr = new Error(`Only PENDING_APPROVAL Work Orders can be rejected (current: ${currentApprovalStatus}).`);
                invalidErr.statusCode = 400;
                throw invalidErr;
            }

            const now = approval.decidedAt || new Date();
            workOrder.approvalStatus = 'REJECTED';
            workOrder.rejectedBy = approval.decidedBy || null;
            workOrder.rejectedAt = now;
            workOrder.rejectionReason = approval.remarks || 'Rejected by Tenant Admin';

            await workOrder.save(session ? { session } : {});

            if (workOrder.salesOrder) {
                await recomputeSalesOrderProductionStatus(workOrder.salesOrder, String(approval.tenant), session ? { session } : {});
            }

            await notifyRequesterDecision(approval, 'Rejected');
        }
    }
};

/**
 * Register custom approval handlers dynamically
 */
const registerApprovalHandler = (type, handlers) => {
    approvalRegistry[type] = handlers;
};

/**
 * Get registered handlers for an approval type
 */
const getApprovalHandler = (type) => {
    return approvalRegistry[type] || null;
};

/**
/**
 * Notify all active Tenant Admins about a new pending approval (Requirement 3: Tenant Admin only)
 */
const notifyApprovers = async (tenantId, approval) => {
    try {
        if (!tenantId || !approval) return;

        const notifData = {
            tenant: new mongoose.Types.ObjectId(tenantId),
            type: 'APPROVAL_REQUEST',
            module: 'APPROVALS',
            title: `New Approval Request: ${approval.referenceNo || approval.approvalNo}`,
            message: `${approval.title || 'Approval Request'} (${approval.summary || 'Details pending'}) is waiting for approval.`,
            priority: 'HIGH',
            link: `/approvals?id=${approval._id}`,
            data: {
                approvalId: approval._id,
                approvalNo: approval.approvalNo,
                referenceNo: approval.referenceNo,
                type: approval.type,
                targetRole: 'Tenant Admin'
            },
            isRead: false
        };

        await Notification.create(notifData);
    } catch (err) {
        console.error('[Approval Notification] Failed to notify approvers:', err.message);
    }
};

/**
 * Notify the requester when their approval request has been approved or rejected
 */
const notifyRequesterDecision = async (approval, decision = 'Approved') => {
    try {
        if (!approval || !approval.tenant) return;
        const isRejected = String(decision).toLowerCase() === 'rejected';
        const refLabel = approval.referenceNo || approval.approvalNo || 'Request';
        const mod = approval.type === 'NSL'
            ? 'CRM'
            : approval.type === 'SO'
                ? 'SALES'
                : (approval.type === 'WO' || approval.type === 'CONTINUATION_WO')
                    ? 'PRODUCTION'
                    : 'PROCUREMENT';
        const link = approval.type === 'NSL'
            ? `/customer-crm?tab=enquiries&id=${approval.referenceId}`
            : approval.type === 'SO'
                ? '/sales?tab=sales-orders'
                : (approval.type === 'WO' || approval.type === 'CONTINUATION_WO')
                    ? `/production?tab=work-orders&id=${approval.referenceId}`
                    : '/approvals';

        await Notification.create({
            tenant: new mongoose.Types.ObjectId(approval.tenant),
            type: 'APPROVAL_DECISION',
            module: mod,
            title: `${approval.type === 'SO' ? 'Sales Order' : approval.type === 'NSL' ? 'Enquiry' : approval.type === 'WO' ? 'Work Order' : 'Request'} ${isRejected ? 'Rejected' : 'Approved'}: ${refLabel}`,
            message: isRejected
                ? `${refLabel} was rejected. Reason: ${approval.remarks || 'No remark provided'}`
                : `${refLabel} has been approved${approval.remarks ? ` (${approval.remarks})` : ''}.`,
            priority: isRejected ? 'HIGH' : 'MEDIUM',
            link,
            data: {
                targetUserId: approval.requestedBy ? String(approval.requestedBy) : '',
                approvalId: approval._id,
                approvalNo: approval.approvalNo,
                referenceId: approval.referenceId,
                referenceNo: approval.referenceNo,
                type: approval.type,
                decision
            },
            isRead: false
        });
    } catch (err) {
        console.error('[Approval Notification] Failed to notify requester:', err.message);
    }
};

/**
 * Create or retrieve an approval request for a Purchase Order
 */
const createPoApprovalRequest = async (poDoc, creatorUser) => {
    try {
        if (!poDoc || !poDoc.tenant) return null;
        const tenantId = poDoc.tenant;

        // Check if an approval already exists while Pending
        const existing = await Approval.findOne({
            tenant: new mongoose.Types.ObjectId(tenantId),
            type: 'PO',
            referenceId: new mongoose.Types.ObjectId(poDoc._id),
            status: 'Pending'
        });
        if (existing) return existing;

        const PurchaseOrder = require('../models/purchaseOrder.model');
        const populatedPo = await PurchaseOrder.findById(poDoc._id).populate('supplier', 'name companyName').lean();
        const supplierName = populatedPo?.supplier?.companyName || populatedPo?.supplier?.name || 'Supplier';
        const formattedTotal = Number(poDoc.totalValue || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
        const summary = `${supplierName} | ₹${formattedTotal}`;

        const approvalNo = await Approval.generateNextApprovalNo(tenantId);
        const requestedBy = poDoc.createdBy || creatorUser?._id;

        // Fallback user if missing
        let validRequester = requestedBy;
        if (!validRequester) {
            const adminUser = await User.findOne({ tenant: tenantId, isActive: true }).sort({ createdAt: 1 }).lean();
            validRequester = adminUser?._id;
        }

        const approval = await Approval.create({
            tenant: new mongoose.Types.ObjectId(tenantId),
            approvalNo,
            type: 'PO',
            referenceModel: 'PurchaseOrder',
            referenceId: poDoc._id,
            referenceNo: poDoc.poNumber,
            title: `PO Approval: ${poDoc.poNumber}`,
            summary,
            requestedBy: validRequester,
            status: 'Pending',
            reminderCount: 0,
            nextReminderAt: new Date(Date.now() + REMINDER_INTERVAL_HOURS * 60 * 60 * 1000)
        });

        // Reuse / update existing PO notification if one was created, otherwise create new
        const existingNotif = await Notification.findOne({
            tenant: new mongoose.Types.ObjectId(tenantId),
            $or: [
                { 'data.poId': poDoc._id },
                { 'data.approvalId': approval._id }
            ]
        });

        if (existingNotif) {
            existingNotif.data = {
                ...existingNotif.data,
                approvalId: approval._id,
                approvalNo: approval.approvalNo,
                referenceNo: approval.referenceNo,
                type: 'PO',
                poId: poDoc._id,
                poNumber: poDoc.poNumber
            };
            existingNotif.link = `/approvals?id=${approval._id}`;
            existingNotif.title = `PO Pending Approval: ${poDoc.poNumber}`;
            existingNotif.isRead = false;
            await existingNotif.save();
        } else {
            await notifyApprovers(tenantId, approval);
        }

        return approval;
    } catch (err) {
        console.error('[Approval Service] Error creating PO approval request:', err.message);
        return null;
    }
};

/**
 * Create or retrieve an approval request for a Continuation Work Order.
 * Called by resumeBalanceProduction; does NOT create the continuation WO itself.
 */
const createContinuationWoApprovalRequest = async (workOrderDoc, creatorUser, pendingBalance) => {
    try {
        if (!workOrderDoc || !workOrderDoc.tenant) return null;
        const tenantId = String(workOrderDoc.tenant);

        // Idempotent: return existing Pending approval if already created
        const existing = await Approval.findOne({
            tenant: new mongoose.Types.ObjectId(tenantId),
            type: 'CONTINUATION_WO',
            referenceId: workOrderDoc._id,
            status: 'Pending'
        });
        if (existing) return existing;

        const fgName = workOrderDoc.finishedGood?.name || workOrderDoc.finishedGood?.code || 'Finished Good';
        const custName = workOrderDoc.customer?.companyName || workOrderDoc.customer?.name || 'Customer';
        const woUnit = workOrderDoc.unit || 'Bags';
        const summary = `${custName} | ${pendingBalance.toLocaleString('en-IN')} ${woUnit} balance from ${workOrderDoc.workOrderNumber}`;

        const approvalNo = await Approval.generateNextApprovalNo(tenantId);
        const requestedBy = creatorUser?._id || creatorUser?.id;

        let validRequester = requestedBy;
        if (!validRequester) {
            const adminUser = await User.findOne({ tenant: tenantId, isActive: true }).sort({ createdAt: 1 }).lean();
            validRequester = adminUser?._id;
        }

        const approval = await Approval.create({
            tenant: new mongoose.Types.ObjectId(tenantId),
            approvalNo,
            type: 'CONTINUATION_WO',
            referenceModel: 'WorkOrder',
            referenceId: workOrderDoc._id,
            referenceNo: workOrderDoc.workOrderNumber,
            title: `Continuation WO Approval: ${workOrderDoc.workOrderNumber}`,
            summary,
            requestedBy: validRequester,
            status: 'Pending',
            reminderCount: 0,
            nextReminderAt: new Date(Date.now() + REMINDER_INTERVAL_HOURS * 60 * 60 * 1000)
        });

        await notifyApprovers(tenantId, approval);
        return approval;
    } catch (err) {
        console.error('[Approval Service] Error creating Continuation WO approval request:', err.message);
        return null;
    }
};

/**
 * Idempotent: ensure any WO in PENDING_APPROVAL state has a live Pending Approval record.
 */
const syncPendingContinuationWoApprovals = async (tenantId) => {
    try {
        if (!tenantId) return;
        const WorkOrder = require('../models/workOrder.model');

        const pendingWOs = await WorkOrder.find({
            tenant: new mongoose.Types.ObjectId(tenantId),
            balanceStatus: 'PENDING_APPROVAL'
        }).lean();

        for (const wo of pendingWOs) {
            const hasPendingApproval = await Approval.findOne({
                tenant: new mongoose.Types.ObjectId(tenantId),
                type: 'CONTINUATION_WO',
                referenceId: wo._id,
                status: 'Pending'
            });
            if (!hasPendingApproval) {
                await createContinuationWoApprovalRequest(wo, null, wo.balanceQuantity || 0);
            }
        }
    } catch (err) {
        console.error('[Approval Service] Error syncing pending Continuation WO approvals:', err.message);
    }
};

/**
 * Idempotent function to sync missing Approval records for POs currently in PENDING_APPROVAL status.
 * Called inside GET /approvals for the tenant (cheap, safe to run repeatedly).
 */
const syncPendingPurchaseOrderApprovals = async (tenantId) => {
    try {
        if (!tenantId) return;
        const PurchaseOrder = require('../models/purchaseOrder.model');

        // Only scan POs with status 'PENDING_APPROVAL' for this tenant
        const pendingPOs = await PurchaseOrder.find({
            tenant: new mongoose.Types.ObjectId(tenantId),
            status: 'PENDING_APPROVAL'
        }).lean();

        for (const po of pendingPOs) {
            const hasPendingApproval = await Approval.findOne({
                tenant: new mongoose.Types.ObjectId(tenantId),
                type: 'PO',
                referenceId: po._id,
                status: 'Pending'
            });

            if (!hasPendingApproval) {
                await createPoApprovalRequest(po, null);
            }
        }
    } catch (err) {
        console.error('[Approval Service] Error syncing pending PO approvals:', err.message);
    }
};

/**
 * Mark all notifications for this approval as read/resolved
 */
const markApprovalNotificationsRead = async (approvalId, tenantId) => {
    try {
        if (!approvalId || !tenantId) return;
        const approval = await Approval.findById(approvalId).lean();
        const orConditions = [
            { 'data.approvalId': new mongoose.Types.ObjectId(approvalId) }
        ];
        if (approval?.referenceId) {
            orConditions.push({ 'data.poId': approval.referenceId });
            orConditions.push({ 'data.referenceId': approval.referenceId });
        }
        await Notification.updateMany(
            {
                tenant: new mongoose.Types.ObjectId(tenantId),
                $or: orConditions
            },
            {
                $set: { isRead: true, readAt: new Date() }
            }
        );
    } catch (err) {
        console.error('[Approval Notification] Failed to mark notifications as read:', err.message);
    }
};

/**
 * Server-side Reminder Scheduler
 * Runs every 5 minutes.
 * Atomically claims pending approvals with nextReminderAt <= now using findOneAndUpdate.
 * Refreshes the existing notification or creates a new one if none exists.
 */
let reminderIntervalTimer = null;

const runApprovalReminderCheck = async () => {
    try {
        const now = new Date();
        // Find candidate approvals that are ready for a reminder
        const pendingCandidates = await Approval.find({
            status: 'Pending',
            nextReminderAt: { $lte: now }
        }).select('_id tenant approvalNo referenceNo summary title reminderCount referenceId').lean();

        for (const candidate of pendingCandidates) {
            try {
                const nextReminderTime = new Date(now.getTime() + REMINDER_INTERVAL_HOURS * 60 * 60 * 1000);

                // Atomic claim prevents duplicate reminders across concurrent runs or processes
                const claimed = await Approval.findOneAndUpdate(
                    {
                        _id: candidate._id,
                        status: 'Pending',
                        nextReminderAt: { $lte: now }
                    },
                    {
                        $set: {
                            lastReminderAt: now,
                            nextReminderAt: nextReminderTime
                        },
                        $inc: { reminderCount: 1 }
                    },
                    { new: true }
                );

                if (!claimed) {
                    // Already claimed or decided
                    continue;
                }

                const reminderNum = claimed.reminderCount;
                const refLabel = claimed.referenceNo || claimed.approvalNo;
                const reminderText = `Reminder #${reminderNum}: ${refLabel} is waiting for your approval`;
                const reminderTitle = `Reminder #${reminderNum}: ${refLabel}`;

                // Update existing notification or create if not present
                const existingNotif = await Notification.findOne({
                    tenant: claimed.tenant,
                    $or: [
                        { 'data.approvalId': claimed._id },
                        { 'data.poId': claimed.referenceId },
                        { 'data.referenceNo': claimed.referenceNo }
                    ]
                });

                if (existingNotif) {
                    existingNotif.isRead = false;
                    existingNotif.readAt = null;
                    existingNotif.title = reminderTitle;
                    existingNotif.message = reminderText;
                    existingNotif.priority = 'HIGH';
                    if (!existingNotif.data?.approvalId) {
                        existingNotif.data = { ...existingNotif.data, approvalId: claimed._id };
                    }
                    existingNotif.link = `/approvals?id=${claimed._id}`;
                    await existingNotif.save();
                } else {
                    await Notification.create({
                        tenant: claimed.tenant,
                        type: 'APPROVAL_REMINDER',
                        module: 'APPROVALS',
                        title: reminderTitle,
                        message: reminderText,
                        priority: 'HIGH',
                        link: `/approvals?id=${claimed._id}`,
                        data: {
                            approvalId: claimed._id,
                            approvalNo: claimed.approvalNo,
                            referenceNo: claimed.referenceNo,
                            type: claimed.type,
                            poId: claimed.referenceId
                        },
                        isRead: false
                    });
                }
            } catch (itemErr) {
                console.error(`[Approval Reminder Job] Error processing approval ${candidate._id}:`, itemErr.message);
            }
        }
    } catch (err) {
        console.error('[Approval Reminder Job] Error in scheduler execution:', err.message);
    }
};

const startApprovalReminderScheduler = () => {
    if (reminderIntervalTimer) {
        clearInterval(reminderIntervalTimer);
    }
    const FIVE_MINUTES_MS = 5 * 60 * 1000;
    // Initial run after short delay to let DB warm up
    setTimeout(runApprovalReminderCheck, 10000);
    reminderIntervalTimer = setInterval(runApprovalReminderCheck, FIVE_MINUTES_MS);
    console.log('✅ Approval reminder scheduler initialized (every 5 minutes).');
};

/**
 * Create or retrieve an approval request for an Order Enquiry (NSL / Website)
 */
const createNslApprovalRequest = async (enqDoc, creatorUser) => {
    try {
        if (!enqDoc || !enqDoc.tenant) return null;
        const tenantId = enqDoc.tenant;

        const existing = await Approval.findOne({
            tenant: new mongoose.Types.ObjectId(tenantId),
            type: 'NSL',
            referenceId: new mongoose.Types.ObjectId(enqDoc._id),
            status: 'Pending'
        });
        if (existing) return existing;

        const custObj = typeof enqDoc.customer === 'object' && enqDoc.customer
            ? enqDoc.customer
            : (typeof enqDoc.customerRef === 'object' && enqDoc.customerRef ? enqDoc.customerRef : null);
        const prospectName = enqDoc.newCustomerDetails?.company || enqDoc.newCustomerDetails?.name || custObj?.companyName || custObj?.name || 'Prospect';
        const srcTag = enqDoc.source === 'Website' ? 'Website' : 'NSL';
        const qtyVal = enqDoc.totalOrderQuantity || enqDoc.orderQuantity;
        const qtyStr = qtyVal ? `${Number(qtyVal).toLocaleString('en-IN')} ${enqDoc.quantityUnit || 'Kg'}` : '';
        const summary = [prospectName, srcTag, enqDoc.productCategory || 'Plain', qtyStr].filter(Boolean).join(' | ');

        const approvalNo = await Approval.generateNextApprovalNo(tenantId);
        let validRequester = creatorUser?._id || creatorUser?.id || enqDoc.createdBy;
        if (!validRequester) {
            const adminUser = await User.findOne({ tenant: tenantId, isActive: true }).sort({ createdAt: 1 }).lean();
            validRequester = adminUser?._id;
        }
        if (!validRequester) return null;

        const approval = await Approval.create({
            tenant: new mongoose.Types.ObjectId(tenantId),
            approvalNo,
            type: 'NSL',
            referenceModel: 'OrderEnquiry',
            referenceId: enqDoc._id,
            referenceNo: enqDoc.nslNumber || enqDoc.enquiryNumber || String(enqDoc._id).slice(-6).toUpperCase(),
            title: `${enqDoc.source === 'Website' ? 'Website Lead' : 'NSL'} Approval: ${enqDoc.nslNumber || enqDoc.enquiryNumber || ''}`.trim(),
            summary,
            requestedBy: validRequester,
            status: 'Pending',
            reminderCount: 0,
            nextReminderAt: new Date(Date.now() + REMINDER_INTERVAL_HOURS * 60 * 60 * 1000)
        });

        await notifyApprovers(tenantId, approval);
        return approval;
    } catch (err) {
        if (err.code === 11000) {
            return Approval.findOne({
                tenant: new mongoose.Types.ObjectId(enqDoc.tenant),
                type: 'NSL',
                referenceId: new mongoose.Types.ObjectId(enqDoc._id),
                status: 'Pending'
            });
        }
        console.error('[Approval Service] Error creating NSL approval request:', err.message);
        return null;
    }
};

/**
 * Idempotent function to sync missing Approval records for OrderEnquiries in Pending Approval state.
 */
const syncPendingNslApprovals = async (tenantId) => {
    try {
        if (!tenantId) return;
        const tenantObjId = new mongoose.Types.ObjectId(tenantId);
        const pendingEnquiries = await OrderEnquiry.find({
            tenant: tenantObjId,
            isActive: { $ne: false },
            $or: [
                { status: 'Pending Approval' },
                { soApprovalStatus: 'Pending Approval' }
            ]
        })
            .populate('customer', 'companyName name')
            .populate('customerRef', 'companyName name')
            .lean();

        for (const enq of pendingEnquiries) {
            const hasPending = await Approval.findOne({
                tenant: tenantObjId,
                type: 'NSL',
                referenceId: enq._id,
                status: 'Pending'
            }).select('_id').lean();
            if (!hasPending) {
                await createNslApprovalRequest(enq, null);
            }
        }
    } catch (err) {
        console.error('[Approval Service] Error syncing pending NSL approvals:', err.message);
    }
};

/**
 * Create or retrieve an approval request for a Sales Order
 */
const createSalesOrderApprovalRequest = async (soDoc, creatorUser) => {
    try {
        if (!soDoc || !soDoc.tenant) return null;
        const tenantId = soDoc.tenant;

        const existing = await Approval.findOne({
            tenant: new mongoose.Types.ObjectId(tenantId),
            type: 'SO',
            referenceId: new mongoose.Types.ObjectId(soDoc._id),
            status: 'Pending'
        });
        if (existing) return existing;

        const SalesOrder = require('../models/salesOrder.model');
        const populatedSo = await SalesOrder.findById(soDoc._id)
            .populate('customer', 'companyName name')
            .lean();
        const custName = populatedSo?.customer?.companyName || populatedSo?.customer?.name || 'Customer';
        const totalQty = (populatedSo?.items || []).reduce((s, it) => s + Number(it.quantity || 0), 0);
        const primaryUnit = populatedSo?.items?.[0]?.unit || 'Pcs';
        const formattedGrand = Number(populatedSo?.grandTotal ?? soDoc.grandTotal ?? soDoc.totalValue ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
        const summary = `${custName} | ${totalQty.toLocaleString('en-IN')} ${primaryUnit} | ₹${formattedGrand}`;

        const approvalNo = await Approval.generateNextApprovalNo(tenantId);
        let validRequester = soDoc.createdBy || creatorUser?._id || creatorUser?.id;
        if (!validRequester) {
            const adminUser = await User.findOne({ tenant: tenantId, isActive: true }).sort({ createdAt: 1 }).lean();
            validRequester = adminUser?._id;
        }
        if (!validRequester) return null;

        const approval = await Approval.create({
            tenant: new mongoose.Types.ObjectId(tenantId),
            approvalNo,
            type: 'SO',
            referenceModel: 'SalesOrder',
            referenceId: soDoc._id,
            referenceNo: soDoc.soNumber,
            title: `Sales Order Approval: ${soDoc.soNumber}`,
            summary,
            requestedBy: validRequester,
            status: 'Pending',
            reminderCount: 0,
            nextReminderAt: new Date(Date.now() + REMINDER_INTERVAL_HOURS * 60 * 60 * 1000)
        });

        await notifyApprovers(tenantId, approval);
        return approval;
    } catch (err) {
        if (err.code === 11000) {
            return Approval.findOne({
                tenant: new mongoose.Types.ObjectId(soDoc.tenant),
                type: 'SO',
                referenceId: new mongoose.Types.ObjectId(soDoc._id),
                status: 'Pending'
            });
        }
        console.error('[Approval Service] Error creating Sales Order approval request:', err.message);
        return null;
    }
};

/**
 * Idempotent function to sync missing Approval records for Sales Orders in Pending Approval state.
 */
const syncPendingSalesOrderApprovals = async (tenantId) => {
    try {
        if (!tenantId) return;
        const tenantObjId = new mongoose.Types.ObjectId(tenantId);
        const SalesOrder = require('../models/salesOrder.model');
        const pendingSos = await SalesOrder.find({
            tenant: tenantObjId,
            isActive: { $ne: false },
            soApprovalStatus: 'Pending Approval',
            status: { $ne: 'CANCELLED' }
        }).lean();

        for (const so of pendingSos) {
            const hasPending = await Approval.findOne({
                tenant: tenantObjId,
                type: 'SO',
                referenceId: so._id,
                status: 'Pending'
            }).select('_id').lean();
            if (!hasPending) {
                await createSalesOrderApprovalRequest(so, null);
            }
        }
    } catch (err) {
        console.error('[Approval Service] Error syncing pending Sales Order approvals:', err.message);
    }
};

/**
 * Create or retrieve an approval request for a new/resubmitted Work Order
 */
const createWorkOrderApprovalRequest = async (woDoc, creatorUser) => {
    try {
        if (!woDoc || !woDoc.tenant) return null;
        const tenantId = woDoc.tenant;

        const existing = await Approval.findOne({
            tenant: new mongoose.Types.ObjectId(tenantId),
            type: 'WO',
            referenceId: new mongoose.Types.ObjectId(woDoc._id),
            status: 'Pending'
        });
        if (existing) return existing;

        const WorkOrder = require('../models/workOrder.model');
        const populatedWo = await WorkOrder.findById(woDoc._id)
            .populate('customer', 'companyName name')
            .populate('finishedGood', 'name code')
            .populate('salesOrder', 'soNumber deliveryDue')
            .lean();

        const custName = populatedWo?.customer?.companyName || populatedWo?.customer?.name || 'Customer';
        const fgName = populatedWo?.finishedGood?.name || populatedWo?.finishedGood?.code || 'Finished Good';
        const soNum = populatedWo?.salesOrder?.soNumber || woDoc.salesOrderNumber || '';
        const targetBags = Number(populatedWo?.targetPcs ?? populatedWo?.targetQuantity ?? woDoc.targetQuantity ?? 0);
        const targetKg = Number(populatedWo?.targetKg ?? woDoc.targetKg ?? 0);
        const qtyPart = targetKg > 0
            ? `${targetBags.toLocaleString('en-IN')} Bags (${targetKg.toLocaleString('en-IN', { maximumFractionDigits: 2 })} Kg)`
            : `${targetBags.toLocaleString('en-IN')} Bags`;
        const dueDate = populatedWo?.jobOrderDetails?.expectedDeliveryDate || populatedWo?.salesOrder?.deliveryDue;
        const duePart = dueDate ? `Due ${new Date(dueDate).toLocaleDateString('en-GB')}` : '';
        const { STAGE_DISPLAY_NAMES } = require('../utils/stageRoutingHelper');
        const woStages = Array.isArray(populatedWo?.stages) ? populatedWo.stages : [];
        const firstNonSkipped = woStages.find((s) => s.status !== 'SKIPPED');
        const startStageKey = populatedWo?.startStage || firstNonSkipped?.stageName || '';
        const startStageLabel = STAGE_DISPLAY_NAMES[startStageKey] || startStageKey;
        const woSkipped = woStages.filter((s) => s.status === 'SKIPPED').map((s) => STAGE_DISPLAY_NAMES[s.stageName] || s.stageName);
        const routingPart = startStageLabel
            ? `Start: ${startStageLabel}${woSkipped.length > 0 ? ` (Skipped: ${woSkipped.join(', ')})` : ''}`
            : null;
        const summary = [
            custName,
            fgName,
            soNum ? `SO: ${soNum}` : null,
            qtyPart,
            routingPart,
            populatedWo?.priority || woDoc.priority || 'MEDIUM',
            duePart || null
        ].filter(Boolean).join(' | ');

        const approvalNo = await Approval.generateNextApprovalNo(tenantId);
        let validRequester = woDoc.createdBy || creatorUser?._id || creatorUser?.id;
        if (!validRequester) {
            const adminUser = await User.findOne({ tenant: tenantId, isActive: true }).sort({ createdAt: 1 }).lean();
            validRequester = adminUser?._id;
        }
        if (!validRequester) return null;

        const approval = await Approval.create({
            tenant: new mongoose.Types.ObjectId(tenantId),
            approvalNo,
            type: 'WO',
            referenceModel: 'WorkOrder',
            referenceId: woDoc._id,
            referenceNo: woDoc.workOrderNumber,
            title: `Work Order Approval: ${woDoc.workOrderNumber}`,
            summary,
            requestedBy: validRequester,
            status: 'Pending',
            reminderCount: 0,
            nextReminderAt: new Date(Date.now() + REMINDER_INTERVAL_HOURS * 60 * 60 * 1000)
        });

        await notifyApprovers(tenantId, approval);
        return approval;
    } catch (err) {
        if (err.code === 11000) {
            return Approval.findOne({
                tenant: new mongoose.Types.ObjectId(woDoc.tenant),
                type: 'WO',
                referenceId: new mongoose.Types.ObjectId(woDoc._id),
                status: 'Pending'
            });
        }
        console.error('[Approval Service] Error creating Work Order approval request:', err.message);
        return null;
    }
};

/**
 * Idempotent function to sync missing Approval records for Work Orders in PENDING_APPROVAL state.
 */
const syncPendingWorkOrderApprovals = async (tenantId) => {
    try {
        if (!tenantId) return;
        const tenantObjId = new mongoose.Types.ObjectId(tenantId);
        const WorkOrder = require('../models/workOrder.model');
        const pendingWos = await WorkOrder.find({
            tenant: tenantObjId,
            isActive: { $ne: false },
            approvalStatus: 'PENDING_APPROVAL',
            status: { $ne: 'CANCELLED' }
        }).lean();

        for (const wo of pendingWos) {
            const hasPending = await Approval.findOne({
                tenant: tenantObjId,
                type: 'WO',
                referenceId: wo._id,
                status: 'Pending'
            }).select('_id').lean();
            if (!hasPending) {
                await createWorkOrderApprovalRequest(wo, null);
            }
        }
    } catch (err) {
        console.error('[Approval Service] Error syncing pending Work Order approvals:', err.message);
    }
};

module.exports = {
    REMINDER_INTERVAL_HOURS,
    approvalRegistry,
    registerApprovalHandler,
    getApprovalHandler,
    createPoApprovalRequest,
    createNslApprovalRequest,
    createSalesOrderApprovalRequest,
    createWorkOrderApprovalRequest,
    createContinuationWoApprovalRequest,
    syncPendingPurchaseOrderApprovals,
    syncPendingNslApprovals,
    syncPendingSalesOrderApprovals,
    syncPendingWorkOrderApprovals,
    syncPendingContinuationWoApprovals,
    notifyApprovers,
    notifyRequesterDecision,
    markApprovalNotificationsRead,
    runApprovalReminderCheck,
    startApprovalReminderScheduler
};
