const mongoose = require('mongoose');
const GRN = require('../models/grn.model');
const FabricRoll = require('../models/fabricRoll.model');
const WorkOrder = require('../models/workOrder.model');
const StockTransaction = require('../models/stockTransaction.model');
const RollMovement = require('../models/rollMovement.model');
const { extractId, computeRollStockStatus, isRollTrackedMaterial } = require('../utils/rollStockHelper');

/**
 * Compute next traceability code from the highest existing number in FabricRoll.
 * Keeps standard prefix pattern (e.g., ROLL-001).
 */
const getNextRollCode = async (tenantId) => {
    const tenantObjId = new mongoose.Types.ObjectId(tenantId);
    const docs = await FabricRoll.find({ tenant: tenantObjId, isDeleted: { $ne: true } })
        .select('code')
        .lean();

    let maxNum = 0;
    for (const d of docs) {
        const match = String(d.code || '').match(/(\d+)$/);
        if (match) {
            const n = parseInt(match[1], 10);
            if (!isNaN(n) && n > maxNum) {
                maxNum = n;
            }
        }
    }
    const nextNum = maxNum + 1;
    return `ROLL-${String(nextNum).padStart(3, '0')}`;
};

const deduplicateUsage = (rawUsageList) => {
    const seenEntries = new Set();
    const consumedByWorkOrders = [];
    let usedMeters = 0;
    let usedWeightKg = 0;

    for (const u of rawUsageList) {
        const entryKey = u.entryKey || String(u.workOrderId);
        if (!seenEntries.has(entryKey)) {
            seenEntries.add(entryKey);
            consumedByWorkOrders.push(u);
            usedMeters += Number(u.consumedMeters || 0);
            usedWeightKg += Number(u.consumedWeightKg || 0);
        }
    }
    return { consumedByWorkOrders, usedMeters, usedWeightKg };
};

/**
 * Single source of truth: merges GRN-sourced packing-slip rolls and manual FabricRoll records
 * at read time, attaching Work Order issue traceability and shared roll stock statuses.
 */
