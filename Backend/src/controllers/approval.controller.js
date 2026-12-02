const mongoose = require('mongoose');
const Approval = require('../models/approval.model');
const User = require('../models/user.model');
const PurchaseOrder = require('../models/purchaseOrder.model');
const OrderEnquiry = require('../models/orderEnquiry.model');
const SalesOrder = require('../models/salesOrder.model');
const WorkOrder = require('../models/workOrder.model');
const { hasApprovalPermission, isTenantAdmin, checkIsSuperAdmin } = require('../middlewares/rbac.middleware');
const {
    getApprovalHandler,
    markApprovalNotificationsRead,
    syncPendingPurchaseOrderApprovals,
    syncPendingNslApprovals,
    syncPendingSalesOrderApprovals,
    syncPendingWorkOrderApprovals
} = require('../services/approval.service');

/**
 * Shared helper to sync pending approvals and return scoped pending filter,
 * counts, oldest timestamp, and optionally top-N oldest pending items.
 */
const getScopedPendingApprovalsCore = async ({ tenantId, user, type = null, limit = 0 }) => {
    // Idempotently create missing Approvals for any pending POs, NSLs, Sales Orders, and Work Orders
    try {
        await Promise.all([
            syncPendingPurchaseOrderApprovals(tenantId),
            syncPendingNslApprovals(tenantId),
            syncPendingSalesOrderApprovals(tenantId),
            syncPendingWorkOrderApprovals(tenantId)
        ]);
    } catch (syncErr) {
        console.error('[getScopedPendingApprovalsCore] sync error (non-fatal):', syncErr);
    }

    const isAdmin = isTenantAdmin(user) || checkIsSuperAdmin(user);
    const baseFilter = {
        tenant: new mongoose.Types.ObjectId(tenantId),
        status: 'Pending'
    };
    if (!isAdmin && user) {
        baseFilter.requestedBy = new mongoose.Types.ObjectId(user._id || user.id);
    }

    const itemsFilter = { ...baseFilter };
    if (type && type !== 'All') {
        itemsFilter.type = type;
    }

    const [total, byTypeAgg, oldestDoc, rawItems] = await Promise.all([
        Approval.countDocuments(baseFilter),
        Approval.aggregate([
            { $match: baseFilter },
            { $group: { _id: '$type', count: { $sum: 1 } } },
            { $sort: { count: -1, _id: 1 } }
        ]),
        Approval.findOne(baseFilter).sort({ createdAt: 1 }).select('createdAt').lean(),
        limit > 0
            ? Approval.find(itemsFilter)
                .sort({ createdAt: 1 })
                .limit(limit)
                .populate('requestedBy', 'name email role')
                .lean()
            : Promise.resolve([])
    ]);

    const byType = byTypeAgg.map((g) => ({
        type: g._id,
        count: g.count
    }));

    return {
        isAdmin,
        baseFilter,
        total,
        byType,
        oldestPendingAt: oldestDoc?.createdAt || null,
        rawItems
    };
};

/**
 * @desc    Get list of approvals with filtering, tabs and pagination
 * @route   GET /api/approvals
 * @access  Private (Approval permission / Tenant Admin)
 */
