const mongoose = require('mongoose');
const RollMovement = require('../models/rollMovement.model');
const GRN = require('../models/grn.model');
const FabricRoll = require('../models/fabricRoll.model');
const WorkOrder = require('../models/workOrder.model');
const StockTransaction = require('../models/stockTransaction.model');
const ProductionLog = require('../models/productionLog.model');
const { executeStockTransactionCore } = require('../controllers/stockTransaction.controller');
const { extractId } = require('../utils/rollStockHelper');
const { resolveBagWeightSpec } = require('../utils/bagWeightHelper');

const MATERIAL_VARIANCE_TOLERANCE_PERCENT = 5;
const round3 = (v) => Number((Number(v || 0)).toFixed(3));

const isRegisterTrackedRollEntry = (r) => {
    if (!r) return false;
    const src = r.sourceRoll?.source || '';
    if (src === 'GRN' || src === 'FABRIC_ROLL') return Boolean(r.sourceRoll?.id || r.rollId);
    return Boolean(r.rollId);
};

/**
 * Resolve original weight/length & rawMaterialId for a register roll (GRN or FabricRoll) inside an optional session.
 */
const resolveRegisterRollBase = async ({ tenantId, rollId, sessionOption = {} }) => {
    const tenantObjId = new mongoose.Types.ObjectId(tenantId);
    const rollObjId = new mongoose.Types.ObjectId(rollId);

    const mrQuery = FabricRoll.findOne({ _id: rollObjId, tenant: tenantObjId, isDeleted: { $ne: true } }).lean();
    if (sessionOption.session) mrQuery.session(sessionOption.session);
    const manualRoll = await mrQuery;
    if (manualRoll) {
        return {
            rollId: manualRoll._id,
            rollSource: 'FABRIC_ROLL',
            rollNo: manualRoll.rollNo || '',
            rawMaterialId: extractId(manualRoll.rawMaterial),
            originalWeightKg: round3(manualRoll.netWeightKg || manualRoll.grossWeightKg || 0),
            originalLengthM: round3(manualRoll.lengthM || 0)
        };
    }

    const grnQuery = GRN.findOne({ tenant: tenantObjId, 'rolls._id': rollObjId }).lean();
    if (sessionOption.session) grnQuery.session(sessionOption.session);
    const grn = await grnQuery;
    if (grn) {
        const sub = (grn.rolls || []).find((x) => String(x._id) === String(rollObjId));
        return {
            rollId: sub?._id || rollObjId,
            rollSource: 'GRN',
            rollNo: sub?.rollNumber || '',
            rawMaterialId: extractId(sub?.rawMaterial) || extractId(grn.items?.[0]?.rawMaterial),
            originalWeightKg: round3(sub?.netWeight || sub?.grossWeight || 0),
            originalLengthM: round3(sub?.fabricLength || 0)
        };
    }

    return null;
};

/**
 * Compute current store balance (Kg) for a register roll inside an optional session:
 * originalWeightKg - explicit ISSUE + explicit RETURN - legacy implicit WO issues - manual STOCK_OUT adjustments.
 */
const getRollCurrentStoreBalance = async ({ tenantId, rollId, sessionOption = {} }) => {
    const base = await resolveRegisterRollBase({ tenantId, rollId, sessionOption });
    if (!base) return { base: null, balanceKg: 0 };

    const tenantObjId = new mongoose.Types.ObjectId(tenantId);
    const rollObjId = new mongoose.Types.ObjectId(rollId);

    const mvQuery = RollMovement.find({
        tenant: tenantObjId,
        rollId: rollObjId,
        status: 'ACTIVE'
    }).select('workOrder type quantityKg').lean();
    if (sessionOption.session) mvQuery.session(sessionOption.session);
    const activeMovements = await mvQuery;

    const explicitIssueWoIds = new Set();
    let explicitIssuedKg = 0;
    let explicitReturnedKg = 0;
    for (const m of activeMovements) {
        if (m.type === 'ISSUE') {
            explicitIssueWoIds.add(String(m.workOrder));
            explicitIssuedKg += Number(m.quantityKg || 0);
        } else if (m.type === 'RETURN') {
            explicitReturnedKg += Number(m.quantityKg || 0);
        }
    }

    // Include legacy WOs that have no explicit ISSUE movement for this roll
    const woQuery = WorkOrder.find({
        tenant: tenantObjId,
        status: { $ne: 'CANCELLED' },
        approvalStatus: { $ne: 'REJECTED' },
        'jobOrderDetails.rolls.0': { $exists: true }
    }).select('_id jobOrderDetails.rolls').lean();
    if (sessionOption.session) woQuery.session(sessionOption.session);
    const activeWos = await woQuery;

    let implicitIssuedKg = 0;
    for (const wo of activeWos) {
        if (explicitIssueWoIds.has(String(wo._id))) continue;
        for (const r of (wo.jobOrderDetails?.rolls || [])) {
            const rId = r.sourceRoll?.id || r.rollId || r._id;
            if (rId && String(rId) === String(rollObjId)) {
                implicitIssuedKg += Number(r.consumedWeightKg ?? r.netWeight ?? r.totalQuantityKg ?? 0);
            }
        }
    }

    const txQuery = StockTransaction.find({
        tenant: tenantObjId,
        transactionType: 'STOCK_OUT',
        'rollAdjustments.rollId': rollObjId
    }).select('rollAdjustments').lean();
    if (sessionOption.session) txQuery.session(sessionOption.session);
    const stockOutTxns = await txQuery;

    let manualOutKg = 0;
    for (const tx of stockOutTxns) {
        for (const adj of (tx.rollAdjustments || [])) {
            if (adj.rollId && String(adj.rollId) === String(rollObjId)) {
                manualOutKg += Number(adj.quantityKg || 0);
            }
        }
    }

    const balanceKg = Math.max(0, round3(base.originalWeightKg - explicitIssuedKg - implicitIssuedKg - manualOutKg + explicitReturnedKg));
    return { base, balanceKg };
};

