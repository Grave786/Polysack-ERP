const mongoose = require('mongoose');
const FabricRoll = require('../models/fabricRoll.model');
const RawMaterial = require('../models/rawMaterial.model');
const Location = require('../models/location.model');
const GRN = require('../models/grn.model');
const { executeStockTransactionCore } = require('./stockTransaction.controller');
const {
    buildUnifiedRollRegister,
    getNextRollCode,
    validateAndNormalizeRollPayload,
    createManualFabricRollCore
} = require('../services/fabricRoll.service');

const runInTransaction = async (fn) => {
    const session = await mongoose.startSession();
    try {
        session.startTransaction();
        const result = await fn({ session });
        await session.commitTransaction();
        return result;
    } catch (err) {
        if (session.inTransaction()) {
            await session.abortTransaction();
        }
        throw err;
    } finally {
        session.endSession();
    }
};

/**
 * @desc    Get next auto-suggested traceability code
 * @route   GET /api/fabric-rolls/next-code
 * @access  Private (INVENTORY:READ)
 */
const getNextFabricRollCode = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({ success: false, message: 'Tenant context is missing.' });
        }
        const code = await getNextRollCode(tenantId);
        return res.status(200).json({ success: true, data: { code } });
    } catch (error) {
        console.error('Error in getNextFabricRollCode:', error);
        return res.status(500).json({ success: false, message: 'Failed to generate next roll code.' });
    }
};

/**
 * @desc    Get unified Fabric Roll register (GRN-sourced + Manual rolls)
 * @route   GET /api/fabric-rolls
 * @access  Private (INVENTORY:READ)
 */
const getFabricRolls = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({ success: false, message: 'Tenant context is missing.' });
        }

        const {
            search,
            rawMaterial,
            rawMaterialId,
            stockStatus,
            source,
            location,
            locationId,
            isActive,
            scope = 'ALL',
            page = 1,
            limit = 50
        } = req.query;

        const [allRolls, nextCode] = await Promise.all([
            buildUnifiedRollRegister(tenantId),
            getNextRollCode(tenantId)
        ]);

        const scopedBase = String(scope || '').toUpperCase() === 'FABRIC'
            ? allRolls.filter((r) => Boolean(r.isFabricRollCategory))
            : allRolls;

        const summary = {
            total: scopedBase.length,
            inStock: scopedBase.filter((r) => r.stockStatus === 'IN_STOCK').length,
            lowStock: scopedBase.filter((r) => r.stockStatus === 'LOW_STOCK').length,
            outOfStock: scopedBase.filter((r) => r.stockStatus === 'OUT_OF_STOCK').length,
            notRecorded: scopedBase.filter((r) => r.stockStatus === 'NOT_RECORDED').length,
            damaged: scopedBase.filter((r) => r.stockStatus === 'DAMAGED').length,
            incomplete: scopedBase.filter((r) => r.isIncomplete).length,
            fabricTotal: allRolls.filter((r) => Boolean(r.isFabricRollCategory)).length,
            allTotal: allRolls.length
        };

        let filtered = scopedBase;

        const rmFilter = rawMaterialId || rawMaterial;
        if (rmFilter) {
            const rmIdStr = String(rmFilter);
            filtered = filtered.filter((r) =>
                String(r.rawMaterialId || '') === rmIdStr ||
                (Array.isArray(r.rawMaterialIds) && r.rawMaterialIds.includes(rmIdStr))
            );
        }

        if (stockStatus && stockStatus !== 'ALL') {
            filtered = filtered.filter((r) => r.stockStatus === stockStatus);
        }

        if (source && source !== 'ALL') {
            filtered = filtered.filter((r) => r.source === source);
        }

        const locFilter = locationId || location;
        if (locFilter) {
            const locStr = String(locFilter);
            filtered = filtered.filter((r) => String(r.locationId || '') === locStr);
        }

        if (isActive !== undefined && isActive !== '' && isActive !== 'ALL') {
            const activeBool = isActive === 'true' || isActive === true;
            filtered = filtered.filter((r) => Boolean(r.isActive) === activeBool);
        }

        if (search && String(search).trim()) {
            const q = String(search).trim().toLowerCase();
            filtered = filtered.filter((r) =>
                (r.rollNo || '').toLowerCase().includes(q) ||
                (r.code || '').toLowerCase().includes(q) ||
                (r.materialName || '').toLowerCase().includes(q) ||
                (r.materialCode || '').toLowerCase().includes(q) ||
                (r.grnNumber || '').toLowerCase().includes(q) ||
                (r.batchLotNo || '').toLowerCase().includes(q) ||
                (r.supplierName || '').toLowerCase().includes(q)
            );
        }

        const pageNum = Math.max(1, parseInt(page, 10) || 1);
        const limitNum = Math.max(1, parseInt(limit, 10) || 50);
        const total = filtered.length;
        const start = (pageNum - 1) * limitNum;
        const paged = filtered.slice(start, start + limitNum);

        return res.status(200).json({
            success: true,
            count: paged.length,
            nextCode,
            summary,
            pagination: {
                total,
                page: pageNum,
                limit: limitNum,
                pages: Math.ceil(total / limitNum) || 1
            },
            data: paged
        });
    } catch (error) {
        console.error('Error in getFabricRolls:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to fetch Fabric Rolls.',
            error: error.message
        });
    }
};

