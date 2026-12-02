const mongoose = require('mongoose');

const WorkOrderStageSchema = new mongoose.Schema({
    stageName: {
        type: String,
        required: true,
        enum: [
            'TAPE_EXTRUSION',
            'CIRCULAR_WEAVING',
            'EXTRUSION_LAMINATION',
            'FLEXO_PRINTING',
            'CUTTING_SEWING',
            'STITCHING',
            'HANDLE_ATTACHMENT',
            'BALING_PACKING'
        ]
    },
    sequence: {
        type: Number,
        required: true,
        min: 1,
        max: 8
    },
    status: {
        type: String,
        default: 'PENDING',
        enum: ['PENDING', 'SKIPPED', 'ACTIVE', 'COMPLETED']
    },
    machine: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Machine',
        default: null
    },
    completedQuantity: {
        type: Number,
        default: 0,
        min: 0
    },
    completedKg: {
        type: Number,
        default: 0,
        min: 0
    },
    goodOutputQty: {
        type: Number,
        default: 0,
        min: 0
    },
    rejectedQty: {
        type: Number,
        default: 0,
        min: 0
    },
    wastageKg: {
        type: Number,
        default: 0,
        min: 0
    },
    returnToStore: {
        type: Number,
        default: 0,
        min: 0
    },
    balingQuantityPcs: {
        type: Number,
        default: null,
        min: 0
    },
    balingTotalWeightKg: {
        type: Number,
        default: null,
        min: 0
    },
    startedAt: {
        type: Date,
        default: null
    },
    completedAt: {
        type: Date,
        default: null
    },
    isInherited: {
        type: Boolean,
        default: false
    },
    inheritedFrom: {
        type: String,
        default: null
    },
    inheritedQuantity: {
        type: Number,
        default: 0
    },
    isWoSkipped: {
        type: Boolean,
        default: false
    },
    skipReason: {
        type: String,
        trim: true,
        default: null
    },
    skippedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null
    },
    skippedAt: {
        type: Date,
        default: null
    }
}, { _id: false });

const JobOrderFileSchema = new mongoose.Schema({
    name: { type: String, trim: true },
    size: { type: Number },
    fileType: { type: String, trim: true },
    data: { type: String } // Base64 data URL or storage URL
}, { _id: false });

const RollSpecificationSchema = new mongoose.Schema({
    rollId: {
        type: mongoose.Schema.Types.ObjectId,
        default: null
    },
    rollNumber: {
        type: String,
        required: [true, 'Roll Number is required'],
        trim: true,
        maxlength: [50, 'Roll Number cannot exceed 50 characters']
    },
    materialName: {
        type: String,
        trim: true,
        default: ''
    },
    materialCode: {
        type: String,
        trim: true,
        default: ''
    },
    grnId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'GRN',
        default: null
    },
    grnNumber: {
        type: String,
        trim: true,
        default: ''
    },
    poNumber: {
        type: String,
        trim: true,
        default: ''
    },
    supplierName: {
        type: String,
        trim: true,
        default: ''
    },
    consumedLength: {
        type: Number,
        default: null
    },
    consumedWeightKg: {
        type: Number,
        default: null
    },
    remainingMeters: {
        type: Number,
        default: null
    },
    usedMeters: {
        type: Number,
        default: null
    },
    fabricLength: {
        type: Number,
        default: null,
        min: [0, 'Fabric Length cannot be negative'],
        max: [50000, 'Fabric Length cannot exceed 50000 Meters']
    },
    width: {
        type: Number,
        default: null,
        min: [0, 'Width cannot be negative']
    },
    grossWeight: {
        type: Number,
        default: null,
        min: [0.001, 'Gross Weight must be at least 0.001 Kg'],
        max: [10000, 'Gross Weight cannot exceed 10000 Kg']
    },
    netWeight: {
        type: Number,
        default: null,
        min: [0.001, 'Net Weight must be at least 0.001 Kg'],
        max: [10000, 'Net Weight cannot exceed 10000 Kg']
    },
    totalQuantityKg: {
        type: Number,
        default: null,
        min: [0, 'Total quantity in Kgs cannot be negative']
    },
    totalQuantityPcs: {
        type: Number,
        default: null,
        min: [0, 'Total quantity in Pcs cannot be negative']
    },
    fifoOverride: {
        type: Boolean,
        default: false
    },
    sourceRoll: {
        id: { type: mongoose.Schema.Types.ObjectId, default: null },
        source: { type: String, enum: ['GRN', 'MANUAL', 'FABRIC_ROLL', ''], default: '' }
    }
}, { _id: true });

