const isNotApplicable = (val) => {
    if (val === null || val === undefined) return true;
    const s = String(val).trim();
    if (!s) return true;
    return /^(not applicable|n\/?a|none|-|null|undefined)$/i.test(s);
};

export const formatGsmClean = (val) => {
    if (isNotApplicable(val)) return '';
    const str = String(val).trim();
    if (!isNaN(Number(str))) return `${Number(str)} GSM`;
    if (/\b(?:Grams?|Gms?|GMS|GSM)\b/i.test(str)) {
        return str.replace(/\b(?:Grams?|Gms?|GMS|GSM)\b/gi, 'GSM').replace(/\s+/g, ' ').trim();
    }
    const m = str.match(/(\d+(?:\.\d+)?)/);
    return m ? `${m[1]} GSM` : `${str} GSM`;
};

export const pluralColour = (n) => {
    const count = Number(n || 0);
    return `${count} ${count === 1 ? 'colour' : 'colours'}`;
};

export const normalizeInkColourName = (inkItem) => {
    if (!inkItem) return '';
    const raw = typeof inkItem === 'string'
        ? inkItem
        : (inkItem.color || inkItem.colour || inkItem.shade || inkItem.rawMaterial?.materialColour || inkItem.rawMaterial?.color || inkItem.name || inkItem.rawMaterial?.name || '');
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
};

export const dedupePreserveOrder = (arr = []) => {
    const seen = new Set();
    const out = [];
    for (const item of arr) {
        const s = String(item || '').trim();
        if (!s) continue;
        const key = s.toLowerCase();
        if (!seen.has(key)) {
            seen.add(key);
            out.push(s);
        }
    }
    return out;
};

export const extractSideColourLists = (inkDetails = []) => {
    const list = Array.isArray(inkDetails) ? inkDetails : [];
    const frontRaw = [];
    const backRaw = [];
    const unsetRaw = [];

    for (const item of list) {
        const colName = normalizeInkColourName(item);
        if (!colName) continue;
        const side = typeof item === 'object' && item !== null ? String(item.side || '').toUpperCase() : '';
        if (side === 'FRONT') {
            frontRaw.push(colName);
        } else if (side === 'BACK') {
            backRaw.push(colName);
        } else if (side === 'BOTH') {
            frontRaw.push(colName);
            backRaw.push(colName);
        } else {
            unsetRaw.push(colName);
        }
    }

    return {
        frontInks: dedupePreserveOrder(frontRaw),
        backInks: dedupePreserveOrder(backRaw),
        unsetSideInks: dedupePreserveOrder(unsetRaw)
    };
};

export const cleanFgDisplayName = (rawName) => {
    if (!rawName) return '';
    let s = String(rawName).trim();
    s = s.replace(/\s*\([^)]*(?:Plain|Unprinted|Print|Front|Back|Color|Colour|Flexo)[^)]*\)\s*$/i, '').trim();
    s = s.replace(/\s*[-–|]\s*(?:Plain\s*\/\s*Unprinted|Plain|Unprinted|Print)\s*$/i, '').trim();
    return s;
};

export const resolveFgPrintDefaults = (fgObj) => {
    if (!fgObj) {
        return { category: 'Print', printSides: 'BOTH', frontColours: 1, backColours: 1 };
    }
    const rawPs = fgObj.printSides || fgObj.printSpec?.printSides || '';
    const isPlain = rawPs === 'NONE' || (!rawPs && /plain|unprinted/i.test(fgObj.name || ''));
    if (isPlain) {
        return { category: 'Plain', printSides: 'NONE', frontColours: 0, backColours: 0 };
    }
    const ps = ['FRONT_ONLY', 'BACK_ONLY', 'BOTH'].includes(rawPs) ? rawPs : 'BOTH';
    const fc = Number(fgObj.frontColours ?? fgObj.printSpec?.frontColours ?? (ps === 'BACK_ONLY' ? 0 : 1));
    const bc = Number(fgObj.backColours ?? fgObj.printSpec?.backColours ?? (ps === 'FRONT_ONLY' ? 0 : 1));
    return { category: 'Print', printSides: ps, frontColours: fc, backColours: bc };
};

export const convertDimensionToInch = (val, unit = 'cm') => {
    if (val === null || val === undefined || val === '') return '';
    const n = Number(val);
    if (isNaN(n) || n <= 0) return '';
    const u = String(unit || 'cm').trim().toLowerCase();
    if (u === 'cm' || u === 'cms' || u === 'centimeter' || u === 'centimeters') {
        return String(Number((n / 2.54).toFixed(1)));
    }
    return String(n);
};

