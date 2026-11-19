const ChatSession = require('../models/ChatSession');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');
const aiService = require('../services/aiService');

const MAX_MESSAGE_CHARS = 2000;
const MAX_SESSION_MESSAGES = 200; // keeps one session document small
const MAX_SESSIONS_PER_USER = 100;

exports.getChatSessions = catchAsync(async (req, res) => {
  const sessions = await ChatSession.find({ user: req.user.id })
    .select('-messages')
    .sort('-updatedAt');

  res.status(200).json({
    status: 'success',
    data: sessions
  });
});

exports.getChatSession = catchAsync(async (req, res, next) => {
  const session = await ChatSession.findOne({ _id: req.params.id, user: req.user.id });

  if (!session) {
    return next(new AppError('No chat session found with that ID', 404));
  }

  res.status(200).json({
    status: 'success',
    data: session
  });
});

exports.createChatSession = catchAsync(async (req, res, next) => {
  if (await ChatSession.countDocuments({ user: req.user.id }) >= MAX_SESSIONS_PER_USER) {
    return next(new AppError(`You can have at most ${MAX_SESSIONS_PER_USER} conversations. Delete an old one first.`, 409));
  }
  const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
  const newSession = await ChatSession.create({
    user: req.user.id,
    title: title || 'New Conversation'
  });

  res.status(201).json({
    status: 'success',
    data: newSession
  });
});

exports.sendMessage = catchAsync(async (req, res, next) => {
  const { sessionId } = req.params;
  const text = typeof req.body.text === 'string' ? req.body.text.trim() : '';

  if (!text) return next(new AppError('Message text is required', 400));
  if (text.length > MAX_MESSAGE_CHARS) {
    return next(new AppError(`Messages can be at most ${MAX_MESSAGE_CHARS} characters`, 400));
  }

  // Messages are appended with $push rather than load-modify-save: two messages sent at once to
  // one conversation would otherwise collide on the document version and fail with a 500.
  // The filter also enforces the size cap atomically.
  const session = await ChatSession.findOneAndUpdate(
    { _id: sessionId, user: req.user.id, [`messages.${MAX_SESSION_MESSAGES - 1}`]: { $exists: false } },
    { $push: { messages: { text, sender: 'user' } } },
    { returnDocument: 'after' }
  );
  if (!session) {
    const exists = await ChatSession.exists({ _id: sessionId, user: req.user.id });
    return next(exists
      ? new AppError('This conversation is full. Please start a new one.', 409)
      : new AppError('Session not found', 404));
  }

  // The AI service never throws: it falls back to a canned reply (see aiService.analyzeChat)
  const history = session.messages.slice(-10);
  const aiResponse = await aiService.analyzeChat(history, text);

  const aiMessage = { text: aiResponse.text || aiResponse.response, sender: 'ai' };
  if (aiResponse.fallback) aiMessage.fallback = true;
  // Same size guard as the user message: the cap holds even when sends race
  await ChatSession.updateOne(
    { _id: sessionId, [`messages.${MAX_SESSION_MESSAGES}`]: { $exists: false } },
    { $push: { messages: aiMessage } }
  );

  res.status(200).json({
    status: 'success',
    data: aiMessage
  });
});