const getApprovals = async (req, res) => {
    try {
        const canApprove = await hasApprovalPermission(req.user);
        if (!canApprove) {
            return res.status(403).json({ success: false, message: 'Forbidden: You do not have permission to access Approvals.' });
        }

        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({ success: false, message: 'Tenant context is missing.' });
        }

        const {
            isAdmin,
            baseFilter,
            total: scopedPendingCount
        } = await getScopedPendingApprovalsCore({ tenantId, user: req.user });

        const {
            status,
            type,
            search,
            tab,
            page = 1,
            limit = 20
        } = req.query;

        const filter = {
            tenant: new mongoose.Types.ObjectId(tenantId)
        };
        if (!isAdmin && req.user) {
            filter.requestedBy = new mongoose.Types.ObjectId(req.user._id || req.user.id);
        }

        if (status && status !== 'All') {
            filter.status = status;
        }

        if (type && type !== 'All') {
            filter.type = type;
        }

        if (search && search.trim()) {
            const searchRegex = new RegExp(search.trim(), 'i');
            filter.$or = [
                { approvalNo: searchRegex },
                { referenceNo: searchRegex },
                { title: searchRegex },
                { summary: searchRegex }
            ];
        }

        const pageNum = Math.max(1, parseInt(page, 10) || 1);
        const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
        const skip = (pageNum - 1) * limitNum;

        // Fully defensive query using lean(), populating requester and decider, and safely referenceId
        let approvals = [];
        let total = 0;

        try {
            [approvals, total] = await Promise.all([
                Approval.find(filter)
                    .sort({ createdAt: -1 })
                    .skip(skip)
                    .limit(limitNum)
                    .populate('requestedBy', 'name email role')
                    .populate('decidedBy', 'name email role')
                    .populate('referenceId')
                    .lean(),
                Approval.countDocuments(filter)
            ]);
        } catch (queryErr) {
            console.warn('[getApprovals] Query with referenceId populate encountered issue, falling back to basic fields:', queryErr.message);
            [approvals, total] = await Promise.all([
                Approval.find(filter)
                    .sort({ createdAt: -1 })
                    .skip(skip)
                    .limit(limitNum)
                    .populate('requestedBy', 'name email role')
                    .populate('decidedBy', 'name email role')
                    .lean(),
                Approval.countDocuments(filter)
            ]);
        }

        return res.status(200).json({
            success: true,
            count: approvals.length,
            total,
            pendingCount: scopedPendingCount,
            pagination: {
                page: pageNum,
                limit: limitNum,
                pages: Math.ceil(total / limitNum) || 1
            },
            data: approvals
        });
    } catch (err) {
        console.error('Error in getApprovals:', err.stack || err);
        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve approval requests.',
            error: err.message,
            stack: err.stack
        });
    }
};

/**
 * @desc    Get count of pending approvals for sidebar badge & topbar count
 * @route   GET /api/approvals/pending-count
 * @access  Private (Authenticated users)
 */
const getPendingCount = async (req, res) => {
    try {
        const canApprove = await hasApprovalPermission(req.user);
        if (!canApprove) {
            return res.status(403).json({ success: false, message: 'Forbidden: Approvals module requires approval permission.', count: 0 });
        }

        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(200).json({ success: true, count: 0 });
        }

        const { total: count } = await getScopedPendingApprovalsCore({ tenantId, user: req.user });

        return res.status(200).json({
            success: true,
            count
        });
    } catch (err) {
        console.error('Error in getPendingCount:', err.stack || err);
        return res.status(500).json({
            success: false,
            message: 'Failed to fetch pending approvals count.',
            error: err.message,
            stack: err.stack
        });
    }
};

/**
 * @desc    Get summary and top 6 oldest pending approvals for Dashboard widget
 * @route   GET /api/approvals/pending-summary
 * @access  Private (Approval permission / Tenant Admin)
 */
