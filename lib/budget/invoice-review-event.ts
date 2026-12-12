/**
 * Ask the Payments list to open "Review & send" for one expected payment's
 * invoice. Other Budget panels use it after creating or finding that invoice.
 */
export const REVIEW_INVOICE_EVENT = "sastra:review-invoice";

export type ReviewInvoiceDetail = { paymentId: string };

export function requestInvoiceReview(paymentId: string) {
  window.dispatchEvent(
    new CustomEvent<ReviewInvoiceDetail>(REVIEW_INVOICE_EVENT, { detail: { paymentId } })
  );
  // Show the Payments tab at that payment.
  window.location.hash = `mou-payment-${paymentId}`;
}
