// https://gist.github.com/mojodna/1251812

const { passwordResetForDelivery, RecoveryKeyConfigurationError } = require("../../utils/authSecrets.js");

/**
 * @class EmailWorker
 * @constructor
 */
function EmailWorker() {}

/**
 * Sends a single email.
 * @param {object} emailLocals - Locals for the email template.
 * @param {(error?: any) => void} callback - The callback function.
 * @memberof EmailWorker
 */
EmailWorker.prototype.sendOne = function (emailLocals, callback, recoveryKeys) {
  var sendOneEmail = require('../engine/notifications/emails_utils.cjs').sendOneEmail;
  if (emailLocals.template !== "password_recovery") return sendOneEmail(emailLocals, callback);
  if (!emailLocals.reference || !emailLocals.user?.id) return callback();
  const { User } = require("../../models/index.cjs");
  User.findByPk(emailLocals.user.id, {
    attributes: ['id', 'email', 'name', 'default_locale', 'reset_password_token', 'reset_password_verifier', 'reset_password_expires'],
    logging: false
  }).then(user => {
    const token = user && passwordResetForDelivery(user, emailLocals.reference, recoveryKeys);
    if (!token) return callback(); // Expired, superseded or already used.
    const { id, email, name, default_locale } = user;
    sendOneEmail({ ...emailLocals, user: { id, email, name, default_locale }, token }, callback);
  }).catch(error => callback(error instanceof RecoveryKeyConfigurationError ? error : new Error("Could not prepare password recovery mail")));
};

/** @type {EmailWorker} */
module.exports = new EmailWorker();
