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

const STAGE_DISPLAY_NAMES = {
    TAPE_EXTRUSION: 'Tape Extrusion',
    CIRCULAR_WEAVING: 'Circular Weaving',
    EXTRUSION_LAMINATION: 'Extrusion Lamination',
    FLEXO_PRINTING: 'Flexo Printing',
    CUTTING_SEWING: 'Cutting & Sewing',
    STITCHING: 'Stitching',
    HANDLE_ATTACHMENT: 'Handle Attachment',
    BALING_PACKING: 'Baling & Packing'
};

const FINAL_STAGE_NAME = 'BALING_PACKING';

/**
 * Validate and build the 8-stage plan for a Work Order from Tenant settings + WO overrides.
 * Never trusts client-sent stage statuses.
 */
const buildWorkOrderStages = ({
    tenantDoc = null,
    startStage = null,
    skippedStages = null,
    assignedMachine = null,
    isAutoApproved = false,
    now = new Date()
} = {}) => {
    const companyStart = tenantDoc?.productionSettings?.activeStartingStage || 'FLEXO_PRINTING';
    const resolvedStart = (startStage && ALL_STAGE_NAMES.includes(startStage))
        ? startStage
        : (ALL_STAGE_NAMES.includes(companyStart) ? companyStart : 'FLEXO_PRINTING');

    const startIndex = ALL_STAGE_NAMES.indexOf(resolvedStart);
    if (resolvedStart === FINAL_STAGE_NAME) {
        // Allowed: Baling & Packing is the final stage (1 active stage)
    }

    const companyDefaultSkips = Array.isArray(tenantDoc?.productionSettings?.defaultSkippedStages)
        ? tenantDoc.productionSettings.defaultSkippedStages
        : [];
    const requestedSkips = Array.isArray(skippedStages) ? skippedStages : companyDefaultSkips;

    // Validate requested skips: cannot skip startStage itself or BALING_PACKING
    const explicitSkippedSet = new Set();
    for (const s of requestedSkips) {
        if (!ALL_STAGE_NAMES.includes(s)) continue;
        const idx = ALL_STAGE_NAMES.indexOf(s);
        if (idx <= startIndex) continue; // Stages before startStage are auto-skipped; startStage itself cannot be skipped
        if (s === FINAL_STAGE_NAME) {
            return { error: 'Baling & Packing (the final stage) cannot be skipped.' };
        }
        explicitSkippedSet.add(s);
    }

    const startStageLabel = STAGE_DISPLAY_NAMES[resolvedStart] || resolvedStart;
    let firstActiveAssigned = false;

    const stages = ALL_STAGE_NAMES.map((stageName, index) => {
        const sequence = index + 1;
        if (index < startIndex) {
            return {
                stageName,
                sequence,
                status: 'SKIPPED',
                isWoSkipped: true,
                skipReason: `Started from ${startStageLabel}`,
                goodOutputQty: 0,
                rejectedQty: 0
            };
        }
        if (explicitSkippedSet.has(stageName)) {
            return {
                stageName,
                sequence,
                status: 'SKIPPED',
                isWoSkipped: true,
                skipReason: 'Skipped for this Work Order',
                goodOutputQty: 0,
                rejectedQty: 0
            };
        }
        if (isAutoApproved && !firstActiveAssigned) {
            firstActiveAssigned = true;
            return {
                stageName,
                sequence,
                status: 'ACTIVE',
                startedAt: now,
                machine: assignedMachine || null,
                goodOutputQty: 0,
                rejectedQty: 0
            };
        }
        return {
            stageName,
            sequence,
            status: 'PENDING',
            goodOutputQty: 0,
            rejectedQty: 0
        };
    });

    const activeStages = stages.filter((s) => s.status !== 'SKIPPED');
    if (activeStages.length === 0) {
        return { error: 'At least one production stage must remain active.' };
    }

    return {
        startStage: resolvedStart,
        skippedStages: Array.from(explicitSkippedSet),
        stages,
        activeStageCount: activeStages.length
    };
};

module.exports = {
    ALL_STAGE_NAMES,
    STAGE_DISPLAY_NAMES,
    FINAL_STAGE_NAME,
    buildWorkOrderStages
};