/**
 * Create ACTIVE ISSUE RollMovement rows when WO fabric stock is deducted (at creation if auto-approved, or at approval).
 */
const createWoIssueMovementsCore = async ({ tenantId, workOrder, userId, sessionOption = {} }) => {
    const rolls = workOrder?.jobOrderDetails?.rolls || [];
    if (!Array.isArray(rolls) || rolls.length === 0) return [];

    const primaryMaterial = (workOrder.materials || []).find((m) => m.role === 'PRIMARY_FABRIC') || (workOrder.materials || [])[0] || null;
    const fallbackRmId = primaryMaterial?.rawMaterial ? extractId(primaryMaterial.rawMaterial) : null;

    const created = [];
    for (const r of rolls) {
        if (!isRegisterTrackedRollEntry(r)) continue;
        const rollId = r.sourceRoll?.id || r.rollId;
        if (!rollId) continue;

        // Prevent duplicate ISSUE rows for the same WO and roll
        const dupQuery = RollMovement.findOne({
            tenant: tenantId,
            workOrder: workOrder._id,
            rollId,
            type: 'ISSUE',
            status: 'ACTIVE'
        }).lean();
        if (sessionOption.session) dupQuery.session(sessionOption.session);
        const existingIssue = await dupQuery;
        if (existingIssue) continue;

        const issuedKg = round3(r.consumedWeightKg ?? r.netWeight ?? r.totalQuantityKg ?? 0);
        if (issuedKg <= 0) continue;

        const issuedM = r.consumedLength != null && Number(r.consumedLength) > 0
            ? round3(r.consumedLength)
            : (r.fabricLength != null && Number(r.fabricLength) > 0 ? round3(r.fabricLength) : null);

        const { base, balanceKg } = await getRollCurrentStoreBalance({ tenantId, rollId, sessionOption });
        const rmId = base?.rawMaterialId || fallbackRmId;
        if (!rmId) continue;

        const balanceBeforeKg = balanceKg;
        const balanceAfterKg = Math.max(0, round3(balanceBeforeKg - issuedKg));

        const docs = await RollMovement.create([{
            tenant: tenantId,
            rollId,
            rollSource: base?.rollSource || (r.sourceRoll?.source || 'GRN'),
            rollNo: base?.rollNo || r.rollNumber || r.rollNo || '',
            rawMaterial: rmId,
            workOrder: workOrder._id,
            stage: workOrder.startStage || '',
            type: 'ISSUE',
            quantityKg: issuedKg,
            lengthM: issuedM,
            isEstimatedLength: false,
            balanceBeforeKg,
            balanceAfterKg,
            reason: `Issued to Work Order ${workOrder.workOrderNumber}`,
            status: 'ACTIVE',
            createdBy: userId
        }], sessionOption);

        created.push(docs[0]);
    }

    return created;
};

/**
 * Build per-roll reconciliation state + full movement history (ACTIVE + SUPERSEDED) for a Work Order.
 */
