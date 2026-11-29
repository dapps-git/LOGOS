'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import {
  fetchCart,
  apiAddToCart,
  apiUpdateCart,
  apiRemoveFromCart,
  apiMergeCart,
  apiValidateCoupon,
  apiValidateReferral,
  fetchPublicStoreSettings,
  resolveBookPricing
} from '../lib/api';
import { useAuth } from './AuthContext';

const CartContext = createContext(null);

export function CartProvider({ children }) {
  const { user } = useAuth();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [appliedCoupon, setAppliedCoupon] = useState(null);
  const [appliedReferral, setAppliedReferral] = useState(null);
  const [useWalletBalance, setUseWalletBalance] = useState(false);
  const [shippingConfig, setShippingConfig] = useState({
    keralaShippingCharge: 0,
    outsideKeralaShippingCharge: 0,
    freeShippingFirstOrder: false,
    freeShippingOnOnlinePayment: true,
    codFeeEnabled: true,
    codFeePercent: 2,
    codFreeThreshold: 1000
  });
  const [isFirstOrder, setIsFirstOrder] = useState(false);

  useEffect(() => {
    let active = true;
    fetchPublicStoreSettings()
      .then((res) => {
        if (!active || !res?.settings) return;
        setShippingConfig(res.settings);
        setIsFirstOrder(Boolean(res.isFirstOrder));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user]);

  const loadCart = useCallback(async () => {
    try {
      const cart = await fetchCart();
      if (cart && Array.isArray(cart.items)) {
        setItems(cart.items);
      } else {
        setItems([]);
      }
    } catch (err) {
      console.warn('[CartContext] Load error:', err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  const prevUserRef = useRef(user);

  useEffect(() => {
    const prevUser = prevUserRef.current;
    prevUserRef.current = user;

    // If user just transitioned from guest (null) to authenticated (user)
    if (!prevUser && user) {
      const guestId = typeof window !== 'undefined' ? localStorage.getItem('logos_guest_session_id') : null;
      if (guestId) {
        apiMergeCart(guestId, items)
          .then((merged) => {
            if (merged && Array.isArray(merged.items)) {
              setItems(merged.items);
            } else {
              loadCart();
            }
          })
          .catch(() => loadCart());
        return;
      }
    }

    loadCart();
  }, [loadCart, user]);

  const extractBookId = (b) => {
    if (!b) return null;
    if (typeof b === 'string') return b;
    return b._id || b.id || b.bookId || (b.book && (b.book._id || b.book.id || b.book.bookId || b.book)) || b.slug || null;
  };

  const addToCart = async (book, quantity = 1) => {
    try {
      const bookId = extractBookId(book);

      if (!bookId) {
        console.error('[CartContext] Cannot add to cart: bookId is missing', book);
        return false;
      }

      // Optimistic update
      setItems((prev) => {
        const existing = prev.find((item) => {
          const id = extractBookId(item.book) || item.bookId || item._id;
          return id === bookId;
        });
        if (existing) {
          return prev.map((item) => {
            const id = extractBookId(item.book) || item.bookId || item._id;
            return id === bookId
              ? { ...item, quantity: item.quantity + quantity }
              : item;
          });
        }
        const { price: resolvedPrice } = resolveBookPricing(typeof book === 'object' ? book : null, 0);
        return [...prev, {
          book: typeof book === 'object' ? book : { _id: bookId },
          quantity,
          price: resolvedPrice || 0
        }];
      });

      const updated = await apiAddToCart(bookId, quantity);
      if (updated && Array.isArray(updated.items)) {
        setItems(updated.items);
      }
      return true;
    } catch (err) {
      console.error('[CartContext] Add error:', err.message);
      loadCart();
      return false;
    }
  };

  const updateQuantity = async (bookOrId, quantity) => {
    const bookId = extractBookId(bookOrId);
    if (!bookId) return;

    if (quantity <= 0) {
      return removeFromCart(bookId);
    }
    try {
      setItems((prev) =>
        prev.map((item) => {
          const id = extractBookId(item.book) || item.bookId || item._id;
          return id === bookId
            ? { ...item, quantity }
            : item;
        })
      );
      const updated = await apiUpdateCart(bookId, quantity);
      if (updated && Array.isArray(updated.items)) setItems(updated.items);
    } catch (err) {
      console.error('[CartContext] Update error:', err.message);
      loadCart();
    }
  };

  const removeFromCart = async (bookOrId) => {
    const bookId = extractBookId(bookOrId);
    if (!bookId) return;

    try {
      setItems((prev) =>
        prev.filter((item) => {
          const id = extractBookId(item.book) || item.bookId || item._id;
          return id !== bookId;
        })
      );
      const updated = await apiRemoveFromCart(bookId);
      if (updated && Array.isArray(updated.items)) setItems(updated.items);
    } catch (err) {
      console.error('[CartContext] Remove error:', err.message);
      loadCart();
    }
  };

  const clearCart = () => {
    setItems([]);
    setAppliedCoupon(null);
    setAppliedReferral(null);
  };

  // Calculations
  const subtotal = items.reduce((acc, item) => {
    const { price: unitPrice } = resolveBookPricing(item.book, item.price);
    return acc + unitPrice * item.quantity;
  }, 0);

  const originalTotal = items.reduce((acc, item) => {
    const { price: unitPrice, originalPrice } = resolveBookPricing(item.book, item.price);
    const mrp = originalPrice || unitPrice;
    return acc + mrp * item.quantity;
  }, 0);

  const productSavings = Math.max(0, originalTotal - subtotal);

  // Coupon Discount
  let couponDiscount = 0;
  if (appliedCoupon) {
    if (appliedCoupon.discountType === 'percentage') {
      couponDiscount = Math.round((subtotal * (appliedCoupon.discountValue || 0)) / 100);
      if (appliedCoupon.maxDiscount && couponDiscount > appliedCoupon.maxDiscount) {
        couponDiscount = appliedCoupon.maxDiscount;
      }
    } else {
      couponDiscount = Math.min(subtotal, appliedCoupon.discountValue || 0);
    }
  }

  // Referral Discount (15% on first purchase for referred users or when applied)
  let referralDiscount = 0;
  if (appliedReferral || (user?.isReferred && !user?.referralDiscountUsed)) {
    referralDiscount = Math.round((subtotal * 15) / 100);
  }

  // Wallet deduction
  let walletDiscount = 0;
  if (useWalletBalance && user?.referralRewardBalance > 0) {
    const remainingAfterDiscounts = Math.max(0, subtotal - couponDiscount - referralDiscount);
    walletDiscount = Math.min(remainingAfterDiscounts, user.referralRewardBalance);
  }

  const defaultState = user?.addresses?.[0]?.state || 'Kerala';
  const isDefaultKerala = !defaultState || String(defaultState).trim().toLowerCase() === 'kerala';
  const regionalFee = Number(isDefaultKerala ? shippingConfig.keralaShippingCharge : shippingConfig.outsideKeralaShippingCharge) || 0;
  const freeOnFirst = Boolean(shippingConfig.freeShippingFirstOrder && isFirstOrder);
  const shippingFee = (subtotal === 0 || freeOnFirst || shippingConfig.freeShippingOnOnlinePayment) ? 0 : regionalFee;
  const totalDiscounts = Math.min(subtotal, couponDiscount + referralDiscount + walletDiscount);
  const grandTotal = Math.max(0, subtotal - totalDiscounts + shippingFee);
  const totalSavings = productSavings + totalDiscounts;
  const itemCount = items.reduce((acc, item) => acc + item.quantity, 0);

  const applyCouponCode = async (code) => {
    try {
      const res = await apiValidateCoupon(code, subtotal);
      const couponObj = res.coupon || {
        code: res.code || code,
        discountType: res.discountType,
        discountValue: res.discountValue,
        discountAmount: res.discountAmount,
        maxDiscount: res.maxDiscount
      };
      if (res && (res.success || res.coupon || res.code)) {
        setAppliedCoupon(couponObj);
        return { success: true, message: res.message || `Coupon ${code} applied successfully!` };
      }
      return { success: false, message: res.message || 'Invalid coupon code' };
    } catch (err) {
      return { success: false, message: err.message || 'Coupon could not be applied' };
    }
  };

  const removeCoupon = () => {
    setAppliedCoupon(null);
  };

  const applyReferralCode = async (code) => {
    try {
      const res = await apiValidateReferral(code);
      if (res && (res.valid || res.success)) {
        setAppliedReferral({ code: res.code || code, discountPercent: 15 });
        return { success: true, message: 'Referral code applied! 15% discount activated.' };
      }
      return { success: false, message: res.message || 'Invalid referral code' };
    } catch (err) {
      return { success: false, message: err.message || 'Referral could not be applied' };
    }
  };

  const removeReferral = () => {
    setAppliedReferral(null);
  };

  return (
    <CartContext.Provider
      value={{
        items,
        itemCount,
        loading,
        subtotal,
        originalTotal,
        productSavings,
        couponDiscount,
        referralDiscount,
        walletDiscount,
        shippingFee,
        grandTotal,
        totalSavings,
        appliedCoupon,
        appliedReferral,
        useWalletBalance,
        setUseWalletBalance,
        addToCart,
        updateQuantity,
        removeFromCart,
        clearCart,
        applyCouponCode,
        removeCoupon,
        applyReferralCode,
        removeReferral,
        refreshCart: loadCart
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export const useCart = () => {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used within a CartProvider');
  return ctx;
};
