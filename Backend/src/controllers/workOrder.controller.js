const mongoose = require('mongoose');
const WorkOrder = require('../models/workOrder.model');
const BOM = require('../models/bom.model');
const Customer = require('../models/customer.model');
const FinishedGood = require('../models/finishedGood.model');
const RawMaterial = require('../models/rawMaterial.model');
const Machine = require('../models/machine.model');
const Tenant = require('../models/tenant.model');
const SalesOrder = require('../models/salesOrder.model');
const ProductionLog = require('../models/productionLog.model');
const StockTransaction = require('../models/stockTransaction.model');
const { isTenantAdmin, checkIsSuperAdmin } = require('../middlewares/rbac.middleware');
const {
    getSoLineId,
    convertSoQtyToBags,
    doesWoMatchSoLine,
    recomputeSalesOrderProductionStatus,
    getPendingProductionLinesCore
} = require('../services/soProduction.service');
const { executeStockTransactionCore } = require('./stockTransaction.controller');
const {
    getStageProductionStatus,
    recalculateForwardStageCapsAndSync,
    getValidOperatorIds
} = require('./productionLog.controller');
const { resolveBagWeightSpec } = require('../utils/bagWeightHelper');
const { createWorkOrderApprovalRequest } = require('../services/approval.service');
const {
    ALL_STAGE_NAMES,
    STAGE_DISPLAY_NAMES,
    buildWorkOrderStages
} = require('../utils/stageRoutingHelper');
const {
    formatGsmClean,
    normalizeInkColourName,
    extractSideColourLists,
    resolveFgPrintDefaults,
    buildWorkOrderDescription
} = require('../utils/workOrderDescriptionHelper');
const { extractId, computeRollStockStatus } = require('../utils/rollStockHelper');
const {
    isRegisterTrackedRollEntry,
    createWoIssueMovementsCore,
    getWorkOrderReconciliationSummary,
    saveWoRollReconciliation,
    editOrVoidRollMovement,
    getWorkOrderMaterialTraceability,
    getSingleRollLifecycle
} = require('../services/rollMovement.service');

const resolveWorkOrderFabricColour = ({ jobOrderDetails = {}, fgDoc = null, materials = [], bomDoc = null } = {}) => {
    const cleanStr = (v) => {
        if (v === null || v === undefined) return '';
        const s = String(v).trim();
        if (!s || /^(not applicable|n\/?a|none|-|null|undefined)$/i.test(s)) return '';
        return s;
    };

    const explicit = cleanStr(jobOrderDetails?.materialColour);
    if (explicit) return explicit;

    const fgCol = cleanStr(fgDoc?.materialColour) || cleanStr(fgDoc?.color);
    if (fgCol) return fgCol;

    const collected = [];
    const seen = new Set();
    const addColour = (val) => {
        const c = cleanStr(val);
        if (!c) return;
        const key = c.toLowerCase();
        if (!seen.has(key)) {
            seen.add(key);
            collected.push(c);
        }
    };

    // Check Work Order linked raw materials (PRIMARY_FABRIC first, then others)
    const matList = Array.isArray(materials) ? materials : [];
    const sortedMats = [...matList].sort((a, b) => (a?.role === 'PRIMARY_FABRIC' ? -1 : b?.role === 'PRIMARY_FABRIC' ? 1 : 0));
    for (const m of sortedMats) {
        const rm = m?.rawMaterial && typeof m.rawMaterial === 'object' ? m.rawMaterial : null;
        if (!rm) continue;
        addColour(rm.materialColour);
        addColour(rm.color);
        if (Array.isArray(rm.colors)) rm.colors.forEach(addColour);
    }

    // Fallback to BOM raw materials if WO materials weren't populated
    if (collected.length === 0 && Array.isArray(bomDoc?.items)) {
        for (const it of bomDoc.items) {
            const rm = it?.rawMaterial && typeof it.rawMaterial === 'object' ? it.rawMaterial : null;
            if (!rm) continue;
            addColour(rm.materialColour);
            addColour(rm.color);
            if (Array.isArray(rm.colors)) rm.colors.forEach(addColour);
        }
    }

    // Fallback to assigned rolls
    if (collected.length === 0 && Array.isArray(jobOrderDetails?.rolls)) {
        for (const r of jobOrderDetails.rolls) {
            addColour(r?.color || r?.materialColour);
        }
    }

    return collected.join(', ');
};

const computeWoTargetMetrics = (targetQtyPcs, fgDoc, bomDoc = null) => {
    const targetPcs = Math.max(0, Number(targetQtyPcs || 0));
    const spec = resolveBagWeightSpec(fgDoc, bomDoc);
    const targetKg = spec?.weightKg ? Number((targetPcs * spec.weightKg).toFixed(2)) : 0;
    return {
        targetPcs,
        targetKg,
        targetWeightSource: spec?.source || null,
        isEstimatedTargetWeight: spec?.source === 'Estimated',
        bagWeightGrams: spec?.weightGrams || null,
        bagWeightKg: spec?.weightKg || null
    };
};

const enrichWorkOrderWithUnits = (woDoc, bomByFgId = null) => {
    const woObj = woDoc?.toObject ? woDoc.toObject() : { ...woDoc };
    const fgObj = woObj.finishedGood && typeof woObj.finishedGood === 'object' ? woObj.finishedGood : null;
    const fgIdStr = fgObj?._id ? String(fgObj._id) : String(woObj.finishedGood || '');
    const bomDoc = woObj.bom && typeof woObj.bom === 'object' ? woObj.bom : (bomByFgId?.get(fgIdStr) || null);
    const spec = resolveBagWeightSpec(fgObj, bomDoc);

    const targetPcs = Number(woObj.targetPcs ?? woObj.targetQuantity ?? 0);
    const targetKg = (woObj.targetKg !== undefined && woObj.targetKg !== null && Number(woObj.targetKg) > 0)
        ? Number(woObj.targetKg)
        : (spec?.weightKg ? Number((targetPcs * spec.weightKg).toFixed(2)) : 0);

    const completedPcs = Number(woObj.completedPcs ?? woObj.completedQuantity ?? 0);
    const completedKg = (woObj.completedKg !== undefined && woObj.completedKg !== null && Number(woObj.completedKg) > 0)
        ? Number(woObj.completedKg)
        : (spec?.weightKg ? Number((completedPcs * spec.weightKg).toFixed(2)) : 0);

    const balancePcs = Number(woObj.balancePcs ?? woObj.balanceQuantity ?? Math.max(0, targetPcs - completedPcs));
    const balanceKg = (woObj.balanceKg !== undefined && woObj.balanceKg !== null && (Number(woObj.balanceKg) > 0 || balancePcs === 0))
        ? Number(woObj.balanceKg)
        : Math.max(0, Number((targetKg - completedKg).toFixed(2)));

    woObj.unit = 'Bags';
    woObj.approvalStatus = woObj.approvalStatus || 'APPROVED';
    woObj.targetPcs = targetPcs;
    woObj.targetKg = targetKg;
    woObj.targetWeightSource = woObj.targetWeightSource || spec?.source || null;
    woObj.isEstimatedTargetWeight = woObj.isEstimatedTargetWeight || spec?.source === 'Estimated';
    woObj.completedPcs = completedPcs;
    woObj.completedKg = completedKg;
    woObj.balancePcs = balancePcs;
    woObj.balanceKg = balanceKg;
    woObj.avgBagWeightGrams = spec?.weightGrams || null;
    woObj.avgBagWeightKg = spec?.weightKg || null;

    const stagesArr = Array.isArray(woObj.stages) ? woObj.stages : [];
    const firstActiveOrPending = stagesArr.find((s) => s.status !== 'SKIPPED');
    const resolvedStartStage = woObj.startStage || firstActiveOrPending?.stageName || 'FLEXO_PRINTING';
    const startIdx = ALL_STAGE_NAMES.indexOf(resolvedStartStage);
    const derivedSkipped = stagesArr
        .filter((s) => {
            const idx = ALL_STAGE_NAMES.indexOf(s.stageName);
            return s.status === 'SKIPPED' && idx > startIdx;
        })
        .map((s) => s.stageName);
    woObj.startStage = resolvedStartStage;
    woObj.skippedStages = Array.isArray(woObj.skippedStages) && woObj.skippedStages.length > 0
        ? woObj.skippedStages
        : derivedSkipped;
    woObj.hasLoggedProduction = Number(woObj.completedQuantity || 0) > 0
        || stagesArr.some((s) => Number(s.completedQuantity || s.goodOutputQty || 0) > 0);
    if ((!Array.isArray(woObj.materials) || woObj.materials.length === 0) && bomDoc && Array.isArray(bomDoc.items)) {
        woObj.materials = bomDoc.items.map((it, idx) => ({
            rawMaterial: it.rawMaterial?._id || it.rawMaterial,
            role: idx === 0 ? 'PRIMARY_FABRIC' : 'ADDITIONAL',
            qtyPerBag: Number(it.quantityPerUnit || 0),
            requiredQty: Number((Number(it.quantityPerUnit || 0) * targetPcs).toFixed(3)),
            source: 'BOM',
            bomRawMaterial: null,
            note: ''
        }));
    }
    if (!woObj.jobSpec) {
        const custObj = woObj.customer && typeof woObj.customer === 'object' ? woObj.customer : null;
        woObj.jobSpec = buildWorkOrderJobSpec({
            fgDoc: fgObj,
            customerDoc: custObj,
            targetQty: targetPcs,
            targetKg,
            priority: woObj.priority,
            salesOrderNumber: woObj.salesOrderNumber,
            jobOrderDetails: woObj.jobOrderDetails,
            inksInput: woObj.inks,
            inkDetailsInput: woObj.inkDetails,
            expectedDeliveryDate: woObj.jobOrderDetails?.expectedDeliveryDate,
            orderConfirmed: woObj.jobOrderDetails?.orderConfirmed,
            materialsInput: woObj.materials,
            bomDoc
        });
    } else {
        const nextSpec = { ...woObj.jobSpec };
        let specChanged = false;
        if (nextSpec.fabric && !String(nextSpec.fabric.baseColour || '').trim()) {
            const backfilledCol = resolveWorkOrderFabricColour({
                jobOrderDetails: woObj.jobOrderDetails,
                fgDoc: fgObj,
                materials: woObj.materials,
                bomDoc
            });
            if (backfilledCol) {
                nextSpec.fabric = {
                    ...nextSpec.fabric,
                    baseColour: backfilledCol
                };
                specChanged = true;
            }
        }
        if (nextSpec.printing && nextSpec.printing.category !== 'Plain' && nextSpec.printing.printSides !== 'NONE') {
            const rebuiltSpec = buildWorkOrderJobSpec({
                fgDoc: fgObj,
                customerDoc: woObj.customer && typeof woObj.customer === 'object' ? woObj.customer : null,
                targetQty: targetPcs,
                targetKg,
                priority: woObj.priority,
                salesOrderNumber: woObj.salesOrderNumber,
                jobOrderDetails: woObj.jobOrderDetails,
                inksInput: woObj.inks,
                inkDetailsInput: woObj.inkDetails,
                expectedDeliveryDate: woObj.jobOrderDetails?.expectedDeliveryDate,
                orderConfirmed: woObj.jobOrderDetails?.orderConfirmed,
                materialsInput: woObj.materials,
                bomDoc
            });
            const existingFront = Array.isArray(nextSpec.printing.frontColourNames) ? nextSpec.printing.frontColourNames : [];
            const existingBack = Array.isArray(nextSpec.printing.backColourNames) ? nextSpec.printing.backColourNames : [];
            if ((existingFront.length === 0 && rebuiltSpec.printing.frontColourNames.length > 0)
                || (existingBack.length === 0 && rebuiltSpec.printing.backColourNames.length > 0)) {
                nextSpec.printing = {
                    ...nextSpec.printing,
                    frontColoursCount: nextSpec.printing.frontColoursCount || rebuiltSpec.printing.frontColoursCount,
                    backColoursCount: nextSpec.printing.backColoursCount || rebuiltSpec.printing.backColoursCount,
                    frontColourNames: existingFront.length > 0 ? existingFront : rebuiltSpec.printing.frontColourNames,
                    backColourNames: existingBack.length > 0 ? existingBack : rebuiltSpec.printing.backColourNames
                };
                specChanged = true;
            }
        }
        if (specChanged) {
            woObj.jobSpec = nextSpec;
        }
    }
    if (woObj.jobOrderDetails && !String(woObj.jobOrderDetails.materialColour || '').trim()) {
        const backfilledJodCol = woObj.jobSpec?.fabric?.baseColour || resolveWorkOrderFabricColour({
            jobOrderDetails: woObj.jobOrderDetails,
            fgDoc: fgObj,
            materials: woObj.materials,
            bomDoc
        });
        if (backfilledJodCol) {
            woObj.jobOrderDetails = {
                ...woObj.jobOrderDetails,
                materialColour: backfilledJodCol
            };
        }
    }
    if (!woObj.printInstructions) {
        woObj.printInstructions = {
            matter: '',
            layoutSide: '',
            layoutNote: '',
            artworkRef: '',
            artworkVersion: '',
            frontShadeRef: '',
            backShadeRef: '',
            approvalStatus: 'Pending',
            approvedBy: '',
            approvalDate: null
        };
    }
    if (!woObj.packingInstructions) {
        woObj.packingInstructions = {
            piecesPerBundle: null,
            bundlesPerBale: null,
            labelMarkingText: '',
            specialInstructions: ''
        };
    }
    if (!Array.isArray(woObj.artworkFiles)) {
        woObj.artworkFiles = [];
    }
    return woObj;
};

const resolveAndValidateWoMaterials = async ({
    tenantId,
    rawMaterialsInput,
    activeBom,
    targetQty
}) => {
    const numTarget = Math.max(0, Number(targetQty || 0));
    if (!Array.isArray(rawMaterialsInput) || rawMaterialsInput.length === 0) {
        const bomItems = Array.isArray(activeBom?.items) ? activeBom.items : [];
        return {
            materials: bomItems.map((it, idx) => {
                const qtyPerBag = Math.max(0, Number(it.quantityPerUnit || 0));
                return {
                    rawMaterial: it.rawMaterial?._id || it.rawMaterial,
                    role: idx === 0 ? 'PRIMARY_FABRIC' : 'ADDITIONAL',
                    qtyPerBag,
                    requiredQty: Number((qtyPerBag * numTarget).toFixed(3)),
                    source: 'BOM',
                    bomRawMaterial: null,
                    note: ''
                };
            })
        };
    }

    const seenIds = new Set();
    let primaryCount = 0;
    const cleaned = [];

    for (const row of rawMaterialsInput) {
        const rmId = row?.rawMaterial ? String(row.rawMaterial?._id || row.rawMaterial).trim() : '';
        if (!rmId || !mongoose.Types.ObjectId.isValid(rmId)) {
            return { error: 'Each Work Order material must reference a valid active Raw Material.' };
        }
        if (seenIds.has(rmId)) {
            return { error: 'Duplicate Raw Materials are not allowed in Work Order materials.' };
        }
        seenIds.add(rmId);

        const role = row.role === 'PRIMARY_FABRIC' ? 'PRIMARY_FABRIC' : 'ADDITIONAL';
        if (role === 'PRIMARY_FABRIC') primaryCount += 1;

        const qtyPerBag = Number(row.qtyPerBag ?? row.quantityPerUnit ?? 0);
        if (isNaN(qtyPerBag) || qtyPerBag < 0) {
            return { error: 'Quantity per bag cannot be negative.' };
        }

        const bomRmId = row.bomRawMaterial && mongoose.Types.ObjectId.isValid(String(row.bomRawMaterial))
            ? row.bomRawMaterial
            : null;

        cleaned.push({
            rawMaterial: rmId,
            role,
            qtyPerBag,
            requiredQty: Number((qtyPerBag * numTarget).toFixed(3)),
            source: row.source === 'MANUAL' ? 'MANUAL' : 'BOM',
            bomRawMaterial: bomRmId,
            note: row.note ? String(row.note).trim() : ''
        });
    }

    if (primaryCount > 1) {
        return { error: 'Only one Primary Fabric raw material is allowed per Work Order.' };
    }
    if (primaryCount === 0 && cleaned.length > 0) {
        return { error: 'A Primary Fabric raw material is required.' };
    }

    const foundRMs = await RawMaterial.find({
        _id: { $in: Array.from(seenIds) },
        tenant: tenantId,
        isActive: { $ne: false }
    }).select('_id').lean();
    if (foundRMs.length !== seenIds.size) {
        return { error: 'One or more selected Raw Materials are inactive or do not belong to your organization.' };
    }

    return { materials: cleaned };
};

