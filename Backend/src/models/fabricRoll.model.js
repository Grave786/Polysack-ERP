const mongoose = require('mongoose');

const FabricRollSchema = new mongoose.Schema({
    tenant: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Tenant',
        required: [true, 'Tenant is required']
    },
    code: {
        type: String,
        required: [true, 'Traceability code is required'],
        trim: true,
        uppercase: true
    },
    // Optional legacy title field for existing generic code+name records
    name: {
        type: String,
        trim: true,
        default: ''
    },
    rollNo: {
        type: String,
        trim: true,
        uppercase: true,
        maxlength: [50, 'Roll No. cannot exceed 50 characters'],
        default: ''
    },
    rawMaterial: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'RawMaterial',
        default: null
    },
    supplier: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Supplier',
        default: null
    },
    grn: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'GRN',
        default: null
    },
    grnNumber: {
        type: String,
        trim: true,
        uppercase: true,
        default: ''
    },
    batchLotNo: {
        type: String,
        trim: true,
        default: ''
    },
    receivedDate: {
        type: Date,
        default: Date.now
    },
    location: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Location',
        default: null
    },
    widthIn: {
        type: Number,
        default: null,
        min: [0.001, 'Width must be greater than 0']
    },
    lengthM: {
        type: Number,
        default: null,
        min: [0.001, 'Length must be at least 0.001 m'],
        max: [50000, 'Length cannot exceed 50,000 m']
    },
    grossWeightKg: {
        type: Number,
        default: null,
        min: [0.001, 'Gross weight must be at least 0.001 Kg'],
        max: [10000, 'Gross weight cannot exceed 10,000 Kg']
    },
    netWeightKg: {
        type: Number,
        default: null,
        min: [0.001, 'Net weight must be at least 0.001 Kg'],
        max: [10000, 'Net weight cannot exceed 10,000 Kg']
    },
    fabricAverage: {
        type: Number,
        default: null,
        min: [0, 'Fabric average cannot be negative']
    },
    source: {
        type: String,
        enum: ['GRN', 'MANUAL'],
        default: 'MANUAL'
    },
    status: {
        type: String,
        enum: ['AVAILABLE', 'DAMAGED', 'SCRAPPED'],
        default: 'AVAILABLE'
    },
    notes: {
        type: String,
        trim: true,
        default: ''
    },
    isActive: {
        type: Boolean,
        default: true
    },
    isDeleted: {
        type: Boolean,
        default: false
    },
    deletedAt: {
        type: Date,
        default: null
    },
    deletedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null
    },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null
    },
    updatedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null
    }
}, { timestamps: true });

FabricRollSchema.index(
    { tenant: 1, code: 1 },
    { unique: true, partialFilterExpression: { isDeleted: false } }
);

FabricRollSchema.index(
    { tenant: 1, supplier: 1, rollNo: 1 },
    {
        unique: true,
        partialFilterExpression: {
            isDeleted: false,
            rollNo: { $type: 'string', $gt: '' }
        }
    }
);

FabricRollSchema.index({ tenant: 1, isDeleted: 1, receivedDate: 1 });

module.exports = mongoose.model('FabricRoll', FabricRollSchema);