const getWorkOrderReconciliationSummary = async ({ tenantId, workOrder, sessionOption = {} }) => {
    const tenantObjId = new mongoose.Types.ObjectId(tenantId);
    const woRolls = workOrder?.jobOrderDetails?.rolls || [];

    const mvQuery = RollMovement.find({
        tenant: tenantObjId,
        workOrder: workOrder._id
    })
        .populate('createdBy', 'name email')
        .populate('stockTransaction', 'referenceNumber quantity transactionType')
        .sort({ createdAt: 1 })
        .lean();
    if (sessionOption.session) mvQuery.session(sessionOption.session);
    const allMovements = await mvQuery;

    const primaryMaterial = (workOrder.materials || []).find((m) => m.role === 'PRIMARY_FABRIC') || (workOrder.materials || [])[0] || null;
    const fallbackRmId = primaryMaterial?.rawMaterial ? extractId(primaryMaterial.rawMaterial) : null;

    const rollSummaries = [];
    for (const r of woRolls) {
        const isRegistered = isRegisterTrackedRollEntry(r);
        const rollId = r.sourceRoll?.id || r.rollId || r._id;
        const rollIdStr = rollId ? String(rollId) : '';

        if (!isRegistered || !rollIdStr) {
            rollSummaries.push({
                rollId: rollIdStr || null,
                rollNo: r.rollNumber || r.rollNo || '-',
                rollSource: 'MANUAL',
                isManualUnregistered: true,
                issuedKg: round3(r.consumedWeightKg ?? r.netWeight ?? r.totalQuantityKg ?? 0),
                consumedKg: 0,
                wastageKg: 0,
                returnedKg: 0,
                alreadyReconciledKg: 0,
                unreconciledKg: 0,
                metersPerKg: 0,
                tracksLength: false
            });
            continue;
        }

        const base = await resolveRegisterRollBase({ tenantId, rollId: rollIdStr, sessionOption });
        const rollMovements = allMovements.filter((m) => String(m.rollId) === rollIdStr && m.status === 'ACTIVE');
        const explicitIssue = rollMovements.find((m) => m.type === 'ISSUE');
        const issuedKg = explicitIssue
            ? round3(explicitIssue.quantityKg)
            : round3(r.consumedWeightKg ?? r.netWeight ?? r.totalQuantityKg ?? 0);

        const consumedKg = round3(rollMovements.filter((m) => m.type === 'CONSUMPTION').reduce((s, m) => s + Number(m.quantityKg || 0), 0));
        const wastageKg = round3(rollMovements.filter((m) => m.type === 'WASTAGE').reduce((s, m) => s + Number(m.quantityKg || 0), 0));
        const returnedKg = round3(rollMovements.filter((m) => m.type === 'RETURN').reduce((s, m) => s + Number(m.quantityKg || 0), 0));
        const alreadyReconciledKg = round3(consumedKg + wastageKg + returnedKg);
        const unreconciledKg = Math.max(0, round3(issuedKg - alreadyReconciledKg));

        const origM = Number(base?.originalLengthM || r.fabricLength || 0);
        const origKg = Number(base?.originalWeightKg || r.netWeight || 0);
        const metersPerKg = origM > 0 && origKg > 0 ? Number((origM / origKg).toFixed(4)) : 0;

        rollSummaries.push({
            rollId: rollIdStr,
            rollNo: base?.rollNo || r.rollNumber || r.rollNo || '-',
            rollSource: base?.rollSource || r.sourceRoll?.source || 'GRN',
            rawMaterialId: base?.rawMaterialId || fallbackRmId,
            isManualUnregistered: false,
            issuedKg,
            consumedKg,
            wastageKg,
            returnedKg,
            alreadyReconciledKg,
            unreconciledKg,
            metersPerKg,
            tracksLength: metersPerKg > 0
        });
    }

    const hasRegisterRolls = rollSummaries.some((rs) => !rs.isManualUnregistered);
    const hasOnlyManualUnregistered = woRolls.length > 0 && !hasRegisterRolls;
    const unreconciledRolls = rollSummaries.filter((rs) => !rs.isManualUnregistered && rs.unreconciledKg > 0.01);

    return {
        hasRegisterRolls,
        hasOnlyManualUnregistered,
        rolls: rollSummaries,
        unreconciledRolls,
        movements: allMovements
    };
};

/**
 * Save new reconciliation entries (CONSUMPTION, WASTAGE, RETURN) for a Work Order in one atomic session.
 * RETURN posts STOCK_IN via executeStockTransactionCore.
 */
