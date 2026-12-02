const mongoose = require('mongoose');

const RollMovementSchema = new mongoose.Schema({
    tenant: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Tenant',
        required: [true, 'Tenant is required']
    },
    rollId: {
        type: mongoose.Schema.Types.ObjectId,
        required: [true, 'Roll ID is required']
    },
    rollSource: {
        type: String,
        enum: ['GRN', 'MANUAL', 'FABRIC_ROLL'],
        default: 'GRN'
    },
    rollNo: {
        type: String,
        trim: true,
        uppercase: true,
        default: ''
    },
    rawMaterial: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'RawMaterial',
        required: [true, 'Raw Material is required']
    },
    workOrder: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'WorkOrder',
        required: [true, 'Work Order is required']
    },
    stage: {
        type: String,
        trim: true,
        default: ''
    },
    type: {
        type: String,
        enum: ['ISSUE', 'CONSUMPTION', 'WASTAGE', 'RETURN'],
        required: [true, 'Movement type is required']
    },
    quantityKg: {
        type: Number,
        required: [true, 'Quantity (Kg) is required'],
        min: [0.001, 'Quantity (Kg) must be greater than 0']
    },
    lengthM: {
        type: Number,
        default: null
    },
    isEstimatedLength: {
        type: Boolean,
        default: false
    },
    balanceBeforeKg: {
        type: Number,
        required: true
    },
    balanceAfterKg: {
        type: Number,
        required: true
    },
    reason: {
        type: String,
        trim: true,
        default: ''
    },
    status: {
        type: String,
        enum: ['ACTIVE', 'SUPERSEDED'],
        default: 'ACTIVE'
    },
    revisionOf: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'RollMovement',
        default: null
    },
    supersededBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'RollMovement',
        default: null
    },
    supersededReason: {
        type: String,
        trim: true,
        default: ''
    },
    stockTransaction: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'StockTransaction',
        default: null
    },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: [true, 'Created by user is required']
    }
}, { timestamps: true });

RollMovementSchema.index({ tenant: 1, rollId: 1, status: 1, createdAt: 1 });
RollMovementSchema.index({ tenant: 1, workOrder: 1, status: 1, createdAt: 1 });

module.exports = mongoose.model('RollMovement', RollMovementSchema);
