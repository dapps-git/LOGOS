'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Star,
  ShoppingCart,
  Zap,
  Check,
  Heart,
  Truck,
  Calendar,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import { useCart } from '../context/CartContext';
import { useAuth } from '../context/AuthContext';
import { useWishlist } from '../context/WishlistContext';
import { ProductReviews } from './ProductReviews';
import { optimizeImageUrl, resolveBookPricing, resolveBookRating } from '../lib/api';

export const ProductDetail = ({ book }) => {
  const router = useRouter();
  const { addToCart } = useCart();
  const { user } = useAuth();
  const { toggleWishlist, isBookInWishlist } = useWishlist();

  const bookId = book?._id || book?.id || 'book-item';
  const inWishlist = isBookInWishlist(bookId);

  const [quantity] = useState(1);
  const [addedToCart, setAddedToCart] = useState(false);
  const [isAdding, setIsAdding] = useState(false);

  const title = book?.title || book?.name || book?.titleMalayalam || 'LOGOS Book';
  const author = book?.author || 'LOGOS Publications';
  const { price, originalPrice } = resolveBookPricing(book, 0);

  const rawImages = Array.isArray(book?.images) && book.images.length > 0
    ? Array.from(new Set(book.images.filter((img) => typeof img === 'string' && img.trim() && img !== '/book-placeholder.svg')))
    : (book?.coverImage ? [book.coverImage] : (book?.image ? [book.image] : []));

  const imagesList = rawImages.length > 0 ? rawImages : ['/book-placeholder.svg'];
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const currentImage = imagesList[selectedImageIndex] || imagesList[0] || '/book-placeholder.svg';

  const [liveRating, setLiveRating] = useState(() => resolveBookRating(book));

  // Reset selected image & rating summary when viewing a different book
  useEffect(() => {
    setSelectedImageIndex(0);
    setDragOffset(0);
    setIsDragging(false);
    setLiveRating(resolveBookRating(book));
  }, [book?._id, book?.id, book?.slug, book?.rating, book?.reviewsCount]);

  const rating = liveRating.hasReviews ? String(liveRating.rating) : '0';

  // Touch / Mobile Swipe Gesture State
  const touchStartRef = useRef({ x: 0, y: 0, time: 0 });
  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const handleTouchStart = (e) => {
    if (imagesList.length <= 1) return;
    const touch = e.touches[0];
    touchStartRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      time: Date.now()
    };
    setIsDragging(true);
    setDragOffset(0);
  };

  const handleTouchMove = (e) => {
    if (!isDragging || imagesList.length <= 1) return;
    const touch = e.touches[0];
    const diffX = touch.clientX - touchStartRef.current.x;
    const diffY = touch.clientY - touchStartRef.current.y;

    // Do not interfere if user is scrolling vertically
    if (Math.abs(diffY) > Math.abs(diffX) && Math.abs(diffX) < 15) {
      return;
    }

    // Elastic damping resistance at boundary edges
    const isAtStart = selectedImageIndex === 0 && diffX > 0;
    const isAtEnd = selectedImageIndex === imagesList.length - 1 && diffX < 0;
    const damping = isAtStart || isAtEnd ? 0.25 : 1;

    setDragOffset(diffX * damping);
  };

  const handleTouchEnd = () => {
    if (!isDragging || imagesList.length <= 1) {
      setIsDragging(false);
      setDragOffset(0);
      return;
    }

    const elapsed = Math.max(1, Date.now() - touchStartRef.current.time);
    const velocity = Math.abs(dragOffset) / elapsed;

    // Trigger swipe if user moved >= 40px or flicked quickly (> 0.35 px/ms)
    const passedThreshold = Math.abs(dragOffset) > 40 || velocity > 0.35;

    if (passedThreshold) {
      if (dragOffset < 0 && selectedImageIndex < imagesList.length - 1) {
        setSelectedImageIndex((prev) => Math.min(imagesList.length - 1, prev + 1));
      } else if (dragOffset > 0 && selectedImageIndex > 0) {
        setSelectedImageIndex((prev) => Math.max(0, prev - 1));
      }
    }

    setIsDragging(false);
    setDragOffset(0);
  };

  const handleMouseDown = (e) => {
    if (imagesList.length <= 1) return;
    touchStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      time: Date.now()
    };
    setIsDragging(true);
    setDragOffset(0);
  };

  const handleMouseMove = (e) => {
    if (!isDragging || imagesList.length <= 1) return;
    const diffX = e.clientX - touchStartRef.current.x;
    const isAtStart = selectedImageIndex === 0 && diffX > 0;
    const isAtEnd = selectedImageIndex === imagesList.length - 1 && diffX < 0;
    const damping = isAtStart || isAtEnd ? 0.25 : 1;
    setDragOffset(diffX * damping);
  };

  const handleMouseUp = () => {
    handleTouchEnd();
  };

  const handleMouseLeave = () => {
    if (isDragging) {
      handleTouchEnd();
    }
  };

  // Dynamic Algorithm: Store recently viewed book in local storage
  useEffect(() => {
    if (typeof window === 'undefined' || !book) return;
    const currentId = book._id || book.id;
    if (!currentId && !book.slug) return;

    try {
      const stored = JSON.parse(localStorage.getItem('logos_recently_viewed') || '[]');
      const filtered = stored.filter((item) => {
        const itemId = item.id || item._id;
        return itemId !== currentId && item.slug !== book.slug;
      });

      const entry = {
        id: currentId,
        _id: currentId,
        slug: book.slug,
        title: title,
        name: book.name || title,
        author: author,
        price: price,
        originalPrice: originalPrice,
        rating: liveRating.hasReviews ? liveRating.rating : 0,
        reviewsCount: liveRating.reviewsCount,
        image: currentImage,
        images: Array.isArray(book.images) && book.images.length > 0 ? book.images : [currentImage],
        theme: book.theme || book.genre || '',
        genre: book.genre || book.theme || '',
        viewedAt: Date.now()
      };

      localStorage.setItem('logos_recently_viewed', JSON.stringify([entry, ...filtered].slice(0, 15)));
    } catch {}
  }, [book?._id, book?.id, book?.slug, title, author, price, currentImage]);
  const pageCount = book?.pageCount || book?.pages || 123;
  const theme = book?.theme || book?.genre || 'Humour';
  const language = (book?.languages && book.languages[0]) || book?.language || 'Malayalam';
  const edition = book?.edition || '1';
  const publisher = book?.publisher || 'LOGOS BOOKS';
  const isbn = book?.isbn || '9789347536100';
  const description = book?.description || `${title} by ${author}.`;

  const rawStock = book?.stock !== undefined && book?.stock !== null ? Number(book.stock) : null;
  const isOutOfStock = (rawStock !== null && !isNaN(rawStock))
    ? rawStock <= 0
    : (book?.stockStatus === 'out_of_stock');
  const isLowStock = !isOutOfStock && ((rawStock !== null && !isNaN(rawStock) && rawStock > 0 && rawStock <= 5) || book?.stockStatus === 'low_stock');

  const handleAddToCart = async () => {
    if (!book || isAdding || isOutOfStock) return;
    setIsAdding(true);
    try {
      const ok = await addToCart(book, quantity);
      if (ok !== false) {
        setAddedToCart(true);
        setTimeout(() => setAddedToCart(false), 2200);
      }
    } finally {
      setIsAdding(false);
    }
  };

  const handleBuyNow = async () => {
    if (isOutOfStock) return;
    if (!user) {
      router.push('/auth/login?redirect=/checkout');
      return;
    }
    if (book) {
      await addToCart(book, quantity);
      router.push('/checkout');
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6 overflow-x-hidden">
      {/* Breadcrumb Navigation */}
      <nav className="flex items-center gap-2 text-xs sm:text-sm text-slate-500 mb-5">
        <Link href="/" className="hover:text-blue-600 transition-colors">
          Home
        </Link>
        <span className="text-slate-400">&gt;</span>
        <Link href="/products" className="hover:text-blue-600 transition-colors">
          Books
        </Link>
        <span className="text-slate-400">&gt;</span>
        <span className="text-slate-800 font-medium truncate max-w-[200px] sm:max-w-md">
          {title}
        </span>
      </nav>

      {/* Main Product Card */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-6 sm:p-10 shadow-xs overflow-hidden">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          
          {/* Left Column: Direct Book Image Showcase (Smooth Mobile Swipe Carousel) */}
          <div className="lg:col-span-5 flex flex-col items-center w-full overflow-hidden">
            <div
              className={`relative w-full max-w-[340px] sm:max-w-[400px] aspect-[3/4] overflow-hidden rounded-xl select-none touch-pan-y ${
                imagesList.length > 1 ? 'cursor-grab active:cursor-grabbing' : ''
              }`}
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              onTouchCancel={handleTouchEnd}
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseLeave}
            >
              {/* Sliding Carousel Track */}
              <div
                className="flex h-full select-none"
                style={{
                  width: `${imagesList.length * 100}%`,
                  transform: `translateX(calc(-${(selectedImageIndex / imagesList.length) * 100}% + ${dragOffset}px))`,
                  transition: isDragging ? 'none' : 'transform 320ms cubic-bezier(0.2, 0.8, 0.2, 1)'
                }}
              >
                {imagesList.map((img, idx) => (
                  <div
                    key={`book-slide-${idx}`}
                    style={{ width: `${100 / imagesList.length}%` }}
                    className="h-full shrink-0 flex items-center justify-center p-2"
                  >
                    <img
                      src={optimizeImageUrl(img, { width: 600, quality: 'auto' })}
                      alt={book?.coverAltText ? (idx === 0 ? book.coverAltText : `${book.coverAltText} - view ${idx + 1}`) : `${title} - view ${idx + 1}`}
                      referrerPolicy="no-referrer"
                      loading="eager"
                      draggable={false}
                      onError={(e) => {
                        if (!e.currentTarget.dataset.failed) {
                          e.currentTarget.dataset.failed = 'true';
                          e.currentTarget.src = '/book-placeholder.svg';
                        }
                      }}
                      className="max-h-full max-w-full w-auto h-auto object-contain select-none filter drop-shadow-xl rounded-sm pointer-events-none transition-transform duration-300 hover:scale-[1.02]"
                    />
                  </div>
                ))}
              </div>

              {/* Top-Right Wishlist Heart Button */}
              <button
                type="button"
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  if (book) {
                    toggleWishlist({
                      id: bookId,
                      _id: bookId,
                      title,
                      author,
                      price,
                      originalPrice,
                      coverImage: currentImage,
                      image: currentImage,
                      slug: book.slug || bookId
                    });
                  }
                }}
                className={`absolute top-2 right-2 z-20 w-9 h-9 rounded-full flex items-center justify-center bg-white/90 backdrop-blur-xs shadow-md border border-slate-200 transition-all active:scale-95 cursor-pointer ${
                  inWishlist ? 'text-rose-500 shadow-rose-100 border-rose-200' : 'text-slate-400 hover:text-rose-500'
                }`}
                title={inWishlist ? 'Remove from Wishlist' : 'Add to Wishlist'}
              >
                <Heart className={`w-4 h-4 ${inWishlist ? 'fill-rose-500 text-rose-500' : ''}`} />
              </button>

              {/* Left Arrow Button (when images > 1 and not on first) */}
              {imagesList.length > 1 && selectedImageIndex > 0 && (
                <button
                  type="button"
                  onMouseDown={(e) => e.stopPropagation()}
                  onTouchStart={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedImageIndex((prev) => Math.max(0, prev - 1));
                  }}
                  className="absolute left-1.5 top-1/2 -translate-y-1/2 z-20 w-8 h-8 rounded-full bg-white/90 hover:bg-white text-slate-700 shadow-md border border-slate-200/80 flex items-center justify-center transition-all active:scale-95 cursor-pointer"
                  aria-label="Previous image"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              )}

              {/* Right Arrow Button (when images > 1 and not on last) */}
              {imagesList.length > 1 && selectedImageIndex < imagesList.length - 1 && (
                <button
                  type="button"
                  onMouseDown={(e) => e.stopPropagation()}
                  onTouchStart={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedImageIndex((prev) => Math.min(imagesList.length - 1, prev + 1));
                  }}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 z-20 w-8 h-8 rounded-full bg-white/90 hover:bg-white text-slate-700 shadow-md border border-slate-200/80 flex items-center justify-center transition-all active:scale-95 cursor-pointer"
                  aria-label="Next image"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              )}

              {/* Dots / Page Indicator on Mobile */}
              {imagesList.length > 1 && (
                <div className="absolute bottom-2 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 bg-black/40 backdrop-blur-xs px-2.5 py-1 rounded-full sm:hidden">
                  {imagesList.map((_, dotIdx) => (
                    <button
                      key={`dot-${dotIdx}`}
                      type="button"
                      onMouseDown={(e) => e.stopPropagation()}
                      onTouchStart={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedImageIndex(dotIdx);
                      }}
                      className={`h-1.5 rounded-full transition-all duration-300 cursor-pointer ${
                        selectedImageIndex === dotIdx ? 'w-4 bg-white' : 'w-1.5 bg-white/60 hover:bg-white/80'
                      }`}
                      aria-label={`View photo ${dotIdx + 1}`}
                    />
                  ))}
                </div>
              )}
            </div>

            {/* Multiple Images Gallery Thumbnails */}
            {imagesList.length > 1 && (
              <div className="flex flex-wrap gap-2.5 justify-center mt-5 pt-3 border-t border-slate-100 w-full">
                {imagesList.map((img, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setSelectedImageIndex(idx)}
                    className={`w-14 sm:w-16 h-20 rounded-md overflow-hidden border-2 transition-all p-1 bg-slate-50 flex items-center justify-center cursor-pointer ${
                      selectedImageIndex === idx
                        ? 'border-[#1E3A8A] ring-2 ring-blue-500/20 shadow-xs scale-105'
                        : 'border-slate-200 opacity-70 hover:opacity-100'
                    }`}
                  >
                    <img
                      src={optimizeImageUrl(img, { width: 140, quality: 'auto' })}
                      alt={`${title} photo ${idx + 1}`}
                      className="w-full h-full object-contain pointer-events-none"
                      onError={(e) => {
                        if (!e.currentTarget.dataset.failed) {
                          e.currentTarget.dataset.failed = 'true';
                          e.currentTarget.src = '/book-placeholder.svg';
                        }
                      }}
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right Column: Metadata, Specs, Description & Action Buttons */}
          <div className="lg:col-span-7 flex flex-col space-y-4">
            
            {/* Dynamic Stock & Pre-Order Badge */}
            <div>
              {Boolean(book?.isComingSoon || book?.isPreBook) ? (
                <span className="inline-block px-3 py-1 rounded text-[11px] font-extrabold tracking-wider uppercase bg-purple-50 text-purple-700 border border-purple-200 shadow-2xs">
                  ⏳ PRE-ORDER / COMING SOON
                </span>
              ) : isOutOfStock ? (
                <span className="inline-block px-2.5 py-0.5 rounded text-[11px] font-bold tracking-wider uppercase bg-rose-50 text-rose-700 border border-rose-200">
                  OUT OF STOCK
                </span>
              ) : isLowStock ? (
                <span className="inline-block px-2.5 py-0.5 rounded text-[11px] font-bold tracking-wider uppercase bg-amber-50 text-amber-800 border border-amber-200">
                  ONLY {rawStock} LEFT IN STOCK
                </span>
              ) : (
                <span className="inline-block px-2.5 py-0.5 rounded text-[11px] font-bold tracking-wider uppercase bg-emerald-50 text-emerald-700 border border-emerald-200">
                  IN STOCK
                </span>
              )}
            </div>

            {/* Title */}
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 leading-snug tracking-tight">
              {title}
            </h1>

            {/* Price & Rating Row */}
            <div className="flex items-center gap-3 pt-0.5">
              <span className="text-2xl sm:text-3xl font-extrabold text-[#DC2626] tracking-tight">
                ₹{price.toFixed(2)}
              </span>
              {originalPrice && originalPrice > price && (
                <span className="text-sm sm:text-base text-slate-400 line-through font-normal">
                  ₹{originalPrice.toFixed(2)}
                </span>
              )}
              {liveRating.hasReviews && (
                <>
                  <span className="text-slate-300 font-light">|</span>
                  <div className="flex items-center gap-1 text-slate-700 text-xs sm:text-sm font-semibold">
                    {[1, 2, 3, 4, 5].map((starNum) => (
                      <Star
                        key={starNum}
                        className={`w-4 h-4 ${
                          starNum <= liveRating.rating
                            ? 'fill-amber-400 text-amber-400'
                            : 'text-slate-200'
                        }`}
                      />
                    ))}
                    <span className="text-slate-600 font-normal ml-0.5">
                      ({liveRating.rating}) · {liveRating.reviewsCount} review{liveRating.reviewsCount > 1 ? 's' : ''}
                    </span>
                  </div>
                </>
              )}
            </div>

            {/* Colon-Aligned 2-Column Specification Rows */}
            <div className="space-y-2 py-3 text-xs sm:text-sm text-slate-700 font-normal border-t border-slate-100">
              <div className="grid grid-cols-[130px_1fr] items-baseline">
                <span className="text-slate-500">Author</span>
                <span className="text-slate-800">: {author}</span>
              </div>
              <div className="grid grid-cols-[130px_1fr] items-baseline">
                <span className="text-slate-500">Language</span>
                <span className="text-slate-800">: {language}</span>
              </div>
              <div className="grid grid-cols-[130px_1fr] items-baseline">
                <span className="text-slate-500">Theme / Genre</span>
                <span className="text-slate-800">: {theme}</span>
              </div>
              <div className="grid grid-cols-[130px_1fr] items-baseline">
                <span className="text-slate-500">Publisher</span>
                <span className="text-slate-800">: {publisher}</span>
              </div>
              <div className="grid grid-cols-[130px_1fr] items-baseline">
                <span className="text-slate-500">Edition</span>
                <span className="text-slate-800">: {edition}</span>
              </div>
              <div className="grid grid-cols-[130px_1fr] items-baseline">
                <span className="text-slate-500">ISBN 13</span>
                <span className="text-slate-800 font-mono">: {isbn}</span>
              </div>
              <div className="grid grid-cols-[130px_1fr] items-baseline">
                <span className="text-slate-500">Pages</span>
                <span className="text-slate-800">: {pageCount} pages</span>
              </div>
            </div>

            {/* About the Book */}
            <div className="pt-2 space-y-1.5 border-t border-slate-100">
              <h3 className="text-xs sm:text-sm font-bold text-slate-800 uppercase tracking-wider">
                ABOUT THE BOOK :
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed font-normal">
                {description}
              </p>
            </div>

            {/* Pre-Order Delivery Notice */}
            {Boolean(book?.isComingSoon || book?.isPreBook) && (
              <div className="p-3 bg-purple-50/80 border border-purple-200 rounded-xl text-xs text-purple-950 flex items-start gap-2.5 shadow-2xs">
                <Truck className="w-4 h-4 text-purple-700 mt-0.5 shrink-0" />
                <div>
                  <p className="font-bold text-purple-900">Pre-Book / Upcoming Release:</p>
                  <p className="text-[11px] text-purple-800/90 leading-relaxed mt-0.5">
                    Delivery date may vary; typically dispatches within 2 to 3 weeks upon official publisher release. We will keep you updated via email/SMS.
                  </p>
                </div>
              </div>
            )}

            {/* Action Buttons: Add to Cart & Buy Now / Pre-Book */}
            <div className="pt-4 flex flex-row items-center gap-2.5 sm:gap-3 w-full">
              {/* Add to Cart / Pre-Book Cart Button */}
              <button
                type="button"
                onClick={handleAddToCart}
                disabled={isAdding || (!Boolean(book?.isComingSoon || book?.isPreBook) && isOutOfStock)}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 sm:gap-2 py-2.5 sm:py-3 px-3 sm:px-6 rounded-lg font-bold text-xs sm:text-sm transition-all shadow-2xs whitespace-nowrap ${
                  !Boolean(book?.isComingSoon || book?.isPreBook) && isOutOfStock
                    ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed opacity-70'
                    : 'border-2 border-[#1E3A8A] text-[#1E3A8A] hover:bg-blue-50/70 active:scale-95 cursor-pointer disabled:opacity-60'
                }`}
              >
                {!Boolean(book?.isComingSoon || book?.isPreBook) && isOutOfStock ? (
                  <span>Currently Unavailable</span>
                ) : addedToCart ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="text-emerald-700 font-bold truncate">Added!</span>
                  </>
                ) : isAdding ? (
                  <>
                    <span className="w-4 h-4 border-2 border-[#1E3A8A] border-t-transparent rounded-full animate-spin shrink-0" />
                    <span className="truncate">Adding...</span>
                  </>
                ) : (
                  <>
                    <ShoppingCart className="w-4 h-4 shrink-0" />
                    <span className="truncate">{Boolean(book?.isComingSoon || book?.isPreBook) ? 'Add Pre-Order' : 'Add to Cart'}</span>
                  </>
                )}
              </button>

              {/* Buy Now / Pre-Book Now Button */}
              <button
                type="button"
                onClick={handleBuyNow}
                disabled={!Boolean(book?.isComingSoon || book?.isPreBook) && isOutOfStock}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 sm:py-3 px-3 sm:px-6 rounded-lg font-bold text-xs sm:text-sm transition-all shadow-sm whitespace-nowrap ${
                  !Boolean(book?.isComingSoon || book?.isPreBook) && isOutOfStock
                    ? 'bg-slate-200 text-slate-400 cursor-not-allowed opacity-60'
                    : Boolean(book?.isComingSoon || book?.isPreBook)
                      ? 'bg-gradient-to-r from-purple-700 to-indigo-700 hover:from-purple-800 hover:to-indigo-800 text-white active:scale-95 cursor-pointer'
                      : 'bg-[#1B365D] hover:bg-[#142c4c] text-white active:scale-95 cursor-pointer'
                }`}
              >
                {Boolean(book?.isComingSoon || book?.isPreBook) ? (
                  <>
                    <Calendar className="w-4 h-4 shrink-0" />
                    <span className="truncate">Pre-Book Now</span>
                  </>
                ) : (
                  <span className="truncate">{isOutOfStock ? 'Out of Stock' : 'Buy Now'}</span>
                )}
              </button>
            </div>

          </div>
        </div>

        {/* Product Reviews & Rating Section (4 Reviews + See All ->) */}
        <ProductReviews
          book={book}
          onReviewsLoaded={({ rating: avgStar, count }) => {
            setLiveRating({
              hasReviews: count > 0 && avgStar > 0,
              rating: count > 0 ? avgStar : 0,
              reviewsCount: count,
              reviewsLabel: count >= 1000 ? `${(count / 1000).toFixed(1)}k` : String(count)
            });
          }}
        />
      </div>
    </div>
  );
};

export default ProductDetail;

