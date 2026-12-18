/** Only compare with the reporter. A missing identity cannot prove independence.
 * Store a boolean for consumers plus a flag to distinguish unknown from self-review.
 */
export function reviewerDecision(approver, reporter) {
  const reviewerKnown = Boolean(approver && reporter);
  return { independentReviewer: reviewerKnown && approver !== reporter, reviewerKnown };
}

export function reviewerStatus(review) {
  if (review.reviewerKnown === false || typeof review.independentReviewer !== 'boolean') return 'unknown';
  return review.independentReviewer ? 'yes' : 'no';
}