/**
 * @desc    Get single Fabric Roll with full traceability
 * @route   GET /api/fabric-rolls/:id
 * @access  Private (INVENTORY:READ)
 */
const getFabricRollById = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({ success: false, message: 'Tenant context is missing.' });
        }
        const allRolls = await buildUnifiedRollRegister(tenantId);
        const found = allRolls.find((r) => String(r._id) === String(req.params.id) || String(r.rollId) === String(req.params.id));
        if (!found) {
            return res.status(404).json({ success: false, message: 'Fabric Roll not found.' });
        }
        return res.status(200).json({ success: true, data: found });
    } catch (error) {
        console.error('Error in getFabricRollById:', error);
        return res.status(500).json({ success: false, message: 'Failed to fetch Fabric Roll.' });
    }
};

/**
 * @desc    Create a MANUAL Fabric Roll and post STOCK_IN transaction atomically
 * @route   POST /api/fabric-rolls
 * @access  Private (INVENTORY:CREATE)
 */
const createFabricRoll = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({ success: false, message: 'Tenant context is missing.' });
        }

        const validated = validateAndNormalizeRollPayload(req.body);
        if (validated.error) {
            return res.status(400).json({ success: false, message: validated.error });
        }
        const payload = validated.data;

        const [rmDoc, locDoc] = await Promise.all([
            RawMaterial.findOne({ _id: payload.rawMaterial, tenant: tenantId }).lean(),
            Location.findOne({ _id: payload.location, tenant: tenantId }).lean()
        ]);
        if (!rmDoc) {
            return res.status(404).json({ success: false, message: 'Selected Raw Material not found.' });
        }
        if (!locDoc) {
            return res.status(404).json({ success: false, message: 'Selected Location / Warehouse not found.' });
        }

        const userId = req.user._id || req.user.id;

        const created = await runInTransaction(async (sessionOption) => {
            const rollDoc = await createManualFabricRollCore({
                tenantId,
                userId,
                payload,
                sessionOption
            });

            await executeStockTransactionCore({
                tenantId,
                referenceNumber: rollDoc.code || rollDoc.rollNo,
                itemType: 'RAW_MATERIAL',
                item: payload.rawMaterial,
                transactionType: 'STOCK_IN',
                quantity: payload.netWeightKg,
                toLocation: payload.location,
                batchNumber: payload.batchLotNo || undefined,
                notes: `Manual roll intake / opening stock (${rollDoc.rollNo})`,
                performedBy: userId
            }, sessionOption);

            return rollDoc;
        });

        const allRolls = await buildUnifiedRollRegister(tenantId);
        const enriched = allRolls.find((r) => String(r._id) === String(created._id)) || created;

        return res.status(201).json({
            success: true,
            message: 'Fabric roll created and stock intake recorded.',
            data: enriched
        });
    } catch (error) {
        console.error('Error in createFabricRoll:', error);
        if (error?.code === 11000) {
            return res.status(409).json({
                success: false,
                message: 'Duplicate Traceability Code or Roll No. for this supplier.'
            });
        }
        return res.status(400).json({
            success: false,
            message: error.message || 'Failed to create Fabric Roll.'
        });
    }
};

/**
 * @desc    Update a MANUAL Fabric Roll and post weight delta atomically
 * @route   PUT /api/fabric-rolls/:id
 * @access  Private (INVENTORY:UPDATE)
 */