const buildWorkOrderJobSpec = ({
    fgDoc = null,
    customerDoc = null,
    targetQty = 0,
    targetKg = 0,
    priority = 'MEDIUM',
    salesOrderNumber = '',
    jobOrderDetails = {},
    inksInput = [],
    inkDetailsInput = [],
    expectedDeliveryDate = null,
    orderConfirmed = false,
    materialsInput = [],
    bomDoc = null
} = {}) => {
    const jod = jobOrderDetails || {};
    const dim = fgDoc?.dimensions;
    const fgSize = dim?.width && dim?.length ? `${dim.width}x${dim.length}${dim.unit || 'cm'}` : '';
    const fgGsm = fgDoc?.fabricGSM ?? fgDoc?.gsm ?? fgDoc?.fabricGsm ?? null;
    const cat = jod.productCategory || 'Print';
    const rawSides = cat === 'Plain' ? 'NONE' : (jod.printSides || jod.printSpec?.printSides || 'BOTH');
    const sidesLabel = rawSides === 'BOTH'
        ? 'Front and Back'
        : rawSides === 'FRONT_ONLY'
            ? 'Front only'
            : rawSides === 'BACK_ONLY'
                ? 'Back only'
                : 'None';

    const normalizedInks = Array.isArray(inkDetailsInput) && inkDetailsInput.length > 0
        ? inkDetailsInput
            .map((i) => {
                const colName = normalizeInkColourName(i);
                if (!colName) return null;
                const rawSide = String(i?.side || '').toUpperCase();
                return {
                    name: colName,
                    side: ['FRONT', 'BACK', 'BOTH'].includes(rawSide) ? rawSide : ''
                };
            })
            .filter(Boolean)
        : (Array.isArray(inksInput)
            ? inksInput
                .map((i) => {
                    const colName = normalizeInkColourName(i);
                    return colName ? { name: colName, side: 'BOTH' } : null;
                })
                .filter(Boolean)
            : []);

    const { frontInks: frontInkNames, backInks: backInkNames } = extractSideColourLists(normalizedInks);
    const dedupeColourNames = (arr = []) => {
        const seen = new Set();
        const out = [];
        for (const item of arr) {
            const name = normalizeInkColourName(item);
            if (!name) continue;
            const key = name.toLowerCase();
            if (!seen.has(key)) {
                seen.add(key);
                out.push(name);
            }
        }
        return out;
    };
    const jodFrontList = Array.isArray(jod.frontColorsList) && jod.frontColorsList.length > 0
        ? jod.frontColorsList
        : (Array.isArray(jod.printSpec?.frontColorsList) ? jod.printSpec.frontColorsList : []);
    const jodBackList = Array.isArray(jod.backColorsList) && jod.backColorsList.length > 0
        ? jod.backColorsList
        : (Array.isArray(jod.printSpec?.backColorsList) ? jod.printSpec.backColorsList : []);

    const isPlainJob = cat === 'Plain' || rawSides === 'NONE';
    const allowFront = !isPlainJob && (rawSides === 'FRONT_ONLY' || rawSides === 'BOTH');
    const allowBack = !isPlainJob && (rawSides === 'BACK_ONLY' || rawSides === 'BOTH');
    const mergedFrontColourNames = allowFront ? dedupeColourNames([...jodFrontList, ...frontInkNames]) : [];
    const mergedBackColourNames = allowBack ? dedupeColourNames([...jodBackList, ...backInkNames]) : [];
    const frontCount = allowFront
        ? Number(jod.frontColours ?? jod.frontColorsQty ?? jod.printSpec?.frontColours ?? jod.printSpec?.frontColorsQty ?? mergedFrontColourNames.length ?? 0)
        : 0;
    const backCount = allowBack
        ? Number(jod.backColours ?? jod.backColorsQty ?? jod.printSpec?.backColours ?? jod.printSpec?.backColorsQty ?? mergedBackColourNames.length ?? 0)
        : 0;

    const fSizeW = jod.fabricSizeInInch?.width;
    const fSizeL = jod.fabricSizeInInch?.length;
    const fgDefaults = resolveFgPrintDefaults(fgDoc);
    const differsFromFg = Boolean(
        fgDoc && (
            cat !== fgDefaults.category ||
            rawSides !== fgDefaults.printSides ||
            (cat !== 'Plain' && (frontCount !== fgDefaults.frontColours || backCount !== fgDefaults.backColours))
        )
    );

    return {
        product: {
            code: fgDoc?.code || '',
            name: fgDoc?.name || '',
            bagType: typeof fgDoc?.category === 'object' ? (fgDoc.category?.name || '') : (fgDoc?.bagType || ''),
            shape: fgDoc?.bagShape || '',
            size: fgSize,
            gsm: formatGsmClean(fgGsm),
            capacity: fgDoc?.capacity ? `${fgDoc.capacity} Kg` : ''
        },
        fabric: {
            quality: jod.materialQualityFabric || fgDoc?.materialQualityFabric || '',
            lamination: jod.fabricLaminationType || fgDoc?.fabricLaminationType || fgDoc?.laminationType || '',
            baseColour: resolveWorkOrderFabricColour({ jobOrderDetails: jod, fgDoc, materials: materialsInput, bomDoc }),
            gsm: formatGsmClean(jod.fabricGrammage || fgGsm),
            fabricSize: (fSizeW && fSizeL) ? `${fSizeW} x ${fSizeL} inch` : ''
        },
        printing: {
            category: cat,
            printSides: rawSides,
            printSidesLabel: sidesLabel,
            frontColoursCount: frontCount,
            frontColourNames: mergedFrontColourNames,
            backColoursCount: backCount,
            backColourNames: mergedBackColourNames,
            method: cat === 'Plain' ? '' : 'Flexo',
            differsFromFg
        },
        order: {
            customerName: customerDoc?.companyName || customerDoc?.name || '',
            salesOrderNumber: salesOrderNumber || '',
            targetBags: Number(targetQty || 0),
            targetKg: Number(targetKg || 0),
            priority: priority || 'MEDIUM',
            expectedDeliveryDate: expectedDeliveryDate || null,
            orderConfirmed: Boolean(orderConfirmed)
        }
    };
};

const validatePrintAndPackingInstructions = ({ printInstructions, packingInstructions, artworkFiles }) => {
    const pi = printInstructions && typeof printInstructions === 'object' ? printInstructions : {};
    const pk = packingInstructions && typeof packingInstructions === 'object' ? packingInstructions : {};

    if (pk.piecesPerBundle !== undefined && pk.piecesPerBundle !== null && pk.piecesPerBundle !== '') {
        const n = Number(pk.piecesPerBundle);
        if (isNaN(n) || n <= 0) return { error: 'Pieces per bundle must be a positive number.' };
    }
    if (pk.bundlesPerBale !== undefined && pk.bundlesPerBale !== null && pk.bundlesPerBale !== '') {
        const n = Number(pk.bundlesPerBale);
        if (isNaN(n) || n <= 0) return { error: 'Bundles per bale must be a positive number.' };
    }

    const files = Array.isArray(artworkFiles) ? artworkFiles : [];
    if (files.length > 5) {
        return { error: 'Maximum 5 artwork files allowed.' };
    }
    for (const f of files) {
        if (!f) continue;
        const size = Number(f.size || 0);
        if (size > 10 * 1024 * 1024) {
            return { error: `Artwork file '${f.name || 'file'}' exceeds the 10 MB limit.` };
        }
        const fType = String(f.fileType || '').toLowerCase();
        const fName = String(f.name || '').toLowerCase();
        const allowed = fType.includes('pdf') || fType.includes('png') || fType.includes('jpeg') || fType.includes('jpg') || fType.includes('webp')
            || /\.(pdf|png|jpe?g|webp)$/.test(fName);
        if (fName && !allowed) {
            return { error: `Artwork file '${f.name}' must be PDF, PNG, JPG, or WEBP.` };
        }
    }

    return {
        printInstructions: {
            matter: String(pi.matter || '').trim().slice(0, 2000),
            layoutSide: ['FRONT', 'BACK', 'BOTH', 'GUSSET'].includes(pi.layoutSide) ? pi.layoutSide : '',
            layoutNote: String(pi.layoutNote || '').trim().slice(0, 500),
            artworkRef: String(pi.artworkRef || '').trim().slice(0, 150),
            artworkVersion: String(pi.artworkVersion || '').trim().slice(0, 50),
            frontShadeRef: String(pi.frontShadeRef || '').trim().slice(0, 200),
            backShadeRef: String(pi.backShadeRef || '').trim().slice(0, 200),
            approvalStatus: pi.approvalStatus === 'Approved by Customer' ? 'Approved by Customer' : 'Pending',
            approvedBy: String(pi.approvedBy || '').trim().slice(0, 150),
            approvalDate: pi.approvalDate ? new Date(pi.approvalDate) : null
        },
        packingInstructions: {
            piecesPerBundle: (pk.piecesPerBundle !== undefined && pk.piecesPerBundle !== null && pk.piecesPerBundle !== '') ? Number(pk.piecesPerBundle) : null,
            bundlesPerBale: (pk.bundlesPerBale !== undefined && pk.bundlesPerBale !== null && pk.bundlesPerBale !== '') ? Number(pk.bundlesPerBale) : null,
            labelMarkingText: String(pk.labelMarkingText || '').trim().slice(0, 500),
            specialInstructions: String(pk.specialInstructions || '').trim().slice(0, 2000)
        },
        artworkFiles: files.map((f) => ({
            name: String(f.name || '').trim(),
            size: Number(f.size || 0),
            fileType: String(f.fileType || '').trim(),
            data: f.data || ''
        }))
    };
};

/**
 * Helper function to auto-generate unique WorkOrder number per tenant & year
 */
const generateWorkOrderNumber = async (tenantId) => {
    const year = new Date().getFullYear();
    const prefix = `WO-${year}-`;

    // Find highest work order number for this tenant and current year
    const lastWorkOrder = await WorkOrder.findOne({
        tenant: tenantId,
        workOrderNumber: { $regex: `^${prefix}\\d{4}$` }
    }).sort({ workOrderNumber: -1 });

    let nextNumber = 8201; // Default starting sequence
    if (lastWorkOrder && lastWorkOrder.workOrderNumber) {
        const parts = lastWorkOrder.workOrderNumber.split('-');
        const lastSeq = parseInt(parts[2], 10);
        if (!isNaN(lastSeq)) {
            nextNumber = lastSeq + 1;
        }
    }

    const paddedSeq = String(nextNumber).padStart(4, '0');
    return `${prefix}${paddedSeq}`;
};

const validateAndResolveSalesOrderLink = async ({
    tenantId,
    salesOrderId,
    salesOrderLineId,
    customerId,
    finishedGoodId,
    targetQty,
    allowOverPlan,
    allowOverPlanReason,
    excludeWoId = null,
    user
}) => {
    const soDoc = await SalesOrder.findOne({ _id: salesOrderId, tenant: tenantId, isActive: true }).populate(
        'items.finishedGood',
        'bagWeightGms weightPerBagGrams fabricGSM gsm dimensions'
    );
    if (!soDoc) {
        return { error: 'Sales Order not found or does not belong to your organization.' };
    }
    if (!['CONFIRMED', 'READY_FOR_DISPATCH', 'PARTIALLY_DISPATCHED'].includes(soDoc.status)) {
        return { error: `Cannot link Work Order to Sales Order ${soDoc.soNumber} with status '${soDoc.status}'. Order must be CONFIRMED.` };
    }
    if (String(soDoc.customer) !== String(customerId)) {
        return { error: `Selected Customer does not match Sales Order ${soDoc.soNumber}'s customer.` };
    }

    const items = soDoc.items || [];
    let matchedIdx = -1;
    if (salesOrderLineId) {
        matchedIdx = items.findIndex(
            (it, idx) =>
                (it._id && String(it._id) === String(salesOrderLineId)) ||
                getSoLineId(it, idx) === String(salesOrderLineId) ||
                String(idx) === String(salesOrderLineId)
        );
    }

    // Fallback 1: If SO has exactly one line, use it
    if (matchedIdx === -1 && items.length === 1) {
        matchedIdx = 0;
    }

    // Fallback 2: Match by finishedGoodId only when it uniquely identifies one line
    if (matchedIdx === -1 && finishedGoodId) {
        const fgMatches = items
            .map((it, idx) => ({ idx, fgId: String(it.finishedGood?._id || it.finishedGood || '') }))
            .filter((x) => x.fgId === String(finishedGoodId));
        if (fgMatches.length === 1) {
            matchedIdx = fgMatches[0].idx;
        }
    }

    if (matchedIdx === -1) {
        console.error('[SO Line Lookup Failed]', {
            soNumber: soDoc.soNumber,
            salesOrderId: String(soDoc._id),
            sentLineId: salesOrderLineId || null,
            sentFinishedGoodId: finishedGoodId || null,
            availableLineIds: items.map((it, idx) => ({ idx, _id: it._id ? String(it._id) : null, fgId: String(it.finishedGood?._id || it.finishedGood || '') }))
        });
        return {
            error: `Selected line item (${salesOrderLineId || 'none'}) was not found on Sales Order ${soDoc.soNumber}.`
        };
    }

    const matchedLine = items[matchedIdx];
    const lineFgId = String(matchedLine.finishedGood?._id || matchedLine.finishedGood);
    if (lineFgId !== String(finishedGoodId)) {
        return { error: `Finished Bag Specification does not match the selected line item on ${soDoc.soNumber}.` };
    }

    const resolvedLineId = getSoLineId(matchedLine, matchedIdx);

    const existingWOs = await WorkOrder.find({
        tenant: tenantId,
        salesOrder: soDoc._id,
        status: { $ne: 'CANCELLED' },
        approvalStatus: { $ne: 'REJECTED' },
        isActive: true,
        ...(excludeWoId ? { _id: { $ne: excludeWoId } } : {})
    }).select('salesOrderLineId finishedGood targetQuantity targetPcs').lean();

    const alreadyPlanned = existingWOs
        .filter((wo) => doesWoMatchSoLine(wo, matchedLine, matchedIdx))
        .reduce((sum, wo) => sum + Number(wo.targetPcs ?? wo.targetQuantity ?? 0), 0);

    const conv = convertSoQtyToBags(matchedLine.quantity, matchedLine.unit, matchedLine.finishedGood);
    if (conv.hasConversion && conv.convertedBags !== null) {
        const remainingToPlan = Math.max(0, Number((conv.convertedBags - alreadyPlanned).toFixed(3)));
        if (Number(targetQty) > remainingToPlan) {
            const isAdminUser = (await isTenantAdmin(user)) || checkIsSuperAdmin(user);
            if (!(allowOverPlan === true && isAdminUser && String(allowOverPlanReason || '').trim().length > 0)) {
                return {
                    error: `Target quantity (${targetQty}) exceeds remaining-to-plan quantity (${remainingToPlan}) for ${soDoc.soNumber}.`
                };
            }
        }
    }

    return {
        soDoc,
        resolvedLineId
    };
};

/**
 * @desc    Create a new Work Order and automatically consume raw materials from BOM
 * @route   POST /api/work-orders
 * @access  Private (PRODUCTION:CREATE permission)
 */
