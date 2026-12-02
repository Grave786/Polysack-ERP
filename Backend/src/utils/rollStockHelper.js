const ROLL_LOW_STOCK_PERCENT = 10;

const extractId = (ref) => {
    if (!ref) return '';
    if (typeof ref === 'object' && ref._id) return String(ref._id);
    return String(ref);
};

/**
 * Compute remaining length, remaining weight, stock status, and flags for a roll.
 * - lengthNotRecorded: when originalMeters is null/undefined/<= 0, stock is evaluated from weight so blank length never zeroes out stock.
 * - Statuses: OUT_OF_STOCK, LOW_STOCK (<= ROLL_LOW_STOCK_PERCENT%), IN_STOCK, DAMAGED.
 */
const computeRollStockStatus = ({
    originalMeters = 0,
    usedMeters = 0,
    originalWeightKg = 0,
    usedWeightKg = 0,
    isDamaged = false
} = {}) => {
    const origM = Number(originalMeters || 0);
    const usedM = Math.max(0, Number(usedMeters || 0));
    const origKg = Number(originalWeightKg || 0);
    const usedKg = Math.max(0, Number(usedWeightKg || 0));

    const lengthNotRecorded = origM <= 0;
    const remainingMeters = lengthNotRecorded ? null : Math.max(0, Number((origM - usedM).toFixed(3)));
    const remainingWeightKg = origKg > 0 ? Math.max(0, Number((origKg - usedKg).toFixed(3))) : 0;

    let stockStatus = 'IN_STOCK';
    let statusReason = '';

    if (isDamaged) {
        stockStatus = 'DAMAGED';
        statusReason = 'Damaged roll — cannot be issued';
    } else if (lengthNotRecorded && origKg <= 0) {
        stockStatus = 'NOT_RECORDED';
        statusReason = 'Weight and length not recorded';
    } else if (lengthNotRecorded) {
        if (remainingWeightKg <= 0.001) {
            stockStatus = 'OUT_OF_STOCK';
            statusReason = 'Out of stock: 0 Kg remaining';
        } else if ((remainingWeightKg / origKg) * 100 <= ROLL_LOW_STOCK_PERCENT) {
            stockStatus = 'LOW_STOCK';
            statusReason = `Low stock: only ${remainingWeightKg} Kg left`;
        } else {
            stockStatus = 'IN_STOCK';
        }
    } else {
        const outByMeters = remainingMeters <= 0.001;
        const outByWeight = origKg > 0 && remainingWeightKg <= 0.001;
        if (outByMeters || outByWeight) {
            stockStatus = 'OUT_OF_STOCK';
            statusReason = `Out of stock: ${remainingMeters} m / ${remainingWeightKg} Kg remaining`;
        } else {
            const pctM = (remainingMeters / origM) * 100;
            const pctKg = origKg > 0 ? (remainingWeightKg / origKg) * 100 : 100;
            if (pctM <= ROLL_LOW_STOCK_PERCENT || pctKg <= ROLL_LOW_STOCK_PERCENT) {
                stockStatus = 'LOW_STOCK';
                statusReason = `Low stock: only ${remainingMeters} m / ${remainingWeightKg} Kg left`;
            } else {
                stockStatus = 'IN_STOCK';
            }
        }
    }

    return {
        lengthNotRecorded,
        isDamaged: Boolean(isDamaged),
        remainingMeters,
        remainingWeightKg,
        stockStatus,
        statusReason
    };
};

/**
 * A raw material is roll-tracked only when its Category identifies a fabric roll
 * (e.g. "Fabric", "Fabric Roll(s)", "PP Woven Fabric", "Woven Fabric", "Laminated Fabric").
 * Excludes non-roll categories such as Narrow Fabrics (Niwar), Woven Handles, Core/Tape Rolls, Resin, Ink, Thread.
 */
const isRollTrackedMaterial = (rm) => {
    if (!rm || !rm.category) return false;
    const catName = (typeof rm.category === 'object' ? rm.category?.name : rm.category || '').trim().toLowerCase();
    if (!catName) return false;
    if (catName === 'fabric' || catName === 'fabrics' || catName === 'fabric roll' || catName === 'fabric rolls') {
        return true;
    }
    return (
        catName.includes('fabric') &&
        !catName.includes('narrow') &&
        !catName.includes('niwar') &&
        !catName.includes('bag')
    );
};

module.exports = {
    ROLL_LOW_STOCK_PERCENT,
    extractId,
    computeRollStockStatus,
    isRollTrackedMaterial
};