const WorkOrderMaterialSchema = new mongoose.Schema({
    rawMaterial: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'RawMaterial',
        required: true
    },
    role: {
        type: String,
        enum: ['PRIMARY_FABRIC', 'ADDITIONAL'],
        required: true
    },
    qtyPerBag: {
        type: Number,
        required: true,
        min: [0, 'Quantity per bag cannot be negative']
    },
    requiredQty: {
        type: Number,
        default: 0,
        min: 0
    },
    source: {
        type: String,
        enum: ['BOM', 'MANUAL'],
        default: 'BOM'
    },
    bomRawMaterial: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'RawMaterial',
        default: null
    },
    note: {
        type: String,
        trim: true,
        default: ''
    }
}, { _id: false });

const JobOrderDetailsSchema = new mongoose.Schema({
    rolls: {
        type: [RollSpecificationSchema],
        default: []
    },
    orderDate: {
        type: Date,
        default: Date.now
    },
    productCategory: {
        type: String,
        enum: ['Print', 'Plain', ''],
        default: 'Print'
    },
    printSpec: {
        printSides: {
            type: String,
            enum: ['FRONT_ONLY', 'BACK_ONLY', 'BOTH', 'NONE', ''],
            default: 'NONE'
        },
        frontColours: { type: Number, default: 0, min: 0 },
        backColours: { type: Number, default: 0, min: 0 },
        frontColorsQty: { type: Number, default: 0, min: 0 },
        backColorsQty: { type: Number, default: 0, min: 0 },
        frontColorsList: [{ type: String, trim: true }],
        backColorsList: [{ type: String, trim: true }]
    },
    printSides: {
        type: String,
        enum: ['FRONT_ONLY', 'BACK_ONLY', 'BOTH', 'NONE', ''],
        default: ''
    },
    frontColours: { type: Number, default: 0, min: 0 },
    backColours: { type: Number, default: 0, min: 0 },
    frontColorsQty: { type: Number, default: 0, min: 0 },
    backColorsQty: { type: Number, default: 0, min: 0 },
    frontColorsList: [{ type: String, trim: true }],
    backColorsList: [{ type: String, trim: true }],
    jobDescriptionPrintColours: {
        type: String,
        trim: true,
        default: ''
    },
    jobDescriptionPrintSide: {
        type: String,
        trim: true,
        default: ''
    },
    materialQualityFabric: {
        type: String,
        trim: true,
        default: ''
    },
    fabricLaminationType: {
        type: String,
        trim: true,
        default: ''
    },
    materialColour: {
        type: String,
        trim: true,
        default: ''
    },
    fabricGrammage: {
        type: String,
        trim: true,
        default: ''
    },
    bagWeightGms: {
        type: Number,
        min: [0, 'Bag weight cannot be negative'],
        default: null
    },
    fabricAverage: {
        type: String,
        trim: true,
        default: ''
    },
    fabricSizeInInch: {
        width: { type: Number, min: 0, default: null },
        length: { type: Number, min: 0, default: null }
    },
    customerContactNumber: {
        type: String,
        trim: true,
        default: ''
    },
    contactPersonName: {
        type: String,
        trim: true,
        default: ''
    },
    contactPersonDesignation: {
        type: String,
        trim: true,
        default: ''
    },
    totalOrderQuantity: {
        type: Number,
        min: [0, 'Total order quantity cannot be negative'],
        default: null
    },
    totalOrderQuantityUnit: {
        type: String,
        enum: ['Pcs', 'Kgs', 'Bags'],
        default: 'Pcs'
    },
    orderConfirmed: {
        type: Boolean,
        default: false
    },
    expectedDeliveryDate: {
        type: Date,
        default: null
    },
    purchaseOrderFiles: {
        type: [JobOrderFileSchema],
        default: []
    },
    description: {
        type: String,
        trim: true,
        default: ''
    },
    remarks: {
        type: String,
        trim: true,
        default: ''
    },
    assignedOperators: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Employee'
    }]
}, { _id: false });

