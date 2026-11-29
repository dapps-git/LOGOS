'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { Star, Heart, ArrowRight } from 'lucide-react';
import { fetchBestSellers, fetchBooks, optimizeImageUrl, getBookCoverImage, resolveBookPricing, resolveBookRating } from '@/lib/api';
import { useWishlist } from '@/context/WishlistContext';
import { BookGridSkeleton } from '@/components/Skeletons';

export const Bestsellers = () => {
  const [books, setBooks] = useState([]);
  const [loading, setLoading] = useState(true);
  const { toggleWishlist, isBookInWishlist } = useWishlist();

  useEffect(() => {
    let isMounted = true;
    const loadBooks = async () => {
      try {
        // Fetch all in parallel, pick the first non-empty result
        const [bsResult, filteredResult, allResult] = await Promise.all([
          fetchBestSellers().catch(() => []),
          fetchBooks({ isBestSeller: true, limit: 6 }).catch(() => []),
          fetchBooks({ limit: 6 }).catch(() => [])
        ]);
        let list = Array.isArray(bsResult) && bsResult.length > 0 ? bsResult
          : Array.isArray(filteredResult) && filteredResult.length > 0 ? filteredResult
          : allResult;

        if (isMounted) {
          const rawList = Array.isArray(list) ? list : [];
          let displayBooks = rawList.filter((b) => {
            const img = getBookCoverImage(b);
            return img && img !== '/book-placeholder.svg' && !img.includes('placeholder');
          });
          if (displayBooks.length === 0) {
            displayBooks = rawList;
          }

          if (displayBooks.length > 0) {
            const formatted = displayBooks.slice(0, 6).map((b) => {
              const rawStock = b.stock !== undefined && b.stock !== null ? Number(b.stock) : null;
              const isOutOfStock = (rawStock !== null && !isNaN(rawStock)) ? rawStock <= 0 : (b.stockStatus === 'out_of_stock');
              const { price, originalPrice } = resolveBookPricing(b);
              const { hasReviews, rating, reviewsLabel } = resolveBookRating(b);
              return {
                id: b._id,
                title: b.title || b.name,
                author: b.author,
                price,
                originalPrice,
                hasReviews,
                rating,
                reviewsLabel,
                image: getBookCoverImage(b),
                href: `/books/${b.slug || b._id}`,
                isOutOfStock
              };
            });
            setBooks(formatted);
          } else {
            setBooks([]);
          }
          setLoading(false);
        }
      } catch (err) {
        if (isMounted) setLoading(false);
      }
    };

    loadBooks();
    return () => {
      isMounted = false;
    };
  }, []);

  if (!loading && books.length === 0) return null;

  return (
    <section className="py-10 sm:py-14 px-3 sm:px-6 lg:px-8 w-full max-w-7xl mx-auto">
      {/* Section Header with Next -> / View All */}
      <div className="flex items-end justify-between pb-6 sm:pb-8 border-b border-slate-100 mb-6">
        <div>
          <h2 className="text-2xl sm:text-3xl lg:text-4xl font-serif text-slate-900 tracking-tight">
            Bestsellers
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">Most loved & popular reader favorites</p>
        </div>

        <Link
          href="/products?collection=bestsellers"
          className="group inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#1E3A8A] hover:text-blue-900 bg-blue-50/80 hover:bg-blue-100/80 px-3.5 sm:px-4 py-2 rounded-full border border-blue-100 transition-all duration-200 shrink-0"
        >
          <span>View All</span>
          <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
        </Link>
      </div>

      {/* Book Cards Grid: 6 in one row on desktop */}
      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-6 gap-3.5 sm:gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="aspect-[3/4] bg-slate-100 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-6 gap-3.5 sm:gap-4">
            {books.map((book) => (
              <Link
                key={book.id}
                href={book.href}
                className="group flex flex-col justify-between transition-all"
              >
                {/* Book Image Showcase Container */}
                <div className="relative aspect-3/4 w-full overflow-hidden bg-[#f8fafc] rounded-xl border border-slate-100 transition-transform duration-300 group-hover:scale-[1.02]">
                  <img
                    src={optimizeImageUrl(book.image, { width: 450, quality: 'auto' })}
                    alt={book.title}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    className={`w-full h-full object-contain object-center drop-shadow-sm select-none ${book.isOutOfStock ? 'opacity-60 grayscale' : ''}`}
                    onError={(e) => {
                      if (!e.currentTarget.dataset.failed) {
                        e.currentTarget.dataset.failed = 'true';
                        if (e.currentTarget.src !== book.image && book.image && book.image.startsWith('http')) {
                          e.currentTarget.src = book.image;
                        } else {
                          e.currentTarget.src = '/book-placeholder.svg';
                        }
                      }
                    }}
                  />
                  {/* Top-Left Badge */}
                  {book.isOutOfStock ? (
                    <span className="absolute top-2 left-2 bg-rose-600 text-white text-[10px] font-bold px-2 py-0.5 rounded-md shadow-xs tracking-tight pointer-events-none">
                      Out of Stock
                    </span>
                  ) : (
                    <span className="absolute top-2 left-2 bg-[#f59e0b] text-white text-[10px] font-bold px-2 py-0.5 rounded-md shadow-xs tracking-tight pointer-events-none">
                      Bestseller
                    </span>
                  )}

                  {/* Wishlist Heart Button */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      toggleWishlist({
                        id: book.id,
                        _id: book.id,
                        title: book.title,
                        author: book.author,
                        price: book.price,
                        originalPrice: book.originalPrice,
                        coverImage: book.image,
                        image: book.image,
                        slug: book.href ? book.href.replace('/books/', '') : book.id
                      });
                    }}
                    className={`absolute top-2 right-2 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md transition-all shadow-sm z-10 ${
                      isBookInWishlist(book.id)
                        ? 'bg-white text-rose-500 shadow-rose-200'
                        : 'bg-white/80 text-slate-400 hover:text-rose-500 hover:bg-white'
                    }`}
                    title="Wishlist"
                  >
                    <Heart
                      className={`w-3.5 h-3.5 ${
                        isBookInWishlist(book.id) ? 'fill-rose-500 text-rose-500' : ''
                      }`}
                    />
                  </button>
                </div>

                {/* Book Metadata & Pricing */}
                <div className="pt-3 space-y-1">
                  <h3 className="text-xs sm:text-sm font-bold text-slate-900 leading-snug line-clamp-2 h-9 sm:h-10 flex items-start group-hover:text-[#4361ee] transition-colors">
                    {book.title}
                  </h3>

                  {/* Price & Rating Row */}
                  <div className="flex items-center justify-between text-xs pt-1">
                    <div className="flex items-baseline gap-1.5">
                      <span className="font-bold text-rose-600 text-xs sm:text-sm">
                        ₹{book.price.toFixed(2)}
                      </span>
                      {book.originalPrice && (
                        <span className="text-[10px] sm:text-xs text-slate-400 line-through">
                          ₹{book.originalPrice.toFixed(2)}
                        </span>
                      )}
                    </div>

                    {book.hasReviews && (
                      <div className="flex items-center gap-1 text-slate-700 text-[11px] sm:text-xs font-semibold flex-shrink-0">
                        <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                        <span>{book.rating}</span>
                        <span className="text-slate-400 font-normal">({book.reviewsLabel})</span>
                      </div>
                    )}
                  </div>

                  {/* Author Row */}
                  <p className="text-[11px] sm:text-xs text-slate-500 truncate pt-0.5">
                    {book.author}
                  </p>
                </div>
              </Link>
            ))}
          </div>

          {/* Next -> Explore All Bestsellers Button */}
          <div className="mt-8 sm:mt-10 flex justify-center">
            <Link
              href="/products?collection=bestsellers"
              className="group inline-flex items-center gap-2 px-6 py-2.5 bg-white hover:bg-slate-50 text-slate-800 hover:text-[#1E3A8A] border border-slate-200 hover:border-blue-300 rounded-full text-xs sm:text-sm font-semibold shadow-2xs hover:shadow-xs transition-all active:scale-95"
            >
              <span>Explore All Bestsellers</span>
              <ArrowRight className="w-4 h-4 text-[#1E3A8A] transition-transform group-hover:translate-x-1" />
            </Link>
          </div>
        </>
      )}
    </section>
  );
};
