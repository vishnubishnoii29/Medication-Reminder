const express = require('express');
const adherenceController = require('../../controllers/adherenceController');
const authController = require('../../controllers/authController');

const router = express.Router();

router.use(authController.protect);

router.post('/', adherenceController.markTaken);
router.get('/today', adherenceController.getToday);

module.exports = router;