const createWorkOrder = async (req, res) => {
    let session = null;
    let useTransaction = true;

    try {
        const rawTenantId = req.user?.tenant;
        const tenantId = rawTenantId ? (typeof rawTenantId === 'object' ? String(rawTenantId._id || rawTenantId.id || rawTenantId) : String(rawTenantId)) : null;

        if (!tenantId) {
            return res.status(403).json({
                success: false,
                message: 'Tenant context is missing or invalid. Please log in again.'
            });
        }

        delete req.body.tenant;
        delete req.body.completedQuantity;
        delete req.body.workOrderNumber;
        delete req.body.stages;
        delete req.body.selectedStages;
        delete req.body.approvalStatus;
        delete req.body.approvedBy;
        delete req.body.approvedAt;
        delete req.body.rejectedBy;
        delete req.body.rejectedAt;
        delete req.body.rejectionReason;
        delete req.body.createdBy;

        const {
            customer,
            finishedGood,
            targetQuantity,
            priority,
            assignedMachine,
            startStage,
            skippedStages,
            materials: rawMaterialsInput,
            inkDetails: rawInkDetails,
            printInstructions: rawPrintInstructions,
            packingInstructions: rawPackingInstructions,
            artworkFiles: rawArtworkFiles,
            salesOrderId,
            salesOrder,
            salesOrderLineId,
            allowOverPlan,
            allowOverPlanReason,
            jobOrderDetails: incomingJobDetails
        } = req.body;

        // 1. Basic Validation
        if (!customer || !finishedGood || !targetQuantity || Number(targetQuantity) <= 0) {
            return res.status(400).json({
                success: false,
                message: 'Please provide customer, finishedGood, and a valid positive targetQuantity (>0).'
            });
        }

        const numTargetQty = Number(targetQuantity);
        if (!Number.isInteger(numTargetQty)) {
            return res.status(400).json({
                success: false,
                message: 'Target quantity in Bags must be a whole number (integer).'
            });
        }
        const requestedSoId = salesOrderId || salesOrder || null;

        let linkedSoDoc = null;
        let resolvedSoLineId = null;
        if (requestedSoId) {
            const linkCheck = await validateAndResolveSalesOrderLink({
                tenantId,
                salesOrderId: requestedSoId,
                salesOrderLineId,
                customerId: customer,
                finishedGoodId: finishedGood,
                targetQty: numTargetQty,
                allowOverPlan: Boolean(allowOverPlan),
                allowOverPlanReason,
                user: req.user
            });
            if (linkCheck.error) {
                return res.status(400).json({ success: false, message: linkCheck.error });
            }
            linkedSoDoc = linkCheck.soDoc;
            resolvedSoLineId = linkCheck.resolvedLineId;
        }

        // 2. Validate tenant-ownership of referenced models
        const customerDoc = await Customer.findOne({ _id: customer, tenant: tenantId });
        if (!customerDoc) {
            return res.status(400).json({
                success: false,
                message: 'Customer does not exist or does not belong to your organization.'
            });
        }

        const fgDoc = await FinishedGood.findOne({ _id: finishedGood, tenant: tenantId });
        if (!fgDoc) {
            return res.status(400).json({
                success: false,
                message: 'Finished Good does not exist or does not belong to your organization.'
            });
        }

        if (assignedMachine) {
            const machineDoc = await Machine.findOne({ _id: assignedMachine, tenant: tenantId });
            if (!machineDoc) {
                return res.status(400).json({
                    success: false,
                    message: 'Assigned machine does not exist or does not belong to your organization.'
                });
            }
        }

        // 3. Auto-resolve active/default BOM for this finishedGood
        let activeBom = null;
        if (req.body.bom) {
            activeBom = await BOM.findOne({ _id: req.body.bom, finishedGood, tenant: tenantId, isActive: true });
        }

        if (!activeBom) {
            // Priority 1: Check for isDefault: true
            activeBom = await BOM.findOne({ finishedGood, tenant: tenantId, isActive: true, isDefault: true });
        }

        if (!activeBom) {
            // Priority 2: Fallback to active BOMs
            const activeBoms = await BOM.find({ finishedGood, tenant: tenantId, isActive: true }).sort({ createdAt: -1 });
            if (activeBoms.length === 1) {
                activeBom = activeBoms[0];
            } else if (activeBoms.length > 1) {
                console.error(`[BOM AUTO-RESOLVE WARNING] Multiple active BOMs (${activeBoms.length}) found for FinishedGood '${fgDoc.name}' (${finishedGood}) with no default set. Auto-using latest BOM.`);
                activeBom = activeBoms[0];
            }
        }

        if (!activeBom) {
            return res.status(400).json({
                success: false,
                message: `No active Bill of Materials (BOM) found for Finished Good '${fgDoc.name}'. Please configure a BOM.`
            });
        }

        // 4. Fetch Tenant production settings fresh from database & setup 8 pipeline stages
        const tenantDoc = await Tenant.findById(tenantId).lean();
        const isAdminUser = (await isTenantAdmin(req.user)) || checkIsSuperAdmin(req.user);
        const isAutoApproved = tenantDoc?.approvalSettings?.autoApproveWorkOrdersByApprover === true && isAdminUser;

        const workOrderNumber = await generateWorkOrderNumber(tenantId);
        const now = new Date();

        const routingPlan = buildWorkOrderStages({
            tenantDoc,
            startStage,
            skippedStages,
            assignedMachine: assignedMachine || null,
            isAutoApproved,
            now
        });
        if (routingPlan.error) {
            return res.status(400).json({
                success: false,
                message: routingPlan.error
            });
        }

        if (assignedMachine) {
            const machineDoc = await Machine.findOne({ _id: assignedMachine, tenant: tenantId }).select('name code productionStages').lean();
            if (!machineDoc) {
                return res.status(400).json({
                    success: false,
                    message: 'Assigned Machine not found or does not belong to your organization.'
                });
            }
            if (Array.isArray(machineDoc.productionStages) && machineDoc.productionStages.length > 0 && !machineDoc.productionStages.includes(routingPlan.startStage)) {
                return res.status(400).json({
                    success: false,
                    message: `Selected machine '${machineDoc.name}' is not mapped to start stage '${STAGE_DISPLAY_NAMES[routingPlan.startStage] || routingPlan.startStage}'.`
                });
            }
        }

        const stages = routingPlan.stages;

        console.log(`🏭 [WORK ORDER CREATE] Tenant: ${tenantId} | startStage: ${routingPlan.startStage} | skipped: ${routingPlan.skippedStages.join(',') || 'None'} | autoApproved: ${isAutoApproved}`);

        // 5. Setup Mongoose session for atomic WorkOrder creation (+ Stock Consumption only when auto-approved)
        try {
            session = await mongoose.startSession();
            session.startTransaction();
        } catch (sessionErr) {
            useTransaction = false; // Fallback for standalone MongoDB
        }

        const sessionOption = useTransaction ? { session } : {};
        const createdStockTransactions = [];

        const materialsPlan = await resolveAndValidateWoMaterials({
            tenantId,
            rawMaterialsInput,
            activeBom,
            targetQty: numTargetQty
        });
        if (materialsPlan.error) {
            return res.status(400).json({ success: false, message: materialsPlan.error });
        }
        const resolvedMaterials = materialsPlan.materials;
        const primaryMaterialEntry = resolvedMaterials.find((m) => m.role === 'PRIMARY_FABRIC') || resolvedMaterials[0] || null;
        const primaryRawMaterialId = primaryMaterialEntry?.rawMaterial ? String(primaryMaterialEntry.rawMaterial) : null;

        // Step B: Build optional Job Order / Job Card details with full Roll Traceability & FIFO auto-allocation
        const rawJobDetails = incomingJobDetails || {};
        const resolvedFabricColour = resolveWorkOrderFabricColour({
            jobOrderDetails: rawJobDetails,
            fgDoc,
            materials: resolvedMaterials,
            bomDoc: activeBom
        });
        const rawIncomingDesc = req.body.description || rawJobDetails.description || req.body.remarks || rawJobDetails.remarks || '';
        const fgDimStr = fgDoc?.dimensions?.width && fgDoc?.dimensions?.length
            ? `${fgDoc.dimensions.width} x ${fgDoc.dimensions.length} ${fgDoc.dimensions.unit || 'cm'}`
            : '';
        const incomingDescription = String(rawIncomingDesc).trim()
            ? rawIncomingDesc
            : buildWorkOrderDescription({
                fgName: fgDoc?.name || fgDoc?.code || '',
                fgSize: fgDimStr,
                fgGsm: fgDoc?.fabricGSM ?? fgDoc?.gsm ?? fgDoc?.fabricGsm ?? '',
                materialQualityFabric: rawJobDetails.materialQualityFabric || fgDoc?.materialQualityFabric || '',
                fabricLaminationType: rawJobDetails.fabricLaminationType || fgDoc?.fabricLaminationType || fgDoc?.laminationType || '',
                materialColour: resolvedFabricColour,
                fabricGrammage: rawJobDetails.fabricGrammage || '',
                fabricWidthInch: rawJobDetails.fabricSizeInInch?.width || '',
                fabricLengthInch: rawJobDetails.fabricSizeInInch?.length || '',
                productCategory: rawJobDetails.productCategory || 'Print',
                printSides: rawJobDetails.printSides || rawJobDetails.printSpec?.printSides || 'BOTH',
                frontColours: rawJobDetails.frontColours ?? rawJobDetails.printSpec?.frontColours ?? 0,
                backColours: rawJobDetails.backColours ?? rawJobDetails.printSpec?.backColours ?? 0,
                frontColorsList: rawJobDetails.frontColorsList || rawJobDetails.printSpec?.frontColorsList || [],
                backColorsList: rawJobDetails.backColorsList || rawJobDetails.printSpec?.backColorsList || [],
                inkDetails: rawInkDetails,
                targetBags: numTargetQty,
                targetKg: targetMetrics.targetKg
            });
        const incomingRemarks = req.body.remarks || rawJobDetails.remarks || incomingDescription || '';

        // Fetch all inward GRN rolls for this tenant to cross-reference inward traceability
        const GRN = require('../models/grn.model');
        const grns = await GRN.find({
            tenant: tenantId,
            'rolls.0': { $exists: true }
        })
            .populate('purchaseOrder', 'poNumber')
            .populate('supplier', 'name code')
            .populate('items.rawMaterial', 'name code category uom')
            .sort({ receivedDate: 1, createdAt: 1 })
            .lean();

        // Build roll lookup map from inward GRNs
        const grnRollMap = {};
        for (const grn of grns) {
            const poNum = grn.purchaseOrder?.poNumber || grn.poNumber || '';
            const suppName = grn.supplier?.name || '';
            const rawMat = grn.items?.[0]?.rawMaterial;
            const matName = rawMat?.name || 'Woven Fabric Roll';
            const matCode = rawMat?.code || '';

            for (const r of (grn.rolls || [])) {
                const rId = String(r._id);
                const rNum = String(r.rollNumber || '').trim().toUpperCase();
                const rollMeta = {
                    rollId: r._id,
                    rollNumber: r.rollNumber,
                    grnId: grn._id,
                    grnNumber: grn.grnNumber,
                    poNumber: poNum,
                    supplierName: suppName,
                    materialName: matName,
                    materialCode: matCode,
                    receivedDate: grn.receivedDate,
                    fabricLength: Number(r.fabricLength || 0),
                    width: r.width,
                    grossWeight: r.grossWeight,
                    netWeight: r.netWeight,
                    totalQuantityKg: r.totalQuantityKg,
                    totalQuantityPcs: r.totalQuantityPcs,
                    isDamaged: Boolean(r.isDamaged || r.status === 'DAMAGED' || r.condition === 'DAMAGED')
                };
                grnRollMap[rId] = rollMeta;
                if (rNum) grnRollMap[rNum] = rollMeta;
            }
        }

        // Also include manual FabricRoll records in lookup map
        const FabricRoll = require('../models/fabricRoll.model');
        const manualRolls = await FabricRoll.find({ tenant: tenantId, isDeleted: { $ne: true }, isActive: { $ne: false } })
            .populate('rawMaterial', 'name code')
            .populate('supplier', 'name code')
            .populate('grn', 'grnNumber')
            .lean();
        for (const mr of manualRolls) {
            if (!mr.rollNo || mr.netWeightKg == null) continue;
            const rId = String(mr._id);
            const rNum = String(mr.rollNo || '').trim().toUpperCase();
            const rollMeta = {
                rollId: mr._id,
                sourceType: 'FABRIC_ROLL',
                rollNumber: mr.rollNo,
                grnId: mr.grn?._id || mr.grn || null,
                grnNumber: mr.grn?.grnNumber || mr.grnNumber || '',
                poNumber: '',
                supplierName: mr.supplier?.name || '',
                materialName: mr.rawMaterial?.name || 'Woven Fabric Roll',
                materialCode: mr.rawMaterial?.code || '',
                receivedDate: mr.receivedDate || mr.createdAt,
                fabricLength: Number(mr.lengthM || 0),
                width: mr.widthIn,
                grossWeight: mr.grossWeightKg,
                netWeight: mr.netWeightKg,
                totalQuantityKg: mr.netWeightKg,
                totalQuantityPcs: null,
                isDamaged: mr.status === 'DAMAGED' || mr.status === 'SCRAPPED'
            };
            grnRollMap[rId] = rollMeta;
            if (rNum && !grnRollMap[rNum]) grnRollMap[rNum] = rollMeta;
        }

        // Fetch active Work Orders to determine currently used meters & weight per roll
        const activeWorkOrders = await WorkOrder.find({
            tenant: tenantId,
            status: { $ne: 'CANCELLED' },
            approvalStatus: { $ne: 'REJECTED' },
            'jobOrderDetails.rolls.0': { $exists: true }
        })
            .select('workOrderNumber jobOrderDetails.rolls')
            .lean();

        const consumptionMap = {};
        const consumptionWeightMap = {};
        for (const wo of activeWorkOrders) {
            const woRolls = wo.jobOrderDetails?.rolls || [];
            for (const r of woRolls) {
                const consumed = Number(r.consumedLength != null ? r.consumedLength : (r.fabricLength != null ? r.fabricLength : (r.length != null ? r.length : 0))) || 0;
                const consumedWt = Number(r.consumedWeightKg != null ? r.consumedWeightKg : (r.netWeight != null ? r.netWeight : 0)) || 0;
                const idRef = r.sourceRoll?.id || r.rollId || r._id;
                if (idRef) {
                    const idKey = String(idRef);
                    consumptionMap[idKey] = (consumptionMap[idKey] || 0) + consumed;
                    consumptionWeightMap[idKey] = (consumptionWeightMap[idKey] || 0) + consumedWt;
                }
                if (r.rollNumber || r.rollNo) {
                    const numKey = String(r.rollNumber || r.rollNo).trim().toUpperCase();
                    consumptionMap[numKey] = (consumptionMap[numKey] || 0) + consumed;
                    consumptionWeightMap[numKey] = (consumptionWeightMap[numKey] || 0) + consumedWt;
                }
            }
        }

        let finalAllocatedRolls = [];
        const rawRollsInput = Array.isArray(rawJobDetails.rolls)
            ? rawJobDetails.rolls.filter(r => r && (r.rollNumber || r.rollNo || r.rollId || r._id) && String(r.rollNumber || r.rollNo || '').trim())
            : [];

        if (rawRollsInput.length > 0) {
            // Case A: User explicitly picked / entered rolls manually
            for (const r of rawRollsInput) {
                const idKey = r.sourceRoll?.id ? String(r.sourceRoll.id) : (r.rollId ? String(r.rollId) : (r._id ? String(r._id) : ''));
                const numKey = String(r.rollNumber || r.rollNo || '').trim().toUpperCase();
                const matched = (idKey && grnRollMap[idKey]) || (numKey && grnRollMap[numKey]) || null;

                const originalLength = Number(matched?.fabricLength || r.fabricLength || r.length || 0);
                const rollNetWeight = Number(matched?.netWeight || r.netWeight || 0);
                const rollGrossWeight = Number(matched?.grossWeight || r.grossWeight || 0);
                const previouslyUsed = (idKey && consumptionMap[idKey]) || (numKey && consumptionMap[numKey]) || 0;
                const previouslyUsedWt = (idKey && consumptionWeightMap[idKey]) || (numKey && consumptionWeightMap[numKey]) || 0;

                let remainingMetersBefore = Math.max(0, originalLength - previouslyUsed);
                let remainingWeightBefore = Math.max(0, (rollNetWeight || Number(matched?.totalQuantityKg || 0)) - previouslyUsedWt);

                if (matched) {
                    const stockInfo = computeRollStockStatus({
                        originalMeters: matched.fabricLength,
                        usedMeters: previouslyUsed,
                        originalWeightKg: matched.netWeight || matched.totalQuantityKg || 0,
                        usedWeightKg: previouslyUsedWt,
                        isDamaged: Boolean(matched.isDamaged)
                    });
                    if (stockInfo.stockStatus === 'OUT_OF_STOCK' || stockInfo.stockStatus === 'DAMAGED') {
                        return res.status(400).json({
                            success: false,
                            message: `Roll ${matched.rollNumber || r.rollNumber || r.rollNo} cannot be issued (${stockInfo.stockStatus === 'DAMAGED' ? 'Damaged' : 'Out of stock'}): ${stockInfo.statusReason}`
                        });
                    }
                    if (!stockInfo.lengthNotRecorded && stockInfo.remainingMeters != null) {
                        remainingMetersBefore = stockInfo.remainingMeters;
                        const requestedM = Number(r.consumedLength != null ? r.consumedLength : (r.fabricLength != null ? r.fabricLength : (r.length != null ? r.length : remainingMetersBefore)));
                        if (requestedM > remainingMetersBefore + 0.01) {
                            return res.status(400).json({
                                success: false,
                                message: `Roll ${matched.rollNumber || r.rollNumber || r.rollNo} has only ${remainingMetersBefore} m remaining; cannot issue ${requestedM} m.`
                            });
                        }
                    }
                    remainingWeightBefore = stockInfo.remainingWeightKg;
                    const requestedKg = Number(r.consumedWeightKg != null ? r.consumedWeightKg : (r.netWeight != null ? r.netWeight : (r.totalQuantityKg != null ? r.totalQuantityKg : 0)));
                    if (remainingWeightBefore > 0 && requestedKg > remainingWeightBefore + 0.01) {
                        return res.status(400).json({
                            success: false,
                            message: `Roll ${matched.rollNumber || r.rollNumber || r.rollNo} has only ${remainingWeightBefore} Kg remaining; cannot issue ${requestedKg} Kg.`
                        });
                    }
                }

                const m = matched || {};
                const consumedMeters = Number(r.consumedLength != null ? r.consumedLength : (r.fabricLength != null ? r.fabricLength : (r.length != null ? r.length : (remainingMetersBefore > 0 ? remainingMetersBefore : originalLength))));
                const consumedWeight = originalLength > 0 && rollNetWeight > 0
                    ? Number(((consumedMeters / originalLength) * rollNetWeight).toFixed(2))
                    : (r.consumedWeightKg != null ? Number(r.consumedWeightKg) : (r.netWeight != null ? Number(r.netWeight) : null));

                finalAllocatedRolls.push({
                    _id: r._id && mongoose.isValidObjectId(r._id) ? r._id : undefined,
                    rollId: m.rollId || (r.rollId && mongoose.isValidObjectId(r.rollId) ? r.rollId : (r._id && mongoose.isValidObjectId(r._id) ? r._id : null)),
                    sourceRoll: {
                        id: m.rollId || (r.rollId && mongoose.isValidObjectId(r.rollId) ? r.rollId : null),
                        source: m.rollId ? (m.sourceType || 'GRN') : 'MANUAL'
                    },
                    rollNumber: String(m.rollNumber || r.rollNumber || r.rollNo || '').trim().slice(0, 50),
                    materialName: m.materialName || r.materialName || 'Woven Fabric Roll',
                    materialCode: m.materialCode || r.materialCode || '',
                    grnId: m.grnId || null,
                    grnNumber: m.grnNumber || r.grnNumber || '',
                    poNumber: m.poNumber || r.poNumber || '',
                    supplierName: m.supplierName || r.supplierName || '',
                    consumedLength: consumedMeters,
                    consumedWeightKg: consumedWeight,
                    remainingMeters: originalLength > 0 ? Math.max(0, remainingMetersBefore - consumedMeters) : null,
                    usedMeters: previouslyUsed + consumedMeters,
                    fabricLength: originalLength || null,
                    width: r.width != null ? Number(r.width) : (m.width != null ? Number(m.width) : null),
                    grossWeight: rollGrossWeight || null,
                    netWeight: rollNetWeight || null,
                    totalQuantityKg: r.totalQuantityKg != null ? Number(r.totalQuantityKg) : (m.totalQuantityKg != null ? Number(m.totalQuantityKg) : null),
                    totalQuantityPcs: r.totalQuantityPcs != null ? Number(r.totalQuantityPcs) : (m.totalQuantityPcs != null ? Number(m.totalQuantityPcs) : null),
                    fifoOverride: Boolean(r.fifoOverride)
                });
            }
        } else {
            // Case B: No rolls specified -> FIFO Auto-Allocation from oldest received GRN rolls
            let neededMeters = 0;
            for (const item of resolvedMaterials) {
                const reqQty = Number(item.requiredQty || 0);
                neededMeters = Math.max(neededMeters, reqQty);
            }
            if (neededMeters <= 0) {
                neededMeters = numTargetQty;
            }

            let remainingToAllocate = neededMeters;
            for (const grn of grns) {
                if (remainingToAllocate <= 0) break;
                const poNum = grn.purchaseOrder?.poNumber || grn.poNumber || '';
                const suppName = grn.supplier?.name || '';
                const rawMat = grn.items?.[0]?.rawMaterial;
                const grnRmId = rawMat?._id ? String(rawMat._id) : (rawMat ? String(rawMat) : null);
                if (primaryRawMaterialId && grnRmId && grnRmId !== primaryRawMaterialId) continue;
                const matName = rawMat?.name || 'Woven Fabric Roll';
                const matCode = rawMat?.code || '';

                for (const r of (grn.rolls || [])) {
                    if (remainingToAllocate <= 0) break;
                    const rIdStr = String(r._id);
                    const rNumStr = String(r.rollNumber || '').trim().toUpperCase();
                    const totalMeters = Number(r.fabricLength || 0);
                    if (totalMeters <= 0) continue;

                    const previouslyUsed = consumptionMap[rIdStr] || consumptionMap[rNumStr] || 0;
                    const availableRemaining = Math.max(0, totalMeters - previouslyUsed);

                    if (availableRemaining > 0) {
                        const allocateFromThisRoll = Math.min(availableRemaining, remainingToAllocate);
                        const rollNetWeight = Number(r.netWeight || 0);
                        const consumedWeight = totalMeters > 0 && rollNetWeight > 0 ? Number(((allocateFromThisRoll / totalMeters) * rollNetWeight).toFixed(2)) : null;

                        finalAllocatedRolls.push({
                            rollId: r._id,
                            rollNumber: r.rollNumber,
                            materialName: matName,
                            materialCode: matCode,
                            grnId: grn._id,
                            grnNumber: grn.grnNumber,
                            poNumber: poNum,
                            supplierName: suppName,
                            consumedLength: allocateFromThisRoll,
                            consumedWeightKg: consumedWeight,
                            remainingMeters: availableRemaining - allocateFromThisRoll,
                            usedMeters: previouslyUsed + allocateFromThisRoll,
                            fabricLength: totalMeters,
                            width: r.width != null ? Number(r.width) : null,
                            grossWeight: r.grossWeight != null ? Number(r.grossWeight) : null,
                            netWeight: rollNetWeight || null,
                            totalQuantityKg: r.totalQuantityKg != null ? Number(r.totalQuantityKg) : null,
                            totalQuantityPcs: r.totalQuantityPcs != null ? Number(r.totalQuantityPcs) : null
                        });

                        remainingToAllocate -= allocateFromThisRoll;
                        consumptionMap[rIdStr] = (consumptionMap[rIdStr] || 0) + allocateFromThisRoll;
                        if (rNumStr) consumptionMap[rNumStr] = (consumptionMap[rNumStr] || 0) + allocateFromThisRoll;
                    }
                }
            }
        }

        const jobOrderDetails = {
            rolls: finalAllocatedRolls,
            orderDate: rawJobDetails.orderDate ? new Date(rawJobDetails.orderDate) : new Date(),
            productCategory: rawJobDetails.productCategory || 'Print',
            printSpec: rawJobDetails.printSpec || {
                printSides: rawJobDetails.printSides || (rawJobDetails.productCategory === 'Plain' ? 'NONE' : 'BOTH'),
                frontColours: Number(rawJobDetails.frontColours) || 0,
                backColours: Number(rawJobDetails.backColours) || 0
            },
            printSides: rawJobDetails.printSides || rawJobDetails.printSpec?.printSides || '',
            frontColours: rawJobDetails.frontColours !== undefined ? Number(rawJobDetails.frontColours) : (rawJobDetails.printSpec?.frontColours || 0),
            backColours: rawJobDetails.backColours !== undefined ? Number(rawJobDetails.backColours) : (rawJobDetails.printSpec?.backColours || 0),
            jobDescriptionPrintColours: rawJobDetails.jobDescriptionPrintColours || '',
            jobDescriptionPrintSide: rawJobDetails.jobDescriptionPrintSide || '',
            materialQualityFabric: rawJobDetails.materialQualityFabric || '',
            fabricLaminationType: rawJobDetails.fabricLaminationType || '',
            materialColour: rawJobDetails.materialColour || resolvedFabricColour || '',
            printingColour: rawJobDetails.printingColour || '',
            fabricGrammage: rawJobDetails.fabricGrammage || '',
            bagWeightGms: rawJobDetails.bagWeightGms !== undefined && rawJobDetails.bagWeightGms !== '' && rawJobDetails.bagWeightGms !== null
                ? Number(rawJobDetails.bagWeightGms)
                : null,
            fabricAverage: rawJobDetails.fabricAverage || '',
            fabricSizeInInch: {
                width: rawJobDetails.fabricSizeInInch?.width !== undefined && rawJobDetails.fabricSizeInInch?.width !== '' && rawJobDetails.fabricSizeInInch?.width !== null
                    ? Number(rawJobDetails.fabricSizeInInch.width)
                    : null,
                length: rawJobDetails.fabricSizeInInch?.length !== undefined && rawJobDetails.fabricSizeInInch?.length !== '' && rawJobDetails.fabricSizeInInch?.length !== null
                    ? Number(rawJobDetails.fabricSizeInInch.length)
                    : null
            },
            customerContactNumber: rawJobDetails.customerContactNumber || '',
            contactPersonName: rawJobDetails.contactPersonName || '',
            contactPersonDesignation: rawJobDetails.contactPersonDesignation || '',
            totalOrderQuantity: rawJobDetails.totalOrderQuantity !== undefined && rawJobDetails.totalOrderQuantity !== '' && rawJobDetails.totalOrderQuantity !== null
                ? Number(rawJobDetails.totalOrderQuantity)
                : null,
            totalOrderQuantityUnit: rawJobDetails.totalOrderQuantityUnit || 'Pcs',
            orderConfirmed: Boolean(rawJobDetails.orderConfirmed),
            expectedDeliveryDate: rawJobDetails.expectedDeliveryDate ? new Date(rawJobDetails.expectedDeliveryDate) : null,
            purchaseOrderFiles: Array.isArray(rawJobDetails.purchaseOrderFiles)
                ? rawJobDetails.purchaseOrderFiles.slice(0, 5).map(f => ({
                    name: f.name || '',
                    size: Number(f.size || 0),
                    fileType: f.fileType || '',
                    data: f.data || ''
                }))
                : [],
            description: incomingDescription,
            remarks: incomingRemarks
        };

        // Step C: Create WorkOrder document (always store target in Bags and compute Kg server-side)
        const targetMetrics = computeWoTargetMetrics(numTargetQty, fgDoc, activeBom);
        const instrCheck = validatePrintAndPackingInstructions({
            printInstructions: rawPrintInstructions,
            packingInstructions: rawPackingInstructions,
            artworkFiles: rawArtworkFiles
        });
        if (instrCheck.error) {
            return res.status(400).json({ success: false, message: instrCheck.error });
        }

        const cleanedInkDetails = Array.isArray(rawInkDetails)
            ? rawInkDetails
                .map((i) => {
                    const colName = normalizeInkColourName(i);
                    if (!colName) return null;
                    const rawSide = String(i?.side || '').toUpperCase();
                    return {
                        name: colName,
                        side: ['FRONT', 'BACK', 'BOTH'].includes(rawSide) ? rawSide : ''
                    };
                })
                .filter(Boolean)
            : [];
        const cleanedInksArr = cleanedInkDetails.length > 0
            ? cleanedInkDetails.map((i) => i.name)
            : (Array.isArray(req.body.inks) ? req.body.inks.filter(Boolean) : (Array.isArray(req.body.inksRequired) ? req.body.inksRequired : []));

        const builtJobSpec = buildWorkOrderJobSpec({
            fgDoc,
            customerDoc,
            targetQty: numTargetQty,
            targetKg: targetMetrics.targetKg,
            priority: priority || 'MEDIUM',
            salesOrderNumber: linkedSoDoc ? linkedSoDoc.soNumber : '',
            jobOrderDetails,
            inksInput: cleanedInksArr,
            inkDetailsInput: cleanedInkDetails,
            expectedDeliveryDate: jobOrderDetails.expectedDeliveryDate,
            orderConfirmed: jobOrderDetails.orderConfirmed,
            materialsInput: resolvedMaterials,
            bomDoc: activeBom
        });

        const woDocs = await WorkOrder.create([{
            tenant: tenantId,
            workOrderNumber,
            description: incomingDescription,
            remarks: incomingRemarks,
            customer,
            salesOrder: linkedSoDoc ? linkedSoDoc._id : null,
            salesOrderLineId: resolvedSoLineId,
            salesOrderNumber: linkedSoDoc ? linkedSoDoc.soNumber : '',
            allowOverPlanReason: allowOverPlan && allowOverPlanReason ? String(allowOverPlanReason).trim() : '',
            finishedGood,
            bom: activeBom._id,
            materials: resolvedMaterials,
            targetQuantity: numTargetQty,
            targetPcs: targetMetrics.targetPcs,
            targetKg: targetMetrics.targetKg,
            targetWeightSource: targetMetrics.targetWeightSource,
            isEstimatedTargetWeight: targetMetrics.isEstimatedTargetWeight,
            unit: 'Bags',
            completedQuantity: 0,
            completedPcs: 0,
            completedKg: 0,
            balanceQuantity: numTargetQty,
            balancePcs: targetMetrics.targetPcs,
            balanceKg: targetMetrics.targetKg,
            priority: priority || 'MEDIUM',
            status: isAutoApproved ? 'IN_PROGRESS' : 'PENDING',
            approvalStatus: isAutoApproved ? 'APPROVED' : 'PENDING_APPROVAL',
            createdBy: req.user._id || req.user.id,
            approvedBy: isAutoApproved ? (req.user._id || req.user.id) : null,
            approvedAt: isAutoApproved ? now : null,
            assignedMachine: assignedMachine || null,
            assignedOperators: Array.isArray(req.body.assignedOperators) ? req.body.assignedOperators.filter(Boolean) : (Array.isArray(rawJobDetails.assignedOperators) ? rawJobDetails.assignedOperators.filter(Boolean) : []),
            startStage: routingPlan.startStage,
            skippedStages: routingPlan.skippedStages,
            stages,
            jobOrderDetails: {
                ...jobOrderDetails,
                totalOrderQuantityUnit: rawJobDetails.totalOrderQuantityUnit || 'Bags',
                assignedOperators: Array.isArray(req.body.assignedOperators) ? req.body.assignedOperators.filter(Boolean) : (Array.isArray(rawJobDetails.assignedOperators) ? rawJobDetails.assignedOperators.filter(Boolean) : [])
            },
            inks: cleanedInksArr,
            inkDetails: cleanedInkDetails,
            jobSpec: builtJobSpec,
            printInstructions: instrCheck.printInstructions,
            packingInstructions: instrCheck.packingInstructions,
            artworkFiles: instrCheck.artworkFiles,
            isActive: true
        }], sessionOption);

        const workOrder = woDocs[0];

        // Step A (Atomic): Consume raw materials & create ISSUE RollMovement rows ONLY when auto-approved
        if (isAutoApproved) {
            const registerRolls = finalAllocatedRolls.filter((r) => isRegisterTrackedRollEntry(r));
            const issuedRollTotalKg = Number(registerRolls.reduce((sum, r) => sum + Number(r.consumedWeightKg ?? r.netWeight ?? r.totalQuantityKg ?? 0), 0).toFixed(3));

            for (const item of resolvedMaterials) {
                const isPrimary = item.role === 'PRIMARY_FABRIC' || (primaryRawMaterialId && String(item.rawMaterial) === primaryRawMaterialId);
                const qtyToDeduct = (isPrimary && issuedRollTotalKg > 0) ? issuedRollTotalKg : Number(item.requiredQty || 0);
                if (qtyToDeduct <= 0) continue;

                const txnResult = await executeStockTransactionCore({
                    tenantId,
                    referenceNumber: workOrderNumber,
                    itemType: 'RAW_MATERIAL',
                    item: item.rawMaterial,
                    transactionType: 'PRODUCTION_CONSUMPTION',
                    quantity: qtyToDeduct,
                    notes: `Auto-consumed for WorkOrder ${workOrderNumber}`,
                    performedBy: req.user._id || req.user.id
                }, sessionOption);

                createdStockTransactions.push(txnResult.transaction);
            }

            await createWoIssueMovementsCore({
                tenantId,
                workOrder,
                userId: req.user._id || req.user.id,
                sessionOption
            });
        }

        if (useTransaction && session) {
            await session.commitTransaction();
            session.endSession();
        }

        let soProductionStatus = null;
        if (linkedSoDoc) {
            const recomputed = await recomputeSalesOrderProductionStatus(linkedSoDoc._id, tenantId);
            soProductionStatus = recomputed?.productionStatus || null;
        }

        let approval = null;
        if (!isAutoApproved) {
            approval = await createWorkOrderApprovalRequest(workOrder, req.user);
        }

        await workOrder.populate([
            { path: 'customer', select: 'companyName code' },
            { path: 'finishedGood', select: 'name code' },
            { path: 'assignedMachine', select: 'name code' },
            { path: 'salesOrder', select: 'soNumber status productionStatus deliveryDue' },
            { path: 'createdBy', select: 'name email' }
        ]);

        const createMsg = isAutoApproved
            ? `Work Order '${workOrderNumber}' created successfully.${linkedSoDoc && soProductionStatus ? ` ${linkedSoDoc.soNumber} is now ${soProductionStatus}.` : ' Raw materials consumed atomically.'}`
            : `Work Order '${workOrderNumber}' created and submitted for Tenant Admin approval.${linkedSoDoc && soProductionStatus ? ` ${linkedSoDoc.soNumber} is now ${soProductionStatus}.` : ''}`;

        return res.status(201).json({
            success: true,
            message: createMsg,
            data: {
                workOrder: enrichWorkOrderWithUnits(workOrder),
                approval,
                soProductionStatus,
                stockTransactionsCreated: createdStockTransactions
            }
        });
    } catch (error) {
        if (useTransaction && session) {
            if (session.inTransaction()) {
                await session.abortTransaction();
            }
            session.endSession();
        }
        console.error('Error in createWorkOrder:', error);

        if (error.name === 'CastError') {
            return res.status(400).json({
                success: false,
                message: `Invalid ID format provided for field '${error.path}'.`
            });
        }

        return res.status(400).json({
            success: false,
            message: error.message || 'Failed to create Work Order.'
        });
    }
};

