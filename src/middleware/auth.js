const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const config = require('../config');
const { User } = require('../models');
const { HttpError } = require('../utils/httpError');

function signToken(user) {
  return jwt.sign({ sub: String(user._id), username: user.username }, config.jwtSecret, { expiresIn: '7d' });
}

function readPayload(token) {
  try {
    return jwt.verify(token, config.jwtSecret);
  } catch {
    return null;
  }
}

// 요청 헤더의 "Authorization: Bearer <토큰>"을 확인해요. (9강 JWT)
// 통과하면 req.userId에 로그인한 사람의 id가 들어가요.
// 토큰이 맞아도 계정이 지워졌으면(탈퇴) 401이에요. 다른 기기에 남은 옛 로그인으로 저장하지 못하게요.
async function requireAuth(req, res, next) {
  const [scheme, token] = (req.get('Authorization') || '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    return next(new HttpError(401, '로그인이 필요해요'));
  }
  const payload = readPayload(token);
  if (!payload) {
    return next(new HttpError(401, '로그인이 만료됐어요. 다시 로그인해 주세요'));
  }
  if (!mongoose.isValidObjectId(payload.sub) || !(await User.exists({ _id: payload.sub }))) {
    return next(new HttpError(401, '로그인이 필요해요'));
  }
  req.userId = payload.sub;
  return next();
}

module.exports = { signToken, requireAuth };