const getPendingSummary = async (req, res) => {
    try {
        const canApprove = await hasApprovalPermission(req.user);
        if (!canApprove) {
            return res.status(403).json({ success: false, message: 'Forbidden: Approvals module requires approval permission.' });
        }

        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(200).json({
                success: true,
                total: 0,
                byType: [],
                oldestPendingAt: null,
                items: []
            });
        }

        const typeFilter = req.query.type && req.query.type !== 'All' ? String(req.query.type).trim() : null;
        const {
            total,
            byType,
            oldestPendingAt,
            rawItems
        } = await getScopedPendingApprovalsCore({
            tenantId,
            user: req.user,
            type: typeFilter,
            limit: 6
        });

        // Batch-fetch referenced documents for the top 6 items to extract party & keyValue cleanly
        const poIds = [];
        const nslIds = [];
        const soIds = [];
        const woIds = [];

        for (const item of rawItems) {
            if (!item.referenceId) continue;
            if (item.type === 'PO' || item.referenceModel === 'PurchaseOrder') poIds.push(item.referenceId);
            else if (item.type === 'NSL' || item.referenceModel === 'OrderEnquiry') nslIds.push(item.referenceId);
            else if (item.type === 'SO' || item.referenceModel === 'SalesOrder') soIds.push(item.referenceId);
            else if (item.type === 'WO' || item.type === 'CONTINUATION_WO' || item.referenceModel === 'WorkOrder') woIds.push(item.referenceId);
        }

        const [poDocs, nslDocs, soDocs, woDocs] = await Promise.all([
            poIds.length > 0
                ? PurchaseOrder.find({ _id: { $in: poIds } }).select('poNumber grandTotal totalAmount totalValue supplier').populate('supplier', 'name companyName').lean()
                : Promise.resolve([]),
            nslIds.length > 0
                ? OrderEnquiry.find({ _id: { $in: nslIds } }).select('enquiryNumber customer newCustomerDetails totalOrderQuantity quantityUnit').populate('customer', 'companyName name').lean()
                : Promise.resolve([]),
            soIds.length > 0
                ? SalesOrder.find({ _id: { $in: soIds } }).select('soNumber customer grandTotal totalValue').populate('customer', 'companyName name').lean()
                : Promise.resolve([]),
            woIds.length > 0
                ? WorkOrder.find({ _id: { $in: woIds } }).select('workOrderNumber customer targetPcs targetQuantity targetKg balanceQuantity unit priority').populate('customer', 'companyName name').lean()
                : Promise.resolve([])
        ]);

        const refMap = new Map();
        poDocs.forEach((d) => refMap.set(String(d._id), d));
        nslDocs.forEach((d) => refMap.set(String(d._id), d));
        soDocs.forEach((d) => refMap.set(String(d._id), d));
        woDocs.forEach((d) => refMap.set(String(d._id), d));

        const nowMs = Date.now();
        const OVERDUE_MS = 72 * 60 * 60 * 1000;

        const items = rawItems.map((item) => {
            const ref = item.referenceId ? refMap.get(String(item.referenceId)) : null;
            let party = 'Internal';
            let keyValue = '-';
            let priority = null;

            if (item.type === 'PO' && ref) {
                party = ref.supplier?.companyName || ref.supplier?.name || 'Supplier';
                const amt = Number(ref.grandTotal ?? ref.totalValue ?? ref.totalAmount ?? 0);
                keyValue = `₹${amt.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
            } else if (item.type === 'NSL' && ref) {
                party = ref.newCustomerDetails?.company || ref.customer?.companyName || ref.customer?.name || ref.newCustomerDetails?.name || 'Prospect';
                if (ref.totalOrderQuantity != null) {
                    keyValue = `${Number(ref.totalOrderQuantity).toLocaleString('en-IN')} ${ref.quantityUnit || 'Kg'}`;
                }
            } else if (item.type === 'SO' && ref) {
                party = ref.customer?.companyName || ref.customer?.name || 'Customer';
                const amt = Number(ref.grandTotal ?? ref.totalValue ?? 0);
                keyValue = `₹${amt.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
            } else if ((item.type === 'WO' || item.type === 'CONTINUATION_WO') && ref) {
                party = ref.customer?.companyName || ref.customer?.name || 'Customer';
                priority = ref.priority || null;
                if (item.type === 'CONTINUATION_WO') {
                    keyValue = `${Number(ref.balanceQuantity ?? 0).toLocaleString('en-IN')} ${ref.unit || 'Bags'} bal`;
                } else {
                    const qty = Number(ref.targetPcs ?? ref.targetQuantity ?? 0);
                    keyValue = `${qty.toLocaleString('en-IN')} Bags`;
                }
            }

            const createdMs = item.createdAt ? new Date(item.createdAt).getTime() : nowMs;
            const isOverdue = (nowMs - createdMs) >= OVERDUE_MS;

            return {
                id: item._id,
                type: item.type,
                referenceNumber: item.referenceNo || item.approvalNo,
                approvalNo: item.approvalNo,
                party,
                keyValue,
                requestedBy: item.requestedBy?.name || item.requestedBy?.email || 'System',
                createdAt: item.createdAt,
                priority,
                isOverdue
            };
        });

        return res.status(200).json({
            success: true,
            total,
            byType,
            oldestPendingAt,
            items
        });
    } catch (err) {
        console.error('Error in getPendingSummary:', err.stack || err);
        return res.status(500).json({
            success: false,
            message: 'Failed to fetch pending approvals summary.',
            error: err.message
        });
    }
};

/**
 * @desc    Get single approval details by ID
 * @route   GET /api/approvals/:id
 * @access  Private (Authenticated users)
 */