/**
 * @desc    Advance current stage of a Work Order
 * @route   PATCH /api/work-orders/:id/advance-stage
 * @access  Private (PRODUCTION:UPDATE permission)
 */
const advanceStage = async (req, res) => {
    const tenantId = req.user?.tenant;
    if (!tenantId) {
        return res.status(403).json({
            success: false,
            message: 'Tenant context is missing or invalid. Please log in again.'
        });
    }

    const { goodOutputQty, rejectedQty, wastageKg, returnToStore, notes, operatorAllocations: rawAllocations, operatorBreakdown } = req.body;

    const numRejectedQty = Number(rejectedQty || 0);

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

        // Find WorkOrder within tenant scope
        const query = WorkOrder.findOne({ _id: req.params.id, tenant: tenantId })
            .populate('assignedOperators', 'name employeeCode department')
            .populate('jobOrderDetails.assignedOperators', 'name employeeCode department')
            .populate({
                path: 'assignedMachine',
                populate: [
                    { path: 'currentOperators', select: 'name employeeCode department' },
                    { path: 'currentOperator', select: 'name employeeCode department' }
                ]
            })
            .populate('stages.machine', 'name code currentOperators currentOperator');
        if (useTransaction && session) query.session(session);
        const workOrder = await query;

        if (!workOrder) {
            if (useTransaction && session) { await session.abortTransaction(); session.endSession(); }
            return res.status(404).json({ success: false, message: 'Work Order not found.' });
        }

        const woApprovalStatus = workOrder.approvalStatus || 'APPROVED';
        if (woApprovalStatus !== 'APPROVED') {
            if (useTransaction && session) { await session.abortTransaction(); session.endSession(); }
            return res.status(400).json({
                success: false,
                message: woApprovalStatus === 'REJECTED'
                    ? 'Work Order was rejected and cannot advance stages.'
                    : 'Work Order is awaiting approval.'
            });
        }

        const woStatusUpper = String(workOrder.status || '').toUpperCase();
        if (woStatusUpper === 'COMPLETED' || woStatusUpper === 'CANCELLED' || woStatusUpper === 'REJECTED') {
            if (useTransaction && session) { await session.abortTransaction(); session.endSession(); }
            const statusLabel = woStatusUpper === 'COMPLETED' ? 'Completed' : (woStatusUpper === 'CANCELLED' ? 'Cancelled' : 'Rejected');
            return res.status(400).json({
                success: false,
                message: `Cannot advance stage on a ${statusLabel} Work Order.`
            });
        }

        // Find active stage
        const activeStageIndex = workOrder.stages.findIndex(s => s.status === 'ACTIVE');
        if (activeStageIndex === -1) {
            if (useTransaction && session) { await session.abortTransaction(); session.endSession(); }
            return res.status(400).json({
                success: false,
                message: 'No ACTIVE stage found for this Work Order.'
            });
        }

        const currentStage = workOrder.stages[activeStageIndex];
        const now = new Date();

        // HARD LIMIT & VALIDATION: Get stage production status from single source of truth
        const stageStatus = await getStageProductionStatus(
            tenantId,
            workOrder._id,
            currentStage.stageName,
            sessionOption
        );

        const totalStageQty = stageStatus ? stageStatus.totalProduced : 0;

        if (totalStageQty <= 0) {
            if (useTransaction && session) { await session.abortTransaction(); session.endSession(); }
            return res.status(400).json({
                success: false,
                message: 'Cannot advance stage: No production has been logged for this stage yet. Log operator production in the tracker before advancing.'
            });
        }

        const finalRejectedQty = Math.max(0, Number(req.body.rejectedQty) || 0);
        const wastageKgVal = req.body.wastageKg !== undefined ? Math.max(0, Number(req.body.wastageKg) || 0) : (currentStage.wastageKg || 0);
        const returnToStoreVal = req.body.returnToStore !== undefined ? Math.max(0, Number(req.body.returnToStore) || 0) : (currentStage.returnToStore || 0);

        // 1. Complete current stage
        currentStage.goodOutputQty = totalStageQty;
        currentStage.completedQuantity = totalStageQty;
        currentStage.rejectedQty = finalRejectedQty;
        currentStage.wastageKg = wastageKgVal;
        currentStage.returnToStore = returnToStoreVal;

        if (currentStage.stageName === 'BALING_PACKING' || currentStage.sequence === 8) {
            const pcsVal = req.body.balingQuantityPcs !== undefined ? req.body.balingQuantityPcs : req.body.quantityPcs;
            const weightVal = req.body.balingTotalWeightKg !== undefined ? req.body.balingTotalWeightKg : req.body.totalWeightKg;
            if (pcsVal !== undefined && pcsVal !== '' && pcsVal !== null) {
                currentStage.balingQuantityPcs = Number(pcsVal);
            }
            if (weightVal !== undefined && weightVal !== '' && weightVal !== null) {
                currentStage.balingTotalWeightKg = Number(weightVal);
            }
        }

        currentStage.status = 'COMPLETED';
        currentStage.completedAt = now;

        let outputTxn = null;

        // Find next non-skipped stage index
        let nextStageIndex = -1;
        for (let i = activeStageIndex + 1; i < workOrder.stages.length; i++) {
            if (workOrder.stages[i] && workOrder.stages[i].status !== 'SKIPPED') {
                nextStageIndex = i;
                break;
            }
        }

        const reconciliationSummary = await getWorkOrderReconciliationSummary({ tenantId, workOrder, sessionOption });
        const unreconciledRolls = reconciliationSummary.unreconciledRolls || [];

        // 2. Check if this was the final active stage
        if (nextStageIndex === -1 || currentStage.sequence === 8) {
            if (unreconciledRolls.length > 0) {
                const isOverrideRequested = Boolean(req.body.reconciliationOverride);
                if (isOverrideRequested) {
                    const isAdminUser = (await isTenantAdmin(req.user)) || checkIsSuperAdmin(req.user);
                    if (!isAdminUser) {
                        if (useTransaction && session) { await session.abortTransaction(); session.endSession(); }
                        return res.status(403).json({
                            success: false,
                            message: 'Forbidden: Only Tenant Admin can override unreconciled roll balances at completion.'
                        });
                    }
                    const overrideReason = String(req.body.reconciliationOverrideReason || '').trim();
                    if (!overrideReason) {
                        if (useTransaction && session) { await session.abortTransaction(); session.endSession(); }
                        return res.status(400).json({
                            success: false,
                            message: 'A mandatory reason is required to override unreconciled roll balances.'
                        });
                    }
                    workOrder.reconciliationOverride = {
                        overridden: true,
                        reason: overrideReason,
                        overriddenBy: req.user._id || req.user.id,
                        overriddenAt: now
                    };
                } else {
                    const listStr = unreconciledRolls.map((r) => `${r.rollNo}: ${r.unreconciledKg} Kg`).join(', ');
                    if (useTransaction && session) { await session.abortTransaction(); session.endSession(); }
                    return res.status(400).json({
                        success: false,
                        message: `Cannot complete final stage: unreconciled roll balances remain (${listStr}). Please reconcile or return unused material to store.`
                    });
                }
            }
            const postedTxnQuery = StockTransaction.find({
                tenant: tenantId,
                itemType: 'FINISHED_GOOD',
                item: workOrder.finishedGood,
                referenceNumber: workOrder.workOrderNumber,
                transactionType: { $in: ['PRODUCTION_OUTPUT_PENDING_QC', 'PRODUCTION_OUTPUT'] }
            }).select('quantity');
            if (sessionOption.session) postedTxnQuery.session(sessionOption.session);
            const postedTxns = await postedTxnQuery;
            const alreadyPostedOutput = Number(postedTxns.reduce((sum, t) => sum + Number(t.quantity || 0), 0).toFixed(3));
            const incrementalOutput = Math.max(0, Number((totalStageQty - alreadyPostedOutput).toFixed(3)));

            if (incrementalOutput > 0) {
                const txnResult = await executeStockTransactionCore({
                    tenantId,
                    referenceNumber: workOrder.workOrderNumber,
                    itemType: 'FINISHED_GOOD',
                    item: workOrder.finishedGood,
                    transactionType: 'PRODUCTION_OUTPUT_PENDING_QC',
                    quantity: incrementalOutput,
                    notes: notes || `Finished Good production output pending QC inspection (${incrementalOutput} bags from WorkOrder ${workOrder.workOrderNumber})`,
                    performedBy: req.user._id || req.user.id
                }, sessionOption);

                outputTxn = txnResult.transaction;
            }

            // Auto-complete Work Order on final stage completion
            const effectiveCompleted = Math.min(totalStageQty, stageStatus?.targetQuantity ?? totalStageQty);
            workOrder.completedQuantity = effectiveCompleted;
            workOrder.status = 'COMPLETED';
            workOrder.progressPercentage = 100;

            // Compute balance / shortfall quantity
            const targetQty = Number(workOrder.targetQuantity || 0);
            const shortfall = Math.max(0, targetQty - effectiveCompleted);
            workOrder.balanceQuantity = shortfall;
            workOrder.balanceStatus = shortfall > 0 ? 'PENDING' : 'RESOLVED';
        } else {
            // Activate next non-skipped stage
            const nextStage = workOrder.stages[nextStageIndex];
            if (nextStage) {
                nextStage.status = 'ACTIVE';
                nextStage.startedAt = now;
            }
        }

        const activeOrCompleted = workOrder.stages.filter(s => s.status !== 'SKIPPED');
        const completedCount = activeOrCompleted.filter(s => s.status === 'COMPLETED').length;
        workOrder.progressPercentage = workOrder.status === 'COMPLETED'
            ? 100
            : Math.min(100, Math.round((completedCount / activeOrCompleted.length) * 100));

        await workOrder.save({
            validateModifiedOnly: true,
            ...(sessionOption.session ? { session: sessionOption.session } : {})
        });

        if (useTransaction && session) {
            await session.commitTransaction();
            session.endSession();
        }

        if (workOrder.salesOrder) {
            await recomputeSalesOrderProductionStatus(workOrder.salesOrder, tenantId);
        }

        await workOrder.populate([
            { path: 'customer', select: 'companyName code' },
            { path: 'finishedGood', select: 'name code' },
            { path: 'assignedMachine', select: 'name code' },
            { path: 'stages.machine', select: 'name code' }
        ]);

        const unreconciledWarning = (nextStageIndex !== -1 && currentStage.sequence !== 8 && unreconciledRolls.length > 0)
            ? `Unreconciled roll balances remain (${unreconciledRolls.map((r) => `${r.rollNo}: ${r.unreconciledKg} Kg`).join(', ')}). Reconcile before final stage completion.`
            : '';

        return res.status(200).json({
            success: true,
            message: `Stage '${currentStage.stageName}' completed successfully.${currentStage.sequence === 8 ? ' Finished good routed to Pending QC Stock.' : ''}`,
            data: {
                workOrder,
                completedStage: currentStage,
                stockTransactionCreated: outputTxn,
                unreconciledWarning
            }
        });
    } catch (error) {
        if (useTransaction && session) {
            await session.abortTransaction();
            session.endSession();
        }
        console.error('Error in advanceStage:', error);
        return res.status(400).json({
            success: false,
            message: error.message || 'Failed to advance Work Order stage.'
        });
    }
};

