import { useState, useEffect } from 'react';
import SlideOverPanel from '../shared/SlideOverPanel';
import axiosInstance from '../../api/axiosInstance';
import WorkOrderShortageModal from './WorkOrderShortageModal';
import InlineLookupSelect from '../shared/InlineLookupSelect';
import SearchableSelect from '../shared/SearchableSelect';
import { getTodayLocalDateString, formatDate } from '../../utils/dateUtils';
import { formatGsmDisplay } from '../../utils/gsmUtils';
import { resolveBagWeightSpec } from '../../utils/bagWeightHelper';
import {
    formatGsmClean,
    pluralColour,
    normalizeInkColourName,
    extractSideColourLists,
    resolveFgPrintDefaults,
    convertDimensionToInch,
    buildWorkOrderDescription
} from '../../utils/workOrderDescriptionHelper';
import toast from 'react-hot-toast';
import { useAuthStore } from '../../store/authStore';
import { isTenantAdmin, checkIsSuperAdmin } from '../../utils/permissionUtils';
import PackingSlipRollsSection, { createEmptyRoll } from '../shared/PackingSlipRollsSection';
import {
    Layers,
    Info,
    FileSpreadsheet,
    FileText,
    UploadCloud,
    Trash2,
    X,
    Paperclip,
    Plus,
    Lock,
    AlertTriangle,
    Link2
} from 'lucide-react';

const STAGE_LABELS = {
    'TAPE_EXTRUSION': 'Stage 1: Tape Extrusion',
    'CIRCULAR_WEAVING': 'Stage 2: Circular Weaving',
    'EXTRUSION_LAMINATION': 'Stage 3: Extrusion Lamination',
    'FLEXO_PRINTING': 'Stage 4: Flexo Printing',
    'CUTTING_SEWING': 'Stage 5: Cutting & Sewing',
    'STITCHING': 'Stage 6: Stitching',
    'HANDLE_ATTACHMENT': 'Stage 7: Handle Attachment',
    'BALING_PACKING': 'Stage 8: Baling & Packing'
};

const STAGE_SHORT_LABELS = {
    'TAPE_EXTRUSION': 'Tape Extrusion',
    'CIRCULAR_WEAVING': 'Circular Weaving',
    'EXTRUSION_LAMINATION': 'Extrusion Lamination',
    'FLEXO_PRINTING': 'Flexo Printing',
    'CUTTING_SEWING': 'Cutting & Sewing',
    'STITCHING': 'Stitching',
    'HANDLE_ATTACHMENT': 'Handle Attachment',
    'BALING_PACKING': 'Baling & Packing'
};

const ALL_STAGE_KEYS = [
    'TAPE_EXTRUSION',
    'CIRCULAR_WEAVING',
    'EXTRUSION_LAMINATION',
    'FLEXO_PRINTING',
    'CUTTING_SEWING',
    'STITCHING',
    'HANDLE_ATTACHMENT',
    'BALING_PACKING'
];

