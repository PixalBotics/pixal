const express = require('express');
const router = express.Router();
const { body } = require('express-validator');
const rateLimit = require('express-rate-limit');
const {
  getPublicSettings,
  getAvailableSlots,
  createBooking,
  getBookings,
  confirmBooking,
  cancelBooking,
  deleteBooking,
  getAdminSettings,
  updateAdminSettings,
  getBookingByToken,
  cancelByToken,
  rescheduleByToken,
  getGoogleAuthUrl,
  googleOAuthCallback,
  getGoogleCalendars,
  disconnectGoogle,
} = require('../controllers/bookingController');
const { isAuthenticated } = require('../middleware/auth');
const allowRoles = require('../middleware/roleCheck');
const {
  validateMongoId,
  validatePagination,
  handleValidationErrors,
} = require('../middleware/validation');
const { logSecurityEvent } = require('../middleware/security');
const { getClientIp } = require('../utils/clientInfo');

const bookingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler: async (req, res) => {
    await logSecurityEvent({
      type: 'rate_limit',
      ip: getClientIp(req),
      path: req.originalUrl,
      method: req.method,
      message: 'Booking rate limit',
    });
    res.status(429).json({
      success: false,
      message: 'Too many booking attempts. Please try again later.',
      error: 'RateLimit',
    });
  },
});

const validateCreateBooking = [
  body('name')
    .trim()
    .notEmpty()
    .withMessage('Name is required')
    .isLength({ min: 2, max: 100 })
    .withMessage('Name must be between 2 and 100 characters'),
  body('email')
    .trim()
    .notEmpty()
    .withMessage('Email is required')
    .isEmail()
    .withMessage('Please provide a valid email'),
  body('startAt')
    .notEmpty()
    .withMessage('Start time is required')
    .isISO8601()
    .withMessage('Invalid start time'),
  body('phone').optional().trim().isLength({ max: 20 }).withMessage('Phone number too long'),
  body('notes').optional().trim().isLength({ max: 1000 }).withMessage('Notes too long'),
  body('meetingTypeId').optional().trim().isLength({ max: 40 }),
  handleValidationErrors,
];

router.get('/settings', getPublicSettings);
router.get('/slots', getAvailableSlots);
router.post('/', bookingLimiter, validateCreateBooking, createBooking);

router.get('/manage/:token', getBookingByToken);
router.post('/manage/:token/cancel', bookingLimiter, cancelByToken);
router.post(
  '/manage/:token/reschedule',
  bookingLimiter,
  body('startAt')
    .notEmpty()
    .withMessage('Start time is required')
    .isISO8601()
    .withMessage('Invalid start time'),
  body('meetingTypeId').optional().trim().isLength({ max: 40 }),
  handleValidationErrors,
  rescheduleByToken
);

router.get('/google/callback', googleOAuthCallback);

router.get('/admin/settings', isAuthenticated, allowRoles('admin'), getAdminSettings);
router.put('/admin/settings', isAuthenticated, allowRoles('admin'), updateAdminSettings);
router.get('/admin/google/auth-url', isAuthenticated, allowRoles('admin'), getGoogleAuthUrl);
router.get('/admin/google/calendars', isAuthenticated, allowRoles('admin'), getGoogleCalendars);
router.post('/admin/google/disconnect', isAuthenticated, allowRoles('admin'), disconnectGoogle);

router.get('/', isAuthenticated, allowRoles('admin'), validatePagination, getBookings);
router.put(
  '/:id/confirm',
  isAuthenticated,
  allowRoles('admin'),
  validateMongoId,
  confirmBooking
);
router.put(
  '/:id/cancel',
  isAuthenticated,
  allowRoles('admin'),
  validateMongoId,
  cancelBooking
);
router.delete('/:id', isAuthenticated, allowRoles('admin'), validateMongoId, deleteBooking);

module.exports = router;