/**
 * @desc    Cancel a Work Order (Does not reverse consumed stock)
 * @route   PATCH /api/work-orders/:id/cancel
 * @access  Private (PRODUCTION:UPDATE permission)
 */
const cancelWorkOrder = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({
                success: false,
                message: 'Tenant context is missing or invalid. Please log in again.'
            });
        }

        const workOrder = await WorkOrder.findOne({ _id: req.params.id, tenant: tenantId });
        if (!workOrder) {
            return res.status(404).json({
                success: false,
                message: 'Work Order not found.'
            });
        }

        if (workOrder.status === 'COMPLETED' || workOrder.status === 'CANCELLED') {
            return res.status(400).json({
                success: false,
                message: `Cannot cancel a Work Order that is already ${workOrder.status}.`
            });
        }

        workOrder.status = 'CANCELLED';
        await workOrder.save();

        if (workOrder.salesOrder) {
            await recomputeSalesOrderProductionStatus(workOrder.salesOrder, tenantId);
        }

        await workOrder.populate([
            { path: 'customer', select: 'companyName code' },
            { path: 'finishedGood', select: 'name code' },
            { path: 'assignedMachine', select: 'name code' }
        ]);

        return res.status(200).json({
            success: true,
            message: 'Work Order cancelled successfully. Note: Raw material stock consumed at creation is not automatically reversed; use manual ADJUSTMENT if necessary.',
            data: workOrder
        });
    } catch (error) {
        console.error('Error in cancelWorkOrder:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to cancel Work Order.',
            error: error.message
        });
    }
};

/**
 * @desc    Get all Work Orders scoped to user's tenant
 * @route   GET /api/work-orders
 * @access  Private (PRODUCTION:READ permission)
 */
const getWorkOrders = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({
                success: false,
                message: 'Tenant context is missing or invalid. Please log in again.'
            });
        }

        const { status, approvalStatus, customer, finishedGood, priority, search, page = 1, limit = 20 } = req.query;

        const filter = { tenant: tenantId };
        const andConditions = [];

        if (status) filter.status = status;
        if (approvalStatus && approvalStatus !== 'ALL' && approvalStatus !== 'All') {
            if (approvalStatus === 'APPROVED') {
                andConditions.push({
                    $or: [
                        { approvalStatus: 'APPROVED' },
                        { approvalStatus: { $exists: false } },
                        { approvalStatus: null }
                    ]
                });
            } else {
                filter.approvalStatus = approvalStatus;
            }
        }
        if (customer) filter.customer = customer;
        if (finishedGood) filter.finishedGood = finishedGood;
        if (priority) filter.priority = priority;

        if (search) {
            andConditions.push({
                $or: [
                    { workOrderNumber: { $regex: search, $options: 'i' } },
                    { salesOrderNumber: { $regex: search, $options: 'i' } },
                    { description: { $regex: search, $options: 'i' } },
                    { remarks: { $regex: search, $options: 'i' } },
                    { 'jobOrderDetails.description': { $regex: search, $options: 'i' } }
                ]
            });
        }

        if (andConditions.length > 0) {
            filter.$and = andConditions;
        }

        const pageNum = Math.max(1, parseInt(page, 10) || 1);
        const limitNum = Math.max(1, parseInt(limit, 10) || 20);
        const skip = (pageNum - 1) * limitNum;

        const [workOrders, total] = await Promise.all([
            WorkOrder.find(filter)
                .populate('customer', 'companyName code')
                .populate('salesOrder', 'soNumber status productionStatus deliveryDue')
                .populate('finishedGood', 'name code uom bagWeightGms tareWeightGram weightPerBagGrams fabricGSM gsm dimensions dimensionUnit')
                .populate('createdBy', 'name email')
                .populate('approvedBy', 'name email')
                .populate('rejectedBy', 'name email')
                .populate('parentWorkOrder', 'workOrderNumber targetQuantity completedQuantity status')
                .populate('continuationWorkOrder', 'workOrderNumber targetQuantity completedQuantity status')
                .populate({
                    path: 'assignedMachine',
                    select: 'name code currentOperators currentOperator',
                    populate: [
                        { path: 'currentOperators', select: 'name employeeCode department' },
                        { path: 'currentOperator', select: 'name employeeCode department' }
                    ]
                })
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limitNum),
            WorkOrder.countDocuments(filter)
        ]);

        const fgIds = Array.from(new Set(workOrders.map((w) => String(w.finishedGood?._id || w.finishedGood || '')).filter(Boolean)));
        const activeBoms = fgIds.length > 0
            ? await BOM.find({ tenant: tenantId, finishedGood: { $in: fgIds }, isActive: true })
                .populate({ path: 'items.rawMaterial', select: 'name code uom', populate: { path: 'uom', select: 'name symbol abbreviation' } })
                .lean()
            : [];
        const bomByFgId = new Map();
        activeBoms.forEach((b) => {
            const k = String(b.finishedGood);
            if (!bomByFgId.has(k) || b.isDefault) bomByFgId.set(k, b);
        });

        const enrichedWorkOrders = workOrders.map((w) => enrichWorkOrderWithUnits(w, bomByFgId));

        return res.status(200).json({
            success: true,
            count: enrichedWorkOrders.length,
            pagination: {
                total,
                page: pageNum,
                limit: limitNum,
                pages: Math.ceil(total / limitNum) || 1
            },
            data: enrichedWorkOrders
        });
    } catch (error) {
        console.error('Error in getWorkOrders:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to fetch Work Orders.',
            error: error.message
        });
    }
};

const { buildUnifiedRollRegister } = require('../services/fabricRoll.service');

/**
 * Helper to build comprehensive rolls dataset with complete inward & consumption traceability.
 * Delegates to the single unified roll register service.
 */
const buildRollsTraceabilityData = async (tenantId) => {
    return buildUnifiedRollRegister(tenantId);
};

/**
 * @desc    Get raw material rolls with available remaining stock
 * @route   GET /api/work-orders/available-rolls
 * @access  Private (PRODUCTION:READ permission)
 */
const getAvailableRolls = async (req, res) => {
    try {
        const rawTenantId = req.user?.tenant;
        const tenantId = rawTenantId ? (typeof rawTenantId === 'object' ? String(rawTenantId._id || rawTenantId.id || rawTenantId) : String(rawTenantId)) : null;

        if (!tenantId) {
            return res.status(403).json({
                success: false,
                message: 'Tenant context is missing or invalid.'
            });
        }

        const rawAllRolls = await buildRollsTraceabilityData(tenantId);
        const allRolls = rawAllRolls.filter((r) => r.isActive !== false && !r.isIncomplete);
        const {
            search,
            limit,
            page,
            rawMaterialId,
            sortBy = 'width_fifo',
            hideOutOfStock = 'false',
            includeOtherMaterials = 'false'
        } = req.query;

        const targetRmId = rawMaterialId && String(rawMaterialId).trim() ? String(rawMaterialId).trim() : null;
        let matchingRolls = allRolls;
        let otherMaterialsCount = 0;

        if (targetRmId) {
            matchingRolls = allRolls.filter((r) => {
                const ids = Array.isArray(r.rawMaterialIds) ? r.rawMaterialIds : (r.rawMaterialId ? [String(r.rawMaterialId)] : []);
                return ids.includes(targetRmId);
            });
            otherMaterialsCount = allRolls.length - matchingRolls.length;
        }

        let showingOtherMaterials = false;
        let filteredRolls = matchingRolls;
        if (targetRmId && matchingRolls.length === 0 && includeOtherMaterials === 'true') {
            showingOtherMaterials = true;
            filteredRolls = allRolls.map((r) => ({ ...r, isOtherMaterial: true }));
        }

        const counts = {
            inStock: filteredRolls.filter((r) => r.stockStatus === 'IN_STOCK').length,
            lowStock: filteredRolls.filter((r) => r.stockStatus === 'LOW_STOCK').length,
            outOfStock: filteredRolls.filter((r) => r.stockStatus === 'OUT_OF_STOCK' || r.stockStatus === 'DAMAGED').length,
            total: filteredRolls.length,
            otherMaterialsCount
        };

        if (hideOutOfStock === 'true') {
            filteredRolls = filteredRolls.filter((r) => r.stockStatus !== 'OUT_OF_STOCK' && r.stockStatus !== 'DAMAGED');
        }

        const compareFifo = (a, b) => {
            const da = a.receivedDate ? new Date(a.receivedDate).getTime() : Number.MAX_SAFE_INTEGER;
            const db = b.receivedDate ? new Date(b.receivedDate).getTime() : Number.MAX_SAFE_INTEGER;
            if (da !== db) return da - db;
            const ca = a.grnCreatedAt ? new Date(a.grnCreatedAt).getTime() : Number.MAX_SAFE_INTEGER;
            const cb = b.grnCreatedAt ? new Date(b.grnCreatedAt).getTime() : Number.MAX_SAFE_INTEGER;
            if (ca !== cb) return ca - cb;
            return String(a.rollNumber || a.rollNo || '').localeCompare(String(b.rollNumber || b.rollNo || ''), undefined, { numeric: true });
        };

        const compareBySort = (a, b) => {
            if (sortBy === 'fifo') return compareFifo(a, b);
            const wa = (a.width !== null && a.width !== undefined && !isNaN(Number(a.width))) ? Number(a.width) : Number.MAX_SAFE_INTEGER;
            const wb = (b.width !== null && b.width !== undefined && !isNaN(Number(b.width))) ? Number(b.width) : Number.MAX_SAFE_INTEGER;
            if (wa !== wb) return wa - wb;
            return compareFifo(a, b);
        };

        // In-stock & Low-stock first, Out-of-stock / Damaged at bottom
        filteredRolls.sort((a, b) => {
            const aOut = (a.stockStatus === 'OUT_OF_STOCK' || a.stockStatus === 'DAMAGED') ? 1 : 0;
            const bOut = (b.stockStatus === 'OUT_OF_STOCK' || b.stockStatus === 'DAMAGED') ? 1 : 0;
            if (aOut !== bOut) return aOut - bOut;
            return compareBySort(a, b);
        });

        filteredRolls = filteredRolls.map((r, idx) => ({ ...r, pickOrder: idx + 1 }));

        if (search && String(search).trim()) {
            const s = String(search).trim().toLowerCase();
            const terms = s.split(/\s+/).filter(Boolean);

            filteredRolls = filteredRolls.filter((r) => {
                const rollNo = String(r.rollNo || r.rollNumber || '').toLowerCase();
                const matName = String(r.materialName || '').toLowerCase();
                const matCode = String(r.materialCode || '').toLowerCase();
                const color = String(r.color || '').toLowerCase();
                const quality = String(r.materialQualityFabric || '').toLowerCase();
                const lamination = String(r.laminationType || '').toLowerCase();
                const grammage = String(r.fabricGrammage || '').toLowerCase();
                const gsm = r.fabricAverage != null ? `${r.fabricAverage} gsm ${r.fabricAverage}`.toLowerCase() : '';
                const width = r.width != null ? `${r.width} inch ${r.width}" ${r.width}`.toLowerCase() : '';
                const grossWeight = r.grossWeight != null ? `${r.grossWeight} kg ${r.grossWeight}`.toLowerCase() : '';
                const grnNum = String(r.grnNumber || '').toLowerCase();
                const supp = String(r.supplierName || '').toLowerCase();

                const combined = `${rollNo} ${matName} ${matCode} ${color} ${quality} ${lamination} ${grammage} ${gsm} ${width} ${grossWeight} ${grnNum} ${supp}`;

                return terms.every(term => combined.includes(term));
            });
        }

        const totalCount = filteredRolls.length;

        // Apply pagination / limit (default limit to 20 if search is performed or limit is requested)
        const limitNum = limit !== undefined ? parseInt(limit, 10) : (includeAll ? null : 20);
        if (limitNum && !isNaN(limitNum) && limitNum > 0) {
            const pg = parseInt(page, 10) || 1;
            const skip = (pg - 1) * limitNum;
            filteredRolls = filteredRolls.slice(skip, skip + limitNum);
        }

        return res.status(200).json({
            success: true,
            total: totalCount,
            count: filteredRolls.length,
            counts,
            showingOtherMaterials,
            data: filteredRolls
        });
    } catch (error) {
        console.error('Error in getAvailableRolls:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve available rolls.',
            error: error.message
        });
    }
};

/**
 * @desc    Get complete roll traceability ledger (all rolls with inward GRN details and linked Work Orders)
 * @route   GET /api/work-orders/rolls-traceability
 * @access  Private (PRODUCTION:READ / INVENTORY:READ permission)
 */
const getRollsTraceability = async (req, res) => {
    try {
        const rawTenantId = req.user?.tenant;
        const tenantId = rawTenantId ? (typeof rawTenantId === 'object' ? String(rawTenantId._id || rawTenantId.id || rawTenantId) : String(rawTenantId)) : null;

        if (!tenantId) {
            return res.status(403).json({
                success: false,
                message: 'Tenant context is missing or invalid.'
            });
        }

        const rawAllRolls = await buildRollsTraceabilityData(tenantId);
        const allRolls = rawAllRolls.filter((r) => r.isActive !== false && !r.isIncomplete);

        let rolls = allRolls;
        const { status, search } = req.query;

        if (status) {
            rolls = rolls.filter((r) => r.status === status.toUpperCase());
        }

        if (search) {
            const s = String(search).toLowerCase();
            rolls = rolls.filter((r) =>
                (r.rollNumber && r.rollNumber.toLowerCase().includes(s)) ||
                (r.grnNumber && r.grnNumber.toLowerCase().includes(s)) ||
                (r.poNumber && r.poNumber.toLowerCase().includes(s)) ||
                (r.materialName && r.materialName.toLowerCase().includes(s)) ||
                (r.supplierName && r.supplierName.toLowerCase().includes(s))
            );
        }

        const availableCount = allRolls.filter(r => r.status === 'AVAILABLE').length;
        const partiallyUsedCount = allRolls.filter(r => r.status === 'PARTIALLY_USED').length;
        const fullyConsumedCount = allRolls.filter(r => r.status === 'FULLY_CONSUMED').length;
        const totalMetersInward = allRolls.reduce((acc, r) => acc + (r.totalMeters || 0), 0);
        const totalMetersConsumed = allRolls.reduce((acc, r) => acc + (r.usedMeters || 0), 0);
        const totalMetersRemaining = allRolls.reduce((acc, r) => acc + (r.remainingMeters || 0), 0);

        return res.status(200).json({
            success: true,
            count: rolls.length,
            summary: {
                totalRolls: allRolls.length,
                availableCount,
                partiallyUsedCount,
                fullyConsumedCount,
                totalMetersInward,
                totalMetersConsumed,
                totalMetersRemaining
            },
            data: rolls
        });
    } catch (error) {
        console.error('Error in getRollsTraceability:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve rolls traceability ledger.',
            error: error.message
        });
    }
};

/**
 * @desc    Get Work Order by ID with full stage details
 * @route   GET /api/work-orders/:id
 * @access  Private (PRODUCTION:READ permission)
 */
