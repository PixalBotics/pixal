const mongoose = require('mongoose');

const reviewSchema = new mongoose.Schema({
  name: String,
  rating: { type: Number, min: 0, max: 5 },
  comment: String,
  createdAt: { type: Date, default: Date.now },
});

const projectImageSchema = new mongoose.Schema(
  { url: { type: String, required: true } },
  { _id: false }
);

const metricSchema = new mongoose.Schema(
  {
    value: { type: String, trim: true, required: true },
    label: { type: String, trim: true, required: true },
  },
  { _id: false }
);

const processStepSchema = new mongoose.Schema(
  {
    title: { type: String, trim: true, required: true },
    body: { type: String, trim: true, required: true },
  },
  { _id: false }
);

const CATEGORIES = [
  'Web Apps',
  'Mobile Apps',
  'AI / ML',
  'CRM / GHL',
  'E-Commerce',
  'SaaS',
  'Software',
];

const STATUSES = ['delivered', 'in-progress', 'planned'];

const projectSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  description: { type: String },
  /** Short card / hero summary (plain text) */
  summary: { type: String, trim: true, maxlength: 400 },
  category: {
    type: String,
    trim: true,
    enum: CATEGORIES,
    default: 'Software',
  },
  client: { type: String, trim: true, maxlength: 120 },
  duration: { type: String, trim: true, maxlength: 80 },
  teamSize: { type: String, trim: true, maxlength: 80 },
  status: {
    type: String,
    enum: STATUSES,
    default: 'delivered',
  },
  liveDemoUrl: { type: String, trim: true, maxlength: 500 },
  websiteUrl: { type: String, trim: true, maxlength: 500 },
  techStack: { type: [String], default: [] },
  features: { type: [String], default: [] },
  problems: { type: [String], default: [] },
  solution: { type: String, trim: true, maxlength: 4000 },
  processSteps: { type: [processStepSchema], default: [] },
  metrics: { type: [metricSchema], default: [] },
  featured: { type: Boolean, default: false },
  coverImageUrl: { type: String },
  images: { type: [projectImageSchema], default: [] },
  imageUrl: { type: String },
  reviews: [reviewSchema],
  createdAt: { type: Date, default: Date.now },
});

projectSchema.statics.CATEGORIES = CATEGORIES;
projectSchema.statics.STATUSES = STATUSES;

module.exports = mongoose.model('Project', projectSchema);