export const buildWorkOrderDescription = ({
    fgName = '',
    fgSize = '',
    fgGsm = '',
    materialQualityFabric = '',
    fabricLaminationType = '',
    materialColour = '',
    fabricGrammage = '',
    fabricWidthInch = '',
    fabricLengthInch = '',
    productCategory = 'Print',
    printSides = 'BOTH',
    frontColours = 0,
    backColours = 0,
    frontColorsList = [],
    backColorsList = [],
    inkDetails = [],
    targetBags = 0,
    targetKg = 0
} = {}) => {
    const lines = [];

    const cleanName = cleanFgDisplayName(fgName);
    const l1Parts = [];
    if (cleanName) l1Parts.push(cleanName);
    if (!isNotApplicable(fgSize)) l1Parts.push(String(fgSize).trim());
    const cleanFgGsm = formatGsmClean(fgGsm);
    if (cleanFgGsm && (!cleanName || !cleanName.toUpperCase().includes(cleanFgGsm.toUpperCase()))) {
        l1Parts.push(cleanFgGsm);
    }
    if (l1Parts.length > 0) lines.push(l1Parts.join(', '));

    const l2Parts = [];
    if (!isNotApplicable(materialQualityFabric)) {
        const q = String(materialQualityFabric).trim();
        l2Parts.push(/fabric/i.test(q) ? q : `${q} fabric`);
    }
    if (!isNotApplicable(fabricLaminationType)) {
        const lam = String(fabricLaminationType).trim();
        l2Parts.push(/lam/i.test(lam) ? lam : `${lam} laminated`);
    }
    if (!isNotApplicable(materialColour)) {
        const col = String(materialColour).trim();
        l2Parts.push(/base\s*colour/i.test(col) ? col : `${col} base colour`);
    }
    const cleanFabGsm = formatGsmClean(fabricGrammage);
    if (cleanFabGsm) l2Parts.push(cleanFabGsm);
    if (!isNotApplicable(fabricWidthInch) && !isNotApplicable(fabricLengthInch)) {
        l2Parts.push(`${fabricWidthInch} x ${fabricLengthInch} inch`);
    }
    if (l2Parts.length > 0) lines.push(l2Parts.join(', '));

    if (productCategory === 'Plain' || printSides === 'NONE') {
        lines.push('Plain, no printing');
    } else {
        const { frontInks, backInks, unsetSideInks } = extractSideColourLists(inkDetails);
        const cleanList = (arr) => dedupePreserveOrder(
            (Array.isArray(arr) ? arr : [])
                .map((c) => normalizeInkColourName(c))
                .filter(Boolean)
        );
        const mergedFront = dedupePreserveOrder([...cleanList(frontColorsList), ...frontInks]);
        const mergedBack = dedupePreserveOrder([...cleanList(backColorsList), ...backInks]);
        const effectiveFrontCount = Number(frontColours || 0) || mergedFront.length;
        const effectiveBackCount = Number(backColours || 0) || mergedBack.length;

        if (mergedFront.length === 0 && mergedBack.length === 0 && unsetSideInks.length > 0) {
            lines.push(`Printed with ${unsetSideInks.join(', ')} (side not selected)`);
        } else {
            const frontSuffix = mergedFront.length > 0 ? ` (${mergedFront.join(', ')})` : '';
            const backSuffix = mergedBack.length > 0 ? ` (${mergedBack.join(', ')})` : '';

            if (printSides === 'BOTH') {
                lines.push(`Printed on both sides: front ${pluralColour(effectiveFrontCount)}${frontSuffix}, back ${pluralColour(effectiveBackCount)}${backSuffix}`);
            } else if (printSides === 'FRONT_ONLY') {
                lines.push(`Printed on the front side only: ${pluralColour(effectiveFrontCount)}${frontSuffix}`);
            } else if (printSides === 'BACK_ONLY') {
                lines.push(`Printed on the back side only: ${pluralColour(effectiveBackCount)}${backSuffix}`);
            }
        }
    }

    const bagsNum = Number(targetBags || 0);
    if (bagsNum > 0) {
        const kgNum = Number(targetKg || 0);
        const bagsStr = `${bagsNum.toLocaleString('en-IN')} ${bagsNum === 1 ? 'bag' : 'bags'}`;
        lines.push(kgNum > 0 ? `${bagsStr} (${kgNum.toLocaleString('en-IN', { maximumFractionDigits: 2 })} Kg)` : bagsStr);
    }

    return lines.join('\n');
};
