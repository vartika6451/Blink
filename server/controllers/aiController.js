import { assist, getAiSettings, setAiConsent } from "../services/aiService.js";

const wrap = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    next(err);
  }
};

export const status = wrap(async (req, res) => {
  res.json({ success: true, ...(await getAiSettings(req.user.id)) });
});

export const updateSettings = wrap(async (req, res) => {
  res.json({ success: true, ...(await setAiConsent(req.user.id, req.body?.aiConsent)) });
});

export const runAssist = wrap(async (req, res) => {
  res.json({ success: true, ...(await assist(req.user, req.body)) });
});
