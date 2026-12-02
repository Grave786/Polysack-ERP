const mongoose = require('mongoose');
const StockTransaction = require('../models/stockTransaction.model');
const RawMaterial = require('../models/rawMaterial.model');
const FinishedGood = require('../models/finishedGood.model');
const Location = require('../models/location.model');
const { checkAndTriggerLowStockAlert } = require('../services/notification.service');
const { isRollTrackedMaterial } = require('../utils/rollStockHelper');
const {
    buildUnifiedRollRegister,
    validateAndNormalizeRollPayload,
    createManualFabricRollCore,
    getNextRollCode
} = require('../services/fabricRoll.service');

/**
 * Core internal helper to process stock transactions and update item currentStock
 * within an optional shared Mongoose session.
 */
const executeStockTransactionCore = async (params, sessionOption = {}) => {
    const {
        tenantId,
        referenceNumber,
        itemType,
        item,
        transactionType,
        quantity,
        fromLocation,
        toLocation,
        batchNumber,
        notes,
        isStockOnlyCorrection = false,
        rollAdjustments = [],
        performedBy
    } = params;

    const numQuantity = Number(quantity);
    if (isNaN(numQuantity) || numQuantity <= 0) {
        throw new Error('Quantity must be a positive number greater than 0.');
    }

    const itemModel = itemType === 'RAW_MATERIAL' ? 'RawMaterial' : (itemType === 'FINISHED_GOOD' ? 'FinishedGood' : null);
    if (!itemModel) {
        throw new Error('Invalid itemType. Must be RAW_MATERIAL or FINISHED_GOOD.');
    }

    const ItemModelClass = itemType === 'RAW_MATERIAL' ? RawMaterial : FinishedGood;

    // Fetch item document within tenant scope
    const query = ItemModelClass.findOne({ _id: item, tenant: tenantId });
    if (sessionOption.session) {
        query.session(sessionOption.session);
    }
    const itemDoc = await query;

    if (!itemDoc) {
        throw new Error(`${itemModel === 'RawMaterial' ? 'Raw Material' : 'Finished Good'} item not found or does not belong to your organization.`);
    }

    // Validate locations if provided
    if (fromLocation) {
        const fromLocQuery = Location.findOne({ _id: fromLocation, tenant: tenantId });
        if (sessionOption.session) fromLocQuery.session(sessionOption.session);
        const fromLocDoc = await fromLocQuery;
        if (!fromLocDoc) {
            throw new Error('fromLocation does not exist or does not belong to your organization.');
        }
    }

    if (toLocation) {
        const toLocQuery = Location.findOne({ _id: toLocation, tenant: tenantId });
        if (sessionOption.session) toLocQuery.session(sessionOption.session);
        const toLocDoc = await toLocQuery;
        if (!toLocDoc) {
            throw new Error('toLocation does not exist or does not belong to your organization.');
        }
    }

    const previousStock = Number(itemDoc.currentStock || 0);
    let newStock = previousStock;
    let newPendingStock = itemDoc.pendingQCStock || 0;

    switch (transactionType) {
        case 'STOCK_IN':
        case 'PRODUCTION_OUTPUT':
        case 'OPENING_BALANCE':
            newStock += numQuantity;
            break;
        case 'PRODUCTION_OUTPUT_PENDING_QC':
            if (itemModel === 'FinishedGood') {
                newPendingStock += numQuantity;
            } else {
                newStock += numQuantity;
            }
            break;
        case 'QC_PASSED':
            if (itemModel === 'FinishedGood') {
                if (newPendingStock - numQuantity < 0) {
                    throw new Error(`Insufficient pending QC stock for '${itemDoc.name}'. Available pending: ${newPendingStock}, requested: ${numQuantity}.`);
                }
                newPendingStock -= numQuantity;
                newStock += numQuantity;
            } else {
                newStock += numQuantity;
            }
            break;
        case 'QC_REJECTED':
            if (itemModel === 'FinishedGood') {
                if (newPendingStock - numQuantity < 0) {
                    throw new Error(`Insufficient pending QC stock for '${itemDoc.name}'. Available pending: ${newPendingStock}, requested: ${numQuantity}.`);
                }
                newPendingStock -= numQuantity;
            }
            break;
        case 'ADJUSTMENT':
            newStock += numQuantity;
            break;
        case 'STOCK_OUT':
        case 'PRODUCTION_CONSUMPTION':
        case 'POS_SALE':
            if (itemDoc.currentStock - numQuantity < 0) {
                throw new Error(`Insufficient stock for '${itemDoc.name}'. Current stock: ${itemDoc.currentStock}, required: ${numQuantity}.`);
            }
            newStock -= numQuantity;
            break;
        case 'TRANSFER':
            if (!fromLocation || !toLocation) {
                throw new Error('TRANSFER transaction type requires both fromLocation and toLocation.');
            }
            break;
        default:
            throw new Error(`Invalid transactionType '${transactionType}'.`);
    }

    if (newStock < 0) {
        throw new Error(`Transaction would result in negative currentStock (${newStock}) for '${itemDoc.name}'. Operation rejected.`);
    }

    // Step A: Create Stock Transaction doc
    const txnDocs = await StockTransaction.create([{
        tenant: tenantId,
        referenceNumber,
        itemType,
        itemModel,
        item: itemDoc._id,
        transactionType,
        quantity: numQuantity,
        previousStock,
        newStock,
        fromLocation: fromLocation || null,
        toLocation: toLocation || null,
        batchNumber,
        notes,
        isStockOnlyCorrection: Boolean(isStockOnlyCorrection),
        rollAdjustments: Array.isArray(rollAdjustments) ? rollAdjustments : [],
        performedBy
    }], sessionOption);

    // Step B: Atomically update item's currentStock and pendingQCStock
    itemDoc.currentStock = newStock;
    if (itemModel === 'FinishedGood') {
        itemDoc.pendingQCStock = newPendingStock;
    }
    await itemDoc.save(sessionOption);

    // Step C: Trigger Low Stock Alert Check if item is Raw Material
    if (itemType === 'RAW_MATERIAL') {
        await checkAndTriggerLowStockAlert(itemDoc, sessionOption);
    }

    return {
        transaction: txnDocs[0],
        updatedItemStock: {
            itemId: itemDoc._id,
            itemName: itemDoc.name,
            itemType,
            currentStock: newStock,
            pendingQCStock: itemModel === 'FinishedGood' ? newPendingStock : undefined
        }
    };
};