const saveWoRollReconciliation = async ({ tenantId, workOrder, entries = [], stage = '', userId, sessionOption = {} }) => {
    const summary = await getWorkOrderReconciliationSummary({ tenantId, workOrder, sessionOption });
    const rollMap = new Map(summary.rolls.filter((r) => !r.isManualUnregistered).map((r) => [String(r.rollId), r]));
    const createdMovements = [];

    for (const entry of entries) {
        const rollIdStr = String(entry.rollId || '');
        const rollInfo = rollMap.get(rollIdStr);
        if (!rollInfo) {
            throw new Error(`Roll '${entry.rollNo || rollIdStr}' is not a register-tracked roll on this Work Order.`);
        }

        const cKg = Math.max(0, round3(entry.consumedKg || 0));
        const wKg = Math.max(0, round3(entry.wastageKg || 0));
        const rKg = Math.max(0, round3(entry.returnKg || 0));
        const entryTotal = round3(cKg + wKg + rKg);
        if (entryTotal <= 0) continue;

        if (entryTotal > rollInfo.unreconciledKg + 0.001) {
            throw new Error(`Roll ${rollInfo.rollNo}: Consumed + Wastage + Returned (${entryTotal} Kg) exceeds unreconciled balance (${rollInfo.unreconciledKg} Kg).`);
        }

        const noteText = String(entry.reason || '').trim();
        const { balanceKg: startingStoreBalance } = await getRollCurrentStoreBalance({ tenantId, rollId: rollIdStr, sessionOption });
        let runningBalance = startingStoreBalance;

        const createTypeRow = async (type, qtyKg, overrideLen, reasonFallback, stockTxnId = null) => {
            if (qtyKg <= 0) return null;
            const hasOverrideLen = overrideLen !== undefined && overrideLen !== null && overrideLen !== '';
            const derivedLen = hasOverrideLen
                ? round3(overrideLen)
                : (rollInfo.tracksLength ? round3(qtyKg * rollInfo.metersPerKg) : null);
            const isEst = !hasOverrideLen && rollInfo.tracksLength;

            const before = runningBalance;
            const after = type === 'RETURN' ? round3(before + qtyKg) : before;
            runningBalance = after;

            const docs = await RollMovement.create([{
                tenant: tenantId,
                rollId: rollIdStr,
                rollSource: rollInfo.rollSource,
                rollNo: rollInfo.rollNo,
                rawMaterial: rollInfo.rawMaterialId,
                workOrder: workOrder._id,
                stage: stage || '',
                type,
                quantityKg: qtyKg,
                lengthM: derivedLen,
                isEstimatedLength: isEst,
                balanceBeforeKg: before,
                balanceAfterKg: after,
                reason: noteText || reasonFallback,
                status: 'ACTIVE',
                stockTransaction: stockTxnId,
                createdBy: userId
            }], sessionOption);

            createdMovements.push(docs[0]);
            return docs[0];
        };

        await createTypeRow('CONSUMPTION', cKg, entry.consumedLengthM, `Consumed in ${workOrder.workOrderNumber}`);
        await createTypeRow('WASTAGE', wKg, entry.wastageLengthM, `Wastage in ${workOrder.workOrderNumber}`);

        if (rKg > 0) {
            const txnRes = await executeStockTransactionCore({
                tenantId,
                referenceNumber: workOrder.workOrderNumber,
                itemType: 'RAW_MATERIAL',
                item: rollInfo.rawMaterialId,
                transactionType: 'STOCK_IN',
                quantity: rKg,
                notes: `Roll ${rollInfo.rollNo} returned to store from ${workOrder.workOrderNumber}${noteText ? ` — ${noteText}` : ''}`,
                performedBy: userId
            }, sessionOption);

            await createTypeRow('RETURN', rKg, entry.returnLengthM, `Returned to store from ${workOrder.workOrderNumber}`, txnRes.transaction._id);
        }
    }

    return createdMovements;
};

/**
 * Tenant Admin only: edit (creates revision + marks old SUPERSEDED) or void (marks SUPERSEDED) a RollMovement,
 * posting only the stock delta for RETURN movements atomically.
 */