const buildUnifiedRollRegister = async (tenantId) => {
    const tenantObjId = new mongoose.Types.ObjectId(tenantId);

    const [grns, manualRolls, workOrders, stockOutRollTxns, activeRollMovements] = await Promise.all([
        GRN.find({
            tenant: tenantObjId,
            'rolls.0': { $exists: true }
        })
            .populate('purchaseOrder', 'poNumber orderDate status')
            .populate('supplier', 'name code')
            .populate('receivingLocation', 'name code type')
            .populate('receivedBy', 'name email')
            .populate({
                path: 'items.rawMaterial',
                select: 'name code category uom color colors materialDescription materialQualityFabric laminationType fabricGrammage materialColour materialGrade',
                populate: { path: 'category', select: 'name' }
            })
            .sort({ receivedDate: 1, createdAt: 1 })
            .lean(),
        FabricRoll.find({
            tenant: tenantObjId,
            isDeleted: { $ne: true }
        })
            .populate({
                path: 'rawMaterial',
                select: 'name code category uom color colors materialDescription materialQualityFabric laminationType fabricGrammage materialColour materialGrade',
                populate: { path: 'category', select: 'name' }
            })
            .populate('supplier', 'name code')
            .populate('grn', 'grnNumber receivedDate')
            .populate('location', 'name code type')
            .populate('createdBy', 'name email')
            .sort({ receivedDate: 1, createdAt: 1 })
            .lean(),
        WorkOrder.find({
            tenant: tenantObjId,
            status: { $ne: 'CANCELLED' },
            approvalStatus: { $ne: 'REJECTED' },
            'jobOrderDetails.rolls.0': { $exists: true }
        })
            .select('workOrderNumber customer finishedGood targetQuantity completedQuantity status approvalStatus createdAt createdBy jobOrderDetails.rolls')
            .populate('customer', 'name companyName code')
            .populate('finishedGood', 'name code')
            .populate('createdBy', 'name email')
            .sort({ createdAt: 1 })
            .lean(),
        StockTransaction.find({
            tenant: tenantObjId,
            transactionType: 'STOCK_OUT',
            'rollAdjustments.0': { $exists: true }
        })
            .select('referenceNumber notes createdAt performedBy rollAdjustments')
            .populate('performedBy', 'name email')
            .sort({ createdAt: 1 })
            .lean(),
        RollMovement.find({
            tenant: tenantObjId,
            status: 'ACTIVE',
            type: { $in: ['ISSUE', 'RETURN'] }
        })
            .select('rollId workOrder type quantityKg lengthM')
            .populate('workOrder', 'workOrderNumber')
            .sort({ createdAt: 1 })
            .lean()
    ]);

    const rollUsageMap = {};
    for (const wo of workOrders) {
        const custName = wo.customer?.companyName || wo.customer?.name || 'Standard Client';
        const fgName = wo.finishedGood?.name || wo.finishedGood?.code || '';
        const issuedBy = wo.createdBy?.name || 'System';
        const woRolls = wo.jobOrderDetails?.rolls || [];

        woRolls.forEach((r, rIdx) => {
            const consumedM = Number(r.consumedLength != null ? r.consumedLength : (r.fabricLength != null ? r.fabricLength : (r.length != null ? r.length : 0))) || 0;
            const consumedKg = Number(r.consumedWeightKg != null ? r.consumedWeightKg : (r.netWeight != null ? r.netWeight : (r.grossWeight != null ? r.grossWeight : 0))) || 0;

            const usageEntry = {
                entryKey: `${wo._id}_${rIdx}`,
                workOrderId: wo._id,
                workOrderNumber: wo.workOrderNumber,
                customerName: custName,
                finishedGoodName: fgName,
                targetQuantity: Number(wo.targetQuantity || 0),
                completedQuantity: Number(wo.completedQuantity || 0),
                consumedMeters: consumedM,
                consumedWeightKg: consumedKg,
                status: wo.status,
                allocatedAt: wo.createdAt,
                issuedBy
            };

            const idKey = r.sourceRoll?.id ? String(r.sourceRoll.id) : (r.rollId ? String(r.rollId) : (r._id ? String(r._id) : ''));
            const grnNumKey = String(r.grnNumber || '').trim().toUpperCase();
            const numKey = String(r.rollNumber || r.rollNo || '').trim().toUpperCase();
            const compositeKey = (grnNumKey && numKey) ? `${grnNumKey}::${numKey}` : '';

            if (idKey) {
                if (!rollUsageMap[idKey]) rollUsageMap[idKey] = [];
                rollUsageMap[idKey].push(usageEntry);
            }
            if (compositeKey) {
                if (!rollUsageMap[compositeKey]) rollUsageMap[compositeKey] = [];
                rollUsageMap[compositeKey].push(usageEntry);
            } else if (numKey) {
                if (!rollUsageMap[numKey]) rollUsageMap[numKey] = [];
                rollUsageMap[numKey].push(usageEntry);
            }
        });
    }

    for (const tx of stockOutRollTxns) {
        const issuedBy = tx.performedBy?.name || 'System';
        (tx.rollAdjustments || []).forEach((adj, aIdx) => {
            const qtyKg = Number(adj.quantityKg || 0);
            if (qtyKg <= 0) return;
            const usageEntry = {
                entryKey: `tx_${tx._id}_${aIdx}`,
                workOrderId: tx._id,
                workOrderNumber: tx.referenceNumber || 'ADJ-OUT',
                customerName: 'Manual Stock Adjustment',
                finishedGoodName: tx.notes || '',
                targetQuantity: 0,
                completedQuantity: 0,
                consumedMeters: 0,
                consumedWeightKg: qtyKg,
                status: 'ADJUSTED',
                allocatedAt: tx.createdAt,
                issuedBy
            };
            const idKey = adj.rollId ? String(adj.rollId) : '';
            const numKey = String(adj.rollNo || '').trim().toUpperCase();
            if (idKey) {
                if (!rollUsageMap[idKey]) rollUsageMap[idKey] = [];
                rollUsageMap[idKey].push(usageEntry);
            } else if (numKey) {
                if (!rollUsageMap[numKey]) rollUsageMap[numKey] = [];
                rollUsageMap[numKey].push(usageEntry);
            }
        });
    }

    const rollReturnMap = {};
    for (const m of activeRollMovements) {
        if (m.type !== 'RETURN') continue;
        const rId = String(m.rollId || '');
        if (!rId) continue;
        if (!rollReturnMap[rId]) {
            rollReturnMap[rId] = { returnedKg: 0, returnedM: 0, woNumbers: [] };
        }
        rollReturnMap[rId].returnedKg += Number(m.quantityKg || 0);
        rollReturnMap[rId].returnedM += Number(m.lengthM || 0);
        const woNum = m.workOrder?.workOrderNumber;
        if (woNum && !rollReturnMap[rId].woNumbers.includes(woNum)) {
            rollReturnMap[rId].woNumbers.push(woNum);
        }
    }

    const allRolls = [];

    // 1. GRN-sourced rolls (read-only in Fabric Rolls register; edited via GRN)
    for (const grn of grns) {
        const poNum = grn.purchaseOrder?.poNumber || grn.poNumber || '';
        const suppName = grn.supplier?.name || '';
        const suppCode = grn.supplier?.code || '';
        const suppId = extractId(grn.supplier) || null;
        const locObj = grn.receivingLocation || null;
        const locId = extractId(locObj) || null;
        const locName = locObj?.name || '';
        const locCode = locObj?.code || '';
        const batchLotNo = grn.items?.[0]?.batchNumber || '';
        const grnRawMaterialIds = (grn.items || []).map((it) => extractId(it.rawMaterial)).filter(Boolean);
        const rawMat = grn.items?.[0]?.rawMaterial;
        const matName = rawMat?.name || 'Woven Fabric Roll';
        const matCode = rawMat?.code || '';
        const matUom = rawMat?.uom || 'Kg';
        const color = rawMat?.materialColour || rawMat?.color || (Array.isArray(rawMat?.colors) ? rawMat.colors[0] : '') || '';
        const materialQualityFabric = rawMat?.materialQualityFabric || '';
        const laminationType = rawMat?.laminationType || '';
        const fabricGrammage = rawMat?.fabricGrammage || '';
        const materialGrade = rawMat?.materialGrade || '';

        for (const r of (grn.rolls || [])) {
            const rollIdStr = String(r._id);
            const grnNumUpper = String(grn.grnNumber || '').trim().toUpperCase();
            const rollNumStr = String(r.rollNumber || '').trim().toUpperCase();
            const compositeKey = (grnNumUpper && rollNumStr) ? `${grnNumUpper}::${rollNumStr}` : '';
            const totalMeters = Number(r.fabricLength || 0);
            const totalNetWeight = Number(r.netWeight || r.grossWeight || 0);
            const totalGrossWeight = Number(r.grossWeight || r.netWeight || 0);

            const { consumedByWorkOrders, usedMeters, usedWeightKg } = deduplicateUsage([
                ...(rollUsageMap[rollIdStr] || []),
                ...(compositeKey ? (rollUsageMap[compositeKey] || []) : []),
                ...(rollUsageMap[rollNumStr] || [])
            ]);
            const retInfo = rollReturnMap[rollIdStr] || { returnedKg: 0, returnedM: 0, woNumbers: [] };
            const netUsedWeightKg = Math.max(0, Number((usedWeightKg - retInfo.returnedKg).toFixed(3)));
            const netUsedMeters = Math.max(0, Number((usedMeters - retInfo.returnedM).toFixed(3)));
            const returnedFromNote = retInfo.woNumbers.length > 0
                ? `Partly used - returned from ${retInfo.woNumbers.join(', ')}`
                : '';

            const stockCalc = computeRollStockStatus({
                originalMeters: totalMeters,
                usedMeters: netUsedMeters,
                originalWeightKg: totalNetWeight,
                usedWeightKg: netUsedWeightKg,
                isDamaged: Boolean(r.isDamaged || r.status === 'DAMAGED')
            });

            const fabricAverage = r.fabricAverage != null ? r.fabricAverage : (grn.items?.[0]?.fabricAverage != null ? grn.items[0].fabricAverage : null);
            const recDate = grn.receivedDate || grn.createdAt;
            const recDateObj = recDate ? new Date(recDate) : null;
            const daysInStock = recDateObj && !isNaN(recDateObj.getTime())
                ? Math.max(0, Math.floor((Date.now() - recDateObj.getTime()) / (1000 * 60 * 60 * 24)))
                : 0;
            const rawMaterialId = extractId(r.rawMaterial) || extractId(rawMat) || (grnRawMaterialIds[0] || null);

            allRolls.push({
                _id: r._id,
                rollId: r._id,
                code: `${grn.grnNumber}-${r.rollNumber}`,
                rollNo: r.rollNumber,
                rollNumber: r.rollNumber,
                source: 'GRN',
                isReadOnly: true,
                isIncomplete: false,
                isActive: true,
                rawMaterial: rawMat || null,
                rawMaterialId,
                rawMaterialIds: Array.from(new Set([rawMaterialId, ...grnRawMaterialIds].filter(Boolean))),
                rawMaterialCategory: typeof rawMat?.category === 'object' ? (rawMat.category?.name || '') : (rawMat?.category || ''),
                isFabricRollCategory: isRollTrackedMaterial(rawMat),
                materialName: matName,
                materialCode: matCode,
                uom: matUom,
                color,
                materialQualityFabric,
                laminationType,
                fabricGrammage,
                materialGrade,
                materialDescription: rawMat?.materialDescription || '',
                grnId: grn._id,
                grnNumber: grn.grnNumber,
                poNumber: poNum,
                supplier: grn.supplier || null,
                supplierId: suppId,
                supplierName: suppName,
                supplierCode: suppCode,
                location: locObj,
                locationId: locId,
                locationName: locName,
                locationCode: locCode,
                batchLotNo,
                receivedDate: recDate,
                receivedByName: grn.receivedBy?.name || '',
                grnCreatedAt: grn.createdAt,
                daysInStock,
                widthIn: r.width != null ? r.width : null,
                width: r.width != null ? r.width : null,
                lengthM: totalMeters || null,
                totalMeters,
                usedMeters,
                issuedLengthM: usedMeters,
                remainingMeters: stockCalc.remainingMeters,
                remainingLengthM: stockCalc.remainingMeters,
                grossWeightKg: totalGrossWeight,
                grossWeight: totalGrossWeight,
                netWeightKg: totalNetWeight,
                netWeight: totalNetWeight,
                usedWeightKg,
                issuedWeightKg: usedWeightKg,
                remainingWeightKg: stockCalc.remainingWeightKg,
                fabricAverage,
                totalQuantityKg: r.totalQuantityKg != null ? r.totalQuantityKg : null,
                totalQuantityPcs: r.totalQuantityPcs != null ? r.totalQuantityPcs : null,
                rollConditionStatus: r.status || 'AVAILABLE',
                status: stockCalc.stockStatus,
                stockStatus: stockCalc.stockStatus,
                lengthNotRecorded: stockCalc.lengthNotRecorded,
                isDamaged: stockCalc.isDamaged,
                statusReason: stockCalc.statusReason,
                notes: grn.notes || '',
                returnedKg: Number(retInfo.returnedKg.toFixed(3)),
                returnedFromNote,
                consumedByWorkOrders
            });
        }
    }

    // 2. Manual FabricRoll records (including incomplete legacy code+name records)
    for (const roll of manualRolls) {
        const rollIdStr = String(roll._id);
        const rollNumStr = String(roll.rollNo || '').trim().toUpperCase();
        const rawMat = roll.rawMaterial || null;
        const rawMaterialId = extractId(rawMat) || null;
        const isIncomplete = Boolean(!rawMaterialId || !rollNumStr || roll.netWeightKg == null);

        const { consumedByWorkOrders, usedMeters, usedWeightKg } = deduplicateUsage([
            ...(rollUsageMap[rollIdStr] || []),
            ...(rollNumStr ? (rollUsageMap[rollNumStr] || []) : [])
        ]);

        const totalMeters = Number(roll.lengthM || 0);
        const totalNetWeight = Number(roll.netWeightKg || roll.grossWeightKg || 0);
        const totalGrossWeight = Number(roll.grossWeightKg || roll.netWeightKg || 0);
        const isDamaged = roll.status === 'DAMAGED' || roll.status === 'SCRAPPED';
        const retInfo = rollReturnMap[rollIdStr] || { returnedKg: 0, returnedM: 0, woNumbers: [] };
        const netUsedWeightKg = Math.max(0, Number((usedWeightKg - retInfo.returnedKg).toFixed(3)));
        const netUsedMeters = Math.max(0, Number((usedMeters - retInfo.returnedM).toFixed(3)));
        const returnedFromNote = retInfo.woNumbers.length > 0
            ? `Partly used - returned from ${retInfo.woNumbers.join(', ')}`
            : '';

        const stockCalc = computeRollStockStatus({
            originalMeters: totalMeters,
            usedMeters: netUsedMeters,
            originalWeightKg: totalNetWeight,
            usedWeightKg: netUsedWeightKg,
            isDamaged
        });

        const recDate = roll.receivedDate || roll.createdAt;
        const recDateObj = recDate ? new Date(recDate) : null;
        const daysInStock = recDateObj && !isNaN(recDateObj.getTime())
            ? Math.max(0, Math.floor((Date.now() - recDateObj.getTime()) / (1000 * 60 * 60 * 24)))
            : 0;

        const statusReason = roll.status === 'SCRAPPED'
            ? 'Scrapped roll — cannot be issued'
            : (isIncomplete ? 'Incomplete — add roll details' : stockCalc.statusReason);

        allRolls.push({
            _id: roll._id,
            rollId: roll._id,
            code: roll.code,
            name: roll.name || '',
            rollNo: roll.rollNo || '',
            rollNumber: roll.rollNo || '',
            source: roll.source || 'MANUAL',
            isReadOnly: roll.source === 'GRN',
            isIncomplete,
            isActive: roll.isActive !== false,
            rawMaterial: rawMat,
            rawMaterialId,
            rawMaterialIds: rawMaterialId ? [rawMaterialId] : [],
            rawMaterialCategory: typeof rawMat?.category === 'object' ? (rawMat.category?.name || '') : (rawMat?.category || ''),
            isFabricRollCategory: isRollTrackedMaterial(rawMat),
            materialName: rawMat?.name || roll.name || (isIncomplete ? 'Incomplete Roll Record' : 'Woven Fabric Roll'),
            materialCode: rawMat?.code || '',
            uom: rawMat?.uom || 'Kg',
            color: rawMat?.materialColour || rawMat?.color || (Array.isArray(rawMat?.colors) ? rawMat.colors[0] : '') || '',
            materialQualityFabric: rawMat?.materialQualityFabric || '',
            laminationType: rawMat?.laminationType || '',
            fabricGrammage: rawMat?.fabricGrammage || '',
            materialGrade: rawMat?.materialGrade || '',
            materialDescription: rawMat?.materialDescription || '',
            grnId: roll.grn?._id || roll.grn || null,
            grnNumber: roll.grn?.grnNumber || roll.grnNumber || '',
            poNumber: '',
            supplier: roll.supplier || null,
            supplierId: extractId(roll.supplier) || null,
            supplierName: roll.supplier?.name || '',
            supplierCode: roll.supplier?.code || '',
            location: roll.location || null,
            locationId: extractId(roll.location) || null,
            locationName: roll.location?.name || '',
            locationCode: roll.location?.code || '',
            batchLotNo: roll.batchLotNo || '',
            receivedDate: recDate,
            receivedByName: roll.createdBy?.name || '',
            grnCreatedAt: roll.createdAt,
            daysInStock,
            widthIn: roll.widthIn != null ? roll.widthIn : null,
            width: roll.widthIn != null ? roll.widthIn : null,
            lengthM: roll.lengthM != null ? roll.lengthM : null,
            totalMeters,
            usedMeters,
            issuedLengthM: usedMeters,
            remainingMeters: stockCalc.remainingMeters,
            remainingLengthM: stockCalc.remainingMeters,
            grossWeightKg: roll.grossWeightKg != null ? roll.grossWeightKg : null,
            grossWeight: totalGrossWeight,
            netWeightKg: roll.netWeightKg != null ? roll.netWeightKg : null,
            netWeight: totalNetWeight,
            usedWeightKg,
            issuedWeightKg: usedWeightKg,
            remainingWeightKg: stockCalc.remainingWeightKg,
            fabricAverage: roll.fabricAverage != null ? roll.fabricAverage : null,
            totalQuantityKg: roll.netWeightKg != null ? roll.netWeightKg : null,
            totalQuantityPcs: null,
            rollConditionStatus: roll.status || 'AVAILABLE',
            status: stockCalc.stockStatus,
            stockStatus: stockCalc.stockStatus,
            lengthNotRecorded: stockCalc.lengthNotRecorded,
            isDamaged: stockCalc.isDamaged,
            statusReason,
            notes: roll.notes || '',
            returnedKg: Number(retInfo.returnedKg.toFixed(3)),
            returnedFromNote,
            consumedByWorkOrders
        });
    }

    // Default FIFO order: oldest receivedDate first
    allRolls.sort((a, b) => {
        const ta = a.receivedDate ? new Date(a.receivedDate).getTime() : Number.MAX_SAFE_INTEGER;
        const tb = b.receivedDate ? new Date(b.receivedDate).getTime() : Number.MAX_SAFE_INTEGER;
        if (ta !== tb) return ta - tb;
        const ca = a.grnCreatedAt ? new Date(a.grnCreatedAt).getTime() : 0;
        const cb = b.grnCreatedAt ? new Date(b.grnCreatedAt).getTime() : 0;
        return ca - cb;
    });

    return allRolls;
};