export default function CreateWorkOrderModal({ isOpen, onClose, onSuccess, workOrderToEdit = null, initialSoLine = null }) {
    // Dropdown master lists
    const [customers, setCustomers] = useState([]);
    const [finishedGoods, setFinishedGoods] = useState([]);
    const [machines, setMachines] = useState([]);
    const [pendingSoLines, setPendingSoLines] = useState([]);
    const [activeStartingStage, setActiveStartingStage] = useState('FLEXO_PRINTING');
    const [companyDefaultSkips, setCompanyDefaultSkips] = useState([]);
    const [startStage, setStartStage] = useState('FLEXO_PRINTING');
    const [skippedStages, setSkippedStages] = useState([]);
    const [isLoadingDropdowns, setIsLoadingDropdowns] = useState(false);

    // Sales Order Linking State
    const [selectedSalesOrderId, setSelectedSalesOrderId] = useState('');
    const [selectedSalesOrderLineId, setSelectedSalesOrderLineId] = useState('');
    const [allowOverPlan, setAllowOverPlan] = useState(false);
    const [allowOverPlanReason, setAllowOverPlanReason] = useState('');

    // Core Work Order Form State
    const [customer, setCustomer] = useState('');
    const [finishedGood, setFinishedGood] = useState('');
    const [targetQuantity, setTargetQuantity] = useState('');
    const [targetKg, setTargetKg] = useState('');
    const [priority, setPriority] = useState('MEDIUM');
    const [assignedMachine, setAssignedMachine] = useState('');
    const [assignedOperators, setAssignedOperators] = useState([]);
    const [employees, setEmployees] = useState([]);
    const [isSubmitting, setIsSubmitting] = useState(false);

    const user = useAuthStore((state) => state.user);
    const isAdmin = isTenantAdmin(user) || checkIsSuperAdmin(user);

    // Job Order Details Form State
    const [orderDate, setOrderDate] = useState(getTodayLocalDateString());
    const [productCategory, setProductCategory] = useState('Print');
    const [printSides, setPrintSides] = useState('BOTH');
    const [frontColours, setFrontColours] = useState(1);
    const [backColours, setBackColours] = useState(1);
    const [frontColorsList, setFrontColorsList] = useState([]);
    const [backColorsList, setBackColorsList] = useState([]);
    const [jobDescriptionPrintColours, setJobDescriptionPrintColours] = useState('One Colour');
    const [jobDescriptionPrintSide, setJobDescriptionPrintSide] = useState('Single Side');
    const [customPrintSide, setCustomPrintSide] = useState('');
    const [materialQualityFabric, setMaterialQualityFabric] = useState('');
    const [fabricLaminationType, setFabricLaminationType] = useState('');
    const [materialColour, setMaterialColour] = useState('');
    const [printingColour, setPrintingColour] = useState('');
    const [fabricGrammage, setFabricGrammage] = useState('');
    const [bagWeightGms, setBagWeightGms] = useState('');
    const [fabricAverage, setFabricAverage] = useState('');
    const [fabricWidthInch, setFabricWidthInch] = useState('');
    const [fabricLengthInch, setFabricLengthInch] = useState('');
    const [customerContactNumber, setCustomerContactNumber] = useState('');
    const [contactPersonName, setContactPersonName] = useState('');
    const [contactPersonDesignation, setContactPersonDesignation] = useState('');
    const [totalOrderQuantity, setTotalOrderQuantity] = useState('');
    const [totalOrderQuantityUnit, setTotalOrderQuantityUnit] = useState('Bags');
    const [orderConfirmed, setOrderConfirmed] = useState(false);
    const [expectedDeliveryDate, setExpectedDeliveryDate] = useState('');
    const [purchaseOrderFiles, setPurchaseOrderFiles] = useState([]);
    const [rolls, setRolls] = useState([createEmptyRoll(1)]);
    const [rawMaterials, setRawMaterials] = useState([]);
    const [primaryMaterial, setPrimaryMaterial] = useState({
        rawMaterial: '',
        qtyPerBag: '',
        source: 'BOM',
        bomRawMaterial: '',
        bomCode: '',
        note: '',
        isSubstituted: false
    });
    const [additionalMaterials, setAdditionalMaterials] = useState([]);
    const [materialsEdited, setMaterialsEdited] = useState(false);
    const [bomPrimaryHint, setBomPrimaryHint] = useState('');
    const [inks, setInks] = useState([]);
    const [inkDetails, setInkDetails] = useState([]);
    const [printInstructions, setPrintInstructions] = useState({
        matter: '',
        layoutSide: '',
        layoutNote: '',
        artworkRef: '',
        artworkVersion: '',
        frontShadeRef: '',
        backShadeRef: '',
        approvalStatus: 'Pending',
        approvedBy: '',
        approvalDate: ''
    });
    const [packingInstructions, setPackingInstructions] = useState({
        piecesPerBundle: '',
        bundlesPerBale: '',
        labelMarkingText: '',
        specialInstructions: ''
    });
    const [artworkFiles, setArtworkFiles] = useState([]);

    // Auto-generated Editable Description State
    const [description, setDescription] = useState('');
    const [isDescriptionManuallyEdited, setIsDescriptionManuallyEdited] = useState(false);

    // Raw Material Attributes (shared masters: Quality Fabric, Lamination, Colours, Grammage)
    const [rmAttributes, setRmAttributes] = useState({});

    // Inline Attribute Modal State for on-the-fly Add/Edit
    const [attributeModal, setAttributeModal] = useState({
        isOpen: false,
        mode: 'ADD',
        attributeType: '',
        attributeLabel: '',
        customTarget: null,
        itemId: null,
        inputValue: '',
        prevName: '',
        isSaving: false
    });

    // Shortage Modal State
    const [shortageList, setShortageList] = useState([]);
    const [isShortageModalOpen, setIsShortageModalOpen] = useState(false);
    const [selectedFgObj, setSelectedFgObj] = useState(null);

    // Reset Form Fields
    const resetForm = () => {
        setSelectedSalesOrderId('');
        setSelectedSalesOrderLineId('');
        setAllowOverPlan(false);
        setAllowOverPlanReason('');
        setTargetQuantity('');
        setTargetKg('');
        setAssignedMachine('');
        setAssignedOperators([]);
        setStartStage(activeStartingStage || 'FLEXO_PRINTING');
        setSkippedStages(companyDefaultSkips || []);
        setPrimaryMaterial({
            rawMaterial: '',
            qtyPerBag: '',
            source: 'BOM',
            bomRawMaterial: '',
            bomCode: '',
            note: '',
            isSubstituted: false
        });
        setAdditionalMaterials([]);
        setMaterialsEdited(false);
        setBomPrimaryHint('');
        setPriority('MEDIUM');
        setOrderDate(getTodayLocalDateString());
        setProductCategory('Print');
        setPrintSides('BOTH');
        setFrontColours(1);
        setBackColours(1);
        setJobDescriptionPrintColours('One Colour');
        setJobDescriptionPrintSide('Single Side');
        setCustomPrintSide('');
        setMaterialQualityFabric('');
        setFabricLaminationType('');
        setMaterialColour('');
        setPrintingColour('');
        setFabricGrammage('');
        setBagWeightGms('');
        setFabricAverage('');
        setFabricWidthInch('');
        setFabricLengthInch('');
        setCustomerContactNumber('');
        setContactPersonName('');
        setContactPersonDesignation('');
        setTotalOrderQuantity('');
        setTotalOrderQuantityUnit('Pcs');
        setOrderConfirmed(false);
        setExpectedDeliveryDate('');
        setPurchaseOrderFiles([]);
        setRolls([createEmptyRoll(1)]);
        setInks([]);
        setInkDetails([]);
        setPrintInstructions({
            matter: '',
            layoutSide: '',
            layoutNote: '',
            artworkRef: '',
            artworkVersion: '',
            frontShadeRef: '',
            backShadeRef: '',
            approvalStatus: 'Pending',
            approvedBy: '',
            approvalDate: ''
        });
        setPackingInstructions({
            piecesPerBundle: '',
            bundlesPerBale: '',
            labelMarkingText: '',
            specialInstructions: ''
        });
        setArtworkFiles([]);
        setDescription('');
        setIsDescriptionManuallyEdited(false);
    };

    const applyFgDefaultsToForm = (fgObj) => {
        if (!fgObj) return;
        const sourceInks = (Array.isArray(fgObj.inkDetails) && fgObj.inkDetails.length > 0)
            ? fgObj.inkDetails
            : (Array.isArray(fgObj.inks) && fgObj.inks.length > 0 ? fgObj.inks : []);

        if (sourceInks.length > 0) {
            const prefilled = sourceInks
                .map((item) => {
                    const colName = normalizeInkColourName(item);
                    if (!colName) return null;
                    const side = (typeof item === 'object' && item !== null && ['FRONT', 'BACK', 'BOTH'].includes(String(item.side || '').toUpperCase()))
                        ? String(item.side).toUpperCase()
                        : 'BOTH';
                    return { name: colName, side };
                })
                .filter(Boolean);
            setInkDetails(prefilled);
            setInks(prefilled.map((p) => p.name));
        } else {
            setInks([]);
            setInkDetails([]);
        }
        const g = fgObj.fabricGSM ?? fgObj.gsm ?? fgObj.fabricGsm;
        if (g !== undefined && g !== null && g !== '' && !isNaN(Number(g))) {
            setFabricGrammage(String(Number(g)));
        } else if (typeof fgObj.name === 'string') {
            const match = fgObj.name.match(/(\d+(?:\.\d+)?)\s*(?:GSM|GMS)/i);
            if (match) setFabricGrammage(match[1]);
        }
        const dimUnit = fgObj.dimensions?.unit || fgObj.dimensionUnit || 'cm';
        if (fgObj.dimensions?.width) setFabricWidthInch(convertDimensionToInch(fgObj.dimensions.width, dimUnit));
        if (fgObj.dimensions?.length) setFabricLengthInch(convertDimensionToInch(fgObj.dimensions.length, dimUnit));
        if (fgObj.laminationType || fgObj.fabricLaminationType) {
            setFabricLaminationType(fgObj.laminationType || fgObj.fabricLaminationType);
        }
        if (fgObj.materialQualityFabric) setMaterialQualityFabric(fgObj.materialQualityFabric);
        const fgColour = fgObj.materialColour || fgObj.color || '';
        if (fgColour) setMaterialColour(fgColour);

        const printDef = resolveFgPrintDefaults(fgObj);
        setProductCategory(printDef.category);
        setPrintSides(printDef.printSides);
        setFrontColours(printDef.frontColours);
        setBackColours(printDef.backColours);
        const fgFrontList = Array.isArray(fgObj.frontColorsList) && fgObj.frontColorsList.length > 0
            ? fgObj.frontColorsList
            : (Array.isArray(fgObj.printSpec?.frontColorsList) ? fgObj.printSpec.frontColorsList : []);
        const fgBackList = Array.isArray(fgObj.backColorsList) && fgObj.backColorsList.length > 0
            ? fgObj.backColorsList
            : (Array.isArray(fgObj.printSpec?.backColorsList) ? fgObj.printSpec.backColorsList : []);
        setFrontColorsList(
            printDef.category === 'Plain' || printDef.printSides === 'NONE' || printDef.printSides === 'BACK_ONLY'
                ? []
                : Array.from({ length: Math.max(printDef.frontColours, fgFrontList.length) }, (_, i) => fgFrontList[i] || '')
        );
        setBackColorsList(
            printDef.category === 'Plain' || printDef.printSides === 'NONE' || printDef.printSides === 'FRONT_ONLY'
                ? []
                : Array.from({ length: Math.max(printDef.backColours, fgBackList.length) }, (_, i) => fgBackList[i] || '')
        );
    };

    // Auto-generate descriptive summary from key form variables
    const generateWorkOrderDescription = () => {
        const selectedFg = finishedGoods.find((fg) => String(fg._id) === String(finishedGood))
            || (workOrderToEdit?.finishedGood && typeof workOrderToEdit.finishedGood === 'object' && String(workOrderToEdit.finishedGood._id) === String(finishedGood)
                ? workOrderToEdit.finishedGood
                : null);
        const dim = selectedFg?.dimensions;
        const fgSize = dim?.width && dim?.length ? `${dim.width} x ${dim.length} ${dim.unit || 'cm'}` : '';
        const fgGsm = selectedFg?.fabricGSM ?? selectedFg?.gsm ?? selectedFg?.fabricGsm ?? '';
        return buildWorkOrderDescription({
            fgName: selectedFg?.name || selectedFg?.code || '',
            fgSize,
            fgGsm,
            materialQualityFabric,
            fabricLaminationType,
            materialColour,
            fabricGrammage,
            fabricWidthInch,
            fabricLengthInch,
            productCategory,
            printSides,
            frontColours,
            backColours,
            frontColorsList,
            backColorsList,
            inkDetails,
            targetBags: targetQuantity,
            targetKg
        });
    };

    // Listen to changes in key variables and auto-generate description if not manually edited
    useEffect(() => {
        if (!isDescriptionManuallyEdited) {
            const autoText = generateWorkOrderDescription();
            if (autoText) {
                setDescription(autoText);
            }
        }
    }, [
        finishedGood, productCategory, materialColour, printingColour,
        materialQualityFabric, fabricGrammage, fabricLaminationType,
        fabricWidthInch, fabricLengthInch, printSides, frontColours, backColours,
        frontColorsList, backColorsList, inkDetails, targetQuantity, targetKg,
        isDescriptionManuallyEdited, finishedGoods
    ]);

    // Helper to apply a selected Sales Order Line to the WO form
    const applySoLineSelection = (line, fgList = finishedGoods, custList = customers) => {
        if (!line) return;
        const custId = line.customer?._id || line.customer || '';
        const fgId = line.finishedGood?._id || line.finishedGood || '';
        if (custId) {
            setCustomer(custId);
            const matchedCust = custList.find((c) => c._id === custId) || (typeof line.customer === 'object' ? line.customer : null);
            if (matchedCust) {
                if (matchedCust.contactPerson) setContactPersonName(matchedCust.contactPerson);
                if (matchedCust.phone) setCustomerContactNumber(String(matchedCust.phone).replace(/\D/g, '').slice(0, 10));
                if (matchedCust.designation) setContactPersonDesignation(matchedCust.designation);
            }
        }
        if (fgId) {
            setFinishedGood(fgId);
            const matchedFg = fgList.find((fg) => fg._id === fgId) || (typeof line.finishedGood === 'object' ? line.finishedGood : null);
            if (matchedFg) {
                applyFgDefaultsToForm(matchedFg);
            }
        }
        if (line.hasUnitConversion && line.remainingQuantity > 0) {
            const remBags = Math.max(1, Math.round(Number(line.remainingQuantity)));
            setTargetQuantity(String(remBags));
            const matchedFg = fgList.find((fg) => fg._id === fgId) || (typeof line.finishedGood === 'object' ? line.finishedGood : null);
            const spec = resolveBagWeightSpec(matchedFg);
            if (spec?.weightKg) {
                setTargetKg(String(Number((remBags * spec.weightKg).toFixed(2))));
            } else if (line.remainingKg) {
                setTargetKg(String(line.remainingKg));
            }
        } else if (!line.hasUnitConversion) {
            setTargetQuantity('');
            setTargetKg('');
        }
        if (line.orderDate) {
            try {
                setOrderDate(new Date(line.orderDate).toISOString().split('T')[0]);
            } catch {
                // keep default
            }
        }
        const countUnit = ['Pcs', 'Bags'].includes(line.orderedUnit) ? line.orderedUnit : 'Bags';
        setTotalOrderQuantity(line.orderedQuantity !== undefined && line.orderedQuantity !== null ? String(line.orderedQuantity) : '');
        setTotalOrderQuantityUnit(countUnit);
        setOrderConfirmed(true);
        if (Array.isArray(line.poAttachments) && line.poAttachments.length > 0) {
            setPurchaseOrderFiles(line.poAttachments);
        }
        if (line.deliveryDue) {
            try {
                setExpectedDeliveryDate(new Date(line.deliveryDue).toISOString().split('T')[0]);
            } catch {
                setExpectedDeliveryDate('');
            }
        }
        setAllowOverPlan(false);
        setAllowOverPlanReason('');
    };

    // Populate form if in edit mode or initialSoLine mode
    useEffect(() => {
        if (!isOpen) return;
        if (workOrderToEdit) {
            const custId = workOrderToEdit.customer?._id || workOrderToEdit.customer || '';
            const fgId = workOrderToEdit.finishedGood?._id || workOrderToEdit.finishedGood || '';
            const mchId = workOrderToEdit.assignedMachine?._id || workOrderToEdit.assignedMachine || '';
            const ops = Array.isArray(workOrderToEdit.assignedOperators)
                ? workOrderToEdit.assignedOperators.map(op => (typeof op === 'object' && op !== null ? op._id : op)).filter(Boolean)
                : [];

            setSelectedSalesOrderId(workOrderToEdit.salesOrder?._id || workOrderToEdit.salesOrder || '');
            setSelectedSalesOrderLineId(workOrderToEdit.salesOrderLineId || '');
            setAllowOverPlan(Boolean(workOrderToEdit.allowOverPlanReason));
            setAllowOverPlanReason(workOrderToEdit.allowOverPlanReason || '');
            setCustomer(custId);
            setFinishedGood(fgId);
            const initBagsRaw = workOrderToEdit.targetPcs ?? workOrderToEdit.targetQuantity;
            const initBags = initBagsRaw !== undefined && initBagsRaw !== null ? Math.round(Number(initBagsRaw)) : null;
            setTargetQuantity(initBags !== null && !isNaN(initBags) ? String(initBags) : '');
            if (workOrderToEdit.targetKg !== undefined && workOrderToEdit.targetKg !== null && Number(workOrderToEdit.targetKg) > 0) {
                setTargetKg(String(workOrderToEdit.targetKg));
            } else if (initBags && workOrderToEdit.finishedGood && typeof workOrderToEdit.finishedGood === 'object') {
                const initSpec = resolveBagWeightSpec(workOrderToEdit.finishedGood);
                setTargetKg(initSpec?.weightKg ? String(Number((Number(initBags) * initSpec.weightKg).toFixed(2))) : '');
            } else {
                setTargetKg('');
            }
            const editStages = Array.isArray(workOrderToEdit.stages) ? workOrderToEdit.stages : [];
            const firstNonSkippedEdit = editStages.find((s) => s.status !== 'SKIPPED');
            const resolvedEditStart = workOrderToEdit.startStage || firstNonSkippedEdit?.stageName || 'FLEXO_PRINTING';
            const editStartIdx = ALL_STAGE_KEYS.indexOf(resolvedEditStart);
            const derivedEditSkips = Array.isArray(workOrderToEdit.skippedStages) && workOrderToEdit.skippedStages.length > 0
                ? workOrderToEdit.skippedStages
                : editStages
                    .filter((s) => s.status === 'SKIPPED' && ALL_STAGE_KEYS.indexOf(s.stageName) > editStartIdx)
                    .map((s) => s.stageName);
            setStartStage(resolvedEditStart);
            setSkippedStages(derivedEditSkips);
            const editMats = Array.isArray(workOrderToEdit.materials) ? workOrderToEdit.materials : [];
            const editPrimary = editMats.find((m) => m.role === 'PRIMARY_FABRIC') || editMats[0];
            if (editPrimary) {
                const pId = editPrimary.rawMaterial?._id || editPrimary.rawMaterial || '';
                const bId = editPrimary.bomRawMaterial?._id || editPrimary.bomRawMaterial || '';
                setPrimaryMaterial({
                    rawMaterial: pId,
                    qtyPerBag: editPrimary.qtyPerBag !== undefined ? String(editPrimary.qtyPerBag) : '',
                    source: editPrimary.source || 'BOM',
                    bomRawMaterial: bId || pId,
                    bomCode: editPrimary.bomRawMaterial?.code || '',
                    note: editPrimary.note || '',
                    isSubstituted: Boolean(bId && pId && String(bId) !== String(pId))
                });
                setAdditionalMaterials(
                    editMats
                        .filter((m) => m !== editPrimary)
                        .map((m) => ({
                            rawMaterial: m.rawMaterial?._id || m.rawMaterial || '',
                            qtyPerBag: m.qtyPerBag !== undefined ? String(m.qtyPerBag) : '',
                            source: m.source || 'BOM',
                            note: m.note || ''
                        }))
                );
                setMaterialsEdited(true);
            }
            setPriority(workOrderToEdit.priority || 'MEDIUM');
            setAssignedMachine(mchId);
            setAssignedOperators(ops);
            setDescription(workOrderToEdit.description || workOrderToEdit.remarks || '');
            setIsDescriptionManuallyEdited(true);
            setInks(Array.isArray(workOrderToEdit.inks) ? workOrderToEdit.inks : []);
            setInkDetails(
                Array.isArray(workOrderToEdit.inkDetails) && workOrderToEdit.inkDetails.length > 0
                    ? workOrderToEdit.inkDetails
                    : (Array.isArray(workOrderToEdit.inks) ? workOrderToEdit.inks.map((name) => ({ name, side: 'BOTH' })) : [])
            );
            if (workOrderToEdit.printInstructions) {
                const pi = workOrderToEdit.printInstructions;
                setPrintInstructions({
                    matter: pi.matter || '',
                    layoutSide: pi.layoutSide || '',
                    layoutNote: pi.layoutNote || '',
                    artworkRef: pi.artworkRef || '',
                    artworkVersion: pi.artworkVersion || '',
                    frontShadeRef: pi.frontShadeRef || '',
                    backShadeRef: pi.backShadeRef || '',
                    approvalStatus: pi.approvalStatus || 'Pending',
                    approvedBy: pi.approvedBy || '',
                    approvalDate: pi.approvalDate ? new Date(pi.approvalDate).toISOString().split('T')[0] : ''
                });
            }
            if (workOrderToEdit.packingInstructions) {
                const pk = workOrderToEdit.packingInstructions;
                setPackingInstructions({
                    piecesPerBundle: pk.piecesPerBundle != null ? String(pk.piecesPerBundle) : '',
                    bundlesPerBale: pk.bundlesPerBale != null ? String(pk.bundlesPerBale) : '',
                    labelMarkingText: pk.labelMarkingText || '',
                    specialInstructions: pk.specialInstructions || ''
                });
            }
            setArtworkFiles(Array.isArray(workOrderToEdit.artworkFiles) ? workOrderToEdit.artworkFiles : []);

            const jod = workOrderToEdit.jobOrderDetails || {};
            if (jod.orderDate) {
                try {
                    setOrderDate(new Date(jod.orderDate).toISOString().split('T')[0]);
                } catch {
                    setOrderDate(getTodayLocalDateString());
                }
            }
            const resolvedCategory = jod.productCategory || 'Print';
            const resolvedSides = jod.printSides || (jod.printSpec?.printSides) || 'BOTH';
            const resolvedFrontQty = jod.frontColours !== undefined && jod.frontColours !== null ? jod.frontColours : (jod.printSpec?.frontColours ?? 1);
            const resolvedBackQty = jod.backColours !== undefined && jod.backColours !== null ? jod.backColours : (jod.printSpec?.backColours ?? 1);
            const savedFrontList = (Array.isArray(jod.frontColorsList) && jod.frontColorsList.length > 0)
                ? jod.frontColorsList
                : ((Array.isArray(jod.printSpec?.frontColorsList) && jod.printSpec.frontColorsList.length > 0)
                    ? jod.printSpec.frontColorsList
                    : (Array.isArray(workOrderToEdit.jobSpec?.printing?.frontColourNames) ? workOrderToEdit.jobSpec.printing.frontColourNames : []));
            const savedBackList = (Array.isArray(jod.backColorsList) && jod.backColorsList.length > 0)
                ? jod.backColorsList
                : ((Array.isArray(jod.printSpec?.backColorsList) && jod.printSpec.backColorsList.length > 0)
                    ? jod.printSpec.backColorsList
                    : (Array.isArray(workOrderToEdit.jobSpec?.printing?.backColourNames) ? workOrderToEdit.jobSpec.printing.backColourNames : []));
            setProductCategory(resolvedCategory);
            setPrintSides(resolvedSides);
            setFrontColours(resolvedFrontQty);
            setBackColours(resolvedBackQty);
            setFrontColorsList(
                resolvedCategory === 'Plain' || resolvedSides === 'NONE' || resolvedSides === 'BACK_ONLY'
                    ? []
                    : Array.from({ length: Math.max(Number(resolvedFrontQty) || 0, savedFrontList.length) }, (_, i) => savedFrontList[i] || '')
            );
            setBackColorsList(
                resolvedCategory === 'Plain' || resolvedSides === 'NONE' || resolvedSides === 'FRONT_ONLY'
                    ? []
                    : Array.from({ length: Math.max(Number(resolvedBackQty) || 0, savedBackList.length) }, (_, i) => savedBackList[i] || '')
            );
            setJobDescriptionPrintColours(jod.jobDescriptionPrintColours || 'One Colour');
            setJobDescriptionPrintSide(jod.jobDescriptionPrintSide || 'Single Side');
            setMaterialQualityFabric(jod.materialQualityFabric || '');
            setFabricLaminationType(jod.fabricLaminationType || '');
            setMaterialColour(jod.materialColour || '');
            setPrintingColour(jod.printingColour || '');
            setFabricGrammage(jod.fabricGrammage !== undefined && jod.fabricGrammage !== null ? String(jod.fabricGrammage) : '');
            setBagWeightGms(jod.bagWeightGms !== undefined && jod.bagWeightGms !== null ? String(jod.bagWeightGms) : '');
            setFabricAverage(jod.fabricAverage !== undefined && jod.fabricAverage !== null ? String(jod.fabricAverage) : '');
            setFabricWidthInch(jod.fabricSizeInInch?.width !== undefined && jod.fabricSizeInInch?.width !== null ? String(jod.fabricSizeInInch.width) : '');
            setFabricLengthInch(jod.fabricSizeInInch?.length !== undefined && jod.fabricSizeInInch?.length !== null ? String(jod.fabricSizeInInch.length) : '');
            setCustomerContactNumber(jod.customerContactNumber || workOrderToEdit.customer?.phone || '');
            setContactPersonName(jod.contactPersonName || workOrderToEdit.customer?.contactPerson || '');
            setContactPersonDesignation(jod.contactPersonDesignation || '');
            setTotalOrderQuantity(jod.totalOrderQuantity !== undefined && jod.totalOrderQuantity !== null ? String(jod.totalOrderQuantity) : '');
            setTotalOrderQuantityUnit(jod.totalOrderQuantityUnit || 'Pcs');
            setOrderConfirmed(Boolean(jod.orderConfirmed));
            if (jod.expectedDeliveryDate) {
                try {
                    setExpectedDeliveryDate(new Date(jod.expectedDeliveryDate).toISOString().split('T')[0]);
                } catch {
                    setExpectedDeliveryDate('');
                }
            } else {
                setExpectedDeliveryDate('');
            }
            setPurchaseOrderFiles(jod.purchaseOrderFiles || []);
            setRolls(Array.isArray(jod.rolls) && jod.rolls.length > 0 ? jod.rolls : [createEmptyRoll(1)]);
        } else if (initialSoLine) {
            setSelectedSalesOrderId(initialSoLine.salesOrderId || '');
            setSelectedSalesOrderLineId(initialSoLine.lineId || '');
            applySoLineSelection(initialSoLine);
        } else {
            setSelectedSalesOrderId('');
            setSelectedSalesOrderLineId('');
            setAllowOverPlan(false);
            setAllowOverPlanReason('');
        }
    }, [isOpen, workOrderToEdit, initialSoLine]);

    // Fetch dropdown options & tenant production settings when modal opens
    useEffect(() => {
        if (!isOpen) return;

        const fetchDropdowns = async () => {
            try {
                setIsLoadingDropdowns(true);
                const [custRes, fgRes, mchRes, profileRes, attrRes, rmRes, empRes, pendingSoRes] = await Promise.all([
                    axiosInstance.get('/customers?isActive=true&limit=100'),
                    axiosInstance.get('/finished-goods?isActive=true&limit=100'),
                    axiosInstance.get('/machines?isActive=true&limit=100'),
                    axiosInstance.get('/admin/company-profile').catch(() => null),
                    axiosInstance.get('/raw-material-attributes').catch(() => null),
                    axiosInstance.get('/raw-materials?isActive=true&limit=100').catch(() => null),
                    axiosInstance.get('/employees?isActive=true&limit=200').catch(() => null),
                    axiosInstance.get('/work-orders/pending-production?limit=200').catch(() => null)
                ]);

                const custList = custRes.data?.success ? (custRes.data.data || []) : [];
                const fgList = fgRes.data?.success ? (fgRes.data.data || []) : [];

                if (custRes.data?.success) {
                    setCustomers(custList);
                    if (!workOrderToEdit && !initialSoLine && custList.length > 0 && !customer) {
                        setCustomer(custList[0]._id);
                        if (custList[0].contactPerson && !contactPersonName) {
                            setContactPersonName(custList[0].contactPerson);
                        }
                        if (custList[0].phone && !customerContactNumber) {
                            setCustomerContactNumber(custList[0].phone.replace(/\D/g, '').slice(0, 10));
                        }
                    }
                }

                if (fgRes.data?.success) {
                    setFinishedGoods(fgList);
                    if (!workOrderToEdit && !initialSoLine && fgList.length > 0 && !finishedGood) {
                        setFinishedGood(fgList[0]._id);
                    }
                }

                if (pendingSoRes?.data?.success && Array.isArray(pendingSoRes.data.data)) {
                    setPendingSoLines(pendingSoRes.data.data);
                }

                if (initialSoLine && !workOrderToEdit) {
                    applySoLineSelection(initialSoLine, fgList, custList);
                }

                if (mchRes.data?.success) {
                    const mchList = mchRes.data.data || [];
                    setMachines(mchList);

                    let empList = [];
                    if (empRes?.data?.success && Array.isArray(empRes.data?.data)) {
                        empList = empRes.data.data;
                    }
                    mchList.forEach((m) => {
                        const mOps = Array.isArray(m.currentOperators) ? m.currentOperators : (m.currentOperator ? [m.currentOperator] : []);
                        mOps.forEach((op) => {
                            if (op && typeof op === 'object' && op._id && !empList.some((e) => e._id === op._id)) {
                                empList.push(op);
                            }
                        });
                    });
                    setEmployees(empList);
                } else if (empRes?.data?.success && Array.isArray(empRes.data?.data)) {
                    setEmployees(empRes.data.data);
                }

                if (profileRes?.data?.success && profileRes.data?.data?.productionSettings) {
                    const ps = profileRes.data.data.productionSettings;
                    const compStart = ps.activeStartingStage || 'FLEXO_PRINTING';
                    const compSkips = Array.isArray(ps.defaultSkippedStages) ? ps.defaultSkippedStages : [];
                    setActiveStartingStage(compStart);
                    setCompanyDefaultSkips(compSkips);
                    if (!workOrderToEdit) {
                        setStartStage(compStart);
                        setSkippedStages(compSkips);
                    }
                }

                if (attrRes?.data?.success && attrRes.data?.data) {
                    setRmAttributes(attrRes.data.data);
                }

                if (rmRes?.data?.success && Array.isArray(rmRes.data?.data)) {
                    setRawMaterials(rmRes.data.data);
                }
            } catch (err) {
                console.error('Failed to load dropdown options:', err);
                toast.error('Failed to load customers, products, or machine options.');
            } finally {
                setIsLoadingDropdowns(false);
            }
        };

        fetchDropdowns();
    }, [isOpen]);

    // Auto-fill Primary Fabric & Additional Materials from FG BOM on first selection or FG change
    useEffect(() => {
        if (!isOpen || !finishedGood) return;
        // Skip auto-fill if editing an existing WO that already has materials loaded
        if (workOrderToEdit && Array.isArray(workOrderToEdit.materials) && workOrderToEdit.materials.length > 0 && String(workOrderToEdit.finishedGood?._id || workOrderToEdit.finishedGood) === String(finishedGood)) {
            return;
        }
        let cancelled = false;
        axiosInstance.get(`/boms?finishedGood=${finishedGood}`).then((res) => {
            if (cancelled) return;
            const boms = res.data?.data || [];
            const activeBom = boms.find((b) => b.isDefault && b.isActive !== false) || boms.find((b) => b.isActive !== false) || boms[0];
            if (!activeBom || !Array.isArray(activeBom.items) || activeBom.items.length === 0) return;

            if (materialsEdited && primaryMaterial.rawMaterial) {
                const confirmed = window.confirm('Finished Good changed. Replace current Raw Materials with the new BOM?');
                if (!confirmed) return;
            }

            const isInkItem = (it) => {
                const rm = typeof it.rawMaterial === 'object' ? it.rawMaterial : rawMaterials.find((r) => r._id === it.rawMaterial);
                const catName = typeof rm?.category === 'object' ? rm.category?.name : (rm?.category || '');
                return /ink/i.test(`${catName} ${rm?.name || ''} ${rm?.materialDescription || ''}`);
            };
            const isFabricRollItem = (it) => {
                const rm = typeof it.rawMaterial === 'object' ? it.rawMaterial : rawMaterials.find((r) => r._id === it.rawMaterial);
                const catName = typeof rm?.category === 'object' ? rm.category?.name : (rm?.category || '');
                return /fabric|roll|cloth|woven/i.test(`${catName} ${rm?.name || ''} ${rm?.materialDescription || ''}`);
            };

            const nonInkItems = activeBom.items.filter((it) => !isInkItem(it));
            const candidateList = nonInkItems.length > 0 ? nonInkItems : activeBom.items;
            const fabricItem = candidateList.find(isFabricRollItem) || candidateList[0];
            const usedFallbackHint = !candidateList.find(isFabricRollItem);

            if (fabricItem) {
                const rmObj = typeof fabricItem.rawMaterial === 'object' ? fabricItem.rawMaterial : rawMaterials.find((r) => r._id === fabricItem.rawMaterial);
                const rmId = rmObj?._id || fabricItem.rawMaterial || '';
                setPrimaryMaterial({
                    rawMaterial: rmId,
                    qtyPerBag: fabricItem.quantityPerUnit !== undefined ? String(fabricItem.quantityPerUnit) : '',
                    source: 'BOM',
                    bomRawMaterial: rmId,
                    bomCode: rmObj?.code || '',
                    note: '',
                    isSubstituted: false
                });
                setBomPrimaryHint(usedFallbackHint ? 'No fabric roll category identified on BOM — using first BOM item as primary.' : '');
                const rmColour = rmObj?.materialColour || rmObj?.color || (Array.isArray(rmObj?.colors) ? rmObj.colors[0] : '') || '';
                if (rmColour) {
                    setMaterialColour((prev) => (prev && prev.trim() ? prev : rmColour));
                }
            }

            const additional = candidateList
                .filter((it) => it !== fabricItem)
                .map((it) => {
                    const rmObj = typeof it.rawMaterial === 'object' ? it.rawMaterial : rawMaterials.find((r) => r._id === it.rawMaterial);
                    return {
                        rawMaterial: rmObj?._id || it.rawMaterial || '',
                        qtyPerBag: it.quantityPerUnit !== undefined ? String(it.quantityPerUnit) : '',
                        source: 'BOM',
                        note: ''
                    };
                });
            setAdditionalMaterials(additional);
            setMaterialsEdited(false);
        }).catch(() => {});

        return () => { cancelled = true; };
    }, [isOpen, finishedGood]);

    if (!isOpen) return null;

    const selectedMachineObj = machines.find((m) => m._id === assignedMachine) || null;
    const rawOps = selectedMachineObj
        ? ((Array.isArray(selectedMachineObj.currentOperators) && selectedMachineObj.currentOperators.length > 0)
            ? selectedMachineObj.currentOperators
            : (selectedMachineObj.currentOperator ? [selectedMachineObj.currentOperator] : []))
        : [];
    const assignedOperatorsStr = rawOps.length > 0
        ? rawOps.map((op) => (typeof op === 'object' && op !== null
            ? `${op.employeeCode ? `${op.employeeCode} - ` : ''}${op.name || ''}`
            : String(op))).join(', ')
        : (assignedMachine ? 'No Operator Assigned' : '');
    // Derived Sales Order linking data
    const soGroupedMap = new Map();
    pendingSoLines.forEach((line) => {
        if (!line?.salesOrderId) return;
        const existing = soGroupedMap.get(line.salesOrderId);
        if (!existing) {
            soGroupedMap.set(line.salesOrderId, {
                salesOrderId: line.salesOrderId,
                soNumber: line.soNumber,
                customerName: line.customer?.companyName || line.customer?.name || 'Customer',
                deliveryDue: line.deliveryDue,
                isOverdue: line.isOverdue,
                totalRemaining: Number(line.remainingQuantity || 0),
                lines: [line]
            });
        } else {
            existing.totalRemaining += Number(line.remainingQuantity || 0);
            existing.lines.push(line);
        }
    });

    const soOptions = [
        {
            value: '',
            code: 'STOCK',
            label: 'Stock production (no Sales Order)',
            subLabel: 'Independent make-to-stock Work Order',
            searchText: 'stock production no sales order independent'
        },
        ...Array.from(soGroupedMap.values()).map((so) => ({
            value: so.salesOrderId,
            code: so.soNumber,
            label: so.customerName,
            subLabel: [
                `${so.lines.length} pending line${so.lines.length > 1 ? 's' : ''}`,
                `Rem: ${so.totalRemaining.toLocaleString('en-IN')} Bags`,
                so.deliveryDue ? `Due: ${formatDate(so.deliveryDue)}` : null
            ].filter(Boolean).join(' • '),
            badge: so.isOverdue ? 'OVERDUE' : `${so.totalRemaining.toLocaleString('en-IN')} Bags`,
            badgeTone: so.isOverdue ? 'rose' : 'amber',
            searchText: `${so.soNumber} ${so.customerName}`
        }))
    ];

    if (selectedSalesOrderId && !soGroupedMap.has(selectedSalesOrderId)) {
        const fallbackCode = initialSoLine?.soNumber || workOrderToEdit?.salesOrderNumber || 'SO';
        const fallbackCust = initialSoLine?.customer?.companyName || initialSoLine?.customer?.name || workOrderToEdit?.customer?.companyName || 'Linked Sales Order';
        soOptions.push({
            value: selectedSalesOrderId,
            code: fallbackCode,
            label: fallbackCust,
            subLabel: 'Currently linked Sales Order',
            searchText: `${fallbackCode} ${fallbackCust}`
        });
    }

    const linesForSelectedSo = selectedSalesOrderId
        ? pendingSoLines.filter((l) => l.salesOrderId === selectedSalesOrderId)
        : [];

    const selectedSoLine =
        linesForSelectedSo.find((l) => l.lineId === selectedSalesOrderLineId) ||
        (initialSoLine && initialSoLine.salesOrderId === selectedSalesOrderId && initialSoLine.lineId === selectedSalesOrderLineId ? initialSoLine : null);

    const activeFgObj = finishedGoods.find((fg) => String(fg._id) === String(finishedGood))
        || (workOrderToEdit?.finishedGood && typeof workOrderToEdit.finishedGood === 'object' && String(workOrderToEdit.finishedGood._id) === String(finishedGood)
            ? workOrderToEdit.finishedGood
            : null);
    const activeBagSpec = resolveBagWeightSpec(activeFgObj);

    const handleTargetBagsChange = (val) => {
        const cleaned = val === '' ? '' : val.replace(/[^\d]/g, '');
        setTargetQuantity(cleaned);
        const n = Number(cleaned);
        if (cleaned !== '' && !isNaN(n) && n > 0 && activeBagSpec?.weightKg) {
            setTargetKg(String(Number((n * activeBagSpec.weightKg).toFixed(2))));
        } else if (cleaned === '') {
            setTargetKg('');
        }
    };

    const handleTargetKgChange = (val) => {
        setTargetKg(val);
        const n = Number(val);
        if (val !== '' && !isNaN(n) && n > 0 && activeBagSpec?.weightKg) {
            setTargetQuantity(String(Math.max(1, Math.round(n / activeBagSpec.weightKg))));
        } else if (val === '') {
            setTargetQuantity('');
        }
    };

    const ownWoBagsInEdit = (
        workOrderToEdit &&
        selectedSoLine &&
        String(workOrderToEdit.salesOrder?._id || workOrderToEdit.salesOrder || '') === String(selectedSoLine.salesOrderId) &&
        (!workOrderToEdit.salesOrderLineId || String(workOrderToEdit.salesOrderLineId) === String(selectedSoLine.lineId))
    ) ? Math.round(Number(workOrderToEdit.targetPcs ?? workOrderToEdit.targetQuantity ?? 0)) : 0;

    const effectivePlannedBags = selectedSoLine
        ? Math.max(0, Math.round(Number(selectedSoLine.plannedQuantity || 0) - ownWoBagsInEdit))
        : 0;
    const effectiveRemainingBags = selectedSoLine
        ? Math.max(0, Math.round(Number(selectedSoLine.convertedOrderedBags || 0) - effectivePlannedBags))
        : 0;
    const effectiveRemainingKg = selectedSoLine
        ? (activeBagSpec?.weightKg
            ? Number((effectiveRemainingBags * activeBagSpec.weightKg).toFixed(2))
            : (selectedSoLine.remainingKg ?? null))
        : null;
    const effectivePlannedKg = selectedSoLine
        ? (activeBagSpec?.weightKg
            ? Number((effectivePlannedBags * activeBagSpec.weightKg).toFixed(2))
            : (selectedSoLine.plannedKg ?? 0))
        : 0;

    const isOverPlanning = Boolean(
        selectedSoLine &&
        selectedSoLine.hasUnitConversion &&
        targetQuantity !== '' &&
        Number(targetQuantity) > effectiveRemainingBags
    );

    const handleSalesOrderChange = (newSoId) => {
        setSelectedSalesOrderId(newSoId);
        if (!newSoId) {
            setSelectedSalesOrderLineId('');
            setAllowOverPlan(false);
            setAllowOverPlanReason('');
            return;
        }
        const matchingLines = pendingSoLines.filter((l) => l.salesOrderId === newSoId);
        if (matchingLines.length === 1) {
            setSelectedSalesOrderLineId(matchingLines[0].lineId);
            applySoLineSelection(matchingLines[0]);
        } else {
            setSelectedSalesOrderLineId('');
        }
    };

    const handleSalesOrderLineChange = (newLineId) => {
        setSelectedSalesOrderLineId(newLineId);
        const line = linesForSelectedSo.find((l) => l.lineId === newLineId);
        if (line) {
            applySoLineSelection(line);
        }
    };

    // Collect which required fields are still missing (used for inline feedback)
    const missingFields = [];
    if (!customer) missingFields.push('Customer / Client');
    if (!finishedGood) missingFields.push('Finished Bag Specification');
    if (!targetQuantity || Number(targetQuantity) < 1 || !Number.isInteger(Number(targetQuantity))) {
        missingFields.push('Target Production Quantity (whole number ≥ 1)');
    }
    const validRollsCount = (rolls || []).filter(r => (r.rollNumber || r.rollNo || r.rollId || r._id)).length;
    if (validRollsCount === 0) missingFields.push('At least one Roll Issue / Specification');
    const isFormValid = missingFields.length === 0;

    const startingIndex = ALL_STAGE_KEYS.indexOf(startStage);
    const resolvedStartingIndex = startingIndex === -1 ? 3 : startingIndex;
    const effectiveSkippedSet = new Set(
        ALL_STAGE_KEYS.filter((k, idx) => idx < resolvedStartingIndex || (idx > resolvedStartingIndex && idx < ALL_STAGE_KEYS.length - 1 && skippedStages.includes(k)))
    );
    const activeCount = ALL_STAGE_KEYS.length - effectiveSkippedSet.size;
    const skippedCount = effectiveSkippedSet.size;
    const hasLoggedProduction = Boolean(
        workOrderToEdit && (
            workOrderToEdit.hasLoggedProduction ||
            Number(workOrderToEdit.completedQuantity || 0) > 0 ||
            (Array.isArray(workOrderToEdit.stages) && workOrderToEdit.stages.some((s) => Number(s.completedQuantity || s.goodOutputQty || 0) > 0))
        )
    );
    const isRoutingLocked = Boolean(workOrderToEdit && (!isAdmin || hasLoggedProduction));
    const isFlexoSkipped = effectiveSkippedSet.has('FLEXO_PRINTING');
    const mappedMachines = machines.filter((m) => Array.isArray(m.productionStages) && m.productionStages.includes(startStage));
    const unmappedMachines = machines.filter((m) => !Array.isArray(m.productionStages) || m.productionStages.length === 0);

    const handleStartStageChange = (newStartStage) => {
        setStartStage(newStartStage);
        const newIdx = ALL_STAGE_KEYS.indexOf(newStartStage);
        setSkippedStages((prev) => prev.filter((k) => ALL_STAGE_KEYS.indexOf(k) > newIdx && k !== 'BALING_PACKING'));
        if (assignedMachine) {
            const curM = machines.find((m) => m._id === assignedMachine);
            if (curM && Array.isArray(curM.productionStages) && curM.productionStages.length > 0 && !curM.productionStages.includes(newStartStage)) {
                setAssignedMachine('');
                setAssignedOperators([]);
            }
        }
    };

    const handleToggleSkipStage = (stageKey) => {
        if (isRoutingLocked) return;
        const idx = ALL_STAGE_KEYS.indexOf(stageKey);
        if (idx <= resolvedStartingIndex || stageKey === 'BALING_PACKING') return;
        setSkippedStages((prev) => (
            prev.includes(stageKey)
                ? prev.filter((k) => k !== stageKey)
                : [...prev, stageKey]
        ));
    };

    // Handle Customer Selection with Contact Details Auto-Fill
    const handleCustomerChange = (selectedCustId) => {
        setCustomer(selectedCustId);
        const selectedCust = customers.find((c) => c._id === selectedCustId);
        if (selectedCust) {
            if (selectedCust.contactPerson) {
                setContactPersonName(selectedCust.contactPerson);
            }
            if (selectedCust.phone) {
                setCustomerContactNumber(selectedCust.phone.replace(/\D/g, '').slice(0, 10));
            }
        }
    };

    // Handle Machine Selection with Operator Auto-Fill
    const handleMachineChange = (selectedMchId) => {
        setAssignedMachine(selectedMchId);
        const m = machines.find((item) => item._id === selectedMchId);
        if (m) {
            const ops = (Array.isArray(m.currentOperators) && m.currentOperators.length > 0)
                ? m.currentOperators
                : (m.currentOperator ? [m.currentOperator] : []);
            const opIds = ops.map((op) => (typeof op === 'object' && op !== null ? (op._id || op.id) : op)).filter(Boolean);
            setAssignedOperators(opIds);
        } else {
            setAssignedOperators([]);
        }
    };

    // Expected Delivery Date Validation (must be today or later for non-admin, unrestricted for Tenant Admin)
    const handleDeliveryDateChange = (e) => {
        const val = e.target.value;
        const todayStr = getTodayLocalDateString();
        if (!isAdmin && val && val < todayStr) {
            setExpectedDeliveryDate(todayStr);
            toast.error("Expected delivery date cannot be in the past — reset to today's date.");
        } else {
            setExpectedDeliveryDate(val);
        }
    };

    // File Upload Handler (PDF/Image, up to 5 files, max 10MB each)
    const handleFileUpload = (e) => {
        const files = Array.from(e.target.files || []);
        if (!files.length) return;

        if (purchaseOrderFiles.length + files.length > 5) {
            toast.error('Maximum 5 Purchase Order files allowed.');
            return;
        }

        files.forEach((file) => {
            if (file.size > 10 * 1024 * 1024) {
                toast.error(`"${file.name}" exceeds the 10MB limit.`);
                return;
            }

            const isImage = file.type.startsWith('image/');
            const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

            if (!isImage && !isPdf) {
                toast.error(`"${file.name}" is not an image or PDF file.`);
                return;
            }

            const reader = new FileReader();
            reader.onload = () => {
                setPurchaseOrderFiles((prev) => {
                    if (prev.length >= 5) return prev;
                    return [
                        ...prev,
                        {
                            name: file.name,
                            size: file.size,
                            fileType: file.type || (isPdf ? 'application/pdf' : 'image/jpeg'),
                            data: reader.result
                        }
                    ];
                });
            };
            reader.readAsDataURL(file);
        });

        e.target.value = '';
    };

    const handleRemoveFile = (indexToRemove) => {
        setPurchaseOrderFiles((prev) => prev.filter((_, idx) => idx !== indexToRemove));
    };

    // Inline Attribute Handlers for Shared Masters
    const handleOpenAddAttributeModal = (type, label, customTarget = null) => {
        setAttributeModal({
            isOpen: true,
            mode: 'ADD',
            attributeType: type,
            attributeLabel: label,
            customTarget: customTarget || type,
            itemId: null,
            inputValue: '',
            prevName: '',
            isSaving: false
        });
    };

    const handleOpenEditAttributeModal = (type, label, option, customTarget = null) => {
        setAttributeModal({
            isOpen: true,
            mode: 'EDIT',
            attributeType: type,
            attributeLabel: label,
            customTarget: customTarget || type,
            itemId: option._id,
            inputValue: option.name,
            prevName: option.name,
            isSaving: false
        });
    };

    const handleSaveAttributeModal = async (e) => {
        if (e) e.preventDefault();
        const trimmed = (attributeModal.inputValue || '').trim();
        if (!trimmed) {
            toast.error(`Please enter an option name for ${attributeModal.attributeLabel}`);
            return;
        }

        try {
            setAttributeModal((prev) => ({ ...prev, isSaving: true }));
            if (attributeModal.mode === 'ADD') {
                const res = await axiosInstance.post('/raw-material-attributes', {
                    attributeType: attributeModal.attributeType,
                    name: trimmed
                });
                if (res.data?.success && res.data.data) {
                    const newDoc = res.data.data;
                    toast.success(`'${newDoc.name}' created!`);
                    setRmAttributes((prev) => ({
                        ...prev,
                        [attributeModal.attributeType]: [...(prev[attributeModal.attributeType] || []), newDoc]
                    }));

                    if (attributeModal.customTarget === 'materialQualityFabric') setMaterialQualityFabric(newDoc.name);
                    else if (attributeModal.customTarget === 'fabricLaminationType' || attributeModal.attributeType === 'laminationType') setFabricLaminationType(newDoc.name);
                    else if (attributeModal.customTarget === 'fabricGrammage') setFabricGrammage(newDoc.name);
                    else if (attributeModal.customTarget === 'printingColour') setPrintingColour(newDoc.name);
                    else if (attributeModal.customTarget === 'materialColour') setMaterialColour(newDoc.name);

                    setAttributeModal({ isOpen: false, mode: 'ADD', attributeType: '', attributeLabel: '', customTarget: null, itemId: null, inputValue: '', prevName: '', isSaving: false });
                }
            } else if (attributeModal.mode === 'EDIT' && attributeModal.itemId) {
                const res = await axiosInstance.put(`/raw-material-attributes/${attributeModal.itemId}`, {
                    name: trimmed
                });
                if (res.data?.success && res.data.data) {
                    const updatedDoc = res.data.data;
                    toast.success(`'${updatedDoc.name}' updated!`);
                    setRmAttributes((prev) => ({
                        ...prev,
                        [attributeModal.attributeType]: (prev[attributeModal.attributeType] || []).map((item) =>
                            item._id === updatedDoc._id ? updatedDoc : item
                        )
                    }));

                    if (materialQualityFabric === attributeModal.prevName) setMaterialQualityFabric(updatedDoc.name);
                    if (fabricLaminationType === attributeModal.prevName) setFabricLaminationType(updatedDoc.name);
                    if (fabricGrammage === attributeModal.prevName) setFabricGrammage(updatedDoc.name);
                    if (materialColour === attributeModal.prevName) setMaterialColour(updatedDoc.name);
                    if (printingColour === attributeModal.prevName) setPrintingColour(updatedDoc.name);

                    setAttributeModal({ isOpen: false, mode: 'ADD', attributeType: '', attributeLabel: '', customTarget: null, itemId: null, inputValue: '', prevName: '', isSaving: false });
                }
            }
        } catch (err) {
            console.error('Save attribute error:', err);
            toast.error(err.response?.data?.message || 'Failed to save option');
            setAttributeModal((prev) => ({ ...prev, isSaving: false }));
        }
    };

    const handleDeleteAttributeInline = async (type, label, option, customTarget = null) => {
        if (!option) return;
        if (!window.confirm(`Are you sure you want to delete '${option.name}' from ${label}?`)) return;

        try {
            const res = await axiosInstance.delete(`/raw-material-attributes/${option._id}`);
            if (res.data?.success) {
                toast.success(`'${option.name}' deleted!`);
                setRmAttributes((prev) => ({
                    ...prev,
                    [type]: (prev[type] || []).filter((item) => item._id !== option._id)
                }));
                if (materialQualityFabric === option.name) setMaterialQualityFabric('');
                if (fabricLaminationType === option.name) setFabricLaminationType('');
                if (fabricGrammage === option.name) setFabricGrammage('');
                if (customTarget === 'printingColour' || printingColour === option.name) setPrintingColour('');
                if (customTarget === 'materialColour' || materialColour === option.name) setMaterialColour('');
            }
        } catch (err) {
            console.error('Delete attribute error:', err);
            toast.error(err.response?.data?.message || 'Failed to delete option');
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!isFormValid) {
            toast.error(`Please fill in: ${missingFields.join(', ')}`, { duration: 4000 });
            return;
        }

        const validRolls = (rolls || []).filter(r => (r.rollNumber || r.rollNo || r.rollId || r._id));
        if (validRolls.length === 0) {
            toast.error('Please assign/issue at least one Roll to this Work Order.');
            return;
        }

        const targetQtyNum = Number(targetQuantity);
        const targetFg = finishedGoods.find((fg) => fg._id === finishedGood);
        setSelectedFgObj(targetFg);

        try {
            setIsSubmitting(true);

            if (!workOrderToEdit) {
                // Step 1: Pre-flight shortage check using backend BOM & Raw Material stocks for new work orders
                const [bomRes, rmRes] = await Promise.all([
                    axiosInstance.get(`/boms?finishedGood=${finishedGood}`).catch(() => ({ data: { data: [] } })),
                    axiosInstance.get('/raw-materials?limit=100').catch(() => ({ data: { data: [] } }))
                ]);

                const boms = bomRes.data?.data || [];
                const rawMaterials = rmRes.data?.data || [];
                const activeBom = boms.find((b) => b.isDefault || b.isActive) || boms[0];

                if (activeBom && Array.isArray(activeBom.items) && activeBom.items.length > 0) {
                    const calculatedShortages = [];

                    for (const item of activeBom.items) {
                        const rmId = typeof item.rawMaterial === 'object' ? item.rawMaterial?._id : item.rawMaterial;
                        const rmDoc = rawMaterials.find((r) => r._id === rmId) || (typeof item.rawMaterial === 'object' ? item.rawMaterial : null);

                        if (rmDoc) {
                            const requiredQty = Number(item.quantityPerUnit || 0) * targetQtyNum;
                            const inStockQty = Number(rmDoc.currentStock || 0);

                            if (requiredQty > inStockQty) {
                                const shortageGap = requiredQty - inStockQty;
                                const suppObj = typeof rmDoc.defaultSupplier === 'object' ? rmDoc.defaultSupplier : null;

                                calculatedShortages.push({
                                    rawMaterialId: rmDoc._id,
                                    rawMaterialName: rmDoc.name,
                                    uom: rmDoc.uom?.name || rmDoc.uom?.symbol || 'KG',
                                    currentStock: inStockQty,
                                    requiredQty: Number(requiredQty.toFixed(2)),
                                    shortageQty: Number(shortageGap.toFixed(2)),
                                    unitPrice: rmDoc.pricePerUnit || 120,
                                    supplierId: suppObj?._id || (typeof rmDoc.defaultSupplier === 'string' ? rmDoc.defaultSupplier : null),
                                    supplierName: suppObj?.name || null
                                });
                            }
                        }
                    }

                    if (calculatedShortages.length > 0) {
                        setShortageList(calculatedShortages);
                        setIsShortageModalOpen(true);
                        setIsSubmitting(false);
                        return; // Block WO creation until shortages resolved
                    }
                }
            }

            // Step 2: Proceed with WO creation or update with Job Order Details
            const payload = {
                salesOrderId: selectedSalesOrderId || null,
                salesOrderLineId: selectedSalesOrderLineId || null,
                allowOverPlan: Boolean(allowOverPlan),
                allowOverPlanReason: allowOverPlan ? (allowOverPlanReason || '').trim() : '',
                customer,
                finishedGood,
                targetQuantity: targetQtyNum,
                targetPcs: targetQtyNum,
                unit: 'Bags',
                priority: priority || 'MEDIUM',
                assignedMachine: assignedMachine || null,
                assignedOperators: assignedOperators || [],
                startStage,
                skippedStages: ALL_STAGE_KEYS.filter((k, idx) => idx > resolvedStartingIndex && idx < ALL_STAGE_KEYS.length - 1 && skippedStages.includes(k)),
                materials: [
                    ...(primaryMaterial.rawMaterial ? [{
                        rawMaterial: primaryMaterial.rawMaterial,
                        role: 'PRIMARY_FABRIC',
                        qtyPerBag: Number(primaryMaterial.qtyPerBag || 0),
                        source: primaryMaterial.isSubstituted ? 'MANUAL' : (primaryMaterial.source || 'BOM'),
                        bomRawMaterial: primaryMaterial.bomRawMaterial || null,
                        note: primaryMaterial.note || ''
                    }] : []),
                    ...additionalMaterials
                        .filter((m) => m.rawMaterial)
                        .map((m) => ({
                            rawMaterial: m.rawMaterial,
                            role: 'ADDITIONAL',
                            qtyPerBag: Number(m.qtyPerBag || 0),
                            source: m.source || 'MANUAL',
                            bomRawMaterial: null,
                            note: m.note || ''
                        }))
                ],
                description: description || '',
                remarks: description || '',
                inks: (inkDetails.length > 0
                    ? inkDetails.map((i) => i.name)
                    : (inks || []))
                    .filter((i) => i && String(i).trim() !== '')
                    .map((i) => String(i).trim()),
                inkDetails: (inkDetails || [])
                    .filter((i) => i && i.name && String(i.name).trim() !== '')
                    .map((i) => ({ name: String(i.name).trim(), side: i.side || 'BOTH' })),
                printInstructions: {
                    ...printInstructions,
                    approvalDate: printInstructions.approvalDate || null
                },
                packingInstructions: {
                    piecesPerBundle: packingInstructions.piecesPerBundle !== '' ? Number(packingInstructions.piecesPerBundle) : null,
                    bundlesPerBale: packingInstructions.bundlesPerBale !== '' ? Number(packingInstructions.bundlesPerBale) : null,
                    labelMarkingText: packingInstructions.labelMarkingText || '',
                    specialInstructions: packingInstructions.specialInstructions || ''
                },
                artworkFiles,
                jobOrderDetails: {
                    assignedOperators: assignedOperators || [],
                    orderDate: orderDate || getTodayLocalDateString(),
                    productCategory,
                    printSpec: {
                        printSides: productCategory === 'Plain' ? 'NONE' : printSides,
                        frontColours: productCategory === 'Plain' ? 0 : ((printSides === 'FRONT_ONLY' || printSides === 'BOTH') ? (Number(frontColours) || 1) : 0),
                        backColours: productCategory === 'Plain' ? 0 : ((printSides === 'BACK_ONLY' || printSides === 'BOTH') ? (Number(backColours) || 1) : 0),
                        frontColorsQty: productCategory === 'Plain' ? 0 : ((printSides === 'FRONT_ONLY' || printSides === 'BOTH') ? (Number(frontColours) || 1) : 0),
                        backColorsQty: productCategory === 'Plain' ? 0 : ((printSides === 'BACK_ONLY' || printSides === 'BOTH') ? (Number(backColours) || 1) : 0),
                        frontColorsList: (productCategory !== 'Plain' && (printSides === 'FRONT_ONLY' || printSides === 'BOTH'))
                            ? (frontColorsList || []).map((c) => String(c || '').trim()).filter(Boolean)
                            : [],
                        backColorsList: (productCategory !== 'Plain' && (printSides === 'BACK_ONLY' || printSides === 'BOTH'))
                            ? (backColorsList || []).map((c) => String(c || '').trim()).filter(Boolean)
                            : []
                    },
                    printSides: productCategory === 'Plain' ? 'NONE' : printSides,
                    frontColours: productCategory === 'Plain' ? 0 : ((printSides === 'FRONT_ONLY' || printSides === 'BOTH') ? (Number(frontColours) || 1) : 0),
                    backColours: productCategory === 'Plain' ? 0 : ((printSides === 'BACK_ONLY' || printSides === 'BOTH') ? (Number(backColours) || 1) : 0),
                    jobDescriptionPrintColours: productCategory === 'Plain'
                        ? 'No Colour or Plain'
                        : (printSides === 'BOTH'
                            ? `Front: ${frontColours || 1}-Color, Back: ${backColours || 1}-Color`
                            : (printSides === 'FRONT_ONLY' ? `Front: ${frontColours || 1}-Color` : `Back: ${backColours || 1}-Color`)),
                    jobDescriptionPrintSide: productCategory === 'Plain'
                        ? 'Only Plain'
                        : (printSides === 'BOTH' ? 'Double Side' : 'Single Side'),
                    frontColorsQty: productCategory === 'Plain' ? 0 : ((printSides === 'FRONT_ONLY' || printSides === 'BOTH') ? (Number(frontColours) || 1) : 0),
                    backColorsQty: productCategory === 'Plain' ? 0 : ((printSides === 'BACK_ONLY' || printSides === 'BOTH') ? (Number(backColours) || 1) : 0),
                    frontColorsList: (productCategory !== 'Plain' && (printSides === 'FRONT_ONLY' || printSides === 'BOTH'))
                        ? (frontColorsList || []).map((c) => String(c || '').trim()).filter(Boolean)
                        : [],
                    backColorsList: (productCategory !== 'Plain' && (printSides === 'BACK_ONLY' || printSides === 'BOTH'))
                        ? (backColorsList || []).map((c) => String(c || '').trim()).filter(Boolean)
                        : [],
                    materialQualityFabric,
                    fabricLaminationType,
                    materialColour,
                    fabricGrammage,
                    bagWeightGms: bagWeightGms !== '' ? Number(bagWeightGms) : null,
                    fabricAverage,
                    fabricSizeInInch: {
                        width: fabricWidthInch !== '' ? Number(fabricWidthInch) : null,
                        length: fabricLengthInch !== '' ? Number(fabricLengthInch) : null
                    },
                    customerContactNumber,
                    contactPersonName,
                    contactPersonDesignation,
                    totalOrderQuantity: totalOrderQuantity !== '' ? Number(totalOrderQuantity) : null,
                    totalOrderQuantityUnit,
                    orderConfirmed: Boolean(orderConfirmed),
                    expectedDeliveryDate: orderConfirmed && expectedDeliveryDate ? expectedDeliveryDate : null,
                    purchaseOrderFiles,
                    description: description || '',
                    remarks: description || '',
                    rolls: rolls && rolls.length > 0 ? rolls : []
                }
            };

            let res;
            if (workOrderToEdit?._id) {
                res = await axiosInstance.put(`/work-orders/${workOrderToEdit._id}`, payload);
                if (res.data?.success) {
                    const woNum = res.data.data?.workOrderNumber || res.data.data?.workOrder?.workOrderNumber || workOrderToEdit.workOrderNumber || 'Work Order';
                    toast.success(res.data?.message || `Work Order ${woNum} updated successfully!`);
                    resetForm();
                    onClose();
                    if (onSuccess) onSuccess();
                }
            } else {
                res = await axiosInstance.post('/work-orders', payload);
                if (res.data?.success) {
                    const woNum = res.data.data?.workOrderNumber || res.data.data?.workOrder?.workOrderNumber || 'Work Order';
                    toast.success(res.data?.message || `Work Order ${woNum} created successfully!`);
                    resetForm();
                    onClose();
                    if (onSuccess) onSuccess();
                }
            }
        } catch (err) {
            console.error('Error saving work order:', err);
            toast.error(err.response?.data?.message || (workOrderToEdit ? 'Failed to update Work Order' : 'Failed to create Work Order'));
        } finally {
            setIsSubmitting(false);
        }
    };

    const footerButtons = (
        <>
            <button
                type="button"
                onClick={() => {
                    resetForm();
                    onClose();
                }}
                className="px-4 py-2 border border-border rounded-lg text-xs font-bold text-text-muted hover:text-text-main hover:bg-app-bg transition-colors cursor-pointer"
            >
                Cancel
            </button>
            <div className="flex flex-col items-end gap-1">
                {!isFormValid && missingFields.length > 0 && (
                    <p className="text-[10px] text-danger font-semibold text-right">
                        Required: {missingFields.join(' · ')}
                    </p>
                )}
                <button
                    type="submit"
                    form="create-work-order-form"
                    disabled={isSubmitting}
                    onClick={() => {
                        if (!isFormValid) {
                            toast.error(`Please fill in: ${missingFields.join(', ')}`, { duration: 4000 });
                        }
                    }}
                    className="px-5 py-2 bg-primary hover:bg-primary-hover text-sidebar-bg font-extrabold rounded-lg text-xs transition-all shadow-xs cursor-pointer disabled:opacity-50"
                >
                    {isSubmitting
                        ? (workOrderToEdit ? 'Updating Work Order...' : 'Checking Stock & Launching...')
                        : (workOrderToEdit ? 'Save Changes' : 'Launch Work Order')}
                </button>
            </div>
        </>
    );

    return (
        <>
            <SlideOverPanel
                isOpen={isOpen}
                onClose={() => {
                    resetForm();
                    onClose();
                }}
                title={workOrderToEdit ? `Edit Work Order ${workOrderToEdit.workOrderNumber || ''}` : "Schedule New Production Work Order"}
                subtitle={workOrderToEdit ? "Correct Product Specs, Machine, Operators & Job Details" : "Assign Product Specs, Machine Line & Production Operator"}
                widthClass="w-full max-w-full sm:max-w-xl md:max-w-2xl"
                footer={footerButtons}
            >
                <form id="create-work-order-form" onSubmit={handleSubmit} className="space-y-4 text-xs font-sans pb-4">
                    {/* SALES ORDER REFERENCE (OPTIONAL LINKING) */}
                    <div className="p-3 bg-app-bg/70 border border-border rounded-lg space-y-3">
                        <div>
                            <label className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-text-main mb-1.5">
                                <Link2 size={13} className="text-primary" />
                                <span>Sales Order Reference</span>
                                <span className="text-[10px] font-semibold normal-case text-text-muted">(Optional)</span>
                            </label>
                            <SearchableSelect
                                value={selectedSalesOrderId}
                                onChange={handleSalesOrderChange}
                                disabled={isLoadingDropdowns || Boolean(initialSoLine) || (Boolean(workOrderToEdit?.salesOrder) && !isAdmin)}
                                loading={isLoadingDropdowns}
                                placeholder="Stock production (no Sales Order)"
                                searchPlaceholder="Search SO number or customer..."
                                emptyMessage="No pending Sales Orders found"
                                options={soOptions}
                            />
                        </div>

                        {selectedSalesOrderId && linesForSelectedSo.length > 1 && (
                            <div>
                                <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1.5">
                                    Select Sales Order Line Item *
                                </label>
                                <SearchableSelect
                                    required
                                    value={selectedSalesOrderLineId}
                                    onChange={handleSalesOrderLineChange}
                                    disabled={Boolean(initialSoLine)}
                                    placeholder="-- Choose SO Line Item --"
                                    searchPlaceholder="Search finished bag spec..."
                                    options={linesForSelectedSo.map((line) => ({
                                        value: line.lineId,
                                        code: line.finishedGood?.code || 'FG',
                                        label: line.finishedGood?.name || 'Finished Bag',
                                        subLabel: `Ordered: ${Number(line.orderedQuantity || 0).toLocaleString('en-IN')} ${line.orderedUnit} • Planned: ${Number(line.plannedQuantity || 0).toLocaleString('en-IN')} • Rem: ${Number(line.remainingQuantity || 0).toLocaleString('en-IN')} Bags`,
                                        badge: `Rem: ${Number(line.remainingQuantity || 0).toLocaleString('en-IN')}`,
                                        badgeTone: 'amber',
                                        searchText: `${line.finishedGood?.code || ''} ${line.finishedGood?.name || ''}`
                                    }))}
                                />
                            </div>
                        )}

                        {selectedSoLine && (() => {
                            const soUnit = selectedSoLine.orderedUnit || 'Bags';
                            const isKgSo = ['kg', 'kgs', 'kilogram', 'kilograms'].includes(String(soUnit).toLowerCase());
                            const orderedBags = Number(selectedSoLine.convertedOrderedBags || selectedSoLine.orderedQuantity || 0);
                            const plannedPrimary = isKgSo ? `${effectivePlannedKg.toLocaleString('en-IN')} Kg` : `${effectivePlannedBags.toLocaleString('en-IN')} ${soUnit}`;
                            const remainingPrimary = isKgSo && effectiveRemainingKg !== null
                                ? `${effectiveRemainingKg.toLocaleString('en-IN')} Kg`
                                : `${effectiveRemainingBags.toLocaleString('en-IN')} ${soUnit}`;
                            return (
                            <div className="p-2.5 bg-card-bg border border-border rounded-md space-y-2 text-[11px]">
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-1.5">
                                    <span className="font-mono font-bold text-primary">
                                        Against {selectedSoLine.soNumber} - line {selectedSoLine.lineIndex || 1} of {selectedSoLine.totalLines || 1} - Ordered {Number(selectedSoLine.orderedQuantity || 0).toLocaleString('en-IN')} {soUnit}{isKgSo ? ` (about ${orderedBags.toLocaleString('en-IN')} Bags)` : ''} - Already planned {plannedPrimary}{isKgSo ? ` (${effectivePlannedBags.toLocaleString('en-IN')} Bags)` : ''} - Remaining {selectedSoLine.hasUnitConversion ? `${remainingPrimary}${isKgSo ? ` (${effectiveRemainingBags.toLocaleString('en-IN')} Bags)` : ''}` : 'Manual'}
                                    </span>
                                    <span className="text-text-muted font-semibold">
                                        Due: <span className={selectedSoLine.isOverdue ? 'text-rose-600 font-bold' : 'text-text-main font-bold'}>{formatDate(selectedSoLine.deliveryDue)}</span>
                                    </span>
                                </div>
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono">
                                    <div>
                                        <span className="text-[10px] text-text-muted uppercase block">Ordered</span>
                                        <span className="font-bold text-text-main block">
                                            {Number(selectedSoLine.orderedQuantity || 0).toLocaleString('en-IN')} {soUnit}
                                        </span>
                                        {isKgSo && (
                                            <span className="text-[10px] text-text-muted">({orderedBags.toLocaleString('en-IN')} Bags)</span>
                                        )}
                                    </div>
                                    <div>
                                        <span className="text-[10px] text-text-muted uppercase block">Planned</span>
                                        <span className="font-bold text-amber-700 block">
                                            {plannedPrimary}
                                        </span>
                                        {isKgSo && (
                                            <span className="text-[10px] text-text-muted">({effectivePlannedBags.toLocaleString('en-IN')} Bags)</span>
                                        )}
                                    </div>
                                    <div>
                                        <span className="text-[10px] text-text-muted uppercase block">Remaining</span>
                                        <span className="font-extrabold text-primary block">
                                            {selectedSoLine.hasUnitConversion ? remainingPrimary : 'Manual'}
                                        </span>
                                        {selectedSoLine.hasUnitConversion && isKgSo && (
                                            <span className="text-[10px] text-text-muted">({effectiveRemainingBags.toLocaleString('en-IN')} Bags)</span>
                                        )}
                                    </div>
                                    <div>
                                        <span className="text-[10px] text-text-muted uppercase block">FG Stock</span>
                                        <span className="font-bold text-emerald-700">
                                            {Math.round(Number(selectedSoLine.fgCurrentStock || 0)).toLocaleString('en-IN')} Bags
                                            {Math.round(Number(selectedSoLine.shortfall || 0)) > 0 ? ` (Short: ${Math.round(Number(selectedSoLine.shortfall || 0)).toLocaleString('en-IN')})` : ''}
                                        </span>
                                    </div>
                                </div>
                                {!selectedSoLine.hasUnitConversion && (
                                    <div className="flex items-start gap-1.5 p-2 rounded bg-amber-50 border border-amber-200 text-amber-900">
                                        <AlertTriangle size={14} className="shrink-0 mt-0.5 text-amber-600" />
                                        <span>{selectedSoLine.conversionNote || 'Manual conversion required — enter Target Production Quantity in Bags.'}</span>
                                    </div>
                                )}
                            </div>
                            );
                        })()}
                    </div>

                    {/* CORE REQUIRED WO FIELDS (Untouched in position and behavior) */}
                    <div>
                        <label className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-text-main mb-1.5">
                            <span>Select Customer / Client *</span>
                            {selectedSalesOrderId && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold normal-case text-amber-700">
                                    <Lock size={11} /> Locked from Sales Order
                                </span>
                            )}
                        </label>
                        <SearchableSelect
                            required
                            value={customer}
                            onChange={(val) => handleCustomerChange(val)}
                            disabled={isLoadingDropdowns || Boolean(selectedSalesOrderId)}
                            loading={isLoadingDropdowns}
                            placeholder={isLoadingDropdowns ? 'Loading Customers...' : '-- Select Customer --'}
                            searchPlaceholder="Search customer by code, name, or GSTIN..."
                            emptyMessage="No customers found"
                            options={customers.map((c) => ({
                                value: c._id,
                                code: c.customerCode || c.code || 'CUST',
                                label: c.companyName || c.name,
                                subLabel: [c.gstin ? `GSTIN: ${c.gstin}` : null, c.contactPerson].filter(Boolean).join(' • '),
                                searchText: `${c.customerCode || c.code || ''} ${c.companyName || ''} ${c.name || ''} ${c.gstin || ''} ${c.contactPerson || ''}`
                            }))}
                        />
                    </div>

                    <div>
                        <label className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-text-main mb-1.5">
                            <span>Select Finished Bag Specification *</span>
                            {selectedSalesOrderId && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold normal-case text-amber-700">
                                    <Lock size={11} /> Locked from Sales Order
                                </span>
                            )}
                        </label>
                        <SearchableSelect
                            required
                            value={finishedGood}
                            onChange={(val) => {
                                setFinishedGood(val);
                                const selectedFg = finishedGoods.find((fg) => fg._id === val);
                                if (selectedFg) {
                                    applyFgDefaultsToForm(selectedFg);
                                }
                            }}
                            disabled={isLoadingDropdowns || Boolean(selectedSalesOrderId)}
                            loading={isLoadingDropdowns}
                            placeholder={isLoadingDropdowns ? 'Loading Specifications...' : '-- Select Finished Good Spec --'}
                            searchPlaceholder="Search by code, name, GSM, size, laminated..."
                            emptyMessage="No finished bag specifications found"
                            options={finishedGoods.map((fg) => {
                                const gsmVal = fg.fabricGSM ?? fg.gsm ?? fg.fabricGsm;
                                const dimStr = fg.dimensions?.width && fg.dimensions?.length
                                    ? `${fg.dimensions.width}x${fg.dimensions.length}${fg.dimensions.unit || 'cm'}`
                                    : '';
                                const stockVal = Number(fg.currentStock ?? 0);
                                return {
                                    value: fg._id,
                                    code: fg.code || 'FG',
                                    label: fg.name,
                                    subLabel: [gsmVal ? `${gsmVal} GSM` : '', dimStr, `Stock: ${stockVal.toLocaleString('en-IN')}`].filter(Boolean).join(' • '),
                                    badge: `Stock: ${stockVal.toLocaleString('en-IN')}`,
                                    badgeTone: stockVal > 0 ? 'emerald' : 'rose',
                                    searchText: `${fg.code || ''} ${fg.name || ''} ${gsmVal || ''} ${dimStr} ${fg.description || ''}`
                                };
                            })}
                        />
                    </div>

                    {/* RAW MATERIAL (PRIMARY FABRIC) & ADDITIONAL MATERIALS */}
                    <div className="p-3 bg-app-bg/70 border border-border rounded-lg space-y-3">
                        {(() => {
                            const targetBagsNum = Math.max(0, Number(targetQuantity || 0));
                            const selectedPrimaryRm = rawMaterials.find((r) => String(r._id) === String(primaryMaterial.rawMaterial));
                            const primaryQtyPerBag = Number(primaryMaterial.qtyPerBag || 0);
                            const primaryRequired = Number((primaryQtyPerBag * targetBagsNum).toFixed(3));
                            const primaryStock = Number(selectedPrimaryRm?.currentStock || 0);
                            const primaryShort = Math.max(0, Number((primaryRequired - primaryStock).toFixed(3)));
                            const primaryUom = typeof selectedPrimaryRm?.uom === 'object'
                                ? (selectedPrimaryRm.uom?.symbol || selectedPrimaryRm.uom?.name || 'Kg')
                                : (selectedPrimaryRm?.uom || 'Kg');

                            const rmOptions = rawMaterials.map((rm) => {
                                const u = typeof rm.uom === 'object' ? (rm.uom?.symbol || rm.uom?.name || 'Kg') : (rm.uom || 'Kg');
                                const stk = Number(rm.currentStock || 0);
                                return {
                                    value: rm._id,
                                    code: rm.code || 'RM',
                                    label: rm.name,
                                    subLabel: `Stock: ${stk.toLocaleString('en-IN')} ${u}`,
                                    badge: `${stk.toLocaleString('en-IN')} ${u}`,
                                    badgeTone: stk > 0 ? 'emerald' : 'rose',
                                    searchText: `${rm.code || ''} ${rm.name || ''} ${rm.materialDescription || ''}`
                                };
                            });

                            return (
                                <>
                                    <div>
                                        <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1.5">
                                            <label className="text-xs font-bold uppercase tracking-wider text-text-main">
                                                RAW MATERIAL (PRIMARY FABRIC) *
                                            </label>
                                            {primaryMaterial.rawMaterial && (
                                                primaryMaterial.isSubstituted ? (
                                                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                                                        Substituted{primaryMaterial.bomCode ? ` (BOM: ${primaryMaterial.bomCode})` : ''}
                                                    </span>
                                                ) : primaryMaterial.source === 'BOM' ? (
                                                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                                        From BOM
                                                    </span>
                                                ) : null
                                            )}
                                        </div>

                                        <SearchableSelect
                                            value={primaryMaterial.rawMaterial}
                                            onChange={(val) => {
                                                if (val === primaryMaterial.rawMaterial) return;
                                                const hasPickedRolls = (rolls || []).some((r) => Boolean(r.rollId || r.rollNumber || r.rollNo));
                                                if (primaryMaterial.rawMaterial && hasPickedRolls) {
                                                    const ok = window.confirm('Changing the primary raw material will clear selected rolls of the previous material. Continue?');
                                                    if (!ok) return;
                                                    setRolls([createEmptyRoll(1)]);
                                                }
                                                setPrimaryMaterial((prev) => ({
                                                    ...prev,
                                                    rawMaterial: val,
                                                    isSubstituted: Boolean(prev.bomRawMaterial && val && String(val) !== String(prev.bomRawMaterial)),
                                                    source: prev.bomRawMaterial && val && String(val) === String(prev.bomRawMaterial) ? 'BOM' : 'MANUAL'
                                                }));
                                                setMaterialsEdited(true);
                                            }}
                                            disabled={isLoadingDropdowns}
                                            loading={isLoadingDropdowns}
                                            placeholder="-- Select Primary Fabric Raw Material --"
                                            searchPlaceholder="Search raw material by code or name..."
                                            emptyMessage="No active raw materials found"
                                            options={rmOptions}
                                        />

                                        {bomPrimaryHint && (
                                            <p className="text-[10px] text-text-muted mt-1">{bomPrimaryHint}</p>
                                        )}

                                        {primaryMaterial.rawMaterial && (
                                            <div className="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-2 items-center text-[11px] font-mono bg-card-bg border border-border rounded p-2">
                                                <div className="flex items-center gap-1.5">
                                                    <span className="text-text-muted text-[10px]">Qty/Bag:</span>
                                                    <input
                                                        type="number"
                                                        step="any"
                                                        min="0"
                                                        value={primaryMaterial.qtyPerBag}
                                                        onChange={(e) => {
                                                            setPrimaryMaterial((prev) => ({ ...prev, qtyPerBag: e.target.value }));
                                                            setMaterialsEdited(true);
                                                        }}
                                                        className="w-20 border border-border rounded px-1.5 py-0.5 bg-app-bg text-xs font-bold text-text-main"
                                                    />
                                                    <span className="text-[10px] text-text-muted">{primaryUom}</span>
                                                </div>
                                                <div>
                                                    Required: <strong className="text-text-main">{primaryRequired.toLocaleString('en-IN')} {primaryUom}</strong>
                                                </div>
                                                <div>
                                                    Stock: <strong className={primaryShort > 0 ? 'text-amber-700' : 'text-emerald-700'}>{primaryStock.toLocaleString('en-IN')} {primaryUom}</strong>
                                                    {primaryShort > 0 && (
                                                        <span className="ml-1.5 text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-1 py-0.2 rounded">
                                                            Short by {primaryShort.toLocaleString('en-IN')} {primaryUom}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                        )}

                                        {primaryMaterial.isSubstituted && (
                                            <input
                                                type="text"
                                                placeholder="Optional substitution reason (e.g. alternate width/brand in stock)"
                                                value={primaryMaterial.note}
                                                onChange={(e) => setPrimaryMaterial((prev) => ({ ...prev, note: e.target.value }))}
                                                className="mt-2 w-full border border-amber-300 rounded px-2.5 py-1.5 bg-white text-xs text-text-main focus:outline-none focus:border-primary"
                                            />
                                        )}
                                    </div>

                                    {/* ADDITIONAL MATERIALS */}
                                    <div className="pt-2 border-t border-border/70 space-y-2">
                                        <div className="flex items-center justify-between">
                                            <span className="text-[11px] font-bold uppercase tracking-wider text-text-main">
                                                ADDITIONAL MATERIALS
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setAdditionalMaterials((prev) => [...prev, { rawMaterial: '', qtyPerBag: '', source: 'MANUAL', note: '' }]);
                                                    setMaterialsEdited(true);
                                                }}
                                                className="flex items-center gap-1 px-2.5 py-1 bg-primary/10 hover:bg-primary/20 text-primary border border-primary/30 rounded text-[11px] font-bold cursor-pointer"
                                            >
                                                <Plus size={12} />
                                                <span>+ Add Material</span>
                                            </button>
                                        </div>

                                        {additionalMaterials.map((row, rIdx) => {
                                            const rmObj = rawMaterials.find((r) => String(r._id) === String(row.rawMaterial));
                                            const rUom = typeof rmObj?.uom === 'object' ? (rmObj.uom?.symbol || rmObj.uom?.name || 'Kg') : (rmObj?.uom || 'Kg');
                                            const rReq = Number(((Number(row.qtyPerBag || 0)) * targetBagsNum).toFixed(3));
                                            const rStk = Number(rmObj?.currentStock || 0);
                                            const rShort = Math.max(0, Number((rReq - rStk).toFixed(3)));
                                            return (
                                                <div key={rIdx} className="p-2 bg-card-bg border border-border rounded-md space-y-1.5">
                                                    <div className="flex items-center gap-2">
                                                        <div className="flex-1 min-w-0">
                                                            <SearchableSelect
                                                                value={row.rawMaterial}
                                                                onChange={(val) => {
                                                                    setAdditionalMaterials((prev) => prev.map((it, i) => (i === rIdx ? { ...it, rawMaterial: val } : it)));
                                                                    setMaterialsEdited(true);
                                                                }}
                                                                placeholder="-- Select Additional Material --"
                                                                searchPlaceholder="Search raw material..."
                                                                options={rmOptions}
                                                            />
                                                        </div>
                                                        {row.source === 'BOM' && (
                                                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200 shrink-0">
                                                                From BOM
                                                            </span>
                                                        )}
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setAdditionalMaterials((prev) => prev.filter((_, i) => i !== rIdx));
                                                                setMaterialsEdited(true);
                                                            }}
                                                            className="p-1.5 text-text-muted hover:text-danger rounded cursor-pointer"
                                                            title="Remove material"
                                                        >
                                                            <Trash2 size={13} />
                                                        </button>
                                                    </div>
                                                    <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
                                                        <label className="flex items-center gap-1">
                                                            <span className="text-text-muted text-[10px]">Qty/Bag:</span>
                                                            <input
                                                                type="number"
                                                                step="any"
                                                                min="0"
                                                                value={row.qtyPerBag}
                                                                onChange={(e) => {
                                                                    setAdditionalMaterials((prev) => prev.map((it, i) => (i === rIdx ? { ...it, qtyPerBag: e.target.value } : it)));
                                                                    setMaterialsEdited(true);
                                                                }}
                                                                className="w-20 border border-border rounded px-1.5 py-0.5 bg-app-bg text-xs font-bold text-text-main"
                                                            />
                                                            <span className="text-[10px] text-text-muted">{rUom}</span>
                                                        </label>
                                                        <span>Req: <strong>{rReq.toLocaleString('en-IN')} {rUom}</strong></span>
                                                        <span>Stock: <strong className={rShort > 0 ? 'text-amber-700' : 'text-emerald-700'}>{rStk.toLocaleString('en-IN')} {rUom}</strong></span>
                                                        {rShort > 0 && (
                                                            <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-1 py-0.2 rounded">
                                                                Short by {rShort.toLocaleString('en-IN')} {rUom}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </>
                            );
                        })()}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-start">
                        <div>
                            <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1.5">
                                Target Quantity (Bags) *
                            </label>
                            <input
                                type="number"
                                required
                                step="1"
                                min="1"
                                max={selectedSoLine?.hasUnitConversion && !allowOverPlan ? effectiveRemainingBags : undefined}
                                placeholder="e.g. 3500"
                                value={targetQuantity}
                                onChange={(e) => handleTargetBagsChange(e.target.value)}
                                className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-mono font-bold"
                            />
                        </div>

                        <div>
                            <label className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-text-main mb-1.5">
                                <span>Target Quantity (Kg)</span>
                                {activeBagSpec?.source === 'Estimated' && (
                                    <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-100 text-amber-800 border border-amber-200 normal-case">
                                        estimated
                                    </span>
                                )}
                            </label>
                            <input
                                type="number"
                                step="0.01"
                                min="0.01"
                                disabled={!activeBagSpec?.weightKg}
                                placeholder={activeBagSpec?.weightKg ? 'e.g. 80.50' : 'Weight N/A'}
                                value={targetKg}
                                onChange={(e) => handleTargetKgChange(e.target.value)}
                                className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-mono font-bold disabled:opacity-60"
                            />
                        </div>

                        <div>
                            <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1.5">
                                Priority *
                            </label>
                            <select
                                value={priority}
                                onChange={(e) => setPriority(e.target.value)}
                                className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary cursor-pointer font-semibold"
                            >
                                <option value="LOW">Low</option>
                                <option value="MEDIUM">Medium</option>
                                <option value="HIGH">High</option>
                            </select>
                        </div>

                        <div className="sm:col-span-3 space-y-1">
                            {selectedSoLine?.hasUnitConversion && (
                                <p className="text-[10px] text-text-muted font-mono">
                                    Max remaining to plan:{' '}
                                    <strong>
                                        {effectiveRemainingBags.toLocaleString('en-IN')} Bags
                                        {effectiveRemainingKg !== null ? ` (${effectiveRemainingKg.toLocaleString('en-IN')} Kg)` : ''}
                                    </strong>
                                </p>
                            )}
                            {activeBagSpec?.weightKg && (
                                <p className={`text-[10px] font-mono ${activeBagSpec.isUnrealistic ? 'text-amber-700 font-semibold' : 'text-primary font-semibold'}`}>
                                    Avg {activeBagSpec.weightGrams} g / bag ({activeBagSpec.source === 'Estimated' ? 'estimated' : activeBagSpec.source})
                                    {activeBagSpec.warning ? ` — ${activeBagSpec.warning}` : ''}
                                </p>
                            )}
                        </div>
                    </div>

                    {isOverPlanning && (
                        <div className="p-2.5 bg-amber-50 border border-amber-300 rounded-md space-y-2 text-[11px] text-amber-900">
                            <div className="flex items-start gap-1.5 font-semibold">
                                <AlertTriangle size={14} className="shrink-0 mt-0.5 text-amber-600" />
                                <span>
                                    Target quantity ({Number(targetQuantity).toLocaleString('en-IN')} Bags) exceeds remaining SO quantity ({effectiveRemainingBags.toLocaleString('en-IN')} Bags{effectiveRemainingKg !== null ? ` / ${effectiveRemainingKg.toLocaleString('en-IN')} Kg` : ''}).
                                </span>
                            </div>
                            <label className="flex items-center gap-2 cursor-pointer font-bold">
                                <input
                                    type="checkbox"
                                    checked={allowOverPlan}
                                    onChange={(e) => setAllowOverPlan(e.target.checked)}
                                    className="rounded border-amber-400 text-primary focus:ring-primary"
                                />
                                <span>Allow over-planning (buffer / extra stock)</span>
                            </label>
                            {allowOverPlan && (
                                <input
                                    type="text"
                                    placeholder="Optional reason for over-planning (e.g. 5% wastage buffer)"
                                    value={allowOverPlanReason}
                                    onChange={(e) => setAllowOverPlanReason(e.target.value)}
                                    className="w-full border border-amber-300 rounded px-2.5 py-1.5 bg-white text-xs text-text-main focus:outline-none focus:border-primary"
                                />
                            )}
                        </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-text-main mb-1.5">
                                <span>Machine Line Allocation</span>
                                <span className="text-[10px] font-semibold normal-case text-text-muted">
                                    For {STAGE_SHORT_LABELS[startStage] || startStage}
                                </span>
                            </label>
                            <select
                                value={assignedMachine}
                                onChange={(e) => handleMachineChange(e.target.value)}
                                disabled={isLoadingDropdowns}
                                className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary cursor-pointer disabled:opacity-50 font-sans"
                            >
                                <option value="">-- Optional Machine --</option>
                                {mappedMachines.length > 0 && (
                                    <optgroup label={`Mapped to ${STAGE_SHORT_LABELS[startStage] || startStage}`}>
                                        {mappedMachines.map((m) => (
                                            <option key={m._id} value={m._id}>
                                                {m.code || 'MCH'} - {m.name}
                                            </option>
                                        ))}
                                    </optgroup>
                                )}
                                {unmappedMachines.length > 0 && (
                                    <optgroup label="Unmapped machines (assign stage in Master Data)">
                                        {unmappedMachines.map((m) => (
                                            <option key={m._id} value={m._id}>
                                                {m.code || 'MCH'} - {m.name}
                                            </option>
                                        ))}
                                    </optgroup>
                                )}
                            </select>
                        </div>

                        <div>
                            <div className="flex items-center justify-between mb-1.5">
                                <label className="block text-xs font-bold uppercase tracking-wider text-text-main">
                                    Assigned Operator(s)
                                </label>
                                {assignedOperators.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={() => setAssignedOperators([])}
                                        className="text-[10px] text-text-muted hover:text-rose-600 font-semibold cursor-pointer"
                                    >
                                        Clear All
                                    </button>
                                )}
                            </div>
                            <select
                                multiple
                                value={assignedOperators}
                                onChange={(e) => {
                                    const selected = Array.from(e.target.selectedOptions, (option) => option.value);
                                    setAssignedOperators(selected);
                                }}
                                disabled={isLoadingDropdowns}
                                className="w-full border border-border rounded-md p-2 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-sans h-24 cursor-pointer disabled:opacity-50"
                            >
                                {employees.map((emp) => (
                                    <option key={emp._id} value={emp._id}>
                                        {emp.employeeCode ? `${emp.employeeCode} - ` : ''}{emp.name} {emp.department ? `(${emp.department})` : ''}
                                    </option>
                                ))}
                            </select>
                            <div className="flex items-center justify-between mt-1 text-[10px] text-text-muted">
                                <span>Hold Ctrl (Cmd) to select multiple</span>
                                <span>{assignedOperators.length} selected</span>
                            </div>
                        </div>
                    </div>

                    {/* Interactive Production Routing Stepper for this Work Order */}
                    <div className="bg-app-bg border border-border/80 rounded-xl p-3.5 space-y-3 font-sans">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-text-main flex items-center gap-1.5">
                                <Layers size={14} className="text-primary" />
                                <span>Production Routing for this Work Order</span>
                            </span>
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20">
                                {activeCount} Stages Active
                            </span>
                        </div>

                        {workOrderToEdit && hasLoggedProduction && (
                            <div className="flex items-center gap-1.5 p-2 rounded bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold">
                                <Lock size={13} className="shrink-0 text-amber-600" />
                                <span>Routing locked — production has already been logged on this Work Order.</span>
                            </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                            <div>
                                <label className="block text-[10.5px] font-bold uppercase tracking-wider text-text-main mb-1">
                                    Start production from
                                </label>
                                <select
                                    value={startStage}
                                    onChange={(e) => handleStartStageChange(e.target.value)}
                                    disabled={isRoutingLocked}
                                    className="w-full border border-border rounded-md p-2 bg-card-bg text-xs font-bold text-text-main focus:outline-none focus:border-primary cursor-pointer disabled:opacity-60"
                                >
                                    {ALL_STAGE_KEYS.map((key) => (
                                        <option key={key} value={key}>
                                            {STAGE_LABELS[key]}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            {productCategory === 'Plain' && !isFlexoSkipped && !isRoutingLocked && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (startStage === 'FLEXO_PRINTING') {
                                            handleStartStageChange('CUTTING_SEWING');
                                        } else {
                                            handleToggleSkipStage('FLEXO_PRINTING');
                                        }
                                    }}
                                    className="px-2.5 py-2 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-[11px] font-bold text-left cursor-pointer transition-colors"
                                >
                                    Plain product: skip Flexo Printing?
                                </button>
                            )}
                        </div>

                        {productCategory === 'Print' && isFlexoSkipped && (
                            <div className="flex items-start gap-1.5 p-2 rounded bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold">
                                <AlertTriangle size={14} className="shrink-0 mt-0.5 text-amber-600" />
                                <span>Printing stage skipped for a Print product (use only for pre-printed fabric)</span>
                            </div>
                        )}

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                            {ALL_STAGE_KEYS.map((key, idx) => {
                                const isBeforeStart = idx < resolvedStartingIndex;
                                const isStart = idx === resolvedStartingIndex;
                                const isLastStage = key === 'BALING_PACKING';
                                const isSkipped = effectiveSkippedSet.has(key);
                                const canToggleSkip = !isRoutingLocked && !isBeforeStart && !isStart && !isLastStage;

                                return (
                                    <div
                                        key={key}
                                        className={`p-2 rounded-lg border text-[10.5px] space-y-1 transition-colors ${
                                            isSkipped
                                                ? 'bg-slate-100/70 dark:bg-slate-800/40 border-border/60 text-text-muted opacity-75'
                                                : isStart
                                                    ? 'bg-primary/10 border-primary text-text-main'
                                                    : 'bg-card-bg border-border text-text-main'
                                        }`}
                                    >
                                        <div className="flex items-center justify-between gap-1">
                                            <span className="font-mono font-bold text-[10px]">S{idx + 1}</span>
                                            <span className={`px-1.5 py-0.2 rounded text-[9px] font-bold uppercase ${
                                                isSkipped
                                                    ? 'bg-slate-200 text-slate-600'
                                                    : isStart
                                                        ? 'bg-primary text-sidebar-bg'
                                                        : 'bg-emerald-100 text-emerald-800'
                                            }`}>
                                                {isSkipped ? 'Skipped' : (isStart ? 'Start' : 'Planned')}
                                            </span>
                                        </div>
                                        <div className="font-semibold truncate" title={STAGE_SHORT_LABELS[key]}>
                                            {STAGE_SHORT_LABELS[key]}
                                        </div>
                                        {canToggleSkip ? (
                                            <label className="flex items-center gap-1 text-[9.5px] text-text-muted cursor-pointer pt-0.5">
                                                <input
                                                    type="checkbox"
                                                    checked={isSkipped}
                                                    onChange={() => handleToggleSkipStage(key)}
                                                    className="accent-primary"
                                                />
                                                <span>Skip</span>
                                            </label>
                                        ) : (
                                            <span className="block text-[9px] text-text-muted pt-0.5">
                                                {isBeforeStart ? `Before start` : (isStart ? 'Start stage' : 'Required')}
                                            </span>
                                        )}
                                    </div>
                                );
                            })}
                        </div>

                        <p className="text-[11px] text-text-muted leading-relaxed">
                            Work Order will start at{' '}
                            <strong className="text-text-main font-bold">
                                {STAGE_LABELS[startStage] || startStage}
                            </strong>.{' '}
                            Skipped:{' '}
                            <span className="font-medium text-text-main">
                                {skippedCount > 0
                                    ? ALL_STAGE_KEYS.filter((k) => effectiveSkippedSet.has(k)).map((k) => STAGE_SHORT_LABELS[k]).join(', ')
                                    : 'None'}
                            </span>.
                        </p>
                    </div>

                    {/* ========================================================================= */}
                    {/* NEW: JOB ORDER / JOB CARD DETAILS SECTION */}
                    {/* ========================================================================= */}
                    <div className="pt-4 border-t border-border space-y-4">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <div className="p-1.5 rounded-lg bg-primary/10 text-primary">
                                    <FileSpreadsheet size={16} />
                                </div>
                                <div>
                                    <h3 className="text-xs font-bold uppercase tracking-wider text-text-main">
                                        Job Order / Job Card Details
                                    </h3>
                                    <p className="text-[10.5px] text-text-muted">
                                        Printing specifications, fabric qualities & customer order metadata
                                    </p>
                                </div>
                            </div>
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-text-muted border border-border">
                                Optional Job Specs
                            </span>
                        </div>

                        {/* Order Date & Product Category */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                            <div>
                                <label className="block text-[10.5px] font-bold uppercase tracking-wide text-text-main mb-1">
                                    Order Date
                                </label>
                                <input
                                    type="date"
                                    value={orderDate}
                                    onChange={(e) => setOrderDate(e.target.value)}
                                    className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-mono"
                                />
                            </div>

                            <div>
                                <label className="block text-[10.5px] font-bold uppercase tracking-wide text-text-main mb-1">
                                    Product Category
                                </label>
                                <select
                                    value={productCategory}
                                    onChange={(e) => setProductCategory(e.target.value)}
                                    className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary cursor-pointer font-medium"
                                >
                                    <option value="Print">Print</option>
                                    <option value="Plain">Plain</option>
                                </select>
                            </div>
                        </div>

                        {/* Print Configurations (Shown only if Product Category = Print) */}
                        {productCategory === 'Print' && (
                            <div className="p-3.5 bg-blue-50/50 dark:bg-blue-950/20 border border-blue-200/80 dark:border-blue-800/40 rounded-xl space-y-3 animate-in fade-in duration-200">
                                <div className="flex items-center justify-between">
                                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-blue-700 dark:text-blue-400 block">
                                        Printing Specification (Sides & Colours per side)
                                    </span>
                                    <span className="text-[10px] font-bold text-text-muted">
                                        {printSides === 'BOTH' ? 'Both Sides (Front & Back)' : printSides === 'FRONT_ONLY' ? 'Front Only' : printSides === 'BACK_ONLY' ? 'Back Only' : 'Plain'}
                                    </span>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                    <div>
                                        <label className="block text-[10.5px] font-bold uppercase tracking-wide text-text-main mb-1">
                                            Print Sides *
                                        </label>
                                        <select
                                            value={printSides}
                                            onChange={(e) => setPrintSides(e.target.value)}
                                            className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary cursor-pointer font-medium"
                                        >
                                            <option value="BOTH">Both Sides (Front & Back)</option>
                                            <option value="FRONT_ONLY">Front Only</option>
                                            <option value="BACK_ONLY">Back Only</option>
                                            <option value="NONE">None (Plain)</option>
                                        </select>
                                    </div>

                                    {(printSides === 'FRONT_ONLY' || printSides === 'BOTH') && (
                                        <div>
                                            <label className="block text-[10.5px] font-bold uppercase tracking-wide text-text-main mb-1">
                                                Front Colours (Qty) *
                                            </label>
                                            <input
                                                type="number"
                                                min="1"
                                                max="8"
                                                value={frontColours}
                                                onChange={(e) => {
                                                    const newQty = parseInt(e.target.value, 10) || 0;
                                                    const currentColors = frontColorsList || [];
                                                    const updatedColors = Array.from({ length: newQty }, (_, i) => currentColors[i] || '');
                                                    setFrontColours(newQty);
                                                    setFrontColorsList(updatedColors);
                                                }}
                                                className="w-full border border-border rounded-md p-2 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-mono font-bold"
                                            />
                                        </div>
                                    )}

                                    {(printSides === 'FRONT_ONLY' || printSides === 'BOTH') && frontColorsList?.length > 0 && (
                                        <div className="col-span-full sm:col-span-1 flex flex-col gap-2 mt-1">
                                            {frontColorsList.map((color, index) => (
                                                <input
                                                    key={`front-${index}`}
                                                    type="text"
                                                    placeholder={`Front Colour ${index + 1}`}
                                                    value={color}
                                                    onChange={(e) => {
                                                        const newColors = [...frontColorsList];
                                                        newColors[index] = e.target.value;
                                                        setFrontColorsList(newColors);
                                                    }}
                                                    className="w-full border border-border rounded-md p-2 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary"
                                                />
                                            ))}
                                        </div>
                                    )}

                                    {(printSides === 'BACK_ONLY' || printSides === 'BOTH') && (
                                        <div>
                                            <label className="block text-[10.5px] font-bold uppercase tracking-wide text-text-main mb-1">
                                                Back Colours (Qty) *
                                            </label>
                                            <input
                                                type="number"
                                                min="1"
                                                max="8"
                                                value={backColours}
                                                onChange={(e) => {
                                                    const newQty = parseInt(e.target.value, 10) || 0;
                                                    const currentColors = backColorsList || [];
                                                    const updatedColors = Array.from({ length: newQty }, (_, i) => currentColors[i] || '');
                                                    setBackColours(newQty);
                                                    setBackColorsList(updatedColors);
                                                }}
                                                className="w-full border border-border rounded-md p-2 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-mono font-bold"
                                            />
                                        </div>
                                    )}

                                    {(printSides === 'BACK_ONLY' || printSides === 'BOTH') && backColorsList?.length > 0 && (
                                        <div className="col-span-full sm:col-span-1 flex flex-col gap-2 mt-1">
                                            {backColorsList.map((color, index) => (
                                                <input
                                                    key={`back-${index}`}
                                                    type="text"
                                                    placeholder={`Back Colour ${index + 1} (e.g. Blue)`}
                                                    value={color}
                                                    onChange={(e) => {
                                                        const newColors = [...backColorsList];
                                                        newColors[index] = e.target.value;
                                                        setBackColorsList(newColors);
                                                    }}
                                                    className="w-full border border-border rounded-md p-2 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary"
                                                />
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}

                        {/* Material Quality - Fabric & Fabric Lamination Type */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
                            <InlineLookupSelect
                                label="Material Quality — Fabric"
                                value={materialQualityFabric}
                                onChange={(val) => setMaterialQualityFabric(val)}
                                options={rmAttributes.materialQualityFabric || []}
                                onOpenAdd={() => handleOpenAddAttributeModal('materialQualityFabric', 'Material Quality-Fabric')}
                            />
                            <InlineLookupSelect
                                label="Fabric Lamination Type"
                                value={fabricLaminationType}
                                onChange={(val) => setFabricLaminationType(val)}
                                options={rmAttributes.laminationType || []}
                                onOpenAdd={() => handleOpenAddAttributeModal('laminationType', 'Material Quality-Fabric (Lamination Type)')}
                            />
                        </div>

                        {/* Material Colour (Base) */}
                        <div>
                            <InlineLookupSelect
                                label="Material Colour (Base)"
                                value={materialColour}
                                onChange={(val) => setMaterialColour(val)}
                                options={rmAttributes.materialColour || []}
                                onOpenAdd={() => handleOpenAddAttributeModal('materialColour', 'Material Colour', 'materialColour')}
                            />
                        </div>

                        {/* INKS REQUIRED (OPTIONAL) */}
                        <div className="space-y-3 pt-3.5 border-t border-border">
                            <div className="flex items-center justify-between pb-0.5">
                                <h4 className="text-[11px] font-bold uppercase tracking-wide text-primary flex items-center gap-1.5">
                                    <span>INKS REQUIRED (OPTIONAL)</span>
                                </h4>
                                <span className="text-[10px] text-text-muted font-medium">Ink variants &amp; print side</span>
                            </div>

                            {(() => {
                                const frontInksCount = (inkDetails || []).filter((i) => i.name?.trim() && (i.side === 'FRONT' || i.side === 'BOTH')).length;
                                const backInksCount = (inkDetails || []).filter((i) => i.name?.trim() && (i.side === 'BACK' || i.side === 'BOTH')).length;
                                const reqFront = productCategory === 'Plain' || printSides === 'BACK_ONLY' ? 0 : Number(frontColours || 0);
                                const reqBack = productCategory === 'Plain' || printSides === 'FRONT_ONLY' ? 0 : Number(backColours || 0);
                                const hasMismatch = productCategory !== 'Plain' && (inkDetails || []).some((i) => i.name?.trim()) && (frontInksCount !== reqFront || backInksCount !== reqBack);
                                return hasMismatch ? (
                                    <div className="flex items-center gap-1.5 p-2 rounded bg-amber-50 border border-amber-200 text-amber-900 text-[10.5px] font-semibold">
                                        <AlertTriangle size={13} className="shrink-0 text-amber-600" />
                                        <span>
                                            Ink side count (Front: {frontInksCount}, Back: {backInksCount}) differs from configured colours (Front: {reqFront}, Back: {reqBack}).
                                        </span>
                                    </div>
                                ) : null;
                            })()}

                            <div className="space-y-2">
                                {(inkDetails || []).map((inkItem, index) => (
                                    <div key={index} className="flex items-center gap-2">
                                        <input
                                            type="text"
                                            placeholder="Ink name or variant"
                                            value={inkItem.name || ''}
                                            onChange={(e) => {
                                                const updated = [...inkDetails];
                                                updated[index] = { ...updated[index], name: e.target.value };
                                                setInkDetails(updated);
                                                setInks(updated.map((u) => u.name));
                                            }}
                                            className="h-10 flex-1 border border-border rounded-md px-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-sans"
                                        />
                                        <select
                                            value={inkItem.side ?? ''}
                                            onChange={(e) => {
                                                const updated = [...inkDetails];
                                                updated[index] = { ...updated[index], side: e.target.value };
                                                setInkDetails(updated);
                                            }}
                                            className="h-10 border border-border rounded-md px-2 bg-card-bg text-xs font-semibold text-text-main focus:outline-none focus:border-primary cursor-pointer"
                                        >
                                            <option value="">-- Side --</option>
                                            <option value="FRONT">Front</option>
                                            <option value="BACK">Back</option>
                                            <option value="BOTH">Both</option>
                                        </select>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const updated = inkDetails.filter((_, i) => i !== index);
                                                setInkDetails(updated);
                                                setInks(updated.map((u) => u.name));
                                            }}
                                            className="h-10 px-3 flex items-center justify-center text-rose-500 hover:text-rose-700 hover:bg-rose-50 border border-border rounded-md transition-colors cursor-pointer"
                                            title="Delete Ink"
                                        >
                                            <Trash2 size={14} />
                                        </button>
                                    </div>
                                ))}

                                <button
                                    type="button"
                                    onClick={() => {
                                        const next = [...(inkDetails || []), { name: '', side: 'BOTH' }];
                                        setInkDetails(next);
                                        setInks(next.map((u) => u.name));
                                    }}
                                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-primary hover:text-primary-hover border border-dashed border-primary/40 hover:border-primary rounded-md transition-colors cursor-pointer bg-primary/5"
                                >
                                    <Plus size={14} />
                                    <span>+ Add Ink Requirement</span>
                                </button>

                                {productCategory !== 'Plain' && !(inkDetails || []).some((i) => i?.name?.trim()) && (
                                    <p className="text-[10.5px] text-text-muted italic">
                                        Add the ink colours with Side to show their names in the description.
                                    </p>
                                )}
                            </div>
                        </div>

                        {/* Fabric Grammage, Bag Weight (Gms) & Fabric Average */}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 sm:gap-4">
                            <InlineLookupSelect
                                label="Fabric Grammage (GSM)"
                                value={fabricGrammage}
                                onChange={(val) => setFabricGrammage(val)}
                                options={rmAttributes.fabricGrammage || []}
                                formatOptionLabel={formatGsmDisplay}
                                onOpenAdd={() => handleOpenAddAttributeModal('fabricGrammage', 'Fabric Grammage')}
                            />
                            <div className="flex flex-col h-full w-full">
                                <div className="flex items-start w-full mb-1 min-h-[36px] sm:min-h-[40px]">
                                    <label className="block text-[10.5px] sm:text-[11px] font-bold uppercase tracking-wide text-text-main leading-snug">
                                        Bag Weight (Gms)
                                    </label>
                                </div>
                                <input
                                    type="number"
                                    step="any"
                                    min="0"
                                    placeholder="e.g. 65"
                                    value={bagWeightGms}
                                    onChange={(e) => setBagWeightGms(e.target.value)}
                                    className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-mono mt-auto"
                                />
                            </div>
                            <div className="flex flex-col h-full w-full">
                                <div className="flex items-start w-full mb-1 min-h-[36px] sm:min-h-[40px]">
                                    <label className="block text-[10.5px] sm:text-[11px] font-bold uppercase tracking-wide text-text-main leading-snug">
                                        Fabric Average
                                    </label>
                                </div>
                                <input
                                    type="text"
                                    placeholder="e.g. 52.4"
                                    value={fabricAverage}
                                    onChange={(e) => setFabricAverage(e.target.value)}
                                    className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-sans mt-auto"
                                />
                            </div>
                        </div>

                        {/* Fabric Size in Inch (Width × Length) */}
                        <div className="p-3 bg-app-bg/60 border border-border rounded-xl space-y-2">
                            <div className="flex items-center justify-between">
                                <label className="block text-[10.5px] font-bold uppercase tracking-wider text-text-main">
                                    Fabric Size in Inch (Width × Length)
                                </label>
                                <span className="text-[10px] font-bold text-primary font-mono bg-primary/10 px-2 py-0.5 rounded">
                                    Job Specific (Inches)
                                </span>
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-[10px] font-bold uppercase tracking-wide text-text-muted mb-1">
                                        Width (Inch)
                                    </label>
                                    <input
                                        type="number"
                                        step="any"
                                        min="0"
                                        placeholder="e.g. 22"
                                        value={fabricWidthInch}
                                        onChange={(e) => setFabricWidthInch(e.target.value)}
                                        className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-mono"
                                    />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-bold uppercase tracking-wide text-text-muted mb-1">
                                        Length (Inch)
                                    </label>
                                    <input
                                        type="number"
                                        step="any"
                                        min="0"
                                        placeholder="e.g. 36"
                                        value={fabricLengthInch}
                                        onChange={(e) => setFabricLengthInch(e.target.value)}
                                        className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-mono"
                                    />
                                </div>
                            </div>
                        </div>

                        {/* Customer Contact Number, Person Name & Designation */}
                        <div className="space-y-1.5">
                            <label className="block text-[10.5px] font-bold uppercase tracking-wider text-text-main">
                                Customer Contact & Authorization
                            </label>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <div>
                                    <label className="block text-[10px] font-bold uppercase tracking-wide text-text-muted mb-1">
                                        Contact Person Name
                                    </label>
                                    <input
                                        type="text"
                                        placeholder="e.g. Rajesh Kumar"
                                        value={contactPersonName}
                                        onChange={(e) => setContactPersonName(e.target.value)}
                                        className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-sans"
                                    />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-bold uppercase tracking-wide text-text-muted mb-1">
                                        Customer Contact Number
                                    </label>
                                    <input
                                        type="tel"
                                        maxLength={10}
                                        placeholder="10-digit mobile number"
                                        value={customerContactNumber}
                                        onChange={(e) => {
                                            const numericValue = e.target.value.replace(/\D/g, '').slice(0, 10);
                                            setCustomerContactNumber(numericValue);
                                        }}
                                        className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-mono"
                                    />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-bold uppercase tracking-wide text-text-muted mb-1">
                                        Contact Person Designation
                                    </label>
                                    <input
                                        type="text"
                                        placeholder="e.g. Purchase Manager"
                                        value={contactPersonDesignation}
                                        onChange={(e) => setContactPersonDesignation(e.target.value)}
                                        className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-sans"
                                    />
                                </div>
                            </div>
                        </div>

                        {/* Commercial Total Order Quantity (Kgs / Pcs / Bags) */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                                <label className="block text-[10.5px] font-bold uppercase tracking-wide text-text-main mb-1">
                                    Total Order Quantity ({totalOrderQuantityUnit || 'Bags'})
                                </label>
                                <div className="flex gap-2">
                                    <input
                                        type="number"
                                        step="any"
                                        min="0"
                                        placeholder="e.g. 5000"
                                        value={totalOrderQuantity}
                                        onChange={(e) => setTotalOrderQuantity(e.target.value)}
                                        className="flex-1 border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-mono font-bold"
                                    />
                                    <select
                                        value={totalOrderQuantityUnit}
                                        onChange={(e) => setTotalOrderQuantityUnit(e.target.value)}
                                        className="w-24 border border-border rounded-md px-2 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary cursor-pointer font-bold"
                                    >
                                        <option value="Pcs">Pcs</option>
                                        <option value="Kgs">Kgs</option>
                                        <option value="Bags">Bags</option>
                                    </select>
                                </div>
                            </div>

                            {/* Order Confirmed Toggle */}
                            <div>
                                <div className="flex items-center justify-between mb-1">
                                    <label className="block text-[10.5px] font-bold uppercase tracking-wide text-text-main">
                                        Order Confirmed
                                    </label>
                                    <span className={`text-[10px] font-bold ${orderConfirmed ? 'text-emerald-700 dark:text-emerald-400' : 'text-text-muted'}`}>
                                        {orderConfirmed ? 'Confirmed' : 'Unconfirmed'}
                                    </span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setOrderConfirmed(false)}
                                        className={`flex-1 py-2 rounded-md text-xs font-bold border transition-all cursor-pointer ${!orderConfirmed
                                            ? 'bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-white border-slate-300 dark:border-slate-600'
                                            : 'bg-card-bg text-text-muted border-border hover:bg-app-bg'
                                            }`}
                                    >
                                        No
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setOrderConfirmed(true);
                                            if (!expectedDeliveryDate) setExpectedDeliveryDate(getTodayLocalDateString());
                                        }}
                                        className={`flex-1 py-2 rounded-md text-xs font-bold border transition-all cursor-pointer ${orderConfirmed
                                            ? 'bg-emerald-600 text-white border-emerald-700 shadow-2xs'
                                            : 'bg-card-bg text-text-muted border-border hover:bg-app-bg'
                                            }`}
                                    >
                                        Yes
                                    </button>
                                </div>
                            </div>
                        </div>

                        {/* Expected Date of Delivery (Revealed only if Order Confirmed = Yes) */}
                        {orderConfirmed && (
                            <div className="p-3 bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200/80 dark:border-emerald-800/40 rounded-xl space-y-1.5 animate-in fade-in duration-200">
                                <label className="block text-[10.5px] font-bold uppercase tracking-wide text-emerald-900 dark:text-emerald-300">
                                    Expected Date of Delivery
                                </label>
                                <input
                                    type="date"
                                    min={isAdmin ? undefined : getTodayLocalDateString()}
                                    value={expectedDeliveryDate}
                                    onChange={handleDeliveryDateChange}
                                    className="w-full border border-emerald-300 dark:border-emerald-700 rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-emerald-600 font-mono"
                                />
                                <p className="text-[10px] text-emerald-700 dark:text-emerald-400">
                                    {isAdmin ? 'Any date allowed for Tenant Admin (past or future).' : 'Validated for today or future delivery dates.'}
                                </p>
                            </div>
                        )}

                        {/* Organised Job Specification Summary (Read-Only) */}
                        {(() => {
                            const selectedCustObj = customers.find((c) => String(c._id) === String(customer));
                            const fgObj = activeFgObj;
                            const fgDim = fgObj?.dimensions?.width && fgObj?.dimensions?.length
                                ? `${fgObj.dimensions.width}x${fgObj.dimensions.length}${fgObj.dimensions.unit || 'cm'}`
                                : '';
                            const fgGsm = fgObj?.fabricGSM ?? fgObj?.gsm ?? fgObj?.fabricGsm;
                            const isPlainCat = productCategory === 'Plain';
                            const sidesLbl = isPlainCat
                                ? 'None'
                                : (printSides === 'BOTH' ? 'Front and Back' : (printSides === 'FRONT_ONLY' ? 'Front only' : (printSides === 'BACK_ONLY' ? 'Back only' : 'None')));
                            const { frontInks: fInks, backInks: bInks } = extractSideColourLists(inkDetails);

                            return (
                                <div className="p-3 bg-app-bg border border-border rounded-xl space-y-2.5">
                                    <div className="text-[10.5px] font-bold uppercase tracking-wider text-text-main">
                                        Job Specification Summary
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px]">
                                        <div className="p-2.5 bg-card-bg border border-border rounded-lg space-y-1">
                                            <div className="text-[10px] font-bold uppercase text-primary">Product</div>
                                            <div><span className="text-text-muted">FG:</span> <strong>{fgObj ? `${fgObj.code ? `${fgObj.code} - ` : ''}${fgObj.name}` : '-'}</strong></div>
                                            <div><span className="text-text-muted">Type / Shape:</span> <strong>{[typeof fgObj?.category === 'object' ? fgObj.category?.name : '', fgObj?.bagShape].filter(Boolean).join(' / ') || '-'}</strong></div>
                                            <div><span className="text-text-muted">Size / GSM / Cap:</span> <strong>{[fgDim, fgGsm ? `${fgGsm} GSM` : '', fgObj?.capacity ? `${fgObj.capacity} Kg` : ''].filter(Boolean).join(' • ') || '-'}</strong></div>
                                        </div>

                                        <div className="p-2.5 bg-card-bg border border-border rounded-lg space-y-1">
                                            <div className="text-[10px] font-bold uppercase text-primary">Fabric</div>
                                            <div><span className="text-text-muted">Quality:</span> <strong>{materialQualityFabric || '-'}</strong></div>
                                            <div><span className="text-text-muted">Lamination:</span> <strong>{fabricLaminationType || '-'}</strong></div>
                                            <div><span className="text-text-muted">Colour:</span> <strong>{materialColour || '-'}</strong></div>
                                            <div><span className="text-text-muted">GSM:</span> <strong>{formatGsmClean(fabricGrammage) || '-'}</strong></div>
                                            <div><span className="text-text-muted">Fabric Size:</span> <strong>{(fabricWidthInch && fabricLengthInch) ? `${fabricWidthInch} x ${fabricLengthInch} inch` : '-'}</strong></div>
                                        </div>

                                        <div className="p-2.5 bg-card-bg border border-border rounded-lg space-y-1">
                                            <div className="flex items-center justify-between gap-1">
                                                <span className="text-[10px] font-bold uppercase text-primary">Printing</span>
                                                {(() => {
                                                    const fgDef = resolveFgPrintDefaults(fgObj);
                                                    const fCnt = productCategory === 'Plain' || printSides === 'BACK_ONLY' ? 0 : Number(frontColours || 0);
                                                    const bCnt = productCategory === 'Plain' || printSides === 'FRONT_ONLY' ? 0 : Number(backColours || 0);
                                                    const differs = Boolean(
                                                        fgObj && (
                                                            productCategory !== fgDef.category ||
                                                            (productCategory !== 'Plain' && (printSides !== fgDef.printSides || fCnt !== fgDef.frontColours || bCnt !== fgDef.backColours))
                                                        )
                                                    );
                                                    return differs ? (
                                                        <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                                                            Differs from FG
                                                        </span>
                                                    ) : null;
                                                })()}
                                            </div>
                                            {isPlainCat ? (
                                                <div className="font-semibold text-text-muted">Plain - no printing</div>
                                            ) : (
                                                <>
                                                    <div><span className="text-text-muted">Category:</span> <strong>{productCategory}</strong></div>
                                                    <div><span className="text-text-muted">Print Sides:</span> <strong>{sidesLbl} (Flexo)</strong></div>
                                                    <div><span className="text-text-muted">Front:</span> <strong>{pluralColour(printSides === 'BACK_ONLY' ? 0 : frontColours)}{fInks.length > 0 ? ` - ${fInks.join(', ')}` : ''}</strong></div>
                                                    <div><span className="text-text-muted">Back:</span> <strong>{pluralColour(printSides === 'FRONT_ONLY' ? 0 : backColours)}{bInks.length > 0 ? ` - ${bInks.join(', ')}` : ''}</strong></div>
                                                </>
                                            )}
                                        </div>

                                        <div className="p-2.5 bg-card-bg border border-border rounded-lg space-y-1">
                                            <div className="text-[10px] font-bold uppercase text-primary">Order</div>
                                            <div><span className="text-text-muted">Customer / SO:</span> <strong>{selectedCustObj?.companyName || selectedCustObj?.name || '-'} {selectedSoLine?.soNumber ? `(${selectedSoLine.soNumber})` : ''}</strong></div>
                                            <div><span className="text-text-muted">Qty:</span> <strong>{targetQuantity ? `${Number(targetQuantity).toLocaleString('en-IN')} Bags` : '-'}{targetKg ? ` (${targetKg} Kg)` : ''}</strong></div>
                                            <div><span className="text-text-muted">Priority / Due:</span> <strong>{priority}</strong> • {orderConfirmed && expectedDeliveryDate ? formatDate(expectedDeliveryDate) : 'Unconfirmed'}</div>
                                        </div>
                                    </div>
                                </div>
                            );
                        })()}

                        {/* Editable Free-Text Description / Notes */}
                        <div className="p-3 bg-app-bg border border-border rounded-xl space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                                <label className="block text-[10.5px] font-bold uppercase tracking-wider text-text-main">
                                    Description / Notes (auto-generated, editable)
                                </label>
                                {isDescriptionManuallyEdited && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setIsDescriptionManuallyEdited(false);
                                            const autoText = generateWorkOrderDescription();
                                            setDescription(autoText);
                                        }}
                                        className="text-[10px] text-primary hover:underline font-bold cursor-pointer"
                                    >
                                        Reset to auto
                                    </button>
                                )}
                            </div>
                            <textarea
                                rows={4}
                                placeholder="Auto-generated description based on selected specs..."
                                value={description}
                                onChange={(e) => {
                                    setDescription(e.target.value);
                                    setIsDescriptionManuallyEdited(true);
                                }}
                                className="w-full border border-border rounded-md p-2 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-sans"
                            />
                        </div>

                        {/* Print & Artwork Instructions + Packing & Special Instructions */}
                        <div className="p-3.5 bg-app-bg border border-border rounded-xl space-y-3">
                            <div className="text-[11px] font-bold uppercase tracking-wider text-primary">
                                Print, Artwork &amp; Packing Instructions (Optional)
                            </div>

                            {productCategory !== 'Plain' && (
                                <div className="space-y-3 pb-3 border-b border-border/70">
                                    {printInstructions.approvalStatus === 'Pending' && (
                                        <div className="flex items-center gap-1.5 p-2 rounded bg-amber-50 border border-amber-200 text-amber-900 text-[10.5px] font-semibold">
                                            <AlertTriangle size={13} className="shrink-0 text-amber-600" />
                                            <span>Artwork approval is still Pending for a Print product.</span>
                                        </div>
                                    )}

                                    <div>
                                        <label className="block text-[10.5px] font-bold uppercase tracking-wide text-text-main mb-1">
                                            Matter / Text to be Printed on Bag
                                        </label>
                                        <textarea
                                            rows={2}
                                            placeholder="Enter exact text, brand wording, or batch marking to print..."
                                            value={printInstructions.matter}
                                            onChange={(e) => setPrintInstructions((p) => ({ ...p, matter: e.target.value }))}
                                            className="w-full border border-border rounded-md p-2 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary"
                                        />
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                        <div>
                                            <label className="block text-[10px] font-bold uppercase text-text-muted mb-1">
                                                Print Position / Layout Side
                                            </label>
                                            <select
                                                value={printInstructions.layoutSide}
                                                onChange={(e) => setPrintInstructions((p) => ({ ...p, layoutSide: e.target.value }))}
                                                className="w-full border border-border rounded-md p-2 bg-card-bg text-xs text-text-main"
                                            >
                                                <option value="">-- Select Position --</option>
                                                <option value="FRONT">Front</option>
                                                <option value="BACK">Back</option>
                                                <option value="BOTH">Both</option>
                                                <option value="GUSSET">Gusset</option>
                                            </select>
                                        </div>
                                        <div>
                                            <label className="block text-[10px] font-bold uppercase text-text-muted mb-1">
                                                Layout Note
                                            </label>
                                            <input
                                                type="text"
                                                placeholder="Margins, centering, or orientation notes"
                                                value={printInstructions.layoutNote}
                                                onChange={(e) => setPrintInstructions((p) => ({ ...p, layoutNote: e.target.value }))}
                                                className="w-full border border-border rounded-md p-2 bg-card-bg text-xs text-text-main"
                                            />
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                        <div>
                                            <label className="block text-[10px] font-bold uppercase text-text-muted mb-1">
                                                Artwork / Design Ref No.
                                            </label>
                                            <input
                                                type="text"
                                                placeholder="Artwork reference number"
                                                value={printInstructions.artworkRef}
                                                onChange={(e) => setPrintInstructions((p) => ({ ...p, artworkRef: e.target.value }))}
                                                className="w-full border border-border rounded-md p-2 bg-card-bg text-xs font-mono text-text-main"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-[10px] font-bold uppercase text-text-muted mb-1">
                                                Version
                                            </label>
                                            <input
                                                type="text"
                                                placeholder="Version (e.g. v1, Rev A)"
                                                value={printInstructions.artworkVersion}
                                                onChange={(e) => setPrintInstructions((p) => ({ ...p, artworkVersion: e.target.value }))}
                                                className="w-full border border-border rounded-md p-2 bg-card-bg text-xs font-mono text-text-main"
                                            />
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                        <div>
                                            <label className="block text-[10px] font-bold uppercase text-text-muted mb-1">
                                                Front Shade / Colour Ref
                                            </label>
                                            <input
                                                type="text"
                                                placeholder="Pantone code or sample reference"
                                                value={printInstructions.frontShadeRef}
                                                onChange={(e) => setPrintInstructions((p) => ({ ...p, frontShadeRef: e.target.value }))}
                                                className="w-full border border-border rounded-md p-2 bg-card-bg text-xs text-text-main"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-[10px] font-bold uppercase text-text-muted mb-1">
                                                Back Shade / Colour Ref
                                            </label>
                                            <input
                                                type="text"
                                                placeholder="Pantone code or sample reference"
                                                value={printInstructions.backShadeRef}
                                                onChange={(e) => setPrintInstructions((p) => ({ ...p, backShadeRef: e.target.value }))}
                                                className="w-full border border-border rounded-md p-2 bg-card-bg text-xs text-text-main"
                                            />
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                        <div>
                                            <label className="block text-[10px] font-bold uppercase text-text-muted mb-1">
                                                Artwork Approval
                                            </label>
                                            <select
                                                value={printInstructions.approvalStatus}
                                                onChange={(e) => setPrintInstructions((p) => ({ ...p, approvalStatus: e.target.value }))}
                                                className="w-full border border-border rounded-md p-2 bg-card-bg text-xs font-semibold text-text-main"
                                            >
                                                <option value="Pending">Pending</option>
                                                <option value="Approved by Customer">Approved by Customer</option>
                                            </select>
                                        </div>
                                        <div>
                                            <label className="block text-[10px] font-bold uppercase text-text-muted mb-1">
                                                Approved By
                                            </label>
                                            <input
                                                type="text"
                                                placeholder="Customer / approver name"
                                                value={printInstructions.approvedBy}
                                                onChange={(e) => setPrintInstructions((p) => ({ ...p, approvedBy: e.target.value }))}
                                                className="w-full border border-border rounded-md p-2 bg-card-bg text-xs text-text-main"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-[10px] font-bold uppercase text-text-muted mb-1">
                                                Approval Date
                                            </label>
                                            <input
                                                type="date"
                                                value={printInstructions.approvalDate}
                                                onChange={(e) => setPrintInstructions((p) => ({ ...p, approvalDate: e.target.value }))}
                                                className="w-full border border-border rounded-md p-2 bg-card-bg text-xs font-mono text-text-main"
                                            />
                                        </div>
                                    </div>

                                    {/* Artwork Files Uploader */}
                                    <div className="space-y-1.5">
                                        <div className="flex items-center justify-between">
                                            <label className="block text-[10px] font-bold uppercase text-text-muted">
                                                Artwork Files (PDF, PNG, JPG, WEBP — max 5 files, 10MB each)
                                            </label>
                                            <span className="text-[10px] font-mono text-text-muted">{artworkFiles.length}/5</span>
                                        </div>
                                        <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-card-bg hover:bg-primary/10 border border-dashed border-border rounded-md text-[11px] font-semibold text-text-main cursor-pointer">
                                            <UploadCloud size={14} className="text-primary" />
                                            <span>Upload Artwork</span>
                                            <input
                                                type="file"
                                                multiple
                                                accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp"
                                                className="hidden"
                                                onChange={(e) => {
                                                    const files = Array.from(e.target.files || []);
                                                    if (artworkFiles.length + files.length > 5) {
                                                        toast.error('Maximum 5 artwork files allowed.');
                                                        return;
                                                    }
                                                    files.forEach((file) => {
                                                        if (file.size > 10 * 1024 * 1024) {
                                                            toast.error(`"${file.name}" exceeds 10MB.`);
                                                            return;
                                                        }
                                                        const reader = new FileReader();
                                                        reader.onload = () => {
                                                            setArtworkFiles((prev) => prev.length >= 5 ? prev : [...prev, {
                                                                name: file.name,
                                                                size: file.size,
                                                                fileType: file.type || 'application/octet-stream',
                                                                data: reader.result
                                                            }]);
                                                        };
                                                        reader.readAsDataURL(file);
                                                    });
                                                    e.target.value = '';
                                                }}
                                            />
                                        </label>
                                        {artworkFiles.length > 0 && (
                                            <div className="flex flex-wrap gap-1.5 pt-1">
                                                {artworkFiles.map((f, fIdx) => (
                                                    <span key={fIdx} className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-card-bg border border-border rounded text-[10.5px]">
                                                        <Paperclip size={11} className="text-primary" />
                                                        <span className="truncate max-w-[160px]">{f.name}</span>
                                                        <button
                                                            type="button"
                                                            onClick={() => setArtworkFiles((prev) => prev.filter((_, i) => i !== fIdx))}
                                                            className="text-text-muted hover:text-danger cursor-pointer"
                                                        >
                                                            <X size={11} />
                                                        </button>
                                                    </span>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            )}

                            {/* Packing & Special Instructions (always shown) */}
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                <div>
                                    <label className="block text-[10px] font-bold uppercase text-text-muted mb-1">
                                        Pieces per Bundle
                                    </label>
                                    <input
                                        type="number"
                                        min="1"
                                        step="1"
                                        placeholder="Pieces per bundle"
                                        value={packingInstructions.piecesPerBundle}
                                        onChange={(e) => setPackingInstructions((p) => ({ ...p, piecesPerBundle: e.target.value }))}
                                        className="w-full border border-border rounded-md p-2 bg-card-bg text-xs font-mono text-text-main"
                                    />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-bold uppercase text-text-muted mb-1">
                                        Bundles per Bale
                                    </label>
                                    <input
                                        type="number"
                                        min="1"
                                        step="1"
                                        placeholder="Bundles per bale"
                                        value={packingInstructions.bundlesPerBale}
                                        onChange={(e) => setPackingInstructions((p) => ({ ...p, bundlesPerBale: e.target.value }))}
                                        className="w-full border border-border rounded-md p-2 bg-card-bg text-xs font-mono text-text-main"
                                    />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-bold uppercase text-text-muted mb-1">
                                        Label / Marking Text
                                    </label>
                                    <input
                                        type="text"
                                        placeholder="Bale label or shipping mark"
                                        value={packingInstructions.labelMarkingText}
                                        onChange={(e) => setPackingInstructions((p) => ({ ...p, labelMarkingText: e.target.value }))}
                                        className="w-full border border-border rounded-md p-2 bg-card-bg text-xs text-text-main"
                                    />
                                </div>
                            </div>

                            <div>
                                <label className="block text-[10px] font-bold uppercase text-text-muted mb-1">
                                    Special Instructions
                                </label>
                                <textarea
                                    rows={2}
                                    placeholder="Any special handling, packing, or quality instructions..."
                                    value={packingInstructions.specialInstructions}
                                    onChange={(e) => setPackingInstructions((p) => ({ ...p, specialInstructions: e.target.value }))}
                                    className="w-full border border-border rounded-md p-2 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary"
                                />
                            </div>
                        </div>

                        {/* Packing Slip & Roll Specifications (Mandatory Roll Selection & Specifications) */}
                        <div className="pt-2">
                            {(() => {
                                const selectedPrimaryRm = rawMaterials.find((rm) => String(rm._id) === String(primaryMaterial.rawMaterial));
                                const primaryRmLabel = selectedPrimaryRm
                                    ? `${selectedPrimaryRm.code ? `${selectedPrimaryRm.code} - ` : ''}${selectedPrimaryRm.name || ''}`
                                    : '';
                                return (
                                    <PackingSlipRollsSection
                                        rolls={rolls}
                                        onChange={setRolls}
                                        allowRollSelection={true}
                                        selectedFinishedGood={finishedGoods.find((fg) => String(fg._id) === String(finishedGood)) || null}
                                        rawMaterialId={primaryMaterial.rawMaterial || null}
                                        rawMaterialLabel={primaryRmLabel}
                                        title="Job Order Roll Specifications"
                                        subtitle="Select available inventory rolls or enter manual rolls."
                                        required={true}
                                    />
                                );
                            })()}
                        </div>

                        {/* Purchase Order from Customer (Attachment) */}
                        <div className="space-y-2">
                            <div className="flex items-center justify-between">
                                <label className="block text-[10.5px] font-bold uppercase tracking-wider text-text-main">
                                    Purchase Order from Customer (PO Attachment)
                                </label>
                                <span className="text-[10px] text-text-muted font-medium">
                                    {purchaseOrderFiles.length}/5 files &middot; Max 10MB each (PDF/Image)
                                </span>
                            </div>

                            {purchaseOrderFiles.length < 5 && (
                                <label className="flex flex-col items-center justify-center p-4 border-2 border-dashed border-border hover:border-primary/60 rounded-xl bg-app-bg/50 hover:bg-primary/5 transition-all cursor-pointer group">
                                    <UploadCloud size={24} className="text-text-muted group-hover:text-primary transition-colors mb-1" />
                                    <span className="text-xs font-bold text-text-main group-hover:text-primary transition-colors">
                                        Click to browse or drag PO files here
                                    </span>
                                    <span className="text-[10.5px] text-text-muted mt-0.5">
                                        Supports PDF, PNG, JPG, WEBP (up to 5 files, 10MB each)
                                    </span>
                                    <input
                                        type="file"
                                        multiple
                                        accept="application/pdf,image/*"
                                        onChange={handleFileUpload}
                                        className="hidden"
                                    />
                                </label>
                            )}

                            {/* Uploaded Files List */}
                            {purchaseOrderFiles.length > 0 && (
                                <div className="space-y-1.5 pt-1">
                                    {purchaseOrderFiles.map((file, idx) => (
                                        <div
                                            key={idx}
                                            className="flex items-center justify-between p-2.5 bg-card-bg border border-border rounded-lg shadow-2xs text-xs font-sans"
                                        >
                                            <div className="flex items-center gap-2 min-w-0 flex-1">
                                                {file.fileType?.includes('pdf') ? (
                                                    <FileText size={16} className="text-rose-600 shrink-0" />
                                                ) : (
                                                    <Paperclip size={16} className="text-primary shrink-0" />
                                                )}
                                                <span className="truncate font-medium text-text-main text-[11px]" title={file.name}>
                                                    {file.name}
                                                </span>
                                                <span className="text-[10px] text-text-muted font-mono shrink-0">
                                                    ({Math.round(file.size / 1024)} KB)
                                                </span>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => handleRemoveFile(idx)}
                                                className="p-1 text-text-muted hover:text-danger rounded hover:bg-app-bg transition-colors cursor-pointer shrink-0 ml-2"
                                                title="Remove file"
                                            >
                                                <Trash2 size={14} />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                </form>
            </SlideOverPanel>

            {/* Shortage Modal */}
            <WorkOrderShortageModal
                isOpen={isShortageModalOpen}
                shortages={shortageList}
                targetFgName={selectedFgObj?.name || 'Finished Product'}
                onClose={() => setIsShortageModalOpen(false)}
                onPoCreated={() => {
                    toast.success('Draft PO issued. You can adjust Work Order quantity or await stock arrival.');
                }}
            />

            {/* Generic Raw Material Attribute Inline Management Modal */}
            {attributeModal.isOpen && (
                <div className="fixed inset-0 bg-black/60 z-[70] flex items-center justify-center p-4 animate-in fade-in duration-150 font-sans">
                    <div
                        className="fixed inset-0"
                        onClick={() =>
                            setAttributeModal({
                                isOpen: false,
                                mode: 'ADD',
                                attributeType: '',
                                attributeLabel: '',
                                customTarget: null,
                                itemId: null,
                                inputValue: '',
                                prevName: '',
                                isSaving: false
                            })
                        }
                    />
                    <div className="relative z-10 bg-card-bg rounded-xl shadow-2xl w-full max-w-md p-5 border border-border space-y-4">
                        <div className="flex items-center justify-between border-b border-border pb-2.5">
                            <h3 className="text-sm font-bold text-text-main uppercase tracking-wider">
                                {attributeModal.mode === 'ADD'
                                    ? `Add New ${attributeModal.attributeLabel}`
                                    : `Edit ${attributeModal.attributeLabel}`}
                            </h3>
                            <button
                                type="button"
                                onClick={() =>
                                    setAttributeModal({
                                        isOpen: false,
                                        mode: 'ADD',
                                        attributeType: '',
                                        attributeLabel: '',
                                        customTarget: null,
                                        itemId: null,
                                        inputValue: '',
                                        prevName: '',
                                        isSaving: false
                                    })
                                }
                                className="text-text-muted hover:text-text-main p-1 rounded-md transition-colors cursor-pointer"
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <form onSubmit={handleSaveAttributeModal} className="space-y-4">
                            <div>
                                <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1.5">
                                    {attributeModal.attributeLabel} Option Name *
                                </label>
                                <input
                                    type="text"
                                    required
                                    autoFocus
                                    placeholder="e.g. Enter new option"
                                    value={attributeModal.inputValue}
                                    onChange={(e) =>
                                        setAttributeModal((prev) => ({ ...prev, inputValue: e.target.value }))
                                    }
                                    className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary"
                                />
                            </div>

                            <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                                <button
                                    type="button"
                                    onClick={() =>
                                        setAttributeModal({
                                            isOpen: false,
                                            mode: 'ADD',
                                            attributeType: '',
                                            attributeLabel: '',
                                            customTarget: null,
                                            itemId: null,
                                            inputValue: '',
                                            prevName: '',
                                            isSaving: false
                                        })
                                    }
                                    className="px-4 py-2 border border-border rounded-lg text-xs font-bold text-text-muted hover:text-text-main hover:bg-app-bg transition-colors cursor-pointer"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={attributeModal.isSaving}
                                    className="px-4 py-2 bg-primary text-white font-semibold rounded-md text-xs hover:bg-primary/90 transition-colors disabled:opacity-50 cursor-pointer"
                                >
                                    {attributeModal.isSaving ? 'Saving...' : 'Save Option'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </>
    );
}