const updateFabricRoll = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({ success: false, message: 'Tenant context is missing.' });
        }
        const { id } = req.params;

        const existing = await FabricRoll.findOne({ _id: id, tenant: tenantId, isDeleted: { $ne: true } });
        if (!existing) {
            // Check if this ID belongs to a GRN-sourced roll
            const grnRoll = await GRN.findOne({ tenant: tenantId, 'rolls._id': id }).select('grnNumber').lean();
            if (grnRoll) {
                return res.status(403).json({
                    success: false,
                    message: `GRN-sourced roll (from ${grnRoll.grnNumber}) is read-only here. Please edit it via the GRN.`
                });
            }
            return res.status(404).json({ success: false, message: 'Fabric Roll not found.' });
        }

        if (existing.source === 'GRN') {
            return res.status(403).json({
                success: false,
                message: 'GRN-sourced rolls are read-only here. Please edit them via the GRN.'
            });
        }

        const validated = validateAndNormalizeRollPayload(req.body);
        if (validated.error) {
            return res.status(400).json({ success: false, message: validated.error });
        }
        const payload = validated.data;

        const [rmDoc, locDoc, allRolls] = await Promise.all([
            RawMaterial.findOne({ _id: payload.rawMaterial, tenant: tenantId }).lean(),
            Location.findOne({ _id: payload.location, tenant: tenantId }).lean(),
            buildUnifiedRollRegister(tenantId)
        ]);
        if (!rmDoc) {
            return res.status(404).json({ success: false, message: 'Selected Raw Material not found.' });
        }
        if (!locDoc) {
            return res.status(404).json({ success: false, message: 'Selected Location / Warehouse not found.' });
        }

        const currentUnified = allRolls.find((r) => String(r._id) === String(existing._id));
        const issuedWeightKg = Number(currentUnified?.issuedWeightKg || 0);
        const issuedLengthM = Number(currentUnified?.issuedLengthM || 0);

        if (payload.netWeightKg + 0.001 < issuedWeightKg) {
            return res.status(400).json({
                success: false,
                message: `Cannot reduce Net Weight (${payload.netWeightKg} Kg) below already issued weight (${issuedWeightKg} Kg).`
            });
        }
        if (payload.lengthM != null && payload.lengthM + 0.001 < issuedLengthM) {
            return res.status(400).json({
                success: false,
                message: `Cannot reduce Length (${payload.lengthM} m) below already issued length (${issuedLengthM} m).`
            });
        }

        // Check unique per tenant, supplier, and rollNo
        const existingDup = await FabricRoll.findOne({
            _id: { $ne: existing._id },
            tenant: tenantId,
            supplier: payload.supplier || null,
            rollNo: payload.rollNo,
            isDeleted: { $ne: true }
        }).lean();
        if (existingDup) {
            return res.status(409).json({
                success: false,
                message: `Roll No. "${payload.rollNo}" already exists for this supplier.`
            });
        }

        const userId = req.user._id || req.user.id;
        const prevNetWeight = Number(existing.netWeightKg || 0);
        const prevRawMaterialId = existing.rawMaterial ? String(existing.rawMaterial) : '';
        const newRawMaterialId = String(payload.rawMaterial);

        await runInTransaction(async (sessionOption) => {
            if (prevRawMaterialId && prevNetWeight > 0 && prevRawMaterialId !== newRawMaterialId) {
                await executeStockTransactionCore({
                    tenantId,
                    referenceNumber: existing.code || payload.rollNo,
                    itemType: 'RAW_MATERIAL',
                    item: prevRawMaterialId,
                    transactionType: 'STOCK_OUT',
                    quantity: prevNetWeight,
                    fromLocation: existing.location || undefined,
                    notes: `Manual roll material changed (${existing.rollNo || payload.rollNo})`,
                    performedBy: userId
                }, sessionOption);

                await executeStockTransactionCore({
                    tenantId,
                    referenceNumber: payload.code || existing.code || payload.rollNo,
                    itemType: 'RAW_MATERIAL',
                    item: newRawMaterialId,
                    transactionType: 'STOCK_IN',
                    quantity: payload.netWeightKg,
                    toLocation: payload.location,
                    batchNumber: payload.batchLotNo || undefined,
                    notes: `Manual roll intake / opening stock (${payload.rollNo})`,
                    performedBy: userId
                }, sessionOption);
            } else {
                const weightDelta = Number((payload.netWeightKg - prevNetWeight).toFixed(3));
                if (weightDelta > 0.0001) {
                    await executeStockTransactionCore({
                        tenantId,
                        referenceNumber: payload.code || existing.code || payload.rollNo,
                        itemType: 'RAW_MATERIAL',
                        item: payload.rawMaterial,
                        transactionType: 'STOCK_IN',
                        quantity: weightDelta,
                        toLocation: payload.location,
                        batchNumber: payload.batchLotNo || undefined,
                        notes: prevNetWeight === 0
                            ? `Manual roll intake / opening stock (${payload.rollNo})`
                            : `Manual roll intake / opening stock (weight +${weightDelta} Kg for ${payload.rollNo})`,
                        performedBy: userId
                    }, sessionOption);
                } else if (weightDelta < -0.0001) {
                    await executeStockTransactionCore({
                        tenantId,
                        referenceNumber: payload.code || existing.code || payload.rollNo,
                        itemType: 'RAW_MATERIAL',
                        item: payload.rawMaterial,
                        transactionType: 'STOCK_OUT',
                        quantity: Math.abs(weightDelta),
                        fromLocation: payload.location,
                        batchNumber: payload.batchLotNo || undefined,
                        notes: `Manual roll weight adjustment (-${Math.abs(weightDelta)} Kg for ${payload.rollNo})`,
                        performedBy: userId
                    }, sessionOption);
                }
            }

            if (payload.code) existing.code = payload.code;
            existing.rollNo = payload.rollNo;
            existing.rawMaterial = payload.rawMaterial;
            existing.supplier = payload.supplier;
            existing.grn = payload.grn;
            existing.grnNumber = payload.grnNumber;
            existing.batchLotNo = payload.batchLotNo;
            existing.receivedDate = payload.receivedDate;
            existing.location = payload.location;
            existing.widthIn = payload.widthIn;
            existing.lengthM = payload.lengthM;
            existing.grossWeightKg = payload.grossWeightKg;
            existing.netWeightKg = payload.netWeightKg;
            existing.fabricAverage = payload.fabricAverage;
            existing.status = payload.status;
            existing.notes = payload.notes;
            existing.isActive = payload.isActive;
            existing.updatedBy = userId;

            await existing.save(sessionOption);
        });

        const updatedRolls = await buildUnifiedRollRegister(tenantId);
        const enriched = updatedRolls.find((r) => String(r._id) === String(existing._id)) || existing;

        return res.status(200).json({
            success: true,
            message: 'Fabric roll updated successfully.',
            data: enriched
        });
    } catch (error) {
        console.error('Error in updateFabricRoll:', error);
        if (error?.code === 11000) {
            return res.status(409).json({
                success: false,
                message: 'Duplicate Traceability Code or Roll No. for this supplier.'
            });
        }
        return res.status(400).json({
            success: false,
            message: error.message || 'Failed to update Fabric Roll.'
        });
    }
};