/**
 * Shared validation + creation for MANUAL FabricRoll records inside an optional Mongoose session.
 * Used by both FabricRoll master controller and Manual Stock Adjustment.
 */
const parseOptionalNumber = (val) => {
    if (val === undefined || val === null || val === '') return null;
    const n = Number(val);
    return Number.isFinite(n) ? n : NaN;
};

const validateAndNormalizeRollPayload = (body) => {
    const rollNo = String(body.rollNo || body.rollNumber || '').trim().toUpperCase();
    if (!rollNo) return { error: 'Roll No. is required.' };
    if (rollNo.length > 50) return { error: 'Roll No. cannot exceed 50 characters.' };

    const rawMaterial = body.rawMaterial && mongoose.isValidObjectId(body.rawMaterial)
        ? body.rawMaterial
        : (body.rawMaterial?._id && mongoose.isValidObjectId(body.rawMaterial._id) ? body.rawMaterial._id : null);
    if (!rawMaterial) return { error: 'Raw Material is required.' };

    const location = body.location && mongoose.isValidObjectId(body.location)
        ? body.location
        : (body.location?._id && mongoose.isValidObjectId(body.location._id) ? body.location._id : null);
    if (!location) return { error: 'Location / Warehouse is required.' };

    const supplier = body.supplier && mongoose.isValidObjectId(body.supplier)
        ? body.supplier
        : (body.supplier?._id && mongoose.isValidObjectId(body.supplier._id) ? body.supplier._id : null);

    const grn = body.grn && mongoose.isValidObjectId(body.grn)
        ? body.grn
        : (body.grn?._id && mongoose.isValidObjectId(body.grn._id) ? body.grn._id : null);

    const receivedDate = body.receivedDate ? new Date(body.receivedDate) : new Date();
    if (isNaN(receivedDate.getTime())) return { error: 'Invalid Received Date.' };

    const widthIn = parseOptionalNumber(body.widthIn ?? body.width);
    if (widthIn === null || isNaN(widthIn) || widthIn <= 0) {
        return { error: 'Width (In) must be greater than 0.' };
    }

    const lengthM = parseOptionalNumber(body.lengthM ?? body.fabricLength ?? body.length);
    if (lengthM !== null && (isNaN(lengthM) || lengthM < 0.001 || lengthM > 50000)) {
        return { error: 'Length (M) must be between 0.001 and 50,000 meters.' };
    }

    const grossWeightKg = parseOptionalNumber(body.grossWeightKg ?? body.grossWeight);
    if (grossWeightKg === null || isNaN(grossWeightKg) || grossWeightKg < 0.001 || grossWeightKg > 10000) {
        return { error: 'Gross Weight (Kg) must be between 0.001 and 10,000 Kg.' };
    }

    const netWeightKg = parseOptionalNumber(body.netWeightKg ?? body.netWeight);
    if (netWeightKg === null || isNaN(netWeightKg) || netWeightKg < 0.001 || netWeightKg > 10000) {
        return { error: 'Net Weight (Kg) must be between 0.001 and 10,000 Kg.' };
    }
    if (netWeightKg > grossWeightKg) {
        return { error: 'Net Weight (Kg) cannot exceed Gross Weight (Kg).' };
    }

    const fabricAverage = parseOptionalNumber(body.fabricAverage);
    if (fabricAverage !== null && (isNaN(fabricAverage) || fabricAverage < 0)) {
        return { error: 'Fabric Average must be 0 or greater.' };
    }

    const status = ['AVAILABLE', 'DAMAGED', 'SCRAPPED'].includes(String(body.status || '').toUpperCase())
        ? String(body.status).toUpperCase()
        : 'AVAILABLE';

    return {
        data: {
            code: body.code ? String(body.code).trim().toUpperCase() : '',
            rollNo,
            rawMaterial,
            supplier,
            grn,
            grnNumber: String(body.grnNumber || '').trim().toUpperCase(),
            batchLotNo: String(body.batchLotNo || '').trim(),
            receivedDate,
            location,
            widthIn,
            lengthM,
            grossWeightKg,
            netWeightKg,
            fabricAverage,
            status,
            notes: String(body.notes || '').trim(),
            isActive: body.isActive !== undefined ? Boolean(body.isActive) : true
        }
    };
};

