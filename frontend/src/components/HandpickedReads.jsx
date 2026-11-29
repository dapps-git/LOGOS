'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { Star, Heart } from 'lucide-react';
import { fetchFeaturedBooks, fetchBooks, optimizeImageUrl, getBookCoverImage, resolveBookPricing, resolveBookRating } from '@/lib/api';
import { useWishlist } from '@/context/WishlistContext';
import { HandpickedSkeleton } from '@/components/Skeletons';

export const HandpickedReads = () => {
  const [books, setBooks] = useState([]);
  const [loading, setLoading] = useState(true);
  const { toggleWishlist, isBookInWishlist } = useWishlist();

  useEffect(() => {
    let isMounted = true;
    const loadBooks = async () => {
      try {
        let list = await fetchFeaturedBooks().catch(() => []);
        if (!Array.isArray(list) || list.length === 0) {
          list = await fetchBooks({ isHandpicked: true, limit: 4 }).catch(() => []);
        }
        if (!Array.isArray(list) || list.length === 0) {
          list = await fetchBooks({ limit: 4 }).catch(() => []);
        }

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
            const formatted = displayBooks.slice(0, 4).map((b, idx) => {
              const rawStock = b.stock !== undefined && b.stock !== null ? Number(b.stock) : null;
              const isOutOfStock = (rawStock !== null && !isNaN(rawStock)) ? rawStock <= 0 : (b.stockStatus === 'out_of_stock');
              const { price, originalPrice } = resolveBookPricing(b);
              const { hasReviews, rating, reviewsLabel } = resolveBookRating(b);
              return {
                num: `0${idx + 1}`,
                id: b._id,
                title: b.title || b.name,
                author: b.author,
                price,
                originalPrice,
                hasReviews,
                rating,
                reviewsLabel,
                image: getBookCoverImage(b) || (idx === 0 ? '/handpicked1.png' : idx === 1 ? '/handpicked2.png' : '/handpicked3.png'),
                href: `/books/${b.slug || b._id}`,
                prominent: idx === 1,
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
    <section className="py-10 sm:py-14 px-4 sm:px-8 max-w-6xl mx-auto">
      {/* Section Header */}
      <div className="flex items-end justify-between gap-4 pb-6 sm:pb-8">
        <div>
          <p className="text-xs sm:text-sm font-medium text-[#4361ee] tracking-tight">
            From our editors&apos; desk
          </p>
          <h2 className="text-2xl sm:text-3xl lg:text-4xl font-serif text-slate-900 tracking-tight mt-1">
            Handpicked Reads
          </h2>
        </div>
      </div>

      {/* 2-Column on Mobile, 3/4-Column on Desktop */}
      {loading ? (
        <HandpickedSkeleton />
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-6 lg:gap-8 items-end pt-4">
          {books.map((book) => (
            <Link
              key={book.id}
              href={book.href}
              className={`group flex flex-col transition-all ${book.prominent ? '-translate-y-2 sm:-translate-y-4' : ''
                }`}
            >
              {/* Number Index (01, 02, 03) */}
              <span className="text-xl sm:text-2xl font-serif text-[#224494] font-semibold mb-2 block">
                {book.num}
              </span>

              {/* Book Image Showcase Container */}
              <div className="relative aspect-3/4 w-full overflow-hidden bg-slate-100 rounded-xs transition-transform duration-300 group-hover:scale-[1.02] shadow-sm">
                <img
                  src={optimizeImageUrl(book.image, { width: 500, quality: 'auto' })}
                  alt={book.title}
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  crossOrigin="anonymous"
                  className={`w-full h-full object-cover object-center ${book.isOutOfStock ? 'opacity-60 grayscale' : ''}`}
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
                {/* Out of Stock Overlay Badge */}
                {book.isOutOfStock && (
                  <span className="absolute top-2 left-2 bg-rose-600 text-white text-[10px] font-bold px-2 py-0.5 rounded-md shadow-xs tracking-tight pointer-events-none">
                    Out of Stock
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
                  className={`absolute top-2 right-2 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md transition-all shadow-sm z-10 ${isBookInWishlist(book.id)
                      ? 'bg-white text-rose-500 shadow-rose-200'
                      : 'bg-white/80 text-slate-400 hover:text-rose-500 hover:bg-white'
                    }`}
                  title="Wishlist"
                >
                  <Heart
                    className={`w-3.5 h-3.5 ${isBookInWishlist(book.id) ? 'fill-rose-500 text-rose-500' : ''
                      }`}
                  />
                </button>
              </div>

              {/* Book Metadata & Pricing */}
              <div className="pt-3 space-y-1 text-left">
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
                    <div className="flex items-center gap-1 text-[11px] font-semibold text-slate-700">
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
      )}
    </section>
  );
};
