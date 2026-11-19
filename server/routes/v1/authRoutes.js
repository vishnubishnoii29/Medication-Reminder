const express = require('express');
const authController = require('../../controllers/authController');
const accountController = require('../../controllers/accountController');
const { credentialLimiter, loginAccountLimiter, forgotPasswordLimiter } = require('../../middleware/rateLimiters');

const router = express.Router();

router.post('/register', credentialLimiter, authController.register);
router.post('/login', credentialLimiter, loginAccountLimiter, authController.login);
router.post('/logout', authController.logout);

// Password reset routes (public — no auth required)
router.post('/forgotpassword', credentialLimiter, forgotPasswordLimiter, authController.forgotPassword);
router.patch('/resetpassword/:token', credentialLimiter, authController.resetPassword);
router.post('/verify-email/:token', credentialLimiter, authController.verifyEmail);

router.use(authController.protect);
router.get('/me', authController.getMe);
router.post('/resend-verification', authController.resendVerification);
router.patch('/updateMe', authController.updateMe);
router.get('/export', credentialLimiter, accountController.exportMyData);
router.delete('/me', credentialLimiter, accountController.deleteMe);

module.exports = router;
