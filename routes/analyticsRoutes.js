const express = require('express');
const router = express.Router();
const {
  track,
  dashboard,
  replayCollect,
  listReplays,
  getReplay,
} = require('../controllers/analyticsController');
const { isAuthenticated } = require('../middleware/auth');
const allowRoles = require('../middleware/roleCheck');

router.post('/collect', track);
router.post('/replay', replayCollect);
router.get('/dashboard', isAuthenticated, allowRoles('admin'), dashboard);
router.get('/replays', isAuthenticated, allowRoles('admin'), listReplays);
router.get('/replays/:sessionId', isAuthenticated, allowRoles('admin'), getReplay);

module.exports = router;
