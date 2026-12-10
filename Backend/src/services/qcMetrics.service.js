const mongoose = require('mongoose');
const QCInspection = require('../models/qcInspection.model');
const WorkOrder = require('../models/workOrder.model');
const ProductionLog = require('../models/productionLog.model');
const FinishedGood = require('../models/finishedGood.model');
const StockTransaction = require('../models/stockTransaction.model');
const { resolveBagWeightSpec } = require('../utils/bagWeightHelper');

/**
 * Format Date or string to IST YYYY-MM-DD
 */
const toIstYmd = (val) => {
    const d = val ? new Date(val) : new Date();
    if (isNaN(d.getTime())) {
        return new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).format(new Date());
    }
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(d);
};

/**
 * Parse start/end inputs into IST calendar day boundaries [00:00:00.000+05:30, 23:59:59.999+05:30].
 */
const resolveIstRange = (from, to) => {
    const normalizeYmd = (v, fallback) => {
        if (!v) return fallback;
        if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim())) {
            return v.trim();
        }
        return toIstYmd(v);
    };
    const todayYmd = toIstYmd(new Date());
    const startYmd = normalizeYmd(from, todayYmd);
    const endYmd = normalizeYmd(to, startYmd);
    return {
        rangeStart: new Date(`${startYmd}T00:00:00.000+05:30`),
        rangeEnd: new Date(`${endYmd}T23:59:59.999+05:30`),
        startYmd,
        endYmd
    };
};

/**
 * Convert a QC certificate quantity to Bags ONLY when the certificate's own unit
 * is explicitly stored in weight units (Kg / g); otherwise it is already in Bags.
 */
const convertCertQtyToBags = (qty, certUnit, fgDoc) => {
    const n = Number(qty || 0);
    if (!Number.isFinite(n) || n === 0) return 0;
    const u = String(certUnit || '').trim().toLowerCase();

    if (['kg', 'kgs', 'kilogram', 'kilograms', 'kilo'].includes(u)) {
        const spec = resolveBagWeightSpec(fgDoc);
        if (spec?.weightKg && spec.weightKg > 0) {
            return Number((n / spec.weightKg).toFixed(3));
        }
    } else if (['g', 'gm', 'gms', 'gram', 'grams'].includes(u)) {
        const spec = resolveBagWeightSpec(fgDoc);
        if (spec?.weightGrams && spec.weightGrams > 0) {
            return Number((n / spec.weightGrams).toFixed(3));
        }
    }
    return Number(n.toFixed(3));
};

/**
 * SINGLE SOURCE OF TRUTH (per Work Order):
 * pendingQcForWorkOrder = good output of the WO's final NON-SKIPPED stage
 * (sum of its stage production logs, or legacy stage/WO completedQuantity if no logs exist)
 * minus sum of passed + rejected quantities of non-voided outbound QC certificates.
 */
const pendingQcForWorkOrder = async ({ tenantId, workOrder, sessionOption = {}, excludeQcId = null }) => {
    if (!tenantId || !workOrder) {
        return { totalProduced: 0, alreadyInspected: 0, remaining: 0, finalStageName: '' };
    }
    const tenantObjId = new mongoose.Types.ObjectId(tenantId);
    const woObjId = new mongoose.Types.ObjectId(workOrder._id || workOrder);

    const stages = Array.isArray(workOrder.stages) ? workOrder.stages : [];
    const nonSkippedStages = stages.filter((s) => s.status !== 'SKIPPED');
    const finalStage = nonSkippedStages.length > 0 ? nonSkippedStages[nonSkippedStages.length - 1] : null;
    const finalStageName = finalStage?.stageName || '';

    let totalProduced = 0;
    if (finalStageName) {
        const aggPipeline = [
            {
                $match: {
                    tenant: tenantObjId,
                    workOrder: woObjId,
                    $or: [
                        { stage: finalStageName },
                        { stageName: finalStageName }
                    ]
                }
            },
            {
                $group: {
                    _id: null,
                    total: { $sum: '$quantity' },
                    count: { $sum: 1 }
                }
            }
        ];
        let aggQuery = ProductionLog.aggregate(aggPipeline);
        if (sessionOption.session) aggQuery = aggQuery.session(sessionOption.session);
        const aggResult = await aggQuery;
        if (aggResult.length > 0 && Number(aggResult[0].count || 0) > 0) {
            totalProduced = Number(aggResult[0].total || 0);
        } else {
            totalProduced = Number(finalStage?.goodOutputQty || finalStage?.completedQuantity || workOrder.completedQuantity || 0);
        }
    } else {
        totalProduced = Number(workOrder.completedQuantity || 0);
    }

    const qcFilter = {
        tenant: tenantObjId,
        inspectionType: 'OUTBOUND',
        workOrder: woObjId,
        qcStatus: { $nin: ['VOIDED', 'SUPERSEDED'] },
        isVoided: { $ne: true },
        status: { $nin: ['VOIDED', 'SUPERSEDED'] }
    };
    if (excludeQcId) {
        qcFilter._id = { $ne: excludeQcId };
    }
    const qcQuery = QCInspection.find(qcFilter).select('passedQty rejectedQty');
    if (sessionOption.session) qcQuery.session(sessionOption.session);
    const existingQcs = await qcQuery;

    const alreadyInspected = Number(
        existingQcs.reduce((sum, q) => sum + Number(q.passedQty || 0) + Number(q.rejectedQty || 0), 0).toFixed(3)
    );
    const remaining = Math.max(0, Number((totalProduced - alreadyInspected).toFixed(3)));

    return {
        totalProduced: Number(totalProduced.toFixed(3)),
        alreadyInspected,
        remaining,
        finalStageName
    };
};