const WorkOrderSchema = new mongoose.Schema({
    tenant: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Tenant',
        required: [true, 'Tenant is required']
    },
    workOrderNumber: {
        type: String,
        required: [true, 'Work Order Number is required'],
        trim: true,
        uppercase: true
    },
    description: {
        type: String,
        trim: true,
        default: ''
    },
    remarks: {
        type: String,
        trim: true,
        default: ''
    },
    customer: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Customer',
        required: [true, 'Customer is required']
    },
    salesOrder: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'SalesOrder',
        default: null
    },
    salesOrderLineId: {
        type: String,
        trim: true,
        default: null
    },
    salesOrderNumber: {
        type: String,
        trim: true,
        default: ''
    },
    allowOverPlanReason: {
        type: String,
        trim: true,
        default: ''
    },
    finishedGood: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'FinishedGood',
        required: [true, 'Finished Good is required']
    },
    bom: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'BOM',
        required: [true, 'BOM reference is required']
    },
    materials: {
        type: [WorkOrderMaterialSchema],
        default: []
    },
    targetQuantity: {
        type: Number,
        required: [true, 'Target Quantity is required'],
        min: [0.001, 'Target Quantity must be at least 0.001']
    },
    targetPcs: {
        type: Number,
        default: null,
        min: 0
    },
    targetKg: {
        type: Number,
        default: null,
        min: 0
    },
    targetWeightSource: {
        type: String,
        default: null
    },
    isEstimatedTargetWeight: {
        type: Boolean,
        default: false
    },
    unit: {
        type: String,
        enum: ['Bags', 'Pcs', 'Kgs', 'Kg', 'Rolls', 'Units'],
        default: 'Bags'
    },
    completedQuantity: {
        type: Number,
        default: 0,
        min: 0
    },
    completedPcs: {
        type: Number,
        default: 0,
        min: 0
    },
    completedKg: {
        type: Number,
        default: 0,
        min: 0
    },
    isEstimatedCompletedWeight: {
        type: Boolean,
        default: false
    },
    balanceQuantity: {
        type: Number,
        default: 0,
        min: 0
    },
    balancePcs: {
        type: Number,
        default: 0,
        min: 0
    },
    balanceKg: {
        type: Number,
        default: 0,
        min: 0
    },
    balanceStatus: {
        type: String,
        default: 'RESOLVED',
        enum: ['RESOLVED', 'PENDING', 'CONTINUED', 'PENDING_APPROVAL', 'REJECTED']
    },
    parentWorkOrder: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'WorkOrder',
        default: null
    },
    continuationWorkOrder: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'WorkOrder',
        default: null
    },
    continuationApprovalRemarks: {
        type: String,
        trim: true,
        default: ''
    },
    progressPercentage: {
        type: Number,
        default: 0,
        min: 0,
        max: 100
    },
    priority: {
        type: String,
        default: 'MEDIUM',
        enum: ['LOW', 'MEDIUM', 'HIGH']
    },
    status: {
        type: String,
        default: 'PENDING',
        enum: ['PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']
    },
    assignedMachine: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Machine',
        default: null
    },
    assignedOperators: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Employee'
    }],
    startStage: {
        type: String,
        enum: [
            'TAPE_EXTRUSION',
            'CIRCULAR_WEAVING',
            'EXTRUSION_LAMINATION',
            'FLEXO_PRINTING',
            'CUTTING_SEWING',
            'STITCHING',
            'HANDLE_ATTACHMENT',
            'BALING_PACKING'
        ],
        default: null
    },
    skippedStages: {
        type: [{
            type: String,
            enum: [
                'TAPE_EXTRUSION',
                'CIRCULAR_WEAVING',
                'EXTRUSION_LAMINATION',
                'FLEXO_PRINTING',
                'CUTTING_SEWING',
                'STITCHING',
                'HANDLE_ATTACHMENT',
                'BALING_PACKING'
            ]
        }],
        default: []
    },
    stages: {
        type: [WorkOrderStageSchema],
        validate: {
            validator: function (v) {
                return Array.isArray(v) && v.length === 8;
            },
            message: 'WorkOrder must have exactly 8 stages.'
        }
    },
    jobOrderDetails: {
        type: JobOrderDetailsSchema,
        default: () => ({})
    },
    inks: [{ type: String }],
    inkDetails: [{
        name: { type: String, trim: true, default: '' },
        side: { type: String, enum: ['FRONT', 'BACK', 'BOTH'], default: 'BOTH' }
    }],
    jobSpec: {
        type: mongoose.Schema.Types.Mixed,
        default: null
    },
    printInstructions: {
        matter: { type: String, trim: true, maxlength: 2000, default: '' },
        layoutSide: { type: String, enum: ['FRONT', 'BACK', 'BOTH', 'GUSSET', ''], default: '' },
        layoutNote: { type: String, trim: true, maxlength: 500, default: '' },
        artworkRef: { type: String, trim: true, maxlength: 150, default: '' },
        artworkVersion: { type: String, trim: true, maxlength: 50, default: '' },
        frontShadeRef: { type: String, trim: true, maxlength: 200, default: '' },
        backShadeRef: { type: String, trim: true, maxlength: 200, default: '' },
        approvalStatus: { type: String, enum: ['Pending', 'Approved by Customer'], default: 'Pending' },
        approvedBy: { type: String, trim: true, maxlength: 150, default: '' },
        approvalDate: { type: Date, default: null }
    },
    packingInstructions: {
        piecesPerBundle: { type: Number, min: 0, default: null },
        bundlesPerBale: { type: Number, min: 0, default: null },
        labelMarkingText: { type: String, trim: true, maxlength: 500, default: '' },
        specialInstructions: { type: String, trim: true, maxlength: 2000, default: '' }
    },
    artworkFiles: {
        type: [JobOrderFileSchema],
        default: []
    },
    approvalStatus: {
        type: String,
        enum: ['PENDING_APPROVAL', 'APPROVED', 'REJECTED']
    },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null
    },
    approvedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null
    },
    approvedAt: {
        type: Date,
        default: null
    },
    rejectedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null
    },
    rejectedAt: {
        type: Date,
        default: null
    },
    rejectionReason: {
        type: String,
        trim: true,
        default: ''
    },
    reconciliationOverride: {
        overridden: { type: Boolean, default: false },
        reason: { type: String, trim: true, default: '' },
        overriddenBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        overriddenAt: { type: Date, default: null }
    },
    isActive: {
        type: Boolean,
        default: true
    }
}, { timestamps: true });

WorkOrderSchema.methods.recalculateProgress = function () {
    const activeOrCompleted = (this.stages || []).filter((s) => s.status !== 'SKIPPED');
    const totalActiveCount = activeOrCompleted.length || 1;
    const completedCount = activeOrCompleted.filter((s) => s.status === 'COMPLETED').length;
    this.progressPercentage = Math.min(100, Math.round((completedCount / totalActiveCount) * 100));
    return this.progressPercentage;
};

WorkOrderSchema.index({ workOrderNumber: 1, tenant: 1 }, { unique: true });
WorkOrderSchema.index({ tenant: 1, createdAt: 1 });
WorkOrderSchema.index({ tenant: 1, assignedMachine: 1 });
WorkOrderSchema.index({ tenant: 1, salesOrder: 1, salesOrderLineId: 1 });

module.exports = mongoose.model('WorkOrder', WorkOrderSchema);