const getApprovalById = async (req, res) => {
    try {
        const canApprove = await hasApprovalPermission(req.user);
        if (!canApprove) {
            return res.status(403).json({ success: false, message: 'Forbidden: Approvals module requires approval permission.' });
        }

        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({ success: false, message: 'Tenant context is missing.' });
        }

        const idParam = req.params.id;
        if (!mongoose.Types.ObjectId.isValid(idParam)) {
            return res.status(400).json({ success: false, message: 'Invalid ID format.' });
        }
        const targetObjectId = new mongoose.Types.ObjectId(idParam);

        let approval = await Approval.findOne({
            tenant: new mongoose.Types.ObjectId(tenantId),
            $or: [
                { _id: targetObjectId },
                { referenceId: targetObjectId }
            ]
        })
            .populate('requestedBy', 'name email role')
            .populate('decidedBy', 'name email role')
            .populate('referenceId')
            .lean();

        if (!approval) {
            return res.status(404).json({
                success: false,
                message: 'Approval request not found.'
            });
        }

        // Deep populate sub-reference fields conditionally and safely
        try {
            if (approval.referenceId) {
                if (approval.referenceModel === 'PurchaseOrder' || approval.type === 'PO') {
                    const poDoc = await PurchaseOrder.findById(approval.referenceId._id || approval.referenceId)
                        .populate('supplier', 'name companyName contactPerson phone email address city gstin')
                        .populate('deliveryLocation', 'name code type')
                        .populate({ path: 'items.rawMaterial', select: 'name code uom' })
                        .lean();
                    if (poDoc) approval.referenceId = poDoc;
                } else if (approval.referenceModel === 'OrderEnquiry' || approval.type === 'NSL') {
                    const nslDoc = await OrderEnquiry.findById(approval.referenceId._id || approval.referenceId)
                        .populate('customer customerRef', 'companyName code name phone email gstin')
                        .lean();
                    if (nslDoc) approval.referenceId = nslDoc;
                } else if (approval.referenceModel === 'SalesOrder' || approval.type === 'SO') {
                    const soDoc = await SalesOrder.findById(approval.referenceId._id || approval.referenceId)
                        .populate('customer', 'companyName name code contactPerson phone email gstin')
                        .populate('dispatchLocation', 'name code type')
                        .populate({ path: 'items.finishedGood', select: 'name code uom', populate: { path: 'uom', select: 'name symbol' } })
                        .lean();
                    if (soDoc) approval.referenceId = soDoc;
                } else if (approval.referenceModel === 'WorkOrder' || approval.type === 'CONTINUATION_WO' || approval.type === 'WO') {
                    const woDoc = await WorkOrder.findById(approval.referenceId._id || approval.referenceId)
                        .populate('customer', 'companyName code contactPerson phone')
                        .populate('finishedGood', 'name code unit')
                        .populate('salesOrder', 'soNumber deliveryDue')
                        .populate('createdBy', 'name email')
                        .populate('assignedMachine', 'name code')
                        .populate('parentWorkOrder', 'workOrderNumber targetQuantity completedQuantity status')
                        .populate('continuationWorkOrder', 'workOrderNumber targetQuantity completedQuantity status')
                        .lean();
                    if (woDoc) approval.referenceId = woDoc;
                }
            }
        } catch (subPopErr) {
            console.warn('[getApprovalById] Sub-populate error, using top-level doc:', subPopErr.message);
        }

        return res.status(200).json({
            success: true,
            data: approval
        });
    } catch (err) {
        console.error('Error in getApprovalById:', err.stack || err);
        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve approval record.',
            error: err.message,
            stack: err.stack
        });
    }
};

/**
 * @desc    Approve an approval request
 * @route   POST /api/approvals/:id/approve
 * @access  Private (Tenant Admin or APPROVALS:APPROVE permission)
 */