const editOrVoidRollMovement = async ({
    tenantId,
    workOrder,
    movementId,
    action,
    newQuantityKg,
    newLengthM,
    reason,
    userId,
    sessionOption = {}
}) => {
    const trimmedReason = String(reason || '').trim();
    if (!trimmedReason) {
        throw new Error('Reason is mandatory when editing or voiding a roll movement.');
    }

    const mvQuery = RollMovement.findOne({ _id: movementId, tenant: tenantId, workOrder: workOrder._id });
    if (sessionOption.session) mvQuery.session(sessionOption.session);
    const oldMovement = await mvQuery;

    if (!oldMovement) {
        throw new Error('Roll movement record not found.');
    }
    if (oldMovement.status !== 'ACTIVE') {
        throw new Error('Only ACTIVE roll movement records can be edited or voided.');
    }
    if (oldMovement.type === 'ISSUE') {
        throw new Error('ISSUE movements cannot be edited or voided directly; use reconciliation entries.');
    }

    const rollIdStr = String(oldMovement.rollId);
    const summary = await getWorkOrderReconciliationSummary({ tenantId, workOrder, sessionOption });
    const rollInfo = summary.rolls.find((r) => String(r.rollId) === rollIdStr);
    const issuedKg = rollInfo ? rollInfo.issuedKg : 0;
    const otherReconciledKg = rollInfo
        ? round3(rollInfo.alreadyReconciledKg - Number(oldMovement.quantityKg || 0))
        : 0;

    if (action === 'VOID') {
        if (oldMovement.type === 'RETURN') {
            await executeStockTransactionCore({
                tenantId,
                referenceNumber: workOrder.workOrderNumber,
                itemType: 'RAW_MATERIAL',
                item: oldMovement.rawMaterial,
                transactionType: 'STOCK_OUT',
                quantity: Number(oldMovement.quantityKg),
                notes: `Voided roll ${oldMovement.rollNo} return on ${workOrder.workOrderNumber}: ${trimmedReason}`,
                performedBy: userId
            }, sessionOption);
        }

        oldMovement.status = 'SUPERSEDED';
        oldMovement.supersededReason = `VOIDED: ${trimmedReason}`;
        await oldMovement.save(sessionOption);
        return { superseded: oldMovement, revision: null };
    }

    // EDIT -> create new revision row and mark old SUPERSEDED
    const parsedNewQty = round3(newQuantityKg);
    if (!Number.isFinite(parsedNewQty) || parsedNewQty <= 0) {
        throw new Error('New quantity (Kg) must be greater than 0.');
    }
    if (otherReconciledKg + parsedNewQty > issuedKg + 0.001) {
        throw new Error(`Total reconciled (${round3(otherReconciledKg + parsedNewQty)} Kg) cannot exceed issued weight (${issuedKg} Kg) for roll ${oldMovement.rollNo}.`);
    }

    const { balanceKg: currentStoreBalance } = await getRollCurrentStoreBalance({ tenantId, rollId: rollIdStr, sessionOption });
    let balanceBeforeKg = currentStoreBalance;
    let balanceAfterKg = currentStoreBalance;
    let stockTxnId = null;

    if (oldMovement.type === 'RETURN') {
        const delta = round3(parsedNewQty - Number(oldMovement.quantityKg));
        if (delta > 0.0001) {
            const txnRes = await executeStockTransactionCore({
                tenantId,
                referenceNumber: workOrder.workOrderNumber,
                itemType: 'RAW_MATERIAL',
                item: oldMovement.rawMaterial,
                transactionType: 'STOCK_IN',
                quantity: delta,
                notes: `Edited roll ${oldMovement.rollNo} return (+${delta} Kg) on ${workOrder.workOrderNumber}: ${trimmedReason}`,
                performedBy: userId
            }, sessionOption);
            stockTxnId = txnRes.transaction._id;
            balanceAfterKg = round3(balanceBeforeKg + delta);
        } else if (delta < -0.0001) {
            const txnRes = await executeStockTransactionCore({
                tenantId,
                referenceNumber: workOrder.workOrderNumber,
                itemType: 'RAW_MATERIAL',
                item: oldMovement.rawMaterial,
                transactionType: 'STOCK_OUT',
                quantity: Math.abs(delta),
                notes: `Edited roll ${oldMovement.rollNo} return (-${Math.abs(delta)} Kg) on ${workOrder.workOrderNumber}: ${trimmedReason}`,
                performedBy: userId
            }, sessionOption);
            stockTxnId = txnRes.transaction._id;
            balanceAfterKg = Math.max(0, round3(balanceBeforeKg - Math.abs(delta)));
        }
    }

    const hasNewLen = newLengthM !== undefined && newLengthM !== null && newLengthM !== '';
    const derivedLen = hasNewLen
        ? round3(newLengthM)
        : (rollInfo?.tracksLength ? round3(parsedNewQty * rollInfo.metersPerKg) : oldMovement.lengthM);

    const revDocs = await RollMovement.create([{
        tenant: tenantId,
        rollId: oldMovement.rollId,
        rollSource: oldMovement.rollSource,
        rollNo: oldMovement.rollNo,
        rawMaterial: oldMovement.rawMaterial,
        workOrder: oldMovement.workOrder,
        stage: oldMovement.stage,
        type: oldMovement.type,
        quantityKg: parsedNewQty,
        lengthM: derivedLen,
        isEstimatedLength: !hasNewLen && Boolean(rollInfo?.tracksLength),
        balanceBeforeKg,
        balanceAfterKg,
        reason: trimmedReason,
        status: 'ACTIVE',
        revisionOf: oldMovement._id,
        stockTransaction: stockTxnId || oldMovement.stockTransaction,
        createdBy: userId
    }], sessionOption);

    const revision = revDocs[0];
    oldMovement.status = 'SUPERSEDED';
    oldMovement.supersededBy = revision._id;
    oldMovement.supersededReason = `EDITED: ${trimmedReason}`;
    await oldMovement.save(sessionOption);

    return { superseded: oldMovement, revision };
};

/**
 * Full read-only Material Traceability overview for a Work Order:
 * KPI strip, per-roll before/after balances, chronological timeline with revisions,
 * and Production vs Material variance metrics.
 */