/**
 * Batch version of pendingQcForWorkOrder across all IN_PROGRESS / COMPLETED Work Orders
 * using 3 indexed queries (no per-WO loops).
 */
const getTotalAwaitingQcBags = async (tenantId) => {
    if (!tenantId) return 0;
    const tenantObjId = new mongoose.Types.ObjectId(tenantId);

    const workOrders = await WorkOrder.find({
        tenant: tenantObjId,
        status: { $in: ['IN_PROGRESS', 'COMPLETED'] },
        finishedGood: { $ne: null }
    })
        .select('_id stages completedQuantity')
        .lean();

    if (workOrders.length === 0) return 0;

    const woIds = workOrders.map((w) => w._id);

    const [logAgg, qcAgg] = await Promise.all([
        ProductionLog.aggregate([
            { $match: { tenant: tenantObjId, workOrder: { $in: woIds } } },
            {
                $group: {
                    _id: {
                        workOrder: '$workOrder',
                        stage: { $toUpper: { $ifNull: ['$stage', '$stageName'] } }
                    },
                    total: { $sum: '$quantity' },
                    count: { $sum: 1 }
                }
            }
        ]),
        QCInspection.aggregate([
            {
                $match: {
                    tenant: tenantObjId,
                    inspectionType: 'OUTBOUND',
                    workOrder: { $in: woIds },
                    qcStatus: { $nin: ['VOIDED', 'SUPERSEDED'] },
                    isVoided: { $ne: true },
                    status: { $nin: ['VOIDED', 'SUPERSEDED'] }
                }
            },
            {
                $group: {
                    _id: '$workOrder',
                    inspected: {
                        $sum: {
                            $add: [
                                { $ifNull: ['$passedQty', 0] },
                                { $ifNull: ['$rejectedQty', 0] }
                            ]
                        }
                    }
                }
            }
        ])
    ]);

    const logMap = new Map();
    for (const row of logAgg) {
        const key = `${String(row._id.workOrder)}::${String(row._id.stage || '')}`;
        logMap.set(key, { total: Number(row.total || 0), count: Number(row.count || 0) });
    }

    const qcMap = new Map();
    for (const row of qcAgg) {
        qcMap.set(String(row._id), Number(row.inspected || 0));
    }

    let totalAwaiting = 0;
    for (const wo of workOrders) {
        const stages = Array.isArray(wo.stages) ? wo.stages : [];
        const nonSkipped = stages.filter((s) => s.status !== 'SKIPPED');
        const finalStage = nonSkipped.length > 0 ? nonSkipped[nonSkipped.length - 1] : null;
        const finalStageName = String(finalStage?.stageName || '').toUpperCase();

        let totalProduced = 0;
        if (finalStageName) {
            const logEntry = logMap.get(`${String(wo._id)}::${finalStageName}`);
            if (logEntry && logEntry.count > 0) {
                totalProduced = logEntry.total;
            } else {
                totalProduced = Number(finalStage?.goodOutputQty || finalStage?.completedQuantity || wo.completedQuantity || 0);
            }
        } else {
            totalProduced = Number(wo.completedQuantity || 0);
        }

        const inspected = qcMap.get(String(wo._id)) || 0;
        totalAwaiting += Math.max(0, totalProduced - inspected);
    }

    return Math.round(totalAwaiting);
};

