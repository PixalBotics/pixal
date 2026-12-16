const express = require('express');
const router = express.Router();
const {
  dashboard,
  blockIp,
  unblockIp,
  whoami,
} = require('../controllers/securityController');
const { isAuthenticated } = require('../middleware/auth');
const allowRoles = require('../middleware/roleCheck');

router.use(isAuthenticated, allowRoles('admin'));
router.get('/dashboard', dashboard);
router.post('/block-ip', blockIp);
router.post('/unblock-ip', unblockIp);
router.get('/whoami', whoami);

module.exports = router;
