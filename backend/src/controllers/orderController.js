const Order = require('../models/Order');
const PendingRazorpayOrder = require('../models/PendingRazorpayOrder');
const Book = require('../models/Book');
const Customer = require('../models/Customer');
const Coupon = require('../models/Coupon');
const Referral = require('../models/Referral');
const Cart = require('../models/Cart');
const {
  evaluateCustomerReferralEligibility,
  processReferralRewardOnCompletion
} = require('../utils/referralService');
const {
  getStoreSettings,
  checkCustomerFirstOrder,
  calculateShippingDetails
} = require('../utils/shippingCalculator');

// Helper to safely deduct stock and sync stockStatus
async function deductBookStock(bookId, qty) {
  if (!bookId || !qty) return;
  try {
    const book = await Book.findById(bookId);
    if (!book) return;
    const currentStock = Math.max(0, parseInt(book.stock, 10) || 0);
    const newStock = Math.max(0, currentStock - qty);
    book.stock = newStock;
    book.stockStatus = newStock === 0 ? 'out_of_stock' : newStock <= 5 ? 'low_stock' : 'in_stock';
    await book.save();
  } catch (err) {
    console.error(`[deductBookStock] Error for book ${bookId}:`, err.message);
  }
}

// Helper to safely restore stock and sync stockStatus on cancellation/return/refund
async function restoreBookStock(bookId, qty) {
  if (!bookId || !qty) return;
  try {
    const book = await Book.findById(bookId);
    if (!book) return;
    const currentStock = Math.max(0, parseInt(book.stock, 10) || 0);
    const newStock = currentStock + qty;
    book.stock = newStock;
    book.stockStatus = newStock === 0 ? 'out_of_stock' : newStock <= 5 ? 'low_stock' : 'in_stock';
    await book.save();
  } catch (err) {
    console.error(`[restoreBookStock] Error for book ${bookId}:`, err.message);
  }
}