const createManualFabricRollCore = async ({ tenantId, userId, payload, sessionOption = {}, codeOverride = '' }) => {
    const dupQuery = FabricRoll.findOne({
        tenant: tenantId,
        supplier: payload.supplier || null,
        rollNo: payload.rollNo,
        isDeleted: { $ne: true }
    }).lean();
    if (sessionOption.session) dupQuery.session(sessionOption.session);
    const existingDup = await dupQuery;
    if (existingDup) {
        throw new Error(`Roll No. "${payload.rollNo}" already exists for this supplier.`);
    }

    const rollCode = codeOverride || payload.code || (await getNextRollCode(tenantId));
    const docs = await FabricRoll.create([{
        tenant: tenantId,
        code: rollCode,
        rollNo: payload.rollNo,
        rawMaterial: payload.rawMaterial,
        supplier: payload.supplier || null,
        grn: payload.grn || null,
        grnNumber: payload.grnNumber || '',
        batchLotNo: payload.batchLotNo || '',
        receivedDate: payload.receivedDate,
        location: payload.location,
        widthIn: payload.widthIn,
        lengthM: payload.lengthM,
        grossWeightKg: payload.grossWeightKg,
        netWeightKg: payload.netWeightKg,
        fabricAverage: payload.fabricAverage,
        source: 'MANUAL',
        status: payload.status || 'AVAILABLE',
        notes: payload.notes || '',
        isActive: payload.isActive !== undefined ? Boolean(payload.isActive) : true,
        createdBy: userId,
        updatedBy: userId
    }], sessionOption);

    return docs[0];
};

module.exports = {
    getNextRollCode,
    buildUnifiedRollRegister,
    validateAndNormalizeRollPayload,
    createManualFabricRollCore
};