const approveApproval = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({ success: false, message: 'Tenant context is missing.' });
        }

        const hasAccess = await hasApprovalPermission(req.user);
        if (!hasAccess) {
            return res.status(403).json({
                success: false,
                message: 'Forbidden: You do not have permission to approve requests.'
            });
        }

        const idParam = req.params.id;
        if (!mongoose.Types.ObjectId.isValid(idParam)) {
            return res.status(400).json({ success: false, message: 'Invalid ID format.' });
        }
        const targetObjectId = new mongoose.Types.ObjectId(idParam);

        const peekApproval = await Approval.findOne({
            tenant: new mongoose.Types.ObjectId(tenantId),
            $or: [{ _id: targetObjectId }, { referenceId: targetObjectId }]
        }).select('type status').lean();

        if (peekApproval?.type === 'WO') {
            const isAdminUser = (await isTenantAdmin(req.user)) || checkIsSuperAdmin(req.user);
            if (!isAdminUser) {
                return res.status(403).json({
                    success: false,
                    message: 'Forbidden: Only Tenant Admin can approve Work Orders.'
                });
            }
            if (peekApproval.status !== 'Pending') {
                return res.status(400).json({
                    success: false,
                    message: `Only PENDING_APPROVAL Work Orders can be approved (current status: ${peekApproval.status}).`
                });
            }
        }

        const approveQuery = {
            tenant: new mongoose.Types.ObjectId(tenantId),
            status: 'Pending',
            $or: [
                { _id: targetObjectId },
                { referenceId: targetObjectId }
            ]
        };
        const approveUpdate = {
            $set: {
                status: 'Approved',
                decidedBy: new mongoose.Types.ObjectId(req.user._id || req.user.id),
                decidedAt: new Date(),
                remarks: req.body.remarks ? req.body.remarks.trim() : 'Approved',
                nextReminderAt: null
            }
        };

        // Prevent double decisions: update only if status is strictly "Pending"
        let updatedApproval = await Approval.findOneAndUpdate(approveQuery, approveUpdate, { new: true });

        if (!updatedApproval) {
            await Promise.all([
                syncPendingNslApprovals(tenantId),
                syncPendingSalesOrderApprovals(tenantId),
                syncPendingPurchaseOrderApprovals(tenantId),
                syncPendingWorkOrderApprovals(tenantId)
            ]).catch(() => {});
            updatedApproval = await Approval.findOneAndUpdate(approveQuery, approveUpdate, { new: true });
        }

        if (!updatedApproval) {
            const existing = await Approval.findOne({
                tenant: new mongoose.Types.ObjectId(tenantId),
                $or: [
                    { _id: targetObjectId },
                    { referenceId: targetObjectId }
                ]
            });

            if (!existing) {
                return res.status(404).json({ success: false, message: 'Approval request not found.' });
            }

            const statusCode = existing.type === 'WO' ? 400 : 409;
            return res.status(statusCode).json({
                success: false,
                message: `This approval request was already ${existing.status.toLowerCase()} and cannot be decided again.`
            });
        }

        if (updatedApproval.type === 'WO') {
            const isAdminUser = (await isTenantAdmin(req.user)) || checkIsSuperAdmin(req.user);
            if (!isAdminUser) {
                await Approval.updateOne(
                    { _id: updatedApproval._id },
                    { $set: { status: 'Pending', decidedBy: null, decidedAt: null, remarks: '', nextReminderAt: new Date() } }
                );
                return res.status(403).json({
                    success: false,
                    message: 'Forbidden: Only Tenant Admin can approve Work Orders.'
                });
            }
        }

        // Execute registered onApprove handler (revert Approval to Pending if side-effect throws)
        const handler = getApprovalHandler(updatedApproval.type);
        if (handler && handler.onApprove) {
            try {
                await handler.onApprove(updatedApproval);
            } catch (handlerErr) {
                await Approval.updateOne(
                    { _id: updatedApproval._id },
                    { $set: { status: 'Pending', decidedBy: null, decidedAt: null, remarks: '', nextReminderAt: new Date() } }
                ).catch(() => {});
                throw handlerErr;
            }
        }

        // Side-effects (non-fatal)
        try {
            await markApprovalNotificationsRead(updatedApproval._id, tenantId);
        } catch (notifErr) {
            console.error('[approveApproval] Notification cleanup error (non-fatal):', notifErr.message);
        }

        return res.status(200).json({
            success: true,
            message: `Approval '${updatedApproval.approvalNo}' has been approved.`,
            data: updatedApproval
        });
    } catch (err) {
        console.error('Error in approveApproval:', err.stack || err);
        const statusCode = err.statusCode || (err.name === 'ValidationError' || err.name === 'CastError' ? 400 : 500);
        return res.status(statusCode).json({
            success: false,
            message: err.message || 'Failed to approve request.',
            error: err.message
        });
    }
};