/**
 * Shared server function:
 * qcPassedBagsInRange(tenantId, from, to) = sum of passedQty (in Bags) of non-voided,
 * non-superseded OUTBOUND QC certificates within the IST calendar day range [from, to],
 * grouped by FinishedGood, with a server-side cross-check against linked QC_PASSED StockTransactions.
 */
const qcPassedBagsInRange = async ({ tenantId, from, to }) => {
    if (!tenantId) {
        return { totalPassedBags: 0, totalRejectedBags: 0, byFinishedGood: [], rangeStart: null, rangeEnd: null };
    }
    const tenantObjId = new mongoose.Types.ObjectId(tenantId);
    const { rangeStart, rangeEnd } = resolveIstRange(from, to);

    const qcFilter = {
        tenant: tenantObjId,
        inspectionType: 'OUTBOUND',
        qcStatus: { $nin: ['VOIDED', 'SUPERSEDED'] },
        isVoided: { $ne: true },
        status: { $nin: ['VOIDED', 'SUPERSEDED'] }
    };

    const [qcAgg, allTimeAgg] = await Promise.all([
        QCInspection.aggregate([
            {
                $addFields: {
                    effectiveCertDate: { $ifNull: ['$inspectionDate', '$createdAt'] }
                }
            },
            {
                $match: {
                    ...qcFilter,
                    effectiveCertDate: { $gte: rangeStart, $lte: rangeEnd }
                }
            },
            {
                $group: {
                    _id: {
                        finishedGood: '$finishedGood',
                        unit: { $ifNull: ['$unit', ''] }
                    },
                    passedRaw: { $sum: { $ifNull: ['$passedQty', 0] } },
                    rejectedRaw: { $sum: { $ifNull: ['$rejectedQty', 0] } },
                    certNumbers: { $addToSet: '$qcCertificateNumber' }
                }
            }
        ]),
        QCInspection.aggregate([
            { $match: qcFilter },
            {
                $group: {
                    _id: {
                        finishedGood: '$finishedGood',
                        unit: { $ifNull: ['$unit', ''] }
                    },
                    passedRaw: { $sum: { $ifNull: ['$passedQty', 0] } }
                }
            }
        ])
    ]);

    if (qcAgg.length === 0) {
        return { totalPassedBags: 0, totalRejectedBags: 0, byFinishedGood: [], rangeStart, rangeEnd };
    }

    const fgIds = Array.from(new Set([
        ...qcAgg.map((r) => r._id?.finishedGood),
        ...allTimeAgg.map((r) => r._id?.finishedGood)
    ].filter(Boolean)));
    const fgDocs = fgIds.length > 0
        ? await FinishedGood.find({ _id: { $in: fgIds }, tenant: tenantObjId })
            .select('name code uom bagWeightGms tareWeightGram weightPerBagGrams avgBagWeightGms fabricGSM gsm fabricGsm dimensions dimensionUnit linerWeightGms laminationWeightGms laminationGSM')
            .populate('uom', 'name symbol abbreviation')
            .lean()
        : [];
    const fgMap = new Map(fgDocs.map((fg) => [String(fg._id), fg]));

    let totalPassedBags = 0;
    let totalRejectedBags = 0;
    const allCertNumbers = [];
    const byFgMap = new Map();

    for (const row of qcAgg) {
        const fgId = row._id?.finishedGood;
        const certUnit = row._id?.unit || '';
        const fgDoc = fgId ? fgMap.get(String(fgId)) : null;
        const passedBags = convertCertQtyToBags(row.passedRaw, certUnit, fgDoc);
        const rejectedBags = convertCertQtyToBags(row.rejectedRaw, certUnit, fgDoc);
        totalPassedBags += passedBags;
        totalRejectedBags += rejectedBags;
        if (Array.isArray(row.certNumbers)) {
            row.certNumbers.forEach((c) => {
                if (c) allCertNumbers.push(c);
            });
        }
        const fgKey = String(fgId || '');
        const prev = byFgMap.get(fgKey) || { finishedGoodId: fgId, passedBags: 0, rejectedBags: 0 };
        prev.passedBags += passedBags;
        prev.rejectedBags += rejectedBags;
        byFgMap.set(fgKey, prev);
    }
    const byFinishedGood = Array.from(byFgMap.values());

    // Safety net: warn on server if range headline exceeds total passed across all outbound certificates of the tenant
    let allTimePassedBags = 0;
    for (const row of allTimeAgg) {
        const fgId = row._id?.finishedGood;
        const certUnit = row._id?.unit || '';
        const fgDoc = fgId ? fgMap.get(String(fgId)) : null;
        allTimePassedBags += convertCertQtyToBags(row.passedRaw, certUnit, fgDoc);
    }
    if (totalPassedBags > allTimePassedBags + 0.01) {
        console.warn(
            `[QC Safety Net Warning] Tenant ${tenantId}: range passed bags (${totalPassedBags}) exceeds all-time outbound QC passed bags (${allTimePassedBags}).`
        );
    }

    // Server-side cross-check against linked QC_PASSED StockTransactions
    if (allCertNumbers.length > 0 && totalPassedBags > 0) {
        try {
            const txnAgg = await StockTransaction.aggregate([
                {
                    $match: {
                        tenant: tenantObjId,
                        itemType: 'FINISHED_GOOD',
                        transactionType: 'QC_PASSED',
                        referenceNumber: { $in: allCertNumbers }
                    }
                },
                {
                    $group: {
                        _id: '$item',
                        totalQty: { $sum: { $ifNull: ['$quantity', 0] } }
                    }
                }
            ]);
            let totalTxnBags = 0;
            for (const t of txnAgg) {
                totalTxnBags += Number(t.totalQty || 0);
            }
            if (Math.abs(totalPassedBags - totalTxnBags) > 0.01) {
                console.warn(
                    `[QC Consistency Warning] Tenant ${tenantId}: Outbound QC passed bags (${totalPassedBags}) differs from linked FG QC_PASSED stock transactions (${totalTxnBags}) for range ${rangeStart.toISOString()}..${rangeEnd.toISOString()}.`
                );
            }
        } catch (err) {
            console.warn('[QC Consistency Warning] StockTransaction cross-check skipped:', err.message);
        }
    }

    return {
        totalPassedBags: Math.round(totalPassedBags),
        totalRejectedBags: Math.round(totalRejectedBags),
        byFinishedGood,
        rangeStart,
        rangeEnd
    };
};