/**
 * @desc    Create a new Stock Transaction (Audit Ledger Entry)
 * @route   POST /api/stock-transactions
 * @access  Private (INVENTORY:CREATE permission)
 */
const createStockTransaction = async (req, res) => {
    const tenantId = req.user?.tenant;
    if (!tenantId) {
        return res.status(403).json({
            success: false,
            message: 'Tenant context is missing or invalid. Please log in again.'
        });
    }

    const {
        referenceNumber,
        itemType,
        item,
        transactionType,
        quantity,
        fromLocation,
        toLocation,
        batchNumber,
        notes,
        rollsToAdd = [],
        rollDeductions = [],
        isStockOnlyCorrection = false,
        source = 'MANUAL_ADJUSTMENT'
    } = req.body;

    const effectiveRefNumber = referenceNumber && referenceNumber.trim()
        ? referenceNumber.trim()
        : `ADJ-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;

    if (!itemType || !item || !transactionType) {
        return res.status(400).json({
            success: false,
            message: 'Please provide all required fields: itemType, item, and transactionType.'
        });
    }

    if ((transactionType === 'ADJUSTMENT' || transactionType === 'STOCK_OUT') && (!notes || !notes.trim())) {
        return res.status(400).json({
            success: false,
            message: 'Reason / Remarks (notes) are strictly required for manual stock adjustments.'
        });
    }

    let isRollTracked = false;
    let validatedRollsToAdd = [];
    let validatedRollDeductions = [];
    let effectiveQuantity = Number(quantity);
    let effectiveToLocation = toLocation;

    if (source === 'MANUAL_ADJUSTMENT' && itemType === 'RAW_MATERIAL' && (transactionType === 'ADJUSTMENT' || transactionType === 'STOCK_OUT')) {
        const rmDoc = await RawMaterial.findOne({ _id: item, tenant: tenantId })
            .populate('category', 'name')
            .lean();
        if (!rmDoc) {
            return res.status(404).json({ success: false, message: 'Selected Raw Material not found.' });
        }
        isRollTracked = isRollTrackedMaterial(rmDoc);

        if (isRollTracked && transactionType === 'ADJUSTMENT') {
            if (!Array.isArray(rollsToAdd) || rollsToAdd.length === 0) {
                return res.status(400).json({
                    success: false,
                    message: 'Rolls required for roll tracked fabric. Please add at least one roll.'
                });
            }
            let totalAddedKg = 0;
            for (let i = 0; i < rollsToAdd.length; i++) {
                const validated = validateAndNormalizeRollPayload({
                    ...rollsToAdd[i],
                    rawMaterial: item,
                    notes: rollsToAdd[i].notes || `Stock adjustment (${effectiveRefNumber}): ${notes.trim()}`
                });
                if (validated.error) {
                    return res.status(400).json({
                        success: false,
                        message: `Roll #${i + 1}: ${validated.error}`
                    });
                }
                validatedRollsToAdd.push(validated.data);
                totalAddedKg += Number(validated.data.netWeightKg || 0);
            }
            effectiveQuantity = Number(totalAddedKg.toFixed(3));
            effectiveToLocation = effectiveToLocation || validatedRollsToAdd[0]?.location || null;
        } else if (isRollTracked && transactionType === 'STOCK_OUT') {
            if (isStockOnlyCorrection) {
                const roleName = String(req.user?.roleName || req.user?.role?.name || req.user?.role || '').toLowerCase();
                const isAdminUser = Boolean(
                    req.user?.isSuperAdmin ||
                    req.user?.isTenantAdmin ||
                    roleName === 'admin' ||
                    roleName === 'tenant admin' ||
                    roleName === 'tenant_admin' ||
                    roleName === 'super admin' ||
                    roleName === 'super_admin'
                );
                if (!isAdminUser) {
                    return res.status(403).json({
                        success: false,
                        message: 'Only Tenant Admins can perform a non-roll-specific stock-only correction.'
                    });
                }
            } else {
                const requestedDeductions = Array.isArray(rollDeductions)
                    ? rollDeductions.filter((d) => Number(d.quantityKg) > 0)
                    : [];
                if (requestedDeductions.length === 0) {
                    return res.status(400).json({
                        success: false,
                        message: 'Please enter deduction quantities for at least one roll, or enable stock-only correction.'
                    });
                }

                const allRolls = await buildUnifiedRollRegister(tenantId);
                let totalDeductKg = 0;
                for (const d of requestedDeductions) {
                    const rollIdStr = String(d.rollId || d._id || '');
                    const matched = allRolls.find((r) => String(r._id) === rollIdStr || String(r.rollId) === rollIdStr);
                    if (!matched) {
                        return res.status(404).json({
                            success: false,
                            message: `Roll "${d.rollNo || rollIdStr}" not found.`
                        });
                    }
                    const belongsToItem = String(matched.rawMaterialId || '') === String(item) ||
                        (Array.isArray(matched.rawMaterialIds) && matched.rawMaterialIds.includes(String(item)));
                    if (!belongsToItem) {
                        return res.status(400).json({
                            success: false,
                            message: `Roll "${matched.rollNo}" does not belong to the selected raw material.`
                        });
                    }
                    if (matched.stockStatus === 'OUT_OF_STOCK' || matched.stockStatus === 'DAMAGED') {
                        return res.status(400).json({
                            success: false,
                            message: `Roll "${matched.rollNo}" cannot be deducted (${matched.statusReason || matched.stockStatus}).`
                        });
                    }
                    const deductKg = Number(d.quantityKg);
                    if (!Number.isFinite(deductKg) || deductKg <= 0) {
                        return res.status(400).json({
                            success: false,
                            message: `Invalid deduction quantity for roll "${matched.rollNo}".`
                        });
                    }
                    if (deductKg > Number(matched.remainingWeightKg || 0) + 0.001) {
                        return res.status(400).json({
                            success: false,
                            message: `Roll "${matched.rollNo}" has only ${matched.remainingWeightKg} Kg remaining; cannot deduct ${deductKg} Kg.`
                        });
                    }
                    validatedRollDeductions.push({
                        rollId: matched._id,
                        source: matched.source || 'GRN',
                        rollNo: matched.rollNo,
                        quantityKg: Number(deductKg.toFixed(3))
                    });
                    totalDeductKg += deductKg;
                }
                effectiveQuantity = Number(totalDeductKg.toFixed(3));
            }
        }
    }

    if (!effectiveQuantity || isNaN(effectiveQuantity) || effectiveQuantity <= 0) {
        return res.status(400).json({
            success: false,
            message: 'Adjustment quantity must be a valid non-zero number.'
        });
    }

    let session = null;
    let useTransaction = true;

    try {
        session = await mongoose.startSession();
        session.startTransaction();
    } catch (sessionErr) {
        useTransaction = false;
    }

    try {
        const sessionOption = useTransaction ? { session } : {};
        const userId = req.user._id || req.user.id;
        let createdRollAdjustments = [];

        if (isRollTracked && transactionType === 'ADJUSTMENT' && validatedRollsToAdd.length > 0) {
            const baseCode = await getNextRollCode(tenantId);
            const baseNumMatch = String(baseCode).match(/(\d+)$/);
            let nextNum = baseNumMatch ? parseInt(baseNumMatch[1], 10) : 1;

            for (const rollPayload of validatedRollsToAdd) {
                const codeStr = rollPayload.code || `ROLL-${String(nextNum++).padStart(3, '0')}`;
                const createdRoll = await createManualFabricRollCore({
                    tenantId,
                    userId,
                    payload: rollPayload,
                    sessionOption,
                    codeOverride: codeStr
                });
                createdRollAdjustments.push({
                    rollId: createdRoll._id,
                    source: 'MANUAL',
                    rollNo: createdRoll.rollNo,
                    quantityKg: createdRoll.netWeightKg
                });
            }
        }

        const result = await executeStockTransactionCore({
            tenantId,
            referenceNumber: effectiveRefNumber,
            itemType,
            item,
            transactionType,
            quantity: effectiveQuantity,
            fromLocation,
            toLocation: effectiveToLocation,
            batchNumber,
            notes: isStockOnlyCorrection ? `[Stock-only correction] ${notes.trim()}` : notes,
            isStockOnlyCorrection: Boolean(isStockOnlyCorrection),
            rollAdjustments: transactionType === 'ADJUSTMENT' ? createdRollAdjustments : validatedRollDeductions,
            performedBy: userId
        }, sessionOption);

        if (useTransaction && session) {
            await session.commitTransaction();
            session.endSession();
        }

        return res.status(201).json({
            success: true,
            message: `Stock transaction '${transactionType}' created successfully. Updated stock: ${result.updatedItemStock.currentStock}.`,
            data: result
        });
    } catch (error) {
        if (useTransaction && session) {
            await session.abortTransaction();
            session.endSession();
        }
        console.error('Error in createStockTransaction:', error);
        return res.status(400).json({
            success: false,
            message: error.message || 'Failed to create stock transaction.'
        });
    }
};

