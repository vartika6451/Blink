// utils/friendUtils.js
/** Returns the two user ids in ascending order, the canonical form stored in Friendship. */
export const orderedPair = (a, b) => (String(a) < String(b) ? [a, b] : [b, a]);
