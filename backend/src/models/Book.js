const mongoose = require('mongoose');

const bookSchema = new mongoose.Schema({
  title: {
    type: String,
    required: [true, 'Book title is required'],
    trim: true,
    index: true
  },
  name: {
    // Alias for compatibility
    type: String,
    trim: true
  },
  slug: {
    type: String,
    unique: true,
    sparse: true,
    index: true,
    lowercase: true,
    trim: true
  },
  author: {
    type: String,
    required: [true, 'Author name is required'],
    trim: true,
    index: true
  },
  publisher: {
    type: String,
    required: [true, 'Publisher name is required'],
    trim: true
  },
  edition: {
    type: String,
    default: '1st Edition',
    trim: true
  },
  theme: {
    type: String,
    required: [true, 'Theme or genre is required'],
    trim: true,
    index: true
  },
  genre: {
    type: String,
    trim: true
  },
  category: {
    type: String,
    trim: true
  },
  languages: {
    type: [String],
    default: ['English'],
    validate: {
      validator: function (v) {
        return Array.isArray(v) && v.length > 0;
      },
      message: 'At least one language must be specified'
    }
  },
  pageCount: {
    type: Number,
    required: [true, 'Page count is required'],
    min: [1, 'Page count must be at least 1']
  },
  description: {
    type: String,
    required: [true, 'Book description/synopsis is required'],
    trim: true
  },
  price: {
    type: Number,
    required: [true, 'Price is required'],
    min: [0, 'Price must be non-negative']
  },
  discountPrice: {
    type: Number,
    default: 0,
    min: [0, 'Discount price cannot be negative']
  },
  discountPercent: {
    type: Number,
    default: 0,
    min: 0,
    max: 100
  },
  stock: {
    type: Number,
    required: [true, 'Stock count is required'],
    default: 0,
    min: [0, 'Stock cannot be negative']
  },
  stockStatus: {
    type: String,
    enum: ['in_stock', 'low_stock', 'out_of_stock'],
    default: 'in_stock'
  },
  sku: {
    type: String,
    unique: true,
    sparse: true,
    trim: true
  },
  isbn: {
    type: String,
    trim: true
  },
  images: {
    type: [String],
    required: [true, 'Book images are required'],
    validate: {
      validator: function (val) {
        return Array.isArray(val) && val.length >= 1;
      },
      message: 'At least 1 book cover photo is required'
    }
  },
  coverImage: {
    type: String,
    default: '',
    trim: true
  },
  image: {
    type: String,
    default: '',
    trim: true
  },
  isBestSeller: {
    type: Boolean,
    default: false,
    index: true
  },
  isNewArrival: {
    type: Boolean,
    default: false,
    index: true
  },
  isBookOfTheWeek: {
    type: Boolean,
    default: false,
    index: true
  },
  isComingSoon: {
    type: Boolean,
    default: false,
    index: true
  },
  isPreBook: {
    type: Boolean,
    default: false,
    index: true
  },
  expectedReleaseDate: {
    type: String,
    default: '',
    trim: true
  },
  isFeatured: {
    type: Boolean,
    default: false,
    index: true
  },
  isHandpicked: {
    type: Boolean,
    default: false,
    index: true
  },
  isAuthorSpotlight: {
    type: Boolean,
    default: false,
    index: true
  },
  authorPhoto: {
    type: String,
    default: '',
    trim: true
  },
  authorBio: {
    type: String,
    default: '',
    trim: true
  },
  isFeaturedSpotlight: {
    type: Boolean,
    default: false,
    index: true
  },
  spotlightDescription: {
    type: String,
    default: '',
    trim: true
  },
  isBestAuthor: {
    type: Boolean,
    default: false,
    index: true
  },
  rating: {
    type: Number,
    default: 0,
    min: 0,
    max: 5,
    set: (v) => Math.min(5, Math.max(0, Number(v) || 0))
  },
  reviewsCount: {
    type: Number,
    default: 0,
    min: 0
  },
  isActive: {
    type: Boolean,
    default: true,
    index: true
  },
  tags: {
    type: [String],
    default: []
  },
  seoTitle: {
    type: String,
    trim: true,
    default: ''
  },
  metaDescription: {
    type: String,
    trim: true,
    default: ''
  },
  coverAltText: {
    type: String,
    trim: true,
    default: ''
  }
}, {
  timestamps: true
});

// Performance Indexes for Fast Home Page and Catalog Loading
bookSchema.index({ isActive: 1, createdAt: -1 });
bookSchema.index({ isActive: 1, isBestSeller: 1, createdAt: -1 });
bookSchema.index({ isActive: 1, isNewArrival: 1, createdAt: -1 });
bookSchema.index({ isActive: 1, isBookOfTheWeek: 1, createdAt: -1 });
bookSchema.index({ isActive: 1, isComingSoon: 1, createdAt: -1 });
bookSchema.index({ isActive: 1, isPreBook: 1, createdAt: -1 });
bookSchema.index({ isActive: 1, isFeatured: 1, createdAt: -1 });
bookSchema.index({ isActive: 1, isHandpicked: 1, createdAt: -1 });
bookSchema.index({ isActive: 1, theme: 1, createdAt: -1 });
bookSchema.index({ isActive: 1, author: 1, createdAt: -1 });

// Auto-sync name with title, compute stockStatus, and generate slug
bookSchema.pre('save', function (next) {
  if (!this.name && this.title) {
    this.name = this.title;
  }
  if (!this.title && this.name) {
    this.title = this.name;
  }
  if (!this.genre && this.theme) {
    this.genre = this.theme;
  }

  if (this.isModified('slug') && this.slug && String(this.slug).trim()) {
    const cleanedSlug = String(this.slug)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/(^-|-$)/g, '');
    if (cleanedSlug) {
      this.slug = cleanedSlug;
    }
  } else if (!this.slug) {
    const raw = (this.title || this.name || 'book').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'book';
    this.slug = `${raw}-${Date.now().toString().slice(-6)}`;
  }

  const numericStock = Number(this.stock);
  if (isNaN(numericStock) || numericStock <= 0) {
    this.stock = 0;
    this.stockStatus = 'out_of_stock';
  } else if (numericStock <= 5) {
    this.stock = numericStock;
    this.stockStatus = 'low_stock';
  } else {
    this.stock = numericStock;
    this.stockStatus = 'in_stock';
  }

  const numPrice = Number(this.price) || 0;
  const numDiscount = Number(this.discountPrice);
  if (!this.discountPrice || isNaN(numDiscount) || numDiscount <= 0 || numDiscount >= numPrice) {
    this.discountPrice = 0;
    this.discountPercent = 0;
  } else {
    this.discountPrice = numDiscount;
    this.discountPercent = Math.round(((numPrice - numDiscount) / numPrice) * 100);
  }

  if (Array.isArray(this.images) && this.images.length > 0) {
    const realImg = this.images.find((img) => typeof img === 'string' && img.trim() && !img.includes('placeholder')) || this.images[0];
    if (realImg) {
      this.coverImage = realImg;
      this.image = realImg;
    }
  }

  next();
});

module.exports = mongoose.model('Book', bookSchema);