/**
 * @desc    Get stock transactions ledger with filtering and pagination
 * @route   GET /api/stock-transactions
 * @access  Private (INVENTORY:READ permission)
 */
const getStockTransactions = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({
                success: false,
                message: 'Tenant context is missing or invalid. Please log in again.'
            });
        }

        const {
            itemType,
            item,
            transactionType,
            batchNumber,
            referenceNumber,
            fromDate,
            toDate,
            page = 1,
            limit = 20
        } = req.query;

        const filter = { tenant: tenantId };

        if (itemType) filter.itemType = itemType;
        if (item) filter.item = item;
        if (transactionType) filter.transactionType = transactionType;
        if (batchNumber) filter.batchNumber = { $regex: batchNumber, $options: 'i' };
        if (referenceNumber) filter.referenceNumber = { $regex: referenceNumber, $options: 'i' };

        if (fromDate || toDate) {
            filter.createdAt = {};
            if (fromDate) filter.createdAt.$gte = new Date(fromDate);
            if (toDate) filter.createdAt.$lte = new Date(toDate);
        }

        const pageNum = Math.max(1, parseInt(page, 10) || 1);
        const limitNum = Math.max(1, parseInt(limit, 10) || 20);
        const skip = (pageNum - 1) * limitNum;

        const [transactions, total] = await Promise.all([
            StockTransaction.find(filter)
                .populate('item', 'name code category uom currentStock')
                .populate('performedBy', 'name email')
                .populate('fromLocation', 'name code')
                .populate('toLocation', 'name code')
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limitNum),
            StockTransaction.countDocuments(filter)
        ]);

        return res.status(200).json({
            success: true,
            count: transactions.length,
            pagination: {
                total,
                page: pageNum,
                limit: limitNum,
                pages: Math.ceil(total / limitNum) || 1
            },
            data: transactions
        });
    } catch (error) {
        console.error('Error in getStockTransactions:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to fetch stock transactions.',
            error: error.message
        });
    }
};

/**
 * @desc    Get stock transaction by ID scoped to tenant
 * @route   GET /api/stock-transactions/:id
 * @access  Private (INVENTORY:READ permission)
 */
const getStockTransactionById = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({
                success: false,
                message: 'Tenant context is missing or invalid. Please log in again.'
            });
        }

        const transaction = await StockTransaction.findOne({
            _id: req.params.id,
            tenant: tenantId
        })
            .populate('item', 'name code category uom currentStock')
            .populate('performedBy', 'name email')
            .populate('fromLocation', 'name code')
            .populate('toLocation', 'name code');

        if (!transaction) {
            return res.status(404).json({
                success: false,
                message: 'Stock transaction not found.'
            });
        }

        return res.status(200).json({
            success: true,
            data: transaction
        });
    } catch (error) {
        console.error('Error in getStockTransactionById:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve stock transaction.',
            error: error.message
        });
    }
};

module.exports = {
    executeStockTransactionCore,
    createStockTransaction,
    getStockTransactions,
    getStockTransactionById
};
