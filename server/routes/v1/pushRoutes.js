const express = require('express');
const pushController = require('../../controllers/pushController');
const authController = require('../../controllers/authController');

const router = express.Router();

router.use(authController.protect);

router.get('/public-key', pushController.getPublicKey);
router.post('/subscribe', pushController.subscribe);
router.post('/unsubscribe', pushController.unsubscribe);

module.exports = router;