/**
 * @desc    Reject an approval request (remarks mandatory)
 * @route   POST /api/approvals/:id/reject
 * @access  Private (Tenant Admin or APPROVALS:APPROVE permission)
 */
const rejectApproval = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({ success: false, message: 'Tenant context is missing.' });
        }

        const remarks = (req.body.remarks || '').trim();
        if (!remarks) {
            return res.status(400).json({
                success: false,
                message: 'Remarks are mandatory when rejecting an approval request.'
            });
        }

        const hasAccess = await hasApprovalPermission(req.user);
        if (!hasAccess) {
            return res.status(403).json({
                success: false,
                message: 'Forbidden: You do not have permission to reject requests.'
            });
        }

        const idParam = req.params.id;
        if (!mongoose.Types.ObjectId.isValid(idParam)) {
            return res.status(400).json({ success: false, message: 'Invalid ID format.' });
        }
        const targetObjectId = new mongoose.Types.ObjectId(idParam);

        const peekApproval = await Approval.findOne({
            tenant: new mongoose.Types.ObjectId(tenantId),
            $or: [{ _id: targetObjectId }, { referenceId: targetObjectId }]
        }).select('type status').lean();

        if (peekApproval?.type === 'WO') {
            const isAdminUser = (await isTenantAdmin(req.user)) || checkIsSuperAdmin(req.user);
            if (!isAdminUser) {
                return res.status(403).json({
                    success: false,
                    message: 'Forbidden: Only Tenant Admin can reject Work Orders.'
                });
            }
            if (peekApproval.status !== 'Pending') {
                return res.status(400).json({
                    success: false,
                    message: `Only PENDING_APPROVAL Work Orders can be rejected (current status: ${peekApproval.status}).`
                });
            }
        }

        const rejectQuery = {
            tenant: new mongoose.Types.ObjectId(tenantId),
            status: 'Pending',
            $or: [
                { _id: targetObjectId },
                { referenceId: targetObjectId }
            ]
        };
        const rejectUpdate = {
            $set: {
                status: 'Rejected',
                decidedBy: new mongoose.Types.ObjectId(req.user._id || req.user.id),
                decidedAt: new Date(),
                remarks: remarks,
                nextReminderAt: null
            }
        };

        // Prevent double decisions: update only if status is strictly "Pending"
        let updatedApproval = await Approval.findOneAndUpdate(rejectQuery, rejectUpdate, { new: true });

        if (!updatedApproval) {
            await Promise.all([
                syncPendingNslApprovals(tenantId),
                syncPendingSalesOrderApprovals(tenantId),
                syncPendingPurchaseOrderApprovals(tenantId),
                syncPendingWorkOrderApprovals(tenantId)
            ]).catch(() => {});
            updatedApproval = await Approval.findOneAndUpdate(rejectQuery, rejectUpdate, { new: true });
        }

        if (!updatedApproval) {
            const existing = await Approval.findOne({
                tenant: new mongoose.Types.ObjectId(tenantId),
                $or: [
                    { _id: targetObjectId },
                    { referenceId: targetObjectId }
                ]
            });

            if (!existing) {
                return res.status(404).json({ success: false, message: 'Approval request not found.' });
            }

            const statusCode = existing.type === 'WO' ? 400 : 409;
            return res.status(statusCode).json({
                success: false,
                message: `This approval request was already ${existing.status.toLowerCase()} and cannot be decided again.`
            });
        }

        if (updatedApproval.type === 'WO') {
            const isAdminUser = (await isTenantAdmin(req.user)) || checkIsSuperAdmin(req.user);
            if (!isAdminUser) {
                await Approval.updateOne(
                    { _id: updatedApproval._id },
                    { $set: { status: 'Pending', decidedBy: null, decidedAt: null, remarks: '', nextReminderAt: new Date() } }
                );
                return res.status(403).json({
                    success: false,
                    message: 'Forbidden: Only Tenant Admin can reject Work Orders.'
                });
            }
        }

        // Execute registered onReject handler
        const handler = getApprovalHandler(updatedApproval.type);
        if (handler && handler.onReject) {
            try {
                await handler.onReject(updatedApproval);
            } catch (handlerErr) {
                await Approval.updateOne(
                    { _id: updatedApproval._id },
                    { $set: { status: 'Pending', decidedBy: null, decidedAt: null, remarks: '', nextReminderAt: new Date() } }
                ).catch(() => {});
                throw handlerErr;
            }
        }

        // Side-effects (non-fatal)
        try {
            await markApprovalNotificationsRead(updatedApproval._id, tenantId);
        } catch (notifErr) {
            console.error('[rejectApproval] Notification cleanup error (non-fatal):', notifErr.message);
        }

        return res.status(200).json({
            success: true,
            message: `Approval '${updatedApproval.approvalNo}' has been rejected.`,
            data: updatedApproval
        });
    } catch (err) {
        console.error('Error in rejectApproval:', err.stack || err);
        const statusCode = err.statusCode || (err.name === 'ValidationError' || err.name === 'CastError' ? 400 : 500);
        return res.status(statusCode).json({
            success: false,
            message: err.message || 'Failed to reject request.',
            error: err.message
        });
    }
};