/**
 * Good output of each Work Order's final non-skipped stage logged in [from, to] (IST).
 */
const getProducedBagsFinalStageInRange = async ({ tenantId, from, to }) => {
    if (!tenantId) return 0;
    const tenantObjId = new mongoose.Types.ObjectId(tenantId);
    const { rangeStart, rangeEnd } = resolveIstRange(from, to);

    const logAgg = await ProductionLog.aggregate([
        {
            $addFields: {
                effectiveLogDate: { $ifNull: ['$date', '$createdAt'] }
            }
        },
        {
            $match: {
                tenant: tenantObjId,
                effectiveLogDate: { $gte: rangeStart, $lte: rangeEnd }
            }
        },
        {
            $group: {
                _id: {
                    workOrder: '$workOrder',
                    stage: { $toUpper: { $ifNull: ['$stage', '$stageName'] } }
                },
                total: { $sum: { $ifNull: ['$quantity', 0] } }
            }
        }
    ]);

    if (logAgg.length === 0) return 0;

    const woIds = Array.from(new Set(logAgg.map((r) => r._id?.workOrder).filter(Boolean)));
    const wos = await WorkOrder.find({ _id: { $in: woIds }, tenant: tenantObjId })
        .select('_id stages')
        .lean();

    const finalStageByWo = new Map();
    for (const wo of wos) {
        const nonSkipped = (wo.stages || []).filter((s) => s.status !== 'SKIPPED');
        const finalStage = nonSkipped.length > 0 ? nonSkipped[nonSkipped.length - 1] : null;
        if (finalStage?.stageName) {
            finalStageByWo.set(String(wo._id), String(finalStage.stageName).toUpperCase());
        }
    }

    let totalProduced = 0;
    for (const row of logAgg) {
        const woIdStr = String(row._id?.workOrder || '');
        const expectedFinal = finalStageByWo.get(woIdStr);
        if (expectedFinal && String(row._id?.stage || '').toUpperCase() === expectedFinal) {
            totalProduced += Number(row.total || 0);
        }
    }

    return Math.round(totalProduced);
};