// @desc    Create a new book order
// @route   POST /api/orders
// @access  Private (Customer)
const createOrder = async (req, res) => {
  try {
    const {
      items,
      orderItems,
      shippingAddress,
      paymentMethod = 'COD',
      couponCode,
      applyReferralDiscount = false,
      useWalletBalance = false,
      customerInfo,
      notes
    } = req.body;

    const rawItems = items || orderItems;

    if (!rawItems || !Array.isArray(rawItems) || rawItems.length === 0) {
      return res.status(400).json({ success: false, message: 'Order items are required' });
    }

    if (!shippingAddress || !shippingAddress.fullName || !shippingAddress.phone || !shippingAddress.streetAddress || !shippingAddress.city || !shippingAddress.postalCode) {
      return res.status(400).json({ success: false, message: 'Complete shipping address is required' });
    }

    const cleanPin = String(shippingAddress.postalCode).replace(/\D/g, '');
    if (cleanPin.length !== 6) {
      return res.status(400).json({ success: false, message: 'PIN code must be exactly 6 digits' });
    }

    const cleanPhone = String(shippingAddress.phone).replace(/\D/g, '');
    if (cleanPhone.length < 10) {
      return res.status(400).json({ success: false, message: 'Phone number must be at least 10 digits' });
    }

    shippingAddress.postalCode = cleanPin;
    shippingAddress.phone = cleanPhone.slice(-10);
    shippingAddress.state = shippingAddress.state || 'Kerala';
    shippingAddress.postOffice = shippingAddress.postOffice || '';

    if (!req.customer) {
      return res.status(401).json({
        success: false,
        message: 'You must be logged in to place an order. Please sign in or create an account.'
      });
    }

    const customer = await Customer.findById(req.customer._id);
    if (!customer) {
      return res.status(404).json({
        success: false,
        message: 'Customer account not found. Please log in again.'
      });
    }

    // Verify items, compute subtotal & check stock
    let subtotal = 0;
    const validatedItems = [];

    for (const item of rawItems) {
      const bookKey = item.bookId || (typeof item.book === 'object' && item.book !== null ? item.book._id || item.book.id : item.book) || item._id || item.id;
      let book = null;
      if (bookKey) {
        try {
          book = await Book.findById(bookKey);
        } catch {
          book = null;
        }
      }
      if (!book && item.title) {
        book = await Book.findOne({ title: item.title });
      }

      const qty = parseInt(item.quantity || 1, 10);
      if (book) {
        const availableStock = Math.max(0, parseInt(book.stock, 10) || 0);
        if (availableStock < qty || book.stockStatus === 'out_of_stock') {
          return res.status(400).json({
            success: false,
            message: `Insufficient stock for "${book.title || book.name}". Only ${availableStock} units remaining.`
          });
        }
      }
      const unitPrice = book ? ((book.discountPrice && Number(book.discountPrice) > 0 && Number(book.discountPrice) < Number(book.price)) ? Number(book.discountPrice) : Number(book.price)) : Number(item.price || 299);
      const itemSubtotal = unitPrice * qty;
      subtotal += itemSubtotal;

      const itemImg = (book && Array.isArray(book.images) && book.images[0]) ||
        (item.book && Array.isArray(item.book.images) && item.book.images[0]) ||
        (Array.isArray(item.images) && item.images[0]) ||
        item.coverImage ||
        item.image ||
        (book && book.coverImage) ||
        '/book-placeholder.svg';

      validatedItems.push({
        book: book ? book._id : null,
        title: book ? (book.titleMalayalam || book.title) : (item.title || 'LOGOS Book'),
        author: book ? book.author : (item.author || 'LOGOS Author'),
        image: itemImg,
        price: unitPrice,
        quantity: qty,
        subtotal: itemSubtotal
      });
    }

    let referralDiscount = 0;
    let couponDiscount = 0;
    let appliedCouponName = null;
    let isReferralOrder = false;

    // 1. Check & apply Referral 15% Discount on 1st order
    if (applyReferralDiscount || (customer.isReferred && !customer.referralDiscountUsed)) {
      if (!customer.referralDiscountUsed) {
        referralDiscount = Math.round((subtotal * 15) / 100);
        isReferralOrder = true;
        customer.referralDiscountUsed = true;
      }
    }

    // 2. Check & apply Coupon Discount (supports combining with 15% referral discount)
    const effectiveCouponCode = couponCode || req.body.appliedCoupon;
    if (effectiveCouponCode) {
      const coupon = await Coupon.findOne({ code: String(effectiveCouponCode).trim().toUpperCase(), isActive: true });
      if (coupon) {
        const meetsMin = !coupon.minOrderValue || subtotal >= coupon.minOrderValue;
        const alreadyUsedWelcome = coupon.isWelcomeCoupon && (customer.isWelcomeOfferUsed || customer.firstPurchaseCompleted);

        if (!alreadyUsedWelcome && meetsMin) {
          if (coupon.discountType === 'percentage') {
            couponDiscount = (subtotal * coupon.discountValue) / 100;
            if (coupon.maxDiscount && couponDiscount > coupon.maxDiscount) {
              couponDiscount = coupon.maxDiscount;
            }
          } else {
            couponDiscount = coupon.discountValue;
          }
          couponDiscount = Math.round(Math.min(couponDiscount, Math.max(0, subtotal - referralDiscount)));
          appliedCouponName = coupon.code;

          // Increment coupon usage
          coupon.usedCount = (coupon.usedCount || 0) + 1;
          if (!coupon.usedBy.includes(customer._id)) {
            coupon.usedBy.push(customer._id);
          }
          await coupon.save();

          if (coupon.isWelcomeCoupon) {
            customer.isWelcomeOfferUsed = true;
          }
        }
      }
    }

    let walletDeduction = 0;
    if (useWalletBalance && customer.referralRewardBalance > 0) {
      const remainingBeforeWallet = Math.max(0, subtotal - referralDiscount - couponDiscount);
      walletDeduction = Math.min(customer.referralRewardBalance, remainingBeforeWallet);
      customer.referralRewardBalance -= walletDeduction;
    }

    const totalDiscount = Math.min(subtotal, referralDiscount + couponDiscount + walletDeduction);

    const normalizedPaymentMethod = (paymentMethod || 'COD').toString().toUpperCase() === 'COD' ? 'COD' : 'Online';
    const [storeSettings, isFirstOrder] = await Promise.all([
      getStoreSettings(),
      checkCustomerFirstOrder(customer)
    ]);
    const shippingDetails = calculateShippingDetails({
      settings: storeSettings,
      state: shippingAddress?.state || 'Kerala',
      paymentMethod: normalizedPaymentMethod,
      subtotal,
      isFirstOrder
    });
    const shippingFee = shippingDetails.shippingFee;
    const finalTotal = Math.max(0, subtotal - totalDiscount + shippingFee);

    const generatedOrderNumber = `LGS-${Date.now().toString().slice(-8)}-${Math.floor(100 + Math.random() * 900)}`;

    // Create Order
    const order = await Order.create({
      orderNumber: generatedOrderNumber,
      customer: customer._id,
      items: validatedItems,
      shippingAddress,
      paymentMethod: normalizedPaymentMethod,
      paymentStatus: normalizedPaymentMethod === 'COD' ? 'Pending' : 'Paid',
      subtotal,
      shippingFee,
      discount: totalDiscount,
      referralDiscount,
      couponDiscount,
      appliedCoupon: appliedCouponName,
      isReferralOrder,
      totalAmount: finalTotal,
      finalTotal,
      orderStatus: 'Confirmed',
      statusHistory: [{
        status: 'Confirmed',
        timestamp: new Date(),
        note: 'Order placed successfully'
      }],
      notes
    });

    // Deduct stock for all purchased books and sync stockStatus
    for (const item of validatedItems) {
      if (item.book) {
        await deductBookStock(item.book, item.quantity);
      }
    }

    // Save updated customer states
    await customer.save();

    // Referral Handling:
    // Online Payment: If paid online immediately, trigger reward to referrer and eligibility for customer.
    // COD: DO NOT trigger yet; will be processed upon successful delivery.
    if (normalizedPaymentMethod === 'Online') {
      await processReferralRewardOnCompletion(order);
      await evaluateCustomerReferralEligibility(customer._id, order._id);
    }

    // Clear Customer Cart
    await Cart.findOneAndUpdate({ customer: customer._id }, { $set: { items: [] } });

    return res.status(201).json({
      success: true,
      message: 'Order created successfully',
      order
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get logged in customer's orders
// @route   GET /api/orders/my-orders
// @access  Private (Customer)
const getMyOrders = async (req, res) => {
  try {
    const orders = await Order.find({ customer: req.customer._id })
      .populate('items.book', 'title author images slug')
      .sort({ createdAt: -1 });

    return res.json({
      success: true,
      count: orders.length,
      orders
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get order details by ID
// @route   GET /api/orders/:id
// @access  Private (Customer / Admin)
const getOrderById = async (req, res) => {
  try {
    const order = await Order.findById(req.params.id)
      .populate('customer', 'name email phone')
      .populate('items.book', 'title author images slug');

    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    // IDOR Protection: Check ownership or guest order
    const isOwner = req.customer && order.customer && order.customer._id.toString() === req.customer._id.toString();
    const isAdmin = Boolean(req.admin);
    const isGuestOrder = !order.customer;

    if (!isOwner && !isAdmin && !isGuestOrder) {
      return res.status(403).json({ success: false, message: 'Not authorized to access this order' });
    }

    return res.json({
      success: true,
      order
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all orders (Admin)
// @route   GET /api/orders/admin/all
// @access  Private (Admin)
const getAllOrdersAdmin = async (req, res) => {
  try {
    const { status, paymentStatus, page = 1, limit = 20 } = req.query;
    const query = {};
    if (status) query.orderStatus = status;
    if (paymentStatus) query.paymentStatus = paymentStatus;

    const pageNum = parseInt(page, 10);
    const limitNum = parseInt(limit, 10);
    const skip = (pageNum - 1) * limitNum;

    const [orders, total] = await Promise.all([
      Order.find(query)
        .populate('customer', 'name email phone referralCode')
        .populate('items.book', 'title author images')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum),
      Order.countDocuments(query)
    ]);

    return res.json({
      success: true,
      orders,
      pagination: {
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(total / limitNum),
        totalItems: total
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update order status (Admin)
// @route   PUT /api/orders/admin/:id/status
// @access  Private (Admin)
const updateOrderStatusAdmin = async (req, res) => {
  try {
    const {
      status,
      note,
      trackingNumber,
      trackingUrl,
      currentLocation,
      shippingLocation,
      scheduledDate,
      resolutionType,
      refundAmount
    } = req.body;
    const order = await Order.findById(req.params.id);

    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const previousStatus = order.orderStatus;
    const effectiveLocation = currentLocation || shippingLocation || order.currentLocation;

    if (currentLocation !== undefined) order.currentLocation = currentLocation;
    if (shippingLocation !== undefined) order.shippingLocation = shippingLocation;

    if (status) {
      order.orderStatus = status;
      order.statusHistory.push({
        status,
        location: effectiveLocation,
        timestamp: new Date(),
        note: note || (effectiveLocation ? `Status updated to ${status} (${effectiveLocation})` : `Order status updated to ${status}`)
      });

      // Handle stock restock when order is cancelled by admin
      if (status === 'Cancelled' && previousStatus !== 'Cancelled') {
        for (const item of order.items) {
          if (item.book) {
            await restoreBookStock(item.book, item.quantity);
          }
        }
      } else if (previousStatus === 'Cancelled' && ['Confirmed', 'Processing', 'Shipped', 'Out for Delivery', 'Delivered'].includes(status)) {
        // If uncancelled, deduct stock back
        for (const item of order.items) {
          if (item.book) {
            await deductBookStock(item.book, item.quantity);
          }
        }
      }

      // Handle return review transitions
      if (['Return Accepted', 'Approved', 'Return Approved', 'Return Scheduled', 'Pickup Scheduled', 'Returned', 'Received', 'Return Received', 'Refund Initiated', 'Refunded', 'Exchanged', 'Replacement Dispatched'].includes(status)) {
        if (!order.returnRequest) {
          order.returnRequest = { reason: 'Return request', requestedAt: new Date() };
        }
        order.returnRequest.status = status;
        order.returnRequest.reviewedAt = new Date();
        if (note) {
          order.returnRequest.adminNote = note;
          order.returnRequest.note = note;
        }
        if (scheduledDate) {
          order.returnRequest.scheduledDate = new Date(scheduledDate);
        }
        if (resolutionType) {
          order.returnRequest.resolutionType = resolutionType;
        } else if (!order.returnRequest.resolutionType) {
          order.returnRequest.resolutionType = order.paymentMethod === 'COD' ? 'Exchange' : 'Refund';
        }
        if (refundAmount) {
          order.returnRequest.refundAmount = Number(refundAmount);
        }

        // If transitioning from un-restocked state to return accepted, safely restore stock and sync status
        if (['Return Accepted', 'Approved', 'Return Approved', 'Returned', 'Refunded', 'Exchanged'].includes(status) && !['Cancelled', 'Returned', 'Return Accepted', 'Approved', 'Return Approved', 'Refunded', 'Exchanged'].includes(previousStatus)) {
          for (const item of order.items) {
            if (item.book) {
              await restoreBookStock(item.book, item.quantity);
            }
          }
        }
      } else if (['Return Rejected', 'Rejected'].includes(status)) {
        if (!order.returnRequest) {
          order.returnRequest = { reason: 'Return requested', requestedAt: new Date() };
        }
        order.returnRequest.status = 'Rejected';
        order.returnRequest.reviewedAt = new Date();
        if (note) {
          order.returnRequest.adminNote = note;
          order.returnRequest.note = note;
        }
      } else if (['Under Review', 'Return Under Review', 'Return Requested', 'Requested'].includes(status)) {
        if (!order.returnRequest) {
          order.returnRequest = { reason: 'Return requested', requestedAt: new Date() };
        }
        order.returnRequest.status = status === 'Requested' ? 'Return Requested' : status;
        if (note) {
          order.returnRequest.adminNote = note;
          order.returnRequest.note = note;
        }
      }
    }

    if (trackingNumber) order.trackingNumber = trackingNumber;
    if (trackingUrl) order.trackingUrl = trackingUrl;

    if (status === 'Refunded') {
      order.paymentStatus = 'Refunded';
    } else if (status === 'Refund Initiated') {
      order.paymentStatus = 'Refund Initiated';
    } else if (status === 'Delivered' && order.paymentMethod === 'COD') {
      order.paymentStatus = 'Paid';
    } else if (order.paymentMethod === 'COD' && ['Pending', 'Confirmed', 'Processing', 'Shipped', 'Out for Delivery'].includes(status) && order.paymentStatus === 'Paid') {
      order.paymentStatus = 'Pending';
    }

    await order.save();

    // Trigger Referral Rewards and Eligibility on delivery
    if ((status || '').toLowerCase() === 'delivered') {
      await processReferralRewardOnCompletion(order);
      await evaluateCustomerReferralEligibility(order.customer, order._id);
    }

    return res.json({
      success: true,
      message: `Order status updated to ${status}`,
      order
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update payment status (Admin)
// @route   PUT /api/orders/admin/:id/payment
// @access  Private (Admin)
const updatePaymentStatusAdmin = async (req, res) => {
  try {
    const { paymentStatus, transactionId } = req.body;
    const order = await Order.findById(req.params.id);

    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const normalizedPaymentStatus = (paymentStatus || '').toLowerCase().includes('pending') ? 'Pending' : paymentStatus;
    order.paymentStatus = normalizedPaymentStatus;
    if (transactionId) {
      order.paymentDetails = {
        ...order.paymentDetails,
        transactionId,
        paidAt: new Date()
      };
    }

    await order.save();

    return res.json({
      success: true,
      message: 'Payment status updated',
      order
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Cancel order (Customer or Admin) with automatic UPI / Online refund
// @route   PUT /api/orders/:id/cancel
// @access  Private (Customer / Admin)
const cancelOrder = async (req, res) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    // IDOR Protection: Check ownership or Admin
    const isOwner = req.customer && order.customer && order.customer.toString() === req.customer._id.toString();
    const isAdmin = Boolean(req.admin);

    if (!isOwner && !isAdmin) {
      return res.status(403).json({ success: false, message: 'Not authorized to cancel this order' });
    }

    const currentStatus = (order.orderStatus || '').toLowerCase();
    const nonCancellable = ['shipped', 'out for delivery', 'delivered', 'cancelled', 'returned', 'refunded', 'return requested', 'return accepted'];

    if (nonCancellable.includes(currentStatus)) {
      return res.status(400).json({
        success: false,
        message: `Order cannot be cancelled as it is already ${order.orderStatus}. Once an order is shipped or delivered, cancellation is not allowed.`
      });
    }

    const cancellationReason = req.body.cancellationReason || req.body.reason || 'Order cancelled by customer';
    order.orderStatus = 'Cancelled';
    order.cancellationReason = cancellationReason;

    // Restock books inventory and sync stockStatus
    for (const item of order.items) {
      if (item.book) {
        await restoreBookStock(item.book, item.quantity);
      }
    }

    // Restore customer wallet rewards, referral discount, and welcome offer if cancelled
    if (order.customer) {
      try {
        const Customer = require('../models/Customer');
        const walletUsed = (order.discount || 0) - (order.referralDiscount || 0) - (order.couponDiscount || 0);
        const updates = {};
        if (walletUsed > 0) {
          updates.$inc = { referralRewardBalance: walletUsed };
        }
        if (order.isReferralOrder) {
          updates.$set = { ...(updates.$set || {}), referralDiscountUsed: false };
        }
        if (order.appliedCoupon) {
          const coupon = await Coupon.findOne({ code: order.appliedCoupon });
          if (coupon && coupon.isWelcomeCoupon) {
            updates.$set = { ...(updates.$set || {}), isWelcomeOfferUsed: false };
          }
        }
        if (Object.keys(updates).length > 0) {
          await Customer.findByIdAndUpdate(order.customer, updates);
        }
      } catch (custErr) {
        console.warn('Could not restore customer benefits on cancel:', custErr.message);
      }
    }

    // Check if payment was completed via UPI / Razorpay / Online
    const hasRazorpayPayment = Boolean(order.razorpayPaymentId);
    const isOnlinePayment =
      String(order.paymentMethod || '').toLowerCase() === 'online' ||
      String(order.paymentMethod || '').toLowerCase() === 'upi' ||
      String(order.paymentMethod || '').toLowerCase() === 'razorpay' ||
      hasRazorpayPayment;
    const isPaid = (order.paymentStatus || '').toLowerCase() === 'paid';

    let refundResult = null;
    let refundError = null;

    if (hasRazorpayPayment && (isPaid || isOnlinePayment)) {
      try {
        const { createRazorpayRefund } = require('../utils/razorpay');
        const refundAmountInRupees = order.finalTotal || order.totalAmount || 0;

        const refund = await createRazorpayRefund({
          paymentId: order.razorpayPaymentId,
          amountInRupees: refundAmountInRupees > 0 ? refundAmountInRupees : undefined,
          notes: {
            orderId: order._id.toString(),
            orderNumber: order.orderNumber || '',
            reason: String(cancellationReason).slice(0, 100),
            paymentMethod: 'UPI/Online'
          }
        });

        order.paymentStatus = 'Refunded';
        order.refundDetails = {
          refundId: refund.id,
          amount: refund.amount ? refund.amount / 100 : refundAmountInRupees,
          status: refund.status || 'processed',
          refundedAt: new Date(),
          speed: refund.speed_processed || 'normal',
          paymentId: order.razorpayPaymentId,
          arn: refund.acquirer_data?.arn || '',
          note: `Automatic UPI/Online refund initiated via Razorpay (Refund ID: ${refund.id})`
        };

        refundResult = order.refundDetails;

        order.statusHistory.push({
          status: 'Cancelled',
          timestamp: new Date(),
          note: `Order cancelled. Refund of ₹${order.refundDetails.amount} initiated to original UPI / payment source. Razorpay Refund ID: ${refund.id}`
        });
      } catch (err) {
        console.error('Razorpay automatic refund error on cancellation:', err);
        refundError = err?.error?.description || err?.message || 'Automatic gateway refund failed';

        order.paymentStatus = 'Refund Initiated';
        order.refundDetails = {
          amount: order.finalTotal || order.totalAmount || 0,
          status: 'Pending',
          refundedAt: new Date(),
          paymentId: order.razorpayPaymentId,
          note: `Automatic gateway refund could not be completed immediately: ${refundError}. Flagged for administrative processing.`
        };

        order.statusHistory.push({
          status: 'Cancelled',
          timestamp: new Date(),
          note: `Order cancelled. Refund of ₹${order.finalTotal || order.totalAmount} queued for processing (${refundError}).`
        });
      }
    } else {
      if (isPaid) {
        order.paymentStatus = 'Refunded';
        order.refundDetails = {
          amount: order.finalTotal || order.totalAmount || 0,
          status: 'Refunded',
          refundedAt: new Date(),
          note: 'Order marked refunded upon cancellation.'
        };
      }
      order.statusHistory.push({
        status: 'Cancelled',
        timestamp: new Date(),
        note: `Order cancelled. Reason: ${cancellationReason}`
      });
    }

    order.notes = (order.notes ? order.notes + ' | ' : '') + `Cancellation Note: ${cancellationReason}${refundResult ? ` (Refund ID: ${refundResult.refundId})` : ''}`;

    await order.save();

    let responseMessage = 'Order cancelled successfully and inventory restored.';
    if (refundResult) {
      responseMessage = `Order cancelled successfully. A full refund of ₹${refundResult.amount} has been initiated to your original UPI / bank account (Refund ID: ${refundResult.refundId}).`;
    } else if (refundError) {
      responseMessage = `Order cancelled successfully. Your refund of ₹${order.finalTotal || order.totalAmount} has been queued for verification.`;
    }

    return res.json({
      success: true,
      message: responseMessage,
      refund: refundResult,
      order
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Admin manually initiate/retry Razorpay refund
// @route   POST /api/orders/admin/:id/refund
// @access  Private (Admin)
const triggerRefundAdmin = async (req, res) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    if (!order.razorpayPaymentId) {
      return res.status(400).json({ success: false, message: 'This order does not have an online Razorpay payment ID to refund.' });
    }

    const { amount, reason = 'Admin initiated refund' } = req.body;
    const { createRazorpayRefund } = require('../utils/razorpay');

    const refundAmount = amount ? Number(amount) : (order.returnRequest?.refundAmount || order.finalTotal || order.totalAmount || 0);
    const refund = await createRazorpayRefund({
      paymentId: order.razorpayPaymentId,
      amountInRupees: refundAmount,
      notes: {
        orderId: order._id.toString(),
        orderNumber: order.orderNumber || '',
        reason: String(reason).slice(0, 100),
        refundType: 'UPI/Online Gateway'
      }
    });

    const previousStatus = order.orderStatus;
    order.paymentStatus = 'Refunded';

    // If order was in a return lifecycle, progress it to Refunded
    const returnStatuses = [
      'Return Requested', 'Requested', 'Under Review', 'Return Under Review',
      'Approved', 'Return Approved', 'Return Accepted', 'Return Scheduled',
      'Pickup Scheduled', 'Returned', 'Received', 'Return Received', 'Refund Initiated'
    ];
    if (returnStatuses.includes(order.orderStatus)) {
      order.orderStatus = 'Refunded';
    }

    if (!order.returnRequest && returnStatuses.includes(previousStatus)) {
      order.returnRequest = { reason: 'Return and Refund', requestedAt: new Date() };
    }

    if (order.returnRequest) {
      order.returnRequest.status = 'Refunded';
      order.returnRequest.refundAmount = refundAmount;
      order.returnRequest.refundTransactionId = refund.id;
      order.returnRequest.reviewedAt = new Date();
      order.returnRequest.resolutionType = 'Refund';
      order.returnRequest.adminNote = reason || order.returnRequest.adminNote || 'Refund processed via Razorpay';
    }

    // Restore stock if not already restored
    if (!['Cancelled', 'Returned', 'Return Accepted', 'Approved', 'Return Approved', 'Refunded'].includes(previousStatus)) {
      for (const item of order.items) {
        if (item.book) {
          await restoreBookStock(item.book, item.quantity);
        }
      }
    }

    order.refundDetails = {
      refundId: refund.id,
      amount: refund.amount ? refund.amount / 100 : refundAmount,
      status: refund.status || 'processed',
      refundedAt: new Date(),
      speed: refund.speed_processed || 'normal',
      paymentId: order.razorpayPaymentId,
      arn: refund.acquirer_data?.arn || '',
      note: `Admin processed UPI refund via Razorpay (Refund ID: ${refund.id})`
    };

    order.statusHistory.push({
      status: order.orderStatus,
      timestamp: new Date(),
      note: `Admin processed UPI refund of ₹${order.refundDetails.amount}. Razorpay Refund ID: ${refund.id}${order.refundDetails.arn ? ` (ARN: ${order.refundDetails.arn})` : ''}`
    });

    await order.save();

    return res.json({
      success: true,
      message: `Refund of ₹${order.refundDetails.amount} processed successfully to original UPI / payment source (Refund ID: ${refund.id})`,
      refund: order.refundDetails,
      order
    });
  } catch (error) {
    const errorMsg = error?.error?.description || error?.message || 'Refund processing failed';
    return res.status(500).json({ success: false, message: errorMsg });
  }
};

// @desc    Request return for delivered order (Customer)
// @route   POST /api/orders/:id/return
// @access  Private (Customer / Admin)
const requestReturn = async (req, res) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const isOwner = req.customer && order.customer && order.customer.toString() === req.customer._id.toString();
    const isAdmin = Boolean(req.admin);

    if (!isOwner && !isAdmin) {
      return res.status(403).json({ success: false, message: 'Not authorized to request return for this order' });
    }

    const currentStatus = (order.orderStatus || '').toLowerCase();
    if (currentStatus !== 'delivered') {
      return res.status(400).json({
        success: false,
        message: 'Return can only be requested after the order has been delivered.'
      });
    }

    if (order.returnRequest && order.returnRequest.status === 'Pending') {
      return res.status(400).json({
        success: false,
        message: 'A return request is already submitted and under review by our admin team.'
      });
    }

    const reason = (req.body.reason || req.body.returnReason || '').trim();
    const description = (req.body.description || '').trim();
    const fullReason = [reason, description].filter(Boolean).join(' - ');

    if (!fullReason || fullReason.length < 3) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid and detailed return reason.'
      });
    }

    order.orderStatus = 'Return Requested';
    order.returnRequest = {
      reason: fullReason,
      requestedAt: new Date(),
      status: 'Pending',
      adminNote: ''
    };
    order.statusHistory.push({
      status: 'Return Requested',
      timestamp: new Date(),
      note: `Customer requested return: ${fullReason}`
    });
    order.notes = (order.notes ? order.notes + ' | ' : '') + `Return Request: ${fullReason}`;

    await order.save();

    return res.json({
      success: true,
      message: 'Return request submitted successfully. It will be reviewed by admin.',
      order
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Admin review and approve/reject return
// @route   PUT /api/orders/admin/:id/return-review
// @access  Private (Admin)
const reviewReturnAdmin = async (req, res) => {
  try {
    const { action, note, scheduledDate, resolutionType, refundAmount } = req.body; // 'approve' or 'reject'
    const order = await Order.findById(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    if (!order.returnRequest) {
      order.returnRequest = { reason: 'Customer Return', requestedAt: new Date() };
    }

    if (action === 'approve') {
      order.orderStatus = scheduledDate ? 'Return Scheduled' : 'Return Accepted';
      order.returnRequest.status = scheduledDate ? 'Return Scheduled' : 'Approved';
      order.returnRequest.reviewedAt = new Date();
      order.returnRequest.adminNote = note || 'Return request accepted';
      order.returnRequest.note = note || 'Return request accepted';
      if (scheduledDate) {
        order.returnRequest.scheduledDate = new Date(scheduledDate);
      }
      order.returnRequest.resolutionType = resolutionType || (order.paymentMethod === 'COD' ? 'Exchange' : 'Refund');
      if (refundAmount) {
        order.returnRequest.refundAmount = Number(refundAmount);
      }

      order.statusHistory.push({
        status: order.orderStatus,
        timestamp: new Date(),
        note: note || (scheduledDate ? `Return pickup scheduled for ${new Date(scheduledDate).toLocaleDateString('en-IN')}` : 'Return request accepted. Processing return.')
      });

      // Restock books and sync stockStatus
      for (const item of order.items) {
        if (item.book) {
          await restoreBookStock(item.book, item.quantity);
        }
      }
    } else if (action === 'reject') {
      order.orderStatus = 'Return Rejected';
      order.returnRequest.status = 'Rejected';
      order.returnRequest.reviewedAt = new Date();
      order.returnRequest.adminNote = note || 'Return request declined';
      order.returnRequest.note = note || 'Return request declined';
      order.statusHistory.push({
        status: 'Return Rejected',
        timestamp: new Date(),
        note: `Return request declined: ${note || 'Did not satisfy return policy requirements'}`
      });
    } else {
      return res.status(400).json({ success: false, message: 'Invalid action. Must be approve or reject.' });
    }

    await order.save();

    return res.json({
      success: true,
      message: `Return request ${action === 'approve' ? 'approved' : 'rejected'} successfully`,
      order
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Initialize Razorpay order
// @route   POST /api/orders/razorpay/create
// @access  Private (Customer)
const createRazorpayOrder = async (req, res) => {
  try {
    const { getRazorpayKeys, getRazorpayInstance } = require('../utils/razorpay');
    const { items, orderItems, shippingAddress, couponCode, applyReferralDiscount, useWalletBalance } = req.body;

    if (!req.customer) {
      return res.status(401).json({ success: false, message: 'You must be logged in to proceed with online payment.' });
    }

    const rawItems = items || orderItems;
    if (!rawItems || !Array.isArray(rawItems) || rawItems.length === 0) {
      return res.status(400).json({ success: false, message: 'No items in order' });
    }

    const customer = await Customer.findById(req.customer._id);
    if (!customer) {
      return res.status(404).json({ success: false, message: 'Customer not found' });
    }

    let subtotal = 0;
    for (const item of rawItems) {
      const bookKey = item.bookId || item.book || item._id || item.id;
      let book = null;
      if (bookKey) {
        try { book = await Book.findById(bookKey); } catch { book = null; }
      }
      if (!book && item.title) {
        book = await Book.findOne({ title: item.title });
      }
      const qty = parseInt(item.quantity || 1, 10);
      if (book) {
        const availableStock = Math.max(0, parseInt(book.stock, 10) || 0);
        if (availableStock < qty || book.stockStatus === 'out_of_stock') {
          return res.status(400).json({
            success: false,
            message: `"${book.title || book.name}" is out of stock (Available: ${availableStock} units). Please adjust your cart.`
          });
        }
      }
      const unitPrice = book ? ((book.discountPrice && Number(book.discountPrice) > 0 && Number(book.discountPrice) < Number(book.price)) ? Number(book.discountPrice) : Number(book.price)) : Number(item.price || 299);
      subtotal += unitPrice * qty;
    }

    let referralDiscount = 0;
    let couponDiscount = 0;

    // Referral 15% discount
    if (applyReferralDiscount || (customer.isReferred && !customer.referralDiscountUsed)) {
      if (!customer.referralDiscountUsed) {
        referralDiscount = Math.round((subtotal * 15) / 100);
      }
    }

    // Coupon discount (supports combining with referral discount)
    const effectiveCouponCode = couponCode || req.body.appliedCoupon;
    if (effectiveCouponCode) {
      const coupon = await Coupon.findOne({ code: String(effectiveCouponCode).trim().toUpperCase(), isActive: true });
      if (coupon && (!coupon.isWelcomeCoupon || (!customer.isWelcomeOfferUsed && !customer.firstPurchaseCompleted))) {
        const meetsMin = !coupon.minOrderValue || subtotal >= coupon.minOrderValue;
        if (meetsMin) {
          if (coupon.discountType === 'percentage') {
            couponDiscount = (subtotal * coupon.discountValue) / 100;
            if (coupon.maxDiscount && couponDiscount > coupon.maxDiscount) couponDiscount = coupon.maxDiscount;
          } else {
            couponDiscount = coupon.discountValue;
          }
          couponDiscount = Math.round(Math.min(couponDiscount, Math.max(0, subtotal - referralDiscount)));
        }
      }
    }

    let walletDeduction = 0;
    if (useWalletBalance && customer.referralRewardBalance > 0) {
      const remainingBeforeWallet = Math.max(0, subtotal - referralDiscount - couponDiscount);
      walletDeduction = Math.min(customer.referralRewardBalance, remainingBeforeWallet);
    }

    const totalDiscount = referralDiscount + couponDiscount + walletDeduction;
    const [storeSettings, isFirstOrder] = await Promise.all([
      getStoreSettings(),
      checkCustomerFirstOrder(customer)
    ]);
    const shippingDetails = calculateShippingDetails({
      settings: storeSettings,
      state: shippingAddress?.state || 'Kerala',
      paymentMethod: 'Online',
      subtotal,
      isFirstOrder
    });
    const shippingFee = shippingDetails.shippingFee;
    const finalTotal = Math.max(1, subtotal - totalDiscount + shippingFee);

    const { keyId, keySecret } = getRazorpayKeys();
    const razorpay = getRazorpayInstance();

    if (!razorpay || !keyId || !keySecret) {
      return res.status(500).json({
        success: false,
        message: 'Razorpay payment gateway is not properly configured.'
      });
    }

    const receipt = `rcpt_${Date.now().toString().slice(-8)}_${Math.floor(Math.random() * 1000)}`;
    const amountInPaise = Math.round(finalTotal * 100);

    const razorpayOrder = await razorpay.orders.create({
      amount: amountInPaise,
      currency: 'INR',
      receipt,
      notes: {
        customerId: customer._id.toString(),
        customerEmail: customer.email,
        customerName: customer.name,
        customerPhone: shippingAddress?.phone || customer.phone || '',
        itemCount: rawItems.length.toString()
      }
    });

    // Save pending snapshot so the Razorpay webhook can recover the order if the browser drops out
    await PendingRazorpayOrder.findOneAndUpdate(
      { razorpayOrderId: razorpayOrder.id },
      {
        razorpayOrderId: razorpayOrder.id,
        customer: customer._id,
        items: rawItems,
        shippingAddress,
        couponCode: effectiveCouponCode ? String(effectiveCouponCode).trim().toUpperCase() : null,
        applyReferralDiscount: Boolean(applyReferralDiscount),
        useWalletBalance: Boolean(useWalletBalance),
        notes: req.body.notes || '',
        expectedTotal: finalTotal,
        status: 'pending'
      },
      { upsert: true, new: true }
    );

    return res.json({
      success: true,
      orderId: razorpayOrder.id,
      amount: razorpayOrder.amount,
      currency: razorpayOrder.currency,
      keyId,
      verifiedTotal: finalTotal,
      prefill: {
        name: customer.name || shippingAddress?.fullName || 'Customer',
        email: customer.email,
        contact: shippingAddress?.phone || customer.phone || ''
      }
    });
  } catch (error) {
    const errorMsg = error?.error?.description || error?.message || 'Failed to initialize Razorpay order';
    console.error('Razorpay create order error:', error);
    return res.status(500).json({ success: false, message: errorMsg });
  }
};

// Shared helper to finalize an order once Razorpay payment is verified (by browser callback or webhook)
async function finalizeVerifiedRazorpayOrder({
  customerId,
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature = null,
  rawItems,
  shippingAddress,
  couponCode,
  applyReferralDiscount,
  useWalletBalance,
  notes,
  source = 'client'
}) {
  const existingOrder = await Order.findOne({
    $or: [
      { razorpayPaymentId },
      { razorpayOrderId }
    ]
  });
  if (existingOrder) {
    await PendingRazorpayOrder.updateOne({ razorpayOrderId }, { $set: { status: 'completed' } }).catch(() => {});
    return { order: existingOrder, created: false };
  }

  const customer = await Customer.findById(customerId);
  if (!customer) {
    const err = new Error('Customer record not found');
    err.statusCode = 404;
    throw err;
  }

  let subtotal = 0;
  const validatedItems = [];

  for (const item of rawItems) {
    const bookKey = item.bookId || (typeof item.book === 'object' && item.book !== null ? item.book._id || item.book.id : item.book) || item._id || item.id;
    let book = null;
    if (bookKey) {
      try { book = await Book.findById(bookKey); } catch { book = null; }
    }
    if (!book && item.title) {
      book = await Book.findOne({ title: item.title });
    }

    const qty = parseInt(item.quantity || 1, 10);
    const unitPrice = book ? ((book.discountPrice && Number(book.discountPrice) > 0 && Number(book.discountPrice) < Number(book.price)) ? Number(book.discountPrice) : Number(book.price)) : Number(item.price || 299);
    const itemSubtotal = unitPrice * qty;
    subtotal += itemSubtotal;

    const itemImg = (book && Array.isArray(book.images) && book.images[0]) ||
      (item.book && Array.isArray(item.book.images) && item.book.images[0]) ||
      (Array.isArray(item.images) && item.images[0]) ||
      item.coverImage ||
      item.image ||
      (book && book.coverImage) ||
      '/book-placeholder.svg';

    validatedItems.push({
      book: book ? book._id : null,
      title: book ? (book.titleMalayalam || book.title) : (item.title || 'LOGOS Book'),
      author: book ? book.author : (item.author || 'LOGOS Author'),
      image: itemImg,
      price: unitPrice,
      quantity: qty,
      subtotal: itemSubtotal
    });
  }

  let referralDiscount = 0;
  let couponDiscount = 0;
  let appliedCouponName = null;
  let isReferralOrder = false;

  if (applyReferralDiscount || (customer.isReferred && !customer.referralDiscountUsed)) {
    if (!customer.referralDiscountUsed) {
      referralDiscount = Math.round((subtotal * 15) / 100);
      isReferralOrder = true;
      customer.referralDiscountUsed = true;
    }
  }

  if (couponCode) {
    const coupon = await Coupon.findOne({ code: String(couponCode).trim().toUpperCase(), isActive: true });
    if (coupon && (!coupon.isWelcomeCoupon || (!customer.isWelcomeOfferUsed && !customer.firstPurchaseCompleted))) {
      const meetsMin = !coupon.minOrderValue || subtotal >= coupon.minOrderValue;
      if (meetsMin) {
        if (coupon.discountType === 'percentage') {
          couponDiscount = (subtotal * coupon.discountValue) / 100;
          if (coupon.maxDiscount && couponDiscount > coupon.maxDiscount) couponDiscount = coupon.maxDiscount;
        } else {
          couponDiscount = coupon.discountValue;
        }
        couponDiscount = Math.round(Math.min(couponDiscount, Math.max(0, subtotal - referralDiscount)));
        appliedCouponName = coupon.code;

        coupon.usedCount = (coupon.usedCount || 0) + 1;
        coupon.usedBy.push(customer._id);
        await coupon.save();

        if (coupon.isWelcomeCoupon) {
          customer.isWelcomeOfferUsed = true;
        }
      }
    }
  }

  let walletDeduction = 0;
  if (useWalletBalance && customer.referralRewardBalance > 0) {
    const remainingBeforeWallet = Math.max(0, subtotal - referralDiscount - couponDiscount);
    walletDeduction = Math.min(customer.referralRewardBalance, remainingBeforeWallet);
    customer.referralRewardBalance -= walletDeduction;
  }

  const totalDiscount = Math.min(subtotal, referralDiscount + couponDiscount + walletDeduction);
  const [storeSettings, isFirstOrder] = await Promise.all([
    getStoreSettings(),
    checkCustomerFirstOrder(customer)
  ]);
  const shippingDetails = calculateShippingDetails({
    settings: storeSettings,
    state: shippingAddress?.state || 'Kerala',
    paymentMethod: 'Online',
    subtotal,
    isFirstOrder
  });
  const shippingFee = shippingDetails.shippingFee;
  const finalTotal = Math.max(1, subtotal - totalDiscount + shippingFee);

  const generatedOrderNumber = `LGS-${Date.now().toString().slice(-8)}-${Math.floor(100 + Math.random() * 900)}`;

  const order = await Order.create({
    orderNumber: generatedOrderNumber,
    customer: customer._id,
    items: validatedItems,
    shippingAddress,
    paymentMethod: 'Online',
    paymentStatus: 'Paid',
    razorpayOrderId,
    razorpayPaymentId,
    razorpaySignature: razorpaySignature || undefined,
    paymentDetails: {
      transactionId: razorpayPaymentId,
      paidAt: new Date(),
      gateway: 'Razorpay'
    },
    subtotal,
    shippingFee,
    discount: totalDiscount,
    referralDiscount,
    couponDiscount,
    appliedCoupon: appliedCouponName,
    isReferralOrder,
    totalAmount: finalTotal,
    finalTotal,
    orderStatus: 'Confirmed',
    statusHistory: [{
      status: 'Confirmed',
      timestamp: new Date(),
      note: source === 'webhook'
        ? `Payment captured via Razorpay webhook. Payment ID: ${razorpayPaymentId}`
        : `Payment verified via Razorpay. Payment ID: ${razorpayPaymentId}`
    }],
    notes
  });

  for (const item of validatedItems) {
    if (item.book) {
      await deductBookStock(item.book, item.quantity);
    }
  }

  await customer.save();
  await processReferralRewardOnCompletion(order);
  await evaluateCustomerReferralEligibility(customer._id, order._id);
  await Cart.findOneAndUpdate({ customer: customer._id }, { $set: { items: [] } });
  await PendingRazorpayOrder.updateOne({ razorpayOrderId }, { $set: { status: 'completed' } }).catch(() => {});

  return { order, created: true };
}

// @desc    Verify Razorpay payment signature & finalize order
// @route   POST /api/orders/razorpay/verify
// @access  Private (Customer)
const verifyRazorpayPayment = async (req, res) => {
  try {
    const { verifyRazorpaySignature } = require('../utils/razorpay');
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      items,
      orderItems,
      shippingAddress,
      couponCode,
      applyReferralDiscount,
      useWalletBalance,
      notes
    } = req.body;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ success: false, message: 'Missing Razorpay payment verification credentials' });
    }

    const isValid = verifyRazorpaySignature({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature
    });

    if (!isValid) {
      return res.status(400).json({ success: false, message: 'Invalid payment signature. Verification failed.' });
    }

    if (!req.customer) {
      return res.status(401).json({ success: false, message: 'User authentication required' });
    }

    const { order, created } = await finalizeVerifiedRazorpayOrder({
      customerId: req.customer._id,
      razorpayOrderId: razorpay_order_id,
      razorpayPaymentId: razorpay_payment_id,
      razorpaySignature: razorpay_signature,
      rawItems: items || orderItems,
      shippingAddress,
      couponCode: couponCode || req.body.appliedCoupon,
      applyReferralDiscount,
      useWalletBalance,
      notes,
      source: 'client'
    });

    if (!created) {
      return res.json({ success: true, order });
    }

    return res.status(201).json({
      success: true,
      message: 'Payment verified and order created successfully',
      order
    });
  } catch (error) {
    console.error('Razorpay payment verification error:', error);
    return res.status(error.statusCode || 500).json({ success: false, message: error.message || 'Payment verification failed' });
  }
};

// @desc    Razorpay server-to-server webhook to recover/finalize paid orders if browser drops out
// @route   POST /api/orders/razorpay/webhook
// @access  Public (verified via X-Razorpay-Signature)
const handleRazorpayWebhook = async (req, res) => {
  try {
    const { verifyRazorpayWebhookSignature } = require('../utils/razorpay');
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!webhookSecret) {
      console.error('[Razorpay Webhook] RAZORPAY_WEBHOOK_SECRET is not configured');
      return res.status(500).json({ success: false, message: 'Webhook secret not configured' });
    }

    const signature = req.headers['x-razorpay-signature'];
    const rawBody = req.rawBody || JSON.stringify(req.body);

    if (!verifyRazorpayWebhookSignature(rawBody, signature, webhookSecret)) {
      console.warn('[Razorpay Webhook] Invalid signature rejected');
      return res.status(400).json({ success: false, message: 'Invalid webhook signature' });
    }

    const event = req.body?.event;
    if (event !== 'payment.captured' && event !== 'order.paid') {
      return res.json({ success: true, ignored: true, event });
    }

    const paymentEntity = req.body?.payload?.payment?.entity;
    const orderEntity = req.body?.payload?.order?.entity;
    const razorpayOrderId = paymentEntity?.order_id || orderEntity?.id;
    const razorpayPaymentId = paymentEntity?.id;

    if (!razorpayOrderId || !razorpayPaymentId) {
      return res.json({ success: true, skipped: true, reason: 'Missing order or payment ID' });
    }

    // Check idempotency first
    const existingOrder = await Order.findOne({
      $or: [
        { razorpayPaymentId },
        { razorpayOrderId }
      ]
    });
    if (existingOrder) {
      await PendingRazorpayOrder.updateOne({ razorpayOrderId }, { $set: { status: 'completed' } }).catch(() => {});
      return res.json({ success: true, duplicate: true, orderId: existingOrder._id });
    }

    const pending = await PendingRazorpayOrder.findOne({ razorpayOrderId });
    if (!pending) {
      console.warn(`[Razorpay Webhook] No pending snapshot found for ${razorpayOrderId} (${razorpayPaymentId})`);
      return res.json({ success: true, skipped: true, reason: 'No pending checkout snapshot' });
    }

    const { order } = await finalizeVerifiedRazorpayOrder({
      customerId: pending.customer,
      razorpayOrderId,
      razorpayPaymentId,
      rawItems: pending.items,
      shippingAddress: pending.shippingAddress,
      couponCode: pending.couponCode,
      applyReferralDiscount: pending.applyReferralDiscount,
      useWalletBalance: pending.useWalletBalance,
      notes: pending.notes,
      source: 'webhook'
    });

    console.log(`[Razorpay Webhook] Recovered order ${order.orderNumber} for ${razorpayOrderId}`);
    return res.json({ success: true, recovered: true, orderId: order._id, orderNumber: order.orderNumber });
  } catch (error) {
    console.error('Razorpay webhook error:', error);
    return res.status(500).json({ success: false, message: error.message || 'Webhook processing failed' });
  }
};

module.exports = {
  createOrder,
  createRazorpayOrder,
  verifyRazorpayPayment,
  handleRazorpayWebhook,
  getMyOrders,
  getOrderById,
  getAllOrdersAdmin,
  updateOrderStatusAdmin,
  updatePaymentStatusAdmin,
  cancelOrder,
  requestReturn,
  reviewReturnAdmin,
  triggerRefundAdmin
};