const getWorkOrderById = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({
                success: false,
                message: 'Tenant context is missing or invalid. Please log in again.'
            });
        }

        const workOrder = await WorkOrder.findOne({ _id: req.params.id, tenant: tenantId })
            .populate('customer', 'companyName code contactPerson phone')
            .populate('finishedGood', 'name code uom currentStock bagWeightGms tareWeightGram weightPerBagGrams fabricGSM gsm dimensions dimensionUnit')
            .populate('bom')
            .populate('createdBy', 'name email')
            .populate('approvedBy', 'name email')
            .populate('rejectedBy', 'name email')
            .populate('assignedOperators', 'name employeeCode department')
            .populate('jobOrderDetails.assignedOperators', 'name employeeCode department')
            .populate('parentWorkOrder', 'workOrderNumber targetQuantity completedQuantity status')
            .populate('continuationWorkOrder', 'workOrderNumber targetQuantity completedQuantity status')
            .populate({
                path: 'assignedMachine',
                select: 'name code section status currentOperators currentOperator',
                populate: [
                    { path: 'currentOperators', select: 'name employeeCode department' },
                    { path: 'currentOperator', select: 'name employeeCode department' }
                ]
            })
            .populate('stages.machine', 'name code section currentOperators currentOperator')
            .populate('stages.skippedBy', 'name email role');

        if (!workOrder) {
            return res.status(404).json({
                success: false,
                message: 'Work Order not found.'
            });
        }

        // Synchronize stage completedQuantity and goodOutputQty with ProductionLog entries
        if (Array.isArray(workOrder.stages) && workOrder.stages.length > 0) {
            const tenantObjId = new mongoose.Types.ObjectId(tenantId);
            const stageLogsAgg = await ProductionLog.aggregate([
                {
                    $match: {
                        tenant: tenantObjId,
                        workOrder: workOrder._id
                    }
                },
                {
                    $group: {
                        _id: { $ifNull: ['$stage', '$stageName'] },
                        totalQty: { $sum: '$quantity' }
                    }
                }
            ]);

            const logMap = {};
            stageLogsAgg.forEach((item) => {
                if (item._id) {
                    logMap[String(item._id).toUpperCase()] = Number(item.totalQty || 0);
                }
            });

            let hasChange = false;
            const nonSkippedStages = workOrder.stages.filter((s) => s.status !== 'SKIPPED');
            let runningBottleneck = Number(workOrder.targetQuantity || 0);
            const exceededStages = [];

            for (let i = 0; i < nonSkippedStages.length; i++) {
                const st = nonSkippedStages[i];
                const key = String(st.stageName || '').toUpperCase();
                const rawLogQty = logMap[key];
                const totalQty = rawLogQty !== undefined ? rawLogQty : Number(st.completedQuantity || st.goodOutputQty || 0);

                const stageCap = i === 0 ? Number(workOrder.targetQuantity || 0) : runningBottleneck;
                if (totalQty > stageCap && stageCap > 0) {
                    const prevSt = i > 0 ? nonSkippedStages[i - 1] : null;
                    exceededStages.push({
                        stageName: st.stageName,
                        stageLabel: (st.stageName || '').replace(/_/g, ' '),
                        sequence: st.sequence || (i + 1),
                        stageTarget: stageCap,
                        totalProduced: totalQty,
                        excessQty: Math.round((totalQty - stageCap) * 1000) / 1000,
                        previousStageName: prevSt?.stageName || '',
                        previousStageLabel: (prevSt?.stageName || 'preceding stage').replace(/_/g, ' ')
                    });
                }

                if (st.completedQuantity !== totalQty || st.goodOutputQty !== totalQty) {
                    st.completedQuantity = totalQty;
                    st.goodOutputQty = totalQty;
                    hasChange = true;
                }

                // Cumulative bottleneck: each stage can at most produce what came into it
                runningBottleneck = Math.min(stageCap, totalQty);
            }

            const finalStage = workOrder.stages.find((s) => s.sequence === 8 || s.stageName === 'BALING_PACKING') || nonSkippedStages[nonSkippedStages.length - 1];
            const rawFinalLogQty = finalStage ? (logMap[String(finalStage.stageName || '').toUpperCase()] !== undefined ? logMap[String(finalStage.stageName || '').toUpperCase()] : Number(finalStage.completedQuantity || 0)) : 0;
            const effectiveCompleted = Math.min(runningBottleneck, rawFinalLogQty);

            if (workOrder.completedQuantity !== effectiveCompleted) {
                workOrder.completedQuantity = effectiveCompleted;
                hasChange = true;
            }

            const targetQty = Number(workOrder.targetQuantity || 0);
            const shortfall = Math.max(0, targetQty - effectiveCompleted);
            if (workOrder.balanceQuantity !== shortfall) {
                workOrder.balanceQuantity = shortfall;
                hasChange = true;
            }
            // Only auto-set balanceStatus to PENDING/RESOLVED if it's not already in a special lifecycle state
            const specialBalanceStatuses = ['CONTINUED', 'PENDING_APPROVAL', 'REJECTED'];
            if (!specialBalanceStatuses.includes(workOrder.balanceStatus)) {
                const expectedBalanceStatus = shortfall > 0 ? 'PENDING' : 'RESOLVED';
                if (workOrder.balanceStatus !== expectedBalanceStatus) {
                    workOrder.balanceStatus = expectedBalanceStatus;
                    hasChange = true;
                }
            }

            if (hasChange) {
                await workOrder.save();
            }

            const woData = enrichWorkOrderWithUnits(workOrder);
            woData.exceededStages = exceededStages;

            return res.status(200).json({
                success: true,
                data: woData,
                exceededStages
            });
        }

        return res.status(200).json({
            success: true,
            data: enrichWorkOrderWithUnits(workOrder)
        });
    } catch (error) {
        console.error('Error in getWorkOrderById:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve Work Order.',
            error: error.message
        });
    }
};

/**
 * @desc    Update stage-specific specification (e.g. Baling & Packing weight specification)
 * @route   PATCH /api/work-orders/:id/stage-spec
 * @access  Private (PRODUCTION:UPDATE permission)
 */
const updateStageSpec = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({ success: false, message: 'Tenant context is missing or invalid.' });
        }

        const { stageName = 'BALING_PACKING', balingQuantityPcs, balingTotalWeightKg, quantityPcs, totalWeightKg } = req.body;

        const workOrder = await WorkOrder.findOne({ _id: req.params.id, tenant: tenantId });
        if (!workOrder) {
            return res.status(404).json({ success: false, message: 'Work Order not found.' });
        }

        const woApprovalStatus = workOrder.approvalStatus || 'APPROVED';
        if (woApprovalStatus !== 'APPROVED') {
            return res.status(400).json({
                success: false,
                message: woApprovalStatus === 'REJECTED'
                    ? 'Work Order was rejected and cannot update stage specs.'
                    : 'Work Order is awaiting approval.'
            });
        }

        const stage = workOrder.stages.find(s => s.stageName === stageName || (stageName === 'BALING_PACKING' && s.sequence === 8));
        if (!stage) {
            return res.status(404).json({ success: false, message: `Stage '${stageName}' not found on this Work Order.` });
        }

        const pcsVal = balingQuantityPcs !== undefined ? balingQuantityPcs : quantityPcs;
        const weightVal = balingTotalWeightKg !== undefined ? balingTotalWeightKg : totalWeightKg;

        if (pcsVal !== undefined) {
            stage.balingQuantityPcs = pcsVal !== '' && pcsVal !== null ? Number(pcsVal) : null;
        }
        if (weightVal !== undefined) {
            stage.balingTotalWeightKg = weightVal !== '' && weightVal !== null ? Number(weightVal) : null;
        }

        await workOrder.save({ validateModifiedOnly: true });

        return res.status(200).json({
            success: true,
            message: 'Stage specification updated successfully.',
            data: {
                workOrder,
                stage
            }
        });
    } catch (error) {
        console.error('Error in updateStageSpec:', error);
        return res.status(400).json({
            success: false,
            message: error.message || 'Failed to update stage specification.'
        });
    }
};

/**
 * @desc    Resume / Continue balance production — creates a Pending Approval instead of auto-creating the WO.
 * @route   PATCH /api/work-orders/:id/resume-balance
 * @access  Private (PRODUCTION:UPDATE permission)
 */
const resumeBalanceProduction = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({ success: false, message: 'Tenant context is missing or invalid.' });
        }

        const workOrder = await WorkOrder.findOne({ _id: req.params.id, tenant: tenantId });
        if (!workOrder) {
            return res.status(404).json({ success: false, message: 'Work Order not found.' });
        }

        const woApprovalStatus = workOrder.approvalStatus || 'APPROVED';
        if (woApprovalStatus !== 'APPROVED') {
            return res.status(400).json({
                success: false,
                message: woApprovalStatus === 'REJECTED'
                    ? 'Work Order was rejected.'
                    : 'Work Order is awaiting approval.'
            });
        }

        if (workOrder.status === 'CANCELLED') {
            return res.status(400).json({ success: false, message: 'Cannot resume a cancelled Work Order.' });
        }

        // If a continuation WO already exists, return info
        if (workOrder.continuationWorkOrder) {
            return res.status(409).json({
                success: false,
                message: 'A Continuation Work Order already exists for this Work Order.'
            });
        }

        // If already pending approval, do not create a duplicate
        if (workOrder.balanceStatus === 'PENDING_APPROVAL') {
            const Approval = require('../models/approval.model');
            const existingApproval = await Approval.findOne({
                tenant: tenantId,
                type: 'CONTINUATION_WO',
                referenceId: workOrder._id,
                status: 'Pending'
            }).lean();
            return res.status(409).json({
                success: false,
                message: 'A continuation approval request is already pending for this Work Order.',
                approvalId: existingApproval?._id
            });
        }

        const target = Number(workOrder.targetQuantity || 0);
        const completed = Number(workOrder.completedQuantity || 0);
        let pendingBalance = Number(workOrder.balanceQuantity || 0);
        if (pendingBalance <= 0 && completed < target) {
            pendingBalance = target - completed;
        }

        if (pendingBalance <= 0) {
            return res.status(400).json({
                success: false,
                message: 'This Work Order has no pending balance quantity to produce (target was already reached).'
            });
        }

        // Create the Pending Approval request — do NOT create the continuation WO yet
        const { createContinuationWoApprovalRequest } = require('../services/approval.service');
        const requestingUser = req.user;
        const approval = await createContinuationWoApprovalRequest(workOrder, requestingUser, pendingBalance);

        if (!approval) {
            return res.status(500).json({
                success: false,
                message: 'Failed to create approval request for Continuation Work Order.'
            });
        }

        // Mark balanceStatus = PENDING_APPROVAL on the parent WO
        workOrder.balanceQuantity = pendingBalance;
        workOrder.balanceStatus = 'PENDING_APPROVAL';
        await workOrder.save({ validateModifiedOnly: true });

        return res.status(200).json({
            success: true,
            message: 'Continuation request submitted for Tenant Admin approval. The Continuation Work Order will be created once approved.',
            data: {
                workOrderId: workOrder._id,
                workOrderNumber: workOrder.workOrderNumber,
                balanceQuantity: pendingBalance,
                balanceStatus: 'PENDING_APPROVAL',
                approvalId: approval._id,
                approvalNo: approval.approvalNo
            }
        });
    } catch (error) {
        console.error('Error in resumeBalanceProduction:', error);
        return res.status(400).json({
            success: false,
            message: error.message || 'Failed to submit continuation request.'
        });
    }
};

/**
 * Core function: actually create the Continuation Work Order.
 * Called by the CONTINUATION_WO approval handler (onApprove) — NEVER called directly on button click.
 */
const createContinuationWorkOrderCore = async (parentWorkOrderId, tenantId, session = null) => {
    const sessionOption = session ? { session } : {};

    const workOrder = await WorkOrder.findOne({ _id: parentWorkOrderId, tenant: tenantId })
        .populate('customer', 'companyName code contactPerson phone')
        .populate('finishedGood', 'name code unit')
        .populate('assignedMachine', 'name code')
        .populate('stages.machine', 'name code')
        .populate('continuationWorkOrder');

    if (!workOrder) throw new Error('Work Order not found.');
    if (workOrder.status === 'CANCELLED') throw new Error('Cannot resume a cancelled Work Order.');

    if (workOrder.continuationWorkOrder) {
        const existingCont = await WorkOrder.findById(workOrder.continuationWorkOrder._id || workOrder.continuationWorkOrder);
        if (existingCont) return existingCont;
    }

    const target = Number(workOrder.targetQuantity || 0);
    const completed = Number(workOrder.completedQuantity || 0);
    let pendingBalance = Number(workOrder.balanceQuantity || 0);
    if (pendingBalance <= 0 && completed < target) {
        pendingBalance = target - completed;
        workOrder.balanceQuantity = pendingBalance;
    }
    if (pendingBalance <= 0) throw new Error('This Work Order has no pending balance quantity to produce.');

    const newWorkOrderNumber = await generateWorkOrderNumber(tenantId);

    const tenantDoc = await Tenant.findById(tenantId).lean();
    const startingStageKey = tenantDoc?.productionSettings?.activeStartingStage || 'FLEXO_PRINTING';

    const ALL_STAGE_NAMES = [
        'TAPE_EXTRUSION',
        'CIRCULAR_WEAVING',
        'EXTRUSION_LAMINATION',
        'FLEXO_PRINTING',
        'CUTTING_SEWING',
        'STITCHING',
        'HANDLE_ATTACHMENT',
        'BALING_PACKING'
    ];

    let startingIndex = ALL_STAGE_NAMES.indexOf(startingStageKey);
    if (startingIndex === -1) startingIndex = 3;

    const tenantObjId = new mongoose.Types.ObjectId(tenantId);
    let parentStageLogsQuery = ProductionLog.aggregate([
        { $match: { tenant: tenantObjId, workOrder: workOrder._id } },
        { $group: { _id: { $ifNull: ['$stage', '$stageName'] }, total: { $sum: '$quantity' } } }
    ]);
    if (session) parentStageLogsQuery = parentStageLogsQuery.session(session);
    const parentStageLogs = await parentStageLogsQuery;

    const parentOutputMap = {};
    (parentStageLogs || []).forEach((row) => {
        if (row._id) parentOutputMap[String(row._id).toUpperCase()] = Number(row.total || 0);
    });

    const parentStages = Array.isArray(workOrder.stages) ? workOrder.stages : [];
    const directParentTargetQty = Number(workOrder.targetQuantity || 0);

    // Find first stage (in pipeline order) where DIRECT PARENT's actual output was less than DIRECT PARENT's own target
    let shortfallStartIndex = -1;
    for (let i = startingIndex; i < ALL_STAGE_NAMES.length; i++) {
        const sName = ALL_STAGE_NAMES[i];
        const sDoc = parentStages.find((s) => s.stageName === sName);

        // Inactive stage in parent pipeline
        if (sDoc && sDoc.status === 'SKIPPED' && !sDoc.isInherited) {
            continue;
        }

        // If stage was already inherited in direct parent, it was already at 100% full target for direct parent
        if (sDoc && sDoc.isInherited) {
            continue;
        }

        // Stage ran in direct parent: compare direct parent's actual output against direct parent's own target
        const logQty = parentOutputMap[sName];
        const actualOutput = logQty !== undefined ? logQty : Number(sDoc?.goodOutputQty || sDoc?.completedQuantity || 0);
        if (actualOutput < directParentTargetQty) {
            shortfallStartIndex = i;
            break;
        }
    }
    // If every evaluated stage reached directParentTargetQty, the shortfall must be at the final stage
    if (shortfallStartIndex === -1) {
        shortfallStartIndex = ALL_STAGE_NAMES.length - 1;
    }

    const now = new Date();
    const newStages = ALL_STAGE_NAMES.map((stageName, index) => {
        const sequence = index + 1;
        if (index < startingIndex) {
            return { stageName, sequence, status: 'SKIPPED', goodOutputQty: 0, rejectedQty: 0, isInherited: false };
        } else if (index < shortfallStartIndex) {
            const sDoc = parentStages.find((s) => s.stageName === stageName);
            const logQty = parentOutputMap[stageName];
            const actualOutput = sDoc?.isInherited
                ? directParentTargetQty
                : (logQty !== undefined ? logQty : Number(sDoc?.goodOutputQty || sDoc?.completedQuantity || directParentTargetQty));
            return {
                stageName, sequence, status: 'SKIPPED',
                goodOutputQty: actualOutput || directParentTargetQty,
                completedQuantity: actualOutput || directParentTargetQty,
                rejectedQty: 0, isInherited: true,
                inheritedFrom: workOrder.workOrderNumber,
                inheritedQuantity: actualOutput || directParentTargetQty
            };
        } else if (index === shortfallStartIndex) {
            return {
                stageName, sequence, status: 'ACTIVE', startedAt: now,
                machine: workOrder.assignedMachine?._id || workOrder.assignedMachine || null,
                goodOutputQty: 0, rejectedQty: 0, isInherited: false
            };
        } else {
            return { stageName, sequence, status: 'PENDING', goodOutputQty: 0, rejectedQty: 0, isInherited: false };
        }
    });

    const origJOD = workOrder.jobOrderDetails ? (workOrder.jobOrderDetails.toObject ? workOrder.jobOrderDetails.toObject() : workOrder.jobOrderDetails) : {};
    const woUnit = workOrder.unit || origJOD.totalOrderQuantityUnit || 'Bags';
    const continuationJOD = {
        ...origJOD,
        totalOrderQuantity: pendingBalance,
        totalOrderQuantityUnit: woUnit,
        description: `Continuation of ${workOrder.workOrderNumber} (Balance: ${pendingBalance.toLocaleString('en-IN')} ${woUnit})`,
        remarks: `Continuation of ${workOrder.workOrderNumber}`
    };

    const [newWorkOrder] = await WorkOrder.create([{
        tenant: tenantId,
        workOrderNumber: newWorkOrderNumber,
        customer: workOrder.customer?._id || workOrder.customer,
        finishedGood: workOrder.finishedGood?._id || workOrder.finishedGood,
        bom: workOrder.bom,
        targetQuantity: pendingBalance,
        unit: woUnit,
        completedQuantity: 0,
        balanceQuantity: 0,
        balanceStatus: 'RESOLVED',
        priority: workOrder.priority || 'MEDIUM',
        status: 'IN_PROGRESS',
        approvalStatus: 'APPROVED',
        approvedAt: now,
        assignedMachine: workOrder.assignedMachine?._id || workOrder.assignedMachine || null,
        assignedOperators: workOrder.assignedOperators || [],
        description: `Continuation of ${workOrder.workOrderNumber} (Balance: ${pendingBalance.toLocaleString('en-IN')} ${woUnit})`,
        remarks: `Continuation of ${workOrder.workOrderNumber}`,
        parentWorkOrder: workOrder._id,
        stages: newStages,
        jobOrderDetails: continuationJOD,
        inks: workOrder.inks || []
    }], sessionOption);

    // Link continuation on parent WO
    workOrder.continuationWorkOrder = newWorkOrder._id;
    workOrder.balanceStatus = 'CONTINUED';
    workOrder.continuationApprovalRemarks = '';
    if (sessionOption.session) {
        await workOrder.save({ validateModifiedOnly: true, session: sessionOption.session });
    } else {
        await workOrder.save({ validateModifiedOnly: true });
    }

    return newWorkOrder;
};