const getWorkOrderMaterialTraceability = async ({ tenantId, workOrderId }) => {
    const tenantObjId = new mongoose.Types.ObjectId(tenantId);
    const workOrder = await WorkOrder.findOne({ _id: workOrderId, tenant: tenantObjId })
        .populate('finishedGood', 'name code bagWeightGms tareWeightGram weightPerBagGrams fabricGSM gsm dimensions')
        .populate('bom', 'items')
        .populate('customer', 'companyName name code')
        .populate('materials.rawMaterial', 'name code')
        .lean();

    if (!workOrder) {
        return null;
    }

    const recSummary = await getWorkOrderReconciliationSummary({ tenantId, workOrder });
    const woRolls = workOrder.jobOrderDetails?.rolls || [];
    const perRollRows = [];

    for (const rSum of recSummary.rolls) {
        const woRollEntry = woRolls.find((x) => {
            const id = x.sourceRoll?.id || x.rollId || x._id;
            return (id && rSum.rollId && String(id) === String(rSum.rollId)) || String(x.rollNumber || x.rollNo || '').trim().toUpperCase() === String(rSum.rollNo || '').trim().toUpperCase();
        }) || {};

        let supplierName = woRollEntry.supplierName || '';
        let grnNumber = woRollEntry.grnNumber || '';
        let receivedDate = null;
        let originalWeightKg = Number(woRollEntry.netWeight || woRollEntry.grossWeight || 0);
        let originalLengthM = Number(woRollEntry.fabricLength || 0);
        let balanceBeforeWoKg = 0;
        let balanceAfterWoKg = 0;

        if (!rSum.isManualUnregistered && rSum.rollId) {
            const rollObjId = new mongoose.Types.ObjectId(rSum.rollId);
            const [mrDoc, grnDoc] = await Promise.all([
                FabricRoll.findOne({ _id: rollObjId, tenant: tenantObjId }).populate('supplier', 'name').lean(),
                GRN.findOne({ tenant: tenantObjId, 'rolls._id': rollObjId }).populate('supplier', 'name').lean()
            ]);

            if (mrDoc) {
                supplierName = mrDoc.supplier?.name || supplierName;
                grnNumber = mrDoc.grnNumber || grnNumber || 'Manual';
                receivedDate = mrDoc.receivedDate || mrDoc.createdAt;
                originalWeightKg = Number(mrDoc.netWeightKg || mrDoc.grossWeightKg || originalWeightKg);
                originalLengthM = Number(mrDoc.lengthM || originalLengthM);
            } else if (grnDoc) {
                supplierName = grnDoc.supplier?.name || supplierName;
                grnNumber = grnDoc.grnNumber || grnNumber;
                receivedDate = grnDoc.receivedDate || grnDoc.createdAt;
                const sub = (grnDoc.rolls || []).find((x) => String(x._id) === String(rollObjId));
                if (sub) {
                    originalWeightKg = Number(sub.netWeight || sub.grossWeight || originalWeightKg);
                    originalLengthM = Number(sub.fabricLength || originalLengthM);
                }
            }

            const rollMovementsForThisWo = recSummary.movements.filter((m) => String(m.rollId) === String(rSum.rollId));
            const activeIssue = rollMovementsForThisWo.find((m) => m.type === 'ISSUE' && m.status === 'ACTIVE');

            if (activeIssue) {
                balanceBeforeWoKg = round3(activeIssue.balanceBeforeKg);
                const activeReturns = rollMovementsForThisWo.filter((m) => m.type === 'RETURN' && m.status === 'ACTIVE');
                balanceAfterWoKg = activeReturns.length > 0
                    ? round3(activeReturns[activeReturns.length - 1].balanceAfterKg)
                    : round3(activeIssue.balanceAfterKg);
            } else {
                const { balanceKg } = await getRollCurrentStoreBalance({ tenantId, rollId: rSum.rollId });
                balanceAfterWoKg = round3(balanceKg);
                balanceBeforeWoKg = round3(balanceKg + rSum.issuedKg - rSum.returnedKg);
            }
        }

        const rollEntries = recSummary.movements.filter((m) => String(m.rollId) === String(rSum.rollId));
        const hasExplicitIssue = rollEntries.some((m) => m.type === 'ISSUE' && m.status === 'ACTIVE');
        const lastUpdated = rollEntries.length > 0
            ? rollEntries[rollEntries.length - 1].createdAt
            : workOrder.createdAt;

        const status = rSum.isManualUnregistered
            ? 'Manual (Unregistered)'
            : (!hasExplicitIssue && rSum.alreadyReconciledKg === 0)
                ? 'Not reconciled'
                : (rSum.unreconciledKg <= 0.01 ? 'Fully reconciled' : (rSum.alreadyReconciledKg > 0 ? 'Partial' : 'Not started'));

        const issuedM = woRollEntry.consumedLength != null
            ? round3(woRollEntry.consumedLength)
            : (rSum.tracksLength ? round3(rSum.issuedKg * rSum.metersPerKg) : null);

        perRollRows.push({
            rollId: rSum.rollId,
            rollNo: rSum.rollNo,
            rollSource: rSum.rollSource,
            isManualUnregistered: rSum.isManualUnregistered,
            supplierName: supplierName || '-',
            grnNumber: grnNumber || '-',
            receivedDate,
            originalWeightKg: round3(originalWeightKg),
            originalLengthM: round3(originalLengthM),
            balanceBeforeWoKg,
            balanceAfterWoKg,
            issuedKg: rSum.issuedKg,
            issuedM,
            consumedKg: rSum.consumedKg,
            wastageKg: rSum.wastageKg,
            returnedKg: rSum.returnedKg,
            unreconciledKg: rSum.unreconciledKg,
            status,
            lastUpdated,
            entries: rollEntries
        });
    }

    const totalIssuedKg = round3(perRollRows.reduce((s, r) => s + Number(r.issuedKg || 0), 0));
    const totalIssuedM = round3(perRollRows.reduce((s, r) => s + Number(r.issuedM || 0), 0));
    const totalConsumedKg = round3(perRollRows.reduce((s, r) => s + Number(r.consumedKg || 0), 0));
    const totalWastageKg = round3(perRollRows.reduce((s, r) => s + Number(r.wastageKg || 0), 0));
    const totalReturnedKg = round3(perRollRows.reduce((s, r) => s + Number(r.returnedKg || 0), 0));
    const totalUnreconciledKg = round3(perRollRows.reduce((s, r) => s + Number(r.unreconciledKg || 0), 0));

    const totalReconciled = round3(totalConsumedKg + totalWastageKg + totalReturnedKg);
    const reconciliationStatus = perRollRows.length === 0 || totalReconciled === 0
        ? 'Not started'
        : (totalUnreconciledKg <= 0.01 ? 'Fully reconciled' : 'Partial');

    // Timeline with revision history metadata
    const movementById = new Map(recSummary.movements.map((m) => [String(m._id), m]));
    const timeline = recSummary.movements.map((m) => {
        const revFrom = m.revisionOf ? movementById.get(String(m.revisionOf)) : null;
        const editedSummary = revFrom
            ? `Edited: ${round3(revFrom.quantityKg)} Kg to ${round3(m.quantityKg)} Kg by ${m.createdBy?.name || 'Admin'} (${m.reason || '-'})`
            : '';
        return {
            _id: m._id,
            rollId: m.rollId,
            rollNo: m.rollNo,
            type: m.type,
            quantityKg: round3(m.quantityKg),
            lengthM: m.lengthM,
            isEstimatedLength: Boolean(m.isEstimatedLength),
            balanceBeforeKg: round3(m.balanceBeforeKg),
            balanceAfterKg: round3(m.balanceAfterKg),
            stage: m.stage || '',
            userName: m.createdBy?.name || 'System',
            reason: m.reason || '',
            status: m.status,
            revisionOf: m.revisionOf,
            supersededBy: m.supersededBy,
            supersededReason: m.supersededReason || '',
            editedSummary,
            createdAt: m.createdAt
        };
    });

    // Production vs Material
    const stageMaxProduced = Math.max(0, ...(workOrder.stages || []).map((s) => Number(s.completedQuantity || s.goodOutputQty || 0)));
    const bagsProduced = Math.max(Number(workOrder.completedPcs ?? workOrder.completedQuantity ?? 0), stageMaxProduced);
    const rejectedBags = round3((workOrder.stages || []).reduce((s, st) => s + Number(st.rejectedQty || 0), 0));
    const weightSpec = resolveBagWeightSpec(workOrder.finishedGood, workOrder.bom);
    const finishedWeightKg = weightSpec?.weightKg ? round3(bagsProduced * weightSpec.weightKg) : 0;

    const primaryMat = (workOrder.materials || []).find((m) => m.role === 'PRIMARY_FABRIC') || (workOrder.materials || [])[0] || null;
    const bomQtyPerBag = Number(primaryMat?.qtyPerBag || workOrder.bom?.items?.[0]?.quantityPerUnit || 0);
    const expectedFabricKg = round3(bagsProduced * bomQtyPerBag);

    const hasEnoughData = totalConsumedKg > 0;
    const varianceKg = hasEnoughData ? round3(totalConsumedKg - expectedFabricKg) : 0;
    const variancePercent = (hasEnoughData && expectedFabricKg > 0)
        ? Number((((totalConsumedKg - expectedFabricKg) / expectedFabricKg) * 100).toFixed(2))
        : 0;
    const isVarianceAlert = hasEnoughData && Math.abs(variancePercent) > MATERIAL_VARIANCE_TOLERANCE_PERCENT;
    const wastagePercent = (hasEnoughData && totalIssuedKg > 0)
        ? Number(((totalWastageKg / totalIssuedKg) * 100).toFixed(2))
        : 0;
    const yieldPercent = (hasEnoughData && totalConsumedKg > 0 && finishedWeightKg > 0)
        ? Number(((finishedWeightKg / totalConsumedKg) * 100).toFixed(2))
        : 0;

    return {
        workOrder: {
            _id: workOrder._id,
            workOrderNumber: workOrder.workOrderNumber,
            status: workOrder.status,
            finishedGoodName: workOrder.finishedGood?.name || '',
            customerName: workOrder.customer?.companyName || workOrder.customer?.name || ''
        },
        kpi: {
            rollsIssuedCount: perRollRows.length,
            totalIssuedKg,
            totalIssuedM,
            consumedKg: totalConsumedKg,
            wastageKg: totalWastageKg,
            returnedKg: totalReturnedKg,
            unreconciledKg: totalUnreconciledKg,
            reconciliationStatus
        },
        rolls: perRollRows,
        timeline,
        productionVsMaterial: {
            hasEnoughData,
            bagsProduced,
            finishedWeightKg,
            rejectedBags,
            bomQtyPerBag,
            expectedFabricKg,
            actualConsumedKg: totalConsumedKg,
            varianceKg,
            variancePercent,
            tolerancePercent: MATERIAL_VARIANCE_TOLERANCE_PERCENT,
            isVarianceAlert,
            wastagePercent,
            yieldPercent
        }
    };
};

