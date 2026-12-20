'use strict';
class InputError extends Error {}
class RateLimitError extends Error {}
class DeliveryError extends Error {}
class TokenError extends Error {}
class SessionError extends Error {}
module.exports = { InputError, DeliveryError, TokenError, SessionError, RateLimitError };