/**
 * Last N IST calendar days ending today, zero-filled:
 * [{ date: 'YYYY-MM-DD', qcPassedBags, rejectedBags }]
 * Uses the exact same OUTBOUND QC rules and convertCertQtyToBags helper as qcPassedBagsInRange.
 */
const qcPassedBagsDailySeries = async ({ tenantId, days = 7 }) => {
    const numDays = Math.max(1, Number(days) || 7);
    const todayYmd = toIstYmd(new Date());
    const [y, m, d] = todayYmd.split('-').map(Number);
    const endUtc = new Date(Date.UTC(y, m - 1, d));
    const dayKeys = [];
    for (let i = numDays - 1; i >= 0; i--) {
        const dt = new Date(endUtc.getTime() - i * 86400000);
        const yy = dt.getUTCFullYear();
        const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(dt.getUTCDate()).padStart(2, '0');
        dayKeys.push(`${yy}-${mm}-${dd}`);
    }

    const emptySeries = dayKeys.map((date) => ({
        date,
        qcPassedBags: 0,
        rejectedBags: 0
    }));

    if (!tenantId) return emptySeries;

    const tenantObjId = new mongoose.Types.ObjectId(tenantId);
    const { rangeStart, rangeEnd } = resolveIstRange(dayKeys[0], dayKeys[dayKeys.length - 1]);

    const agg = await QCInspection.aggregate([
        {
            $addFields: {
                effectiveCertDate: { $ifNull: ['$inspectionDate', '$createdAt'] }
            }
        },
        {
            $match: {
                tenant: tenantObjId,
                inspectionType: 'OUTBOUND',
                qcStatus: { $nin: ['VOIDED', 'SUPERSEDED'] },
                isVoided: { $ne: true },
                status: { $nin: ['VOIDED', 'SUPERSEDED'] },
                effectiveCertDate: { $gte: rangeStart, $lte: rangeEnd }
            }
        },
        {
            $group: {
                _id: {
                    day: {
                        $dateToString: {
                            format: '%Y-%m-%d',
                            date: '$effectiveCertDate',
                            timezone: 'Asia/Kolkata'
                        }
                    },
                    finishedGood: '$finishedGood',
                    unit: { $ifNull: ['$unit', ''] }
                },
                passedRaw: { $sum: { $ifNull: ['$passedQty', 0] } },
                rejectedRaw: { $sum: { $ifNull: ['$rejectedQty', 0] } }
            }
        }
    ]);

    if (agg.length === 0) return emptySeries;

    const fgIds = Array.from(new Set(agg.map((r) => r._id?.finishedGood).filter(Boolean)));
    const fgDocs = fgIds.length > 0
        ? await FinishedGood.find({ _id: { $in: fgIds }, tenant: tenantObjId })
            .select('name code uom bagWeightGms tareWeightGram weightPerBagGrams avgBagWeightGms fabricGSM gsm fabricGsm dimensions dimensionUnit linerWeightGms laminationWeightGms laminationGSM')
            .populate('uom', 'name symbol abbreviation')
            .lean()
        : [];
    const fgMap = new Map(fgDocs.map((fg) => [String(fg._id), fg]));

    const byDay = new Map(emptySeries.map((item) => [item.date, { ...item }]));
    for (const row of agg) {
        const dayStr = row._id?.day;
        const entry = byDay.get(dayStr);
        if (!entry) continue;
        const fgDoc = row._id?.finishedGood ? fgMap.get(String(row._id.finishedGood)) : null;
        const certUnit = row._id?.unit || '';
        entry.qcPassedBags += convertCertQtyToBags(row.passedRaw, certUnit, fgDoc);
        entry.rejectedBags += convertCertQtyToBags(row.rejectedRaw, certUnit, fgDoc);
    }

    return dayKeys.map((k) => {
        const e = byDay.get(k);
        return {
            date: k,
            qcPassedBags: Math.round(e.qcPassedBags),
            rejectedBags: Math.round(e.rejectedBags)
        };
    });
};

module.exports = {
    pendingQcForWorkOrder,
    getTotalAwaitingQcBags,
    qcPassedBagsInRange,
    qcPassedBagsDailySeries,
    getProducedBagsFinalStageInRange,
    resolveIstRange
};
