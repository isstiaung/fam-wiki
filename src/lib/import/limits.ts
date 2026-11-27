/**
 * How many records one import request writes. An import runs as a series of
 * small requests driven by the admin's browser (like a backup restore),
 * because a Worker request has a cap on D1 queries and each record costs
 * several (the record, its version, nickname rows, validation, the title
 * hook). Ten keeps a step to around a hundred queries; a sheet of 300 people
 * and their links is then some 70 short requests instead of one that would
 * hit the cap. Shared with the browser, so no server imports here.
 */
export const STEP_SIZE = 10
