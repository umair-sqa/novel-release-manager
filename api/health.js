const { json } = require("../lib/server");

module.exports = async function handler(req, res) {
  return json(res, 200, {
    ok: true,
    app: "Novel Release Manager",
    configured: Boolean(process.env.APP_ACCESS_PASSWORD && process.env.SESSION_SECRET && process.env.STATE_ENCRYPTION_KEY)
  });
};