/**
 * @desc    Soft-delete a MANUAL Fabric Roll (blocked if it has WO issues or is GRN-sourced)
 * @route   DELETE /api/fabric-rolls/:id
 * @access  Private (INVENTORY:DELETE)
 */
const deleteFabricRoll = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({ success: false, message: 'Tenant context is missing.' });
        }
        const { id } = req.params;

        const existing = await FabricRoll.findOne({ _id: id, tenant: tenantId, isDeleted: { $ne: true } });
        if (!existing) {
            const grnRoll = await GRN.findOne({ tenant: tenantId, 'rolls._id': id }).select('grnNumber').lean();
            if (grnRoll) {
                return res.status(403).json({
                    success: false,
                    message: `GRN-sourced roll (from ${grnRoll.grnNumber}) cannot be deleted here.`
                });
            }
            return res.status(404).json({ success: false, message: 'Fabric Roll not found.' });
        }

        if (existing.source === 'GRN') {
            return res.status(403).json({
                success: false,
                message: 'GRN-sourced rolls cannot be deleted here.'
            });
        }

        const allRolls = await buildUnifiedRollRegister(tenantId);
        const unified = allRolls.find((r) => String(r._id) === String(existing._id));
        if (unified && Array.isArray(unified.consumedByWorkOrders) && unified.consumedByWorkOrders.length > 0) {
            return res.status(400).json({
                success: false,
                message: 'Cannot delete a roll that has been issued to Work Orders.'
            });
        }

        const userId = req.user._id || req.user.id;
        await runInTransaction(async (sessionOption) => {
            if (existing.rawMaterial && Number(existing.netWeightKg || 0) > 0) {
                await executeStockTransactionCore({
                    tenantId,
                    referenceNumber: existing.code || existing.rollNo,
                    itemType: 'RAW_MATERIAL',
                    item: existing.rawMaterial,
                    transactionType: 'STOCK_OUT',
                    quantity: Number(existing.netWeightKg),
                    fromLocation: existing.location || undefined,
                    notes: `Manual roll deleted (${existing.rollNo || existing.code})`,
                    performedBy: userId
                }, sessionOption);
            }

            existing.isDeleted = true;
            existing.deletedAt = new Date();
            existing.deletedBy = userId;
            existing.isActive = false;
            await existing.save(sessionOption);
        });

        return res.status(200).json({
            success: true,
            message: 'Fabric roll deleted successfully.',
            data: { _id: existing._id }
        });
    } catch (error) {
        console.error('Error in deleteFabricRoll:', error);
        return res.status(400).json({
            success: false,
            message: error.message || 'Failed to delete Fabric Roll.'
        });
    }
};

module.exports = {
    getNextFabricRollCode,
    getFabricRolls,
    getFabricRollById,
    createFabricRoll,
    updateFabricRoll,
    deleteFabricRoll
};