/**
 * @desc    Update an existing Work Order (Tenant Admin only)
 * @route   PUT /api/work-orders/:id
 * @access  Private (Tenant Admin only)
 */
const updateWorkOrder = async (req, res) => {
    try {
        const rawTenantId = req.user?.tenant;
        const tenantId = rawTenantId ? (typeof rawTenantId === 'object' ? String(rawTenantId._id || rawTenantId.id || rawTenantId) : String(rawTenantId)) : null;

        if (!tenantId) {
            return res.status(403).json({
                success: false,
                message: 'Tenant context is missing or invalid. Please log in again.'
            });
        }

        const workOrder = await WorkOrder.findOne({ _id: req.params.id, tenant: tenantId });
        if (!workOrder) {
            return res.status(404).json({
                success: false,
                message: 'Work Order not found.'
            });
        }

        const effectiveApprovalStatus = workOrder.approvalStatus || 'APPROVED';
        const isAdminUser = (await isTenantAdmin(req.user)) || checkIsSuperAdmin(req.user);
        const currentUserId = String(req.user?._id || req.user?.id || '');
        const isCreator = Boolean(workOrder.createdBy && currentUserId && String(workOrder.createdBy) === currentUserId);

        if (effectiveApprovalStatus === 'APPROVED') {
            if (!isAdminUser) {
                return res.status(403).json({
                    success: false,
                    message: 'Forbidden: Only Tenant Admin can edit an approved Work Order.'
                });
            }
        } else if (!isAdminUser && !isCreator) {
            return res.status(403).json({
                success: false,
                message: 'Forbidden: Only the creator or Tenant Admin can edit this Work Order.'
            });
        }

        const {
            customer,
            finishedGood,
            targetQuantity,
            priority,
            assignedMachine,
            assignedOperators,
            startStage,
            skippedStages,
            materials: rawMaterialsInput,
            inkDetails: rawInkDetails,
            printInstructions: rawPrintInstructions,
            packingInstructions: rawPackingInstructions,
            artworkFiles: rawArtworkFiles,
            description,
            remarks,
            inks,
            jobOrderDetails,
            salesOrderId,
            salesOrder,
            salesOrderLineId,
            allowOverPlan,
            allowOverPlanReason
        } = req.body;

        const previousSalesOrderId = workOrder.salesOrder ? String(workOrder.salesOrder) : null;
        const incomingSoId = salesOrderId !== undefined ? salesOrderId : salesOrder;

        if (customer) {
            const customerDoc = await Customer.findOne({ _id: customer, tenant: tenantId });
            if (!customerDoc) {
                return res.status(400).json({
                    success: false,
                    message: 'Customer not found or does not belong to this tenant.'
                });
            }
            workOrder.customer = customer;
        }

        if (finishedGood) {
            const fgDoc = await FinishedGood.findOne({ _id: finishedGood, tenant: tenantId });
            if (!fgDoc) {
                return res.status(400).json({
                    success: false,
                    message: 'Finished Good not found or does not belong to this tenant.'
                });
            }
            workOrder.finishedGood = finishedGood;
        }

        if (targetQuantity !== undefined) {
            const numTarget = Number(targetQuantity);
            if (isNaN(numTarget) || numTarget < 1 || !Number.isInteger(numTarget)) {
                return res.status(400).json({
                    success: false,
                    message: 'Target quantity in Bags must be a whole number (integer >= 1).'
                });
            }
            workOrder.targetQuantity = numTarget;
            if (workOrder.status === 'COMPLETED') {
                const diff = numTarget - (workOrder.completedQuantity || 0);
                workOrder.balanceQuantity = Math.max(0, diff);
                workOrder.balanceStatus = workOrder.balanceQuantity > 0 ? 'PENDING' : 'RESOLVED';
            }
        }

        if (startStage !== undefined || skippedStages !== undefined) {
            const hasLoggedProd = Number(workOrder.completedQuantity || 0) > 0
                || (workOrder.stages || []).some((s) => Number(s.completedQuantity || s.goodOutputQty || 0) > 0);
            if (hasLoggedProd) {
                return res.status(400).json({
                    success: false,
                    message: 'Cannot change production routing: production has already been logged on this Work Order.'
                });
            }
            if (!isAdminUser) {
                return res.status(403).json({
                    success: false,
                    message: 'Forbidden: Only Tenant Admin can change Work Order production routing.'
                });
            }
            const tenantDoc = await Tenant.findById(tenantId).lean();
            const routingPlan = buildWorkOrderStages({
                tenantDoc,
                startStage: startStage !== undefined ? startStage : workOrder.startStage,
                skippedStages: skippedStages !== undefined ? skippedStages : workOrder.skippedStages,
                assignedMachine: assignedMachine !== undefined ? assignedMachine : workOrder.assignedMachine,
                isAutoApproved: effectiveApprovalStatus === 'APPROVED',
                now: new Date()
            });
            if (routingPlan.error) {
                return res.status(400).json({ success: false, message: routingPlan.error });
            }
            workOrder.startStage = routingPlan.startStage;
            workOrder.skippedStages = routingPlan.skippedStages;
            workOrder.stages = routingPlan.stages;
        }

        if (priority) {
            workOrder.priority = priority;
        }

        if (assignedMachine !== undefined) {
            if (assignedMachine) {
                const machineDoc = await Machine.findOne({ _id: assignedMachine, tenant: tenantId });
                if (!machineDoc) {
                    return res.status(400).json({
                        success: false,
                        message: 'Assigned Machine not found or does not belong to this tenant.'
                    });
                }
                const effectiveStartStage = workOrder.startStage
                    || (workOrder.stages || []).find((s) => s.status !== 'SKIPPED')?.stageName
                    || 'FLEXO_PRINTING';
                if (Array.isArray(machineDoc.productionStages) && machineDoc.productionStages.length > 0 && !machineDoc.productionStages.includes(effectiveStartStage)) {
                    return res.status(400).json({
                        success: false,
                        message: `Selected machine '${machineDoc.name}' is not mapped to start stage '${STAGE_DISPLAY_NAMES[effectiveStartStage] || effectiveStartStage}'.`
                    });
                }
                workOrder.assignedMachine = assignedMachine;
                const activeStage = workOrder.stages.find(s => s.status === 'ACTIVE');
                if (activeStage) {
                    activeStage.machine = assignedMachine;
                }
            } else {
                workOrder.assignedMachine = null;
            }
        }

        if (assignedOperators !== undefined) {
            const validOps = await getValidOperatorIds(assignedOperators, tenantId);
            workOrder.assignedOperators = validOps;
        }

        if (description !== undefined) {
            workOrder.description = description;
        }

        if (remarks !== undefined) {
            workOrder.remarks = remarks;
        }

        if (inks !== undefined && Array.isArray(inks)) {
            workOrder.inks = inks.filter(i => i && String(i).trim() !== '').map(i => String(i).trim());
        }
        if (rawInkDetails !== undefined && Array.isArray(rawInkDetails)) {
            workOrder.inkDetails = rawInkDetails
                .filter((i) => i && i.name && String(i.name).trim())
                .map((i) => ({ name: String(i.name).trim(), side: ['FRONT', 'BACK', 'BOTH'].includes(i.side) ? i.side : 'BOTH' }));
            workOrder.inks = workOrder.inkDetails.map((i) => i.name);
        }
        if (rawPrintInstructions !== undefined || rawPackingInstructions !== undefined || rawArtworkFiles !== undefined) {
            const instrCheck = validatePrintAndPackingInstructions({
                printInstructions: rawPrintInstructions !== undefined ? rawPrintInstructions : workOrder.printInstructions,
                packingInstructions: rawPackingInstructions !== undefined ? rawPackingInstructions : workOrder.packingInstructions,
                artworkFiles: rawArtworkFiles !== undefined ? rawArtworkFiles : workOrder.artworkFiles
            });
            if (instrCheck.error) {
                return res.status(400).json({ success: false, message: instrCheck.error });
            }
            if (rawPrintInstructions !== undefined) workOrder.printInstructions = instrCheck.printInstructions;
            if (rawPackingInstructions !== undefined) workOrder.packingInstructions = instrCheck.packingInstructions;
            if (rawArtworkFiles !== undefined) workOrder.artworkFiles = instrCheck.artworkFiles;
        }

        workOrder.unit = 'Bags';

        if (jobOrderDetails && typeof jobOrderDetails === 'object') {
            const currentJOD = workOrder.jobOrderDetails ? (workOrder.jobOrderDetails.toObject ? workOrder.jobOrderDetails.toObject() : workOrder.jobOrderDetails) : {};
            const updatedJOD = {
                ...currentJOD,
                ...jobOrderDetails
            };
            const cleanColorList = (list) => Array.isArray(list)
                ? list.map((c) => String(c || '').trim()).filter(Boolean)
                : undefined;
            if (jobOrderDetails.frontColorsList !== undefined) {
                updatedJOD.frontColorsList = cleanColorList(jobOrderDetails.frontColorsList) || [];
            } else if (jobOrderDetails.printSpec?.frontColorsList !== undefined) {
                updatedJOD.frontColorsList = cleanColorList(jobOrderDetails.printSpec.frontColorsList) || [];
            }
            if (jobOrderDetails.backColorsList !== undefined) {
                updatedJOD.backColorsList = cleanColorList(jobOrderDetails.backColorsList) || [];
            } else if (jobOrderDetails.printSpec?.backColorsList !== undefined) {
                updatedJOD.backColorsList = cleanColorList(jobOrderDetails.printSpec.backColorsList) || [];
            }
            if (updatedJOD.printSpec) {
                updatedJOD.printSpec = {
                    ...(currentJOD.printSpec || {}),
                    ...(jobOrderDetails.printSpec || {}),
                    frontColorsList: updatedJOD.frontColorsList ?? updatedJOD.printSpec.frontColorsList ?? [],
                    backColorsList: updatedJOD.backColorsList ?? updatedJOD.printSpec.backColorsList ?? []
                };
            }
            if (jobOrderDetails.assignedOperators !== undefined) {
                updatedJOD.assignedOperators = await getValidOperatorIds(jobOrderDetails.assignedOperators, tenantId);
            }
            workOrder.jobOrderDetails = updatedJOD;
        }

        // Recompute targetPcs / targetKg / balancePcs / balanceKg strictly on server
        const [fgDocForTarget, bomDocForTarget] = await Promise.all([
            FinishedGood.findById(workOrder.finishedGood).lean(),
            workOrder.bom ? BOM.findById(workOrder.bom).populate({ path: 'items.rawMaterial', select: 'name code uom', populate: { path: 'uom', select: 'name symbol abbreviation' } }).lean() : Promise.resolve(null)
        ]);
        if (rawMaterialsInput !== undefined) {
            const matPlan = await resolveAndValidateWoMaterials({
                tenantId,
                rawMaterialsInput,
                activeBom: bomDocForTarget,
                targetQty: workOrder.targetQuantity
            });
            if (matPlan.error) {
                return res.status(400).json({ success: false, message: matPlan.error });
            }
            workOrder.materials = matPlan.materials;
        } else if (Array.isArray(workOrder.materials) && workOrder.materials.length > 0 && targetQuantity !== undefined) {
            workOrder.materials = workOrder.materials.map((m) => ({
                ...(m.toObject ? m.toObject() : m),
                requiredQty: Number((Number(m.qtyPerBag || 0) * Number(workOrder.targetQuantity || 0)).toFixed(3))
            }));
        }
        const targetMetrics = computeWoTargetMetrics(workOrder.targetQuantity, fgDocForTarget, bomDocForTarget);
        workOrder.targetPcs = targetMetrics.targetPcs;
        workOrder.targetKg = targetMetrics.targetKg;
        workOrder.targetWeightSource = targetMetrics.targetWeightSource;
        workOrder.isEstimatedTargetWeight = targetMetrics.isEstimatedTargetWeight;
        const compPcs = Number(workOrder.completedPcs ?? workOrder.completedQuantity ?? 0);
        const compKg = Number(workOrder.completedKg || 0);
        workOrder.balancePcs = Math.max(0, targetMetrics.targetPcs - compPcs);
        workOrder.balanceKg = Math.max(0, Number((targetMetrics.targetKg - compKg).toFixed(2)));
        const custDocForSpec = workOrder.customer ? await Customer.findById(workOrder.customer).select('companyName name').lean() : null;
        workOrder.jobSpec = buildWorkOrderJobSpec({
            fgDoc: fgDocForTarget,
            customerDoc: custDocForSpec,
            targetQty: workOrder.targetQuantity,
            targetKg: workOrder.targetKg,
            priority: workOrder.priority,
            salesOrderNumber: workOrder.salesOrderNumber,
            jobOrderDetails: workOrder.jobOrderDetails,
            inksInput: workOrder.inks,
            inkDetailsInput: workOrder.inkDetails,
            expectedDeliveryDate: workOrder.jobOrderDetails?.expectedDeliveryDate,
            orderConfirmed: workOrder.jobOrderDetails?.orderConfirmed,
            materialsInput: workOrder.materials,
            bomDoc: bomDocForTarget
        });

        const effectiveSoId = incomingSoId !== undefined ? incomingSoId : workOrder.salesOrder;
        const effectiveSoLineId = salesOrderLineId !== undefined ? salesOrderLineId : workOrder.salesOrderLineId;
        if (effectiveSoId) {
            const linkCheck = await validateAndResolveSalesOrderLink({
                tenantId,
                salesOrderId: effectiveSoId,
                salesOrderLineId: effectiveSoLineId,
                customerId: workOrder.customer,
                finishedGoodId: workOrder.finishedGood,
                targetQty: workOrder.targetQuantity,
                allowOverPlan: Boolean(allowOverPlan),
                allowOverPlanReason,
                excludeWoId: workOrder._id,
                user: req.user
            });
            if (linkCheck.error) {
                return res.status(400).json({ success: false, message: linkCheck.error });
            }
            workOrder.salesOrder = linkCheck.soDoc._id;
            workOrder.salesOrderLineId = linkCheck.resolvedLineId;
            workOrder.salesOrderNumber = linkCheck.soDoc.soNumber;
            if (allowOverPlan && allowOverPlanReason) {
                workOrder.allowOverPlanReason = String(allowOverPlanReason).trim();
            }
        } else if (incomingSoId === null || incomingSoId === '') {
            workOrder.salesOrder = null;
            workOrder.salesOrderLineId = null;
            workOrder.salesOrderNumber = '';
        }

        const wasRejected = effectiveApprovalStatus === 'REJECTED';
        if (wasRejected) {
            workOrder.approvalStatus = 'PENDING_APPROVAL';
            workOrder.rejectedBy = null;
            workOrder.rejectedAt = null;
            workOrder.rejectionReason = '';
            workOrder.status = 'PENDING';
        }

        await workOrder.save();

        if (previousSalesOrderId && (!workOrder.salesOrder || String(workOrder.salesOrder) !== previousSalesOrderId)) {
            await recomputeSalesOrderProductionStatus(previousSalesOrderId, tenantId);
        }
        if (workOrder.salesOrder) {
            await recomputeSalesOrderProductionStatus(workOrder.salesOrder, tenantId);
        }

        if (wasRejected) {
            await createWorkOrderApprovalRequest(workOrder, req.user);
        }

        const updatedWorkOrder = await WorkOrder.findById(workOrder._id)
            .populate('customer', 'companyName code contactPerson phone')
            .populate('salesOrder', 'soNumber status productionStatus deliveryDue')
            .populate('finishedGood', 'name code uom bagWeightGms tareWeightGram weightPerBagGrams fabricGSM gsm dimensions dimensionUnit')
            .populate('createdBy', 'name email')
            .populate('approvedBy', 'name email')
            .populate('rejectedBy', 'name email')
            .populate('assignedMachine', 'name code currentOperators currentOperator')
            .populate('assignedOperators', 'name employeeCode department')
            .populate('stages.machine', 'name code currentOperators currentOperator');

        return res.status(200).json({
            success: true,
            message: wasRejected
                ? `Work Order ${workOrder.workOrderNumber} updated and resubmitted for Tenant Admin approval.`
                : `Work Order ${workOrder.workOrderNumber} updated successfully.`,
            data: enrichWorkOrderWithUnits(updatedWorkOrder)
        });
    } catch (error) {
        console.error('Error in updateWorkOrder:', error);
        return res.status(400).json({
            success: false,
            message: error.message || 'Failed to update Work Order.'
        });
    }
};

/**
 * @desc    Skip a specific stage for an individual Work Order (Tenant Admin only)
 * @route   PATCH /api/work-orders/:id/stages/:stageName/skip
 * @access  Private (Tenant Admin only)
 */