/**
 * @desc    Cancel an approval request (only original requester, only while Pending)
 * @route   POST /api/approvals/:id/cancel
 * @access  Private (Requester only)
 */
const cancelApproval = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({ success: false, message: 'Tenant context is missing.' });
        }

        const idParam = req.params.id;
        if (!mongoose.Types.ObjectId.isValid(idParam)) {
            return res.status(400).json({ success: false, message: 'Invalid ID format.' });
        }
        const targetObjectId = new mongoose.Types.ObjectId(idParam);

        const isAdmin = await hasApprovalPermission(req.user);
        if (!isAdmin) {
            return res.status(403).json({ success: false, message: 'Forbidden: Only authorized approvers can cancel approval requests.' });
        }

        const updatedApproval = await Approval.findOneAndUpdate(
            {
                tenant: new mongoose.Types.ObjectId(tenantId),
                status: 'Pending',
                $or: [
                    { _id: targetObjectId },
                    { referenceId: targetObjectId }
                ]
            },
            {
                $set: {
                    status: 'Cancelled',
                    decidedBy: new mongoose.Types.ObjectId(req.user._id || req.user.id),
                    decidedAt: new Date(),
                    remarks: req.body.remarks ? req.body.remarks.trim() : 'Cancelled by requester',
                    nextReminderAt: null
                }
            },
            { new: true }
        );

        if (!updatedApproval) {
            const existing = await Approval.findOne({
                tenant: new mongoose.Types.ObjectId(tenantId),
                $or: [
                    { _id: targetObjectId },
                    { referenceId: targetObjectId }
                ]
            });

            if (!existing) {
                return res.status(404).json({ success: false, message: 'Approval request not found.' });
            }

            if (String(existing.requestedBy) !== String(req.user._id)) {
                return res.status(403).json({
                    success: false,
                    message: 'Forbidden: Only the original requester can cancel this approval request.'
                });
            }

            return res.status(409).json({
                success: false,
                message: `Approval request is already ${existing.status.toLowerCase()} and cannot be cancelled.`
            });
        }

        // Mark notifications read (non-fatal)
        try {
            await markApprovalNotificationsRead(updatedApproval._id, tenantId);
        } catch (notifErr) {
            console.error('[cancelApproval] Notification cleanup error (non-fatal):', notifErr.message);
        }

        return res.status(200).json({
            success: true,
            message: `Approval request '${updatedApproval.approvalNo}' has been cancelled.`,
            data: updatedApproval
        });
    } catch (err) {
        console.error('Error in cancelApproval:', err.stack || err);
        const statusCode = err.statusCode || (err.name === 'ValidationError' || err.name === 'CastError' ? 400 : 500);
        return res.status(statusCode).json({
            success: false,
            message: err.message || 'Failed to cancel approval request.',
            error: err.message
        });
    }
};

module.exports = {
    getApprovals,
    getPendingCount,
    getPendingSummary,
    getApprovalById,
    approveApproval,
    rejectApproval,
    cancelApproval
};
