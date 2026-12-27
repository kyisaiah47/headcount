// The play families. They are invented. Their payments are real testnet ones.
export const CHILDREN = ['Amara', 'Ben', 'Chiyo', 'Dev', 'Elsie', 'Femi', 'Gita', 'Hugo'].map(
  (name) => ({ name }),
);

export const TEACHER = 'Ms Okafor';
export const PARENT = 'Ben’s dad';
export const APPROVER_NAMES = { teacher: TEACHER, parent: PARENT };
export const COACH_FIRM = 'Lindale Coaches';

/** Who does what the first time. `percent` is of the price. Hugo’s family forgets. */
export const FIRST_ROUND = [
  { place: 1, percent: 100 },
  { place: 2, percent: 50 },
  { place: 3, percent: 100 },
  { place: 4, percent: 175 },
  { place: 5, percent: 100 },
  { place: 6, percent: 100, wrongToken: true },
  { place: 7, percent: 100, to: 99 },
];