/**
 * Full lifecycle of one roll across all Work Orders with running store balance.
 */
const getSingleRollLifecycle = async ({ tenantId, rollId }) => {
    const tenantObjId = new mongoose.Types.ObjectId(tenantId);
    const rollObjId = new mongoose.Types.ObjectId(rollId);
    const base = await resolveRegisterRollBase({ tenantId, rollId: rollObjId });
    if (!base) return null;

    const [mrDoc, grnDoc, movements, activeWos] = await Promise.all([
        FabricRoll.findOne({ _id: rollObjId, tenant: tenantObjId }).populate('supplier', 'name').populate('location', 'name').lean(),
        GRN.findOne({ tenant: tenantObjId, 'rolls._id': rollObjId }).populate('supplier', 'name').populate('receivingLocation', 'name').lean(),
        RollMovement.find({ tenant: tenantObjId, rollId: rollObjId })
            .populate('workOrder', 'workOrderNumber status')
            .populate('createdBy', 'name email')
            .sort({ createdAt: 1 })
            .lean(),
        WorkOrder.find({
            tenant: tenantObjId,
            status: { $ne: 'CANCELLED' },
            approvalStatus: { $ne: 'REJECTED' },
            'jobOrderDetails.rolls.0': { $exists: true }
        }).select('workOrderNumber status createdAt createdBy jobOrderDetails.rolls').populate('createdBy', 'name').lean()
    ]);

    const received = {
        date: mrDoc?.receivedDate || mrDoc?.createdAt || grnDoc?.receivedDate || grnDoc?.createdAt || null,
        supplierName: mrDoc?.supplier?.name || grnDoc?.supplier?.name || '-',
        grnNumber: mrDoc?.grnNumber || grnDoc?.grnNumber || 'Manual Intake',
        locationName: mrDoc?.location?.name || grnDoc?.receivingLocation?.name || '-',
        originalWeightKg: base.originalWeightKg,
        originalLengthM: base.originalLengthM
    };

    const events = [{
        _id: `recv_${rollObjId}`,
        type: 'RECEIVED',
        date: received.date,
        workOrderId: null,
        workOrderNumber: received.grnNumber,
        quantityKg: base.originalWeightKg,
        balanceBeforeKg: 0,
        balanceAfterKg: base.originalWeightKg,
        userName: received.supplierName,
        reason: `Initial receipt (${base.rollSource})`,
        status: 'ACTIVE'
    }];

    const explicitIssueWoIds = new Set(
        movements.filter((m) => m.type === 'ISSUE' && m.status === 'ACTIVE').map((m) => String(m.workOrder?._id || m.workOrder))
    );

    let runningBal = base.originalWeightKg;
    // Merge implicit legacy WO issues if any
    const legacyImplicit = [];
    for (const wo of activeWos) {
        if (explicitIssueWoIds.has(String(wo._id))) continue;
        for (const r of (wo.jobOrderDetails?.rolls || [])) {
            const rId = r.sourceRoll?.id || r.rollId || r._id;
            if (rId && String(rId) === String(rollObjId)) {
                const qty = round3(r.consumedWeightKg ?? r.netWeight ?? r.totalQuantityKg ?? 0);
                if (qty > 0) {
                    legacyImplicit.push({
                        _id: `imp_${wo._id}`,
                        type: 'ISSUE',
                        date: wo.createdAt,
                        workOrderId: wo._id,
                        workOrderNumber: wo.workOrderNumber,
                        quantityKg: qty,
                        userName: wo.createdBy?.name || 'System',
                        reason: `Issued to ${wo.workOrderNumber} (implicit legacy)`,
                        status: 'ACTIVE'
                    });
                }
            }
        }
    }

    const combined = [
        ...legacyImplicit,
        ...movements.map((m) => ({
            _id: m._id,
            type: m.type,
            date: m.createdAt,
            workOrderId: m.workOrder?._id || m.workOrder,
            workOrderNumber: m.workOrder?.workOrderNumber || '-',
            quantityKg: round3(m.quantityKg),
            lengthM: m.lengthM,
            balanceBeforeKg: m.balanceBeforeKg,
            balanceAfterKg: m.balanceAfterKg,
            userName: m.createdBy?.name || 'System',
            reason: m.reason || '',
            status: m.status,
            supersededReason: m.supersededReason || ''
        }))
    ].sort((a, b) => new Date(a.date || 0).getTime() - new Date(b.date || 0).getTime());

    for (const ev of combined) {
        if (ev.status === 'ACTIVE') {
            const before = ev.balanceBeforeKg != null ? round3(ev.balanceBeforeKg) : runningBal;
            let after = before;
            if (ev.type === 'ISSUE') after = Math.max(0, round3(before - ev.quantityKg));
            else if (ev.type === 'RETURN') after = round3(before + ev.quantityKg);
            runningBal = after;
            events.push({ ...ev, balanceBeforeKg: before, balanceAfterKg: after });
        } else {
            events.push(ev);
        }
    }

    const { balanceKg } = await getRollCurrentStoreBalance({ tenantId, rollId: rollObjId });

    return {
        rollId: base.rollId,
        rollNo: base.rollNo,
        rollSource: base.rollSource,
        received,
        events,
        currentBalanceKg: balanceKg
    };
};

module.exports = {
    MATERIAL_VARIANCE_TOLERANCE_PERCENT,
    isRegisterTrackedRollEntry,
    getRollCurrentStoreBalance,
    createWoIssueMovementsCore,
    getWorkOrderReconciliationSummary,
    saveWoRollReconciliation,
    editOrVoidRollMovement,
    getWorkOrderMaterialTraceability,
    getSingleRollLifecycle
};
