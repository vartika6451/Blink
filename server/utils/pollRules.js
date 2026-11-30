// utils/pollRules.js
import { ValidationError } from "./validate.js";

export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 6;

const clean = (v) => String(v).replace(/\s+/g, " ").trim();

/** @returns {{question: string, options: string[], multiple: boolean}} */
export const validatePollInput = (input) => {
  if (!input || typeof input !== "object") throw new ValidationError("Poll details are required");
  if (typeof input.question !== "string") throw new ValidationError("A poll needs a question");
  const question = clean(input.question);
  if (question.length < 1 || question.length > 200) throw new ValidationError("The question must be 1 to 200 characters");

  if (!Array.isArray(input.options) || input.options.some((o) => typeof o !== "string")) throw new ValidationError("Options must be a list of text");
  const options = input.options.map(clean).filter(Boolean);
  if (options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) throw new ValidationError(`A poll needs ${MIN_OPTIONS} to ${MAX_OPTIONS} options`);
  if (options.some((o) => o.length > 80)) throw new ValidationError("Each option must be at most 80 characters");
  if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) throw new ValidationError("Options must be different from each other");

  if (input.multiple !== undefined && typeof input.multiple !== "boolean") throw new ValidationError("multiple must be true or false");
  return { question, options, multiple: input.multiple === true };
};

/** Checks a vote against the poll. An empty list withdraws the voter's choices. */
export const validateVote = (optionIds, { multiple, validOptionIds }) => {
  if (!Array.isArray(optionIds) || optionIds.some((o) => typeof o !== "string")) throw new ValidationError("optionIds must be a list");
  const unique = [...new Set(optionIds)];
  if (unique.some((id) => !validOptionIds.includes(id))) throw new ValidationError("That option is not part of this poll");
  if (!multiple && unique.length > 1) throw new ValidationError("Choose only one option");
  return unique;
};

export const pollQuestionText = (question) => `📊 ${question}`;