const skipStage = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({
                success: false,
                message: 'Tenant context is missing or invalid.'
            });
        }
        const tenantObjId = new mongoose.Types.ObjectId(tenantId);
        const { id, stageName } = req.params;
        const { reason } = req.body;

        if (!reason || !reason.trim()) {
            return res.status(400).json({
                success: false,
                message: 'A short reason/remark is required when skipping a stage (e.g. "Not needed for this order\'s spec").'
            });
        }

        const workOrder = await WorkOrder.findOne({ _id: id, tenant: tenantObjId });
        if (!workOrder) {
            return res.status(404).json({
                success: false,
                message: 'Work Order not found.'
            });
        }

        if ((workOrder.approvalStatus || 'APPROVED') !== 'APPROVED') {
            return res.status(400).json({
                success: false,
                message: (workOrder.approvalStatus === 'REJECTED')
                    ? 'Work Order was rejected and cannot skip stages.'
                    : 'Work Order is awaiting approval.'
            });
        }

        const woStatusUpper = String(workOrder.status || '').toUpperCase();
        if (['COMPLETED', 'CANCELLED', 'REJECTED'].includes(woStatusUpper)) {
            return res.status(400).json({
                success: false,
                message: `Cannot skip stages on a ${woStatusUpper} Work Order.`
            });
        }

        const normalizedStageName = String(stageName || '').toUpperCase();
        const stageIndex = (workOrder.stages || []).findIndex(
            (s) => String(s.stageName).toUpperCase() === normalizedStageName
        );

        if (stageIndex === -1) {
            return res.status(404).json({
                success: false,
                message: `Stage '${stageName}' not found on this Work Order.`
            });
        }

        const targetStage = workOrder.stages[stageIndex];

        if (targetStage.status === 'COMPLETED') {
            return res.status(400).json({
                success: false,
                message: `Cannot skip stage '${targetStage.stageName.replace(/_/g, ' ')}' because it is already Completed.`
            });
        }

        if (targetStage.status === 'ACTIVE') {
            return res.status(400).json({
                success: false,
                message: `Cannot skip stage '${targetStage.stageName.replace(/_/g, ' ')}' while it is currently active. Skipping is only allowed for upcoming stages before they become active.`
            });
        }

        if (targetStage.status === 'SKIPPED') {
            return res.status(400).json({
                success: false,
                message: `Stage '${targetStage.stageName.replace(/_/g, ' ')}' is already skipped.`
            });
        }

        // Check if remaining non-skipped stages exist
        const otherNonSkipped = (workOrder.stages || []).filter(
            (s) => s.status !== 'SKIPPED' && String(s.stageName).toUpperCase() !== normalizedStageName
        );
        if (otherNonSkipped.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'Cannot skip this stage: At least one stage must remain active in the Work Order pipeline.'
            });
        }

        // Production log check: if any logs exist, block skipping
        const existingLogsCount = await ProductionLog.countDocuments({
            tenant: tenantObjId,
            workOrder: workOrder._id,
            $or: [
                { stage: targetStage.stageName },
                { stageName: targetStage.stageName }
            ]
        });

        if (existingLogsCount > 0 || Number(targetStage.completedQuantity || 0) > 0 || Number(targetStage.goodOutputQty || 0) > 0) {
            return res.status(400).json({
                success: false,
                message: `Cannot skip stage '${targetStage.stageName.replace(/_/g, ' ')}': This stage already has logged production entries.`
            });
        }

        // Mark as skipped for this individual WO
        targetStage.status = 'SKIPPED';
        targetStage.isWoSkipped = true;
        targetStage.skipReason = reason.trim();
        targetStage.skippedBy = req.user._id || req.user.id;
        targetStage.skippedAt = new Date();

        // Recalculate progress percentage
        const activeOrCompleted = (workOrder.stages || []).filter((s) => s.status !== 'SKIPPED');
        const completedCount = activeOrCompleted.filter((s) => s.status === 'COMPLETED').length;
        workOrder.progressPercentage = workOrder.status === 'COMPLETED'
            ? 100
            : (activeOrCompleted.length > 0 ? Math.min(100, Math.round((completedCount / activeOrCompleted.length) * 100)) : 100);

        await workOrder.save({ validateModifiedOnly: true });

        // Forward recalculate dynamic caps across all stages
        const syncRes = await recalculateForwardStageCapsAndSync(tenantObjId, workOrder._id);

        const updatedWorkOrder = await WorkOrder.findById(workOrder._id)
            .populate('customer', 'companyName code contactPerson phone')
            .populate('finishedGood', 'name code')
            .populate('assignedMachine', 'name code currentOperators currentOperator')
            .populate('assignedOperators', 'name employeeCode department')
            .populate('stages.machine', 'name code currentOperators currentOperator')
            .populate('stages.skippedBy', 'name email role')
            .lean();

        if (updatedWorkOrder) {
            updatedWorkOrder.exceededStages = syncRes?.exceededStages || [];
        }

        return res.status(200).json({
            success: true,
            message: `Stage '${targetStage.stageName.replace(/_/g, ' ')}' marked as Skipped — Not Required for this Work Order.`,
            data: updatedWorkOrder
        });
    } catch (error) {
        console.error('Error in skipStage:', error);
        return res.status(500).json({
            success: false,
            message: error.message || 'Failed to skip stage.'
        });
    }
};

/**
 * @desc    Un-skip (revert back to required/pending) a WO-level skipped stage (Tenant Admin only)
 * @route   PATCH /api/work-orders/:id/stages/:stageName/unskip
 * @access  Private (Tenant Admin only)
 */
const unskipStage = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({
                success: false,
                message: 'Tenant context is missing or invalid.'
            });
        }
        const tenantObjId = new mongoose.Types.ObjectId(tenantId);
        const { id, stageName } = req.params;

        const workOrder = await WorkOrder.findOne({ _id: id, tenant: tenantObjId });
        if (!workOrder) {
            return res.status(404).json({
                success: false,
                message: 'Work Order not found.'
            });
        }

        if ((workOrder.approvalStatus || 'APPROVED') !== 'APPROVED') {
            return res.status(400).json({
                success: false,
                message: (workOrder.approvalStatus === 'REJECTED')
                    ? 'Work Order was rejected and cannot un-skip stages.'
                    : 'Work Order is awaiting approval.'
            });
        }

        const woStatusUpper = String(workOrder.status || '').toUpperCase();
        if (['COMPLETED', 'CANCELLED', 'REJECTED'].includes(woStatusUpper)) {
            return res.status(400).json({
                success: false,
                message: `Cannot un-skip stages on a ${woStatusUpper} Work Order.`
            });
        }

        const normalizedStageName = String(stageName || '').toUpperCase();
        const stageIndex = (workOrder.stages || []).findIndex(
            (s) => String(s.stageName).toUpperCase() === normalizedStageName
        );

        if (stageIndex === -1) {
            return res.status(404).json({
                success: false,
                message: `Stage '${stageName}' not found on this Work Order.`
            });
        }

        const targetStage = workOrder.stages[stageIndex];

        if (targetStage.status !== 'SKIPPED') {
            return res.status(400).json({
                success: false,
                message: `Stage '${targetStage.stageName.replace(/_/g, ' ')}' is not in Skipped status.`
            });
        }

        // Only allow un-skipping for WO-level skipped stages, not company starting-stage policy
        const tenantDoc = await Tenant.findById(tenantObjId).lean();
        const startingStageKey = tenantDoc?.productionSettings?.activeStartingStage || 'FLEXO_PRINTING';
        const startingIndex = ALL_8_STAGES.indexOf(startingStageKey);

        if (stageIndex < startingIndex && !targetStage.isWoSkipped) {
            return res.status(400).json({
                success: false,
                message: `This stage was skipped by Company Settings policy (${startingStageKey.replace(/_/g, ' ')} start) and cannot be un-skipped on an individual Work Order.`
            });
        }

        // Check if the pipeline has already progressed past this stage
        const hasBeenPassed = (workOrder.stages || []).some(
            (s) => s.sequence > targetStage.sequence && (s.status === 'ACTIVE' || s.status === 'COMPLETED')
        );

        if (hasBeenPassed) {
            return res.status(400).json({
                success: false,
                message: `Cannot un-skip '${targetStage.stageName.replace(/_/g, ' ')}': The production pipeline has already progressed past this stage.`
            });
        }

        // Revert back to PENDING
        targetStage.status = 'PENDING';
        targetStage.isWoSkipped = false;
        targetStage.skipReason = null;
        targetStage.skippedBy = null;
        targetStage.skippedAt = null;

        // Recalculate progress percentage
        const activeOrCompleted = (workOrder.stages || []).filter((s) => s.status !== 'SKIPPED');
        const completedCount = activeOrCompleted.filter((s) => s.status === 'COMPLETED').length;
        workOrder.progressPercentage = workOrder.status === 'COMPLETED'
            ? 100
            : (activeOrCompleted.length > 0 ? Math.min(100, Math.round((completedCount / activeOrCompleted.length) * 100)) : 100);

        await workOrder.save({ validateModifiedOnly: true });

        // Forward recalculate dynamic caps
        const syncRes = await recalculateForwardStageCapsAndSync(tenantObjId, workOrder._id);

        const updatedWorkOrder = await WorkOrder.findById(workOrder._id)
            .populate('customer', 'companyName code contactPerson phone')
            .populate('finishedGood', 'name code')
            .populate('assignedMachine', 'name code currentOperators currentOperator')
            .populate('assignedOperators', 'name employeeCode department')
            .populate('stages.machine', 'name code currentOperators currentOperator')
            .populate('stages.skippedBy', 'name email role')
            .lean();

        if (updatedWorkOrder) {
            updatedWorkOrder.exceededStages = syncRes?.exceededStages || [];
        }

        return res.status(200).json({
            success: true,
            message: `Stage '${targetStage.stageName.replace(/_/g, ' ')}' restored to pipeline (Pending).`,
            data: updatedWorkOrder
        });
    } catch (error) {
        console.error('Error in unskipStage:', error);
        return res.status(500).json({
            success: false,
            message: error.message || 'Failed to un-skip stage.'
        });
    }
};

/**
 * @desc    Get confirmed Sales Order lines pending production planning
 * @route   GET /api/work-orders/pending-production
 * @access  Private (PRODUCTION:READ permission)
 */
const getPendingProductionLines = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({
                success: false,
                message: 'Tenant context is missing or invalid. Please log in again.'
            });
        }

        const result = await getPendingProductionLinesCore(tenantId, req.query);
        return res.status(200).json({
            success: true,
            count: result.data.length,
            summary: result.summary,
            pagination: result.pagination,
            data: result.data
        });
    } catch (error) {
        console.error('Error in getPendingProductionLines:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to fetch pending production lines.',
            error: error.message
        });
    }
};

/**
 * @desc    Get roll reconciliation summary & movement ledger for a Work Order
 * @route   GET /api/work-orders/:woId/roll-reconciliation
 * @access  Private (PRODUCTION:READ)
 */
const getWoRollReconciliation = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({ success: false, message: 'Tenant context is missing.' });
        }
        const workOrder = await WorkOrder.findOne({ _id: req.params.woId, tenant: tenantId }).lean();
        if (!workOrder) {
            return res.status(404).json({ success: false, message: 'Work Order not found.' });
        }
        const summary = await getWorkOrderReconciliationSummary({ tenantId, workOrder });
        return res.status(200).json({
            success: true,
            data: summary
        });
    } catch (error) {
        console.error('Error in getWoRollReconciliation:', error);
        return res.status(500).json({ success: false, message: error.message || 'Failed to load roll reconciliation.' });
    }
};

/**
 * @desc    Save roll reconciliation entries (CONSUMPTION, WASTAGE, RETURN) atomically
 * @route   POST /api/work-orders/:woId/roll-reconciliation
 * @access  Private (PRODUCTION:UPDATE)
 */
const saveWoRollReconciliationEndpoint = async (req, res) => {
    const tenantId = req.user?.tenant;
    if (!tenantId) {
        return res.status(403).json({ success: false, message: 'Tenant context is missing.' });
    }
    const { entries = [], stage = '' } = req.body;
    if (!Array.isArray(entries) || entries.length === 0) {
        return res.status(400).json({ success: false, message: 'At least one roll reconciliation entry is required.' });
    }

    let session = null;
    let useTransaction = true;
    try {
        session = await mongoose.startSession();
        session.startTransaction();
    } catch (err) {
        useTransaction = false;
    }

    try {
        const sessionOption = useTransaction ? { session } : {};
        const woQuery = WorkOrder.findOne({ _id: req.params.woId, tenant: tenantId });
        if (useTransaction && session) woQuery.session(session);
        const workOrder = await woQuery;
        if (!workOrder) {
            if (useTransaction && session) { await session.abortTransaction(); session.endSession(); }
            return res.status(404).json({ success: false, message: 'Work Order not found.' });
        }
        if ((workOrder.approvalStatus || 'APPROVED') !== 'APPROVED') {
            if (useTransaction && session) { await session.abortTransaction(); session.endSession(); }
            return res.status(400).json({ success: false, message: 'Work Order must be approved before reconciling rolls.' });
        }

        const created = await saveWoRollReconciliation({
            tenantId,
            workOrder,
            entries,
            stage,
            userId: req.user._id || req.user.id,
            sessionOption
        });
        if (created.length === 0) {
            if (useTransaction && session) { await session.abortTransaction(); session.endSession(); }
            return res.status(400).json({ success: false, message: 'Enter at least one non-zero Consumed, Wastage, or Return quantity.' });
        }

        if (useTransaction && session) {
            await session.commitTransaction();
            session.endSession();
        }

        const updatedSummary = await getWorkOrderReconciliationSummary({ tenantId, workOrder });
        return res.status(201).json({
            success: true,
            message: `Saved ${created.length} roll movement ${created.length === 1 ? 'entry' : 'entries'} successfully.`,
            data: updatedSummary
        });
    } catch (error) {
        if (useTransaction && session) {
            if (session.inTransaction()) await session.abortTransaction();
            session.endSession();
        }
        console.error('Error in saveWoRollReconciliationEndpoint:', error);
        return res.status(400).json({ success: false, message: error.message || 'Failed to save roll reconciliation.' });
    }
};

/**
 * @desc    Edit a RollMovement (Tenant Admin only: creates revision row & marks old SUPERSEDED)
 * @route   PUT /api/work-orders/:woId/roll-movements/:movementId
 * @access  Private (Tenant Admin only)
 */
const editRollMovementEndpoint = async (req, res) => {
    const tenantId = req.user?.tenant;
    if (!tenantId) {
        return res.status(403).json({ success: false, message: 'Tenant context is missing.' });
    }

    let session = null;
    let useTransaction = true;
    try {
        session = await mongoose.startSession();
        session.startTransaction();
    } catch (err) {
        useTransaction = false;
    }

    try {
        const sessionOption = useTransaction ? { session } : {};
        const woQuery = WorkOrder.findOne({ _id: req.params.woId, tenant: tenantId });
        if (useTransaction && session) woQuery.session(session);
        const workOrder = await woQuery;
        if (!workOrder) {
            if (useTransaction && session) { await session.abortTransaction(); session.endSession(); }
            return res.status(404).json({ success: false, message: 'Work Order not found.' });
        }

        const result = await editOrVoidRollMovement({
            tenantId,
            workOrder,
            movementId: req.params.movementId,
            action: 'EDIT',
            newQuantityKg: req.body.quantityKg,
            newLengthM: req.body.lengthM,
            reason: req.body.reason,
            userId: req.user._id || req.user.id,
            sessionOption
        });

        if (useTransaction && session) {
            await session.commitTransaction();
            session.endSession();
        }

        const updatedSummary = await getWorkOrderReconciliationSummary({ tenantId, workOrder });
        return res.status(200).json({
            success: true,
            message: 'Roll movement updated (new revision created).',
            data: { ...updatedSummary, revision: result.revision }
        });
    } catch (error) {
        if (useTransaction && session) {
            if (session.inTransaction()) await session.abortTransaction();
            session.endSession();
        }
        console.error('Error in editRollMovementEndpoint:', error);
        return res.status(400).json({ success: false, message: error.message || 'Failed to edit roll movement.' });
    }
};

/**
 * @desc    Void a RollMovement (Tenant Admin only: marks SUPERSEDED & reverses stock if RETURN)
 * @route   DELETE /api/work-orders/:woId/roll-movements/:movementId
 * @access  Private (Tenant Admin only)
 */
const voidRollMovementEndpoint = async (req, res) => {
    const tenantId = req.user?.tenant;
    if (!tenantId) {
        return res.status(403).json({ success: false, message: 'Tenant context is missing.' });
    }

    let session = null;
    let useTransaction = true;
    try {
        session = await mongoose.startSession();
        session.startTransaction();
    } catch (err) {
        useTransaction = false;
    }

    try {
        const sessionOption = useTransaction ? { session } : {};
        const woQuery = WorkOrder.findOne({ _id: req.params.woId, tenant: tenantId });
        if (useTransaction && session) woQuery.session(session);
        const workOrder = await woQuery;
        if (!workOrder) {
            if (useTransaction && session) { await session.abortTransaction(); session.endSession(); }
            return res.status(404).json({ success: false, message: 'Work Order not found.' });
        }

        await editOrVoidRollMovement({
            tenantId,
            workOrder,
            movementId: req.params.movementId,
            action: 'VOID',
            reason: req.body?.reason || req.query?.reason,
            userId: req.user._id || req.user.id,
            sessionOption
        });

        if (useTransaction && session) {
            await session.commitTransaction();
            session.endSession();
        }

        const updatedSummary = await getWorkOrderReconciliationSummary({ tenantId, workOrder });
        return res.status(200).json({
            success: true,
            message: 'Roll movement voided and marked superseded.',
            data: updatedSummary
        });
    } catch (error) {
        if (useTransaction && session) {
            if (session.inTransaction()) await session.abortTransaction();
            session.endSession();
        }
        console.error('Error in voidRollMovementEndpoint:', error);
        return res.status(400).json({ success: false, message: error.message || 'Failed to void roll movement.' });
    }
};

/**
 * @desc    Get complete Material Traceability overview for a Work Order
 * @route   GET /api/work-orders/:woId/material-traceability
 * @access  Private (PRODUCTION:READ)
 */
const getWoMaterialTraceability = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({ success: false, message: 'Tenant context is missing.' });
        }
        const data = await getWorkOrderMaterialTraceability({ tenantId, workOrderId: req.params.woId });
        if (!data) {
            return res.status(404).json({ success: false, message: 'Work Order not found.' });
        }
        return res.status(200).json({ success: true, data });
    } catch (error) {
        console.error('Error in getWoMaterialTraceability:', error);
        return res.status(500).json({ success: false, message: error.message || 'Failed to load material traceability.' });
    }
};

/**
 * @desc    Get full running-balance lifecycle of a single roll across all Work Orders
 * @route   GET /api/work-orders/rolls/:rollId/lifecycle
 * @access  Private (PRODUCTION:READ or INVENTORY:READ)
 */
const getRollLifecycleEndpoint = async (req, res) => {
    try {
        const tenantId = req.user?.tenant;
        if (!tenantId) {
            return res.status(403).json({ success: false, message: 'Tenant context is missing.' });
        }
        const rollId = req.params.rollId || req.params.id;
        const data = await getSingleRollLifecycle({ tenantId, rollId });
        if (!data) {
            return res.status(404).json({ success: false, message: 'Roll not found.' });
        }
        return res.status(200).json({ success: true, data });
    } catch (error) {
        console.error('Error in getRollLifecycleEndpoint:', error);
        return res.status(500).json({ success: false, message: error.message || 'Failed to load roll lifecycle.' });
    }
};

module.exports = {
    createWorkOrder,
    updateWorkOrder,
    advanceStage,
    updateStageSpec,
    createContinuationWorkOrderCore,
    resumeBalanceProduction,
    cancelWorkOrder,
    getWorkOrders,
    getWorkOrderById,
    getPendingProductionLines,
    getAvailableRolls,
    getRollsTraceability,
    skipStage,
    unskipStage,
    getWoRollReconciliation,
    saveWoRollReconciliationEndpoint,
    editRollMovementEndpoint,
    voidRollMovementEndpoint,
    getWoMaterialTraceability,
    getRollLifecycleEndpoint
};
