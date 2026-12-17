const mongoose = require('mongoose');

const pendingRazorpayOrderSchema = new mongoose.Schema({
  razorpayOrderId: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  customer: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Customer',
    required: true
  },
  items: {
    type: [mongoose.Schema.Types.Mixed],
    required: true
  },
  shippingAddress: {
    type: mongoose.Schema.Types.Mixed,
    required: true
  },
  couponCode: {
    type: String,
    default: null
  },
  applyReferralDiscount: {
    type: Boolean,
    default: false
  },
  useWalletBalance: {
    type: Boolean,
    default: false
  },
  notes: {
    type: String,
    default: ''
  },
  expectedTotal: {
    type: Number,
    required: true
  },
  status: {
    type: String,
    enum: ['pending', 'completed'],
    default: 'pending'
  },
  createdAt: {
    type: Date,
    default: Date.now,
    expires: 60 * 60 * 24 * 7 // Auto-clean abandoned attempts after 7 days
  }
});

module.exports = mongoose.model('PendingRazorpayOrder', pendingRazorpayOrderSchema);
