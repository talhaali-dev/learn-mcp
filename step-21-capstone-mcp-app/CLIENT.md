# Northline Industrial Supply

Northline is a fictional distributor used for the capstone. The requirements and baseline figures below are scenario assumptions. Acceptance results describe tests against synthetic data.

## Discovery brief

Northline has one warehouse, four purchasing staff, and two managers. Three suppliers email a full CSV price list each week. A typical file has 250 lines. Staff copy prices into a spreadsheet and chase missing or unrecognized SKUs. The team estimates 20 minutes per file. A buyer prepares purchase orders in chat. A manager may approve the next day, and receiving staff need to see orders that have been waiting more than seven days.

- Run supplier file imports in the background, show counts and failed row numbers, and keep successful rows when some fail. Replayed messages must not apply prices twice. A manager who loses approval authority mid-import must not cause further writes.
- Keep approval and delivery state across Worker restarts. Approval requires a current manager. Record a reminder after seven days without delivery. A removed requester or demoted approver must not trigger a later protected transition.
- Show a stock table, reorder form, purchase-order card, operational dashboard, and company plan. Use Stripe test-mode checkout outside chat.

## Proposal

Start with a single stock location, USD prices, internal approval, and one full receipt per order. Northline sends approved orders to suppliers using its existing email process. The application shows reminders in the order card. The proposed pilot price is USD 79 per company per month, subject to measured Worker, Queue, Workflow, D1 and Neon costs. At 250 rows per file, 25-row batches produce 10 queue messages per file, about 130 per month at three files per week. Retries and deadline wake-ups add to that usage. The scenario establishes the workload for costing. It supplies no observed time savings or customer feedback.

## Acceptance scenarios

| In the fictional client's words | Expected result | Evidence |
| --- | --- | --- |
| “I need to see which prices were rejected while the good prices still go through.” | A malformed row is reported and valid rows update the supplier catalog. | Local pass. The Worker applied one price and reported three rejected rows. |
| “If that CSV job gets delivered twice, I don’t want the old prices reapplied.” | Finished rows are skipped on replay. | Local pass. A database regression replays a message after a newer price is present. |
| “A buyer should never be able to approve their own order using a staff account.” | The server enforces current manager role before approval. | Local pass. The Worker denies approval on an invited staff account. |
| “When we receive the order, I need the stock to increase once.” | A repeated receipt does not duplicate movement rows. | Local pass. Repeating receipt leaves the stock increase at three units. |
| “Show me which orders need chasing even after I close the chat.” | Workflow status and the delivery reminder remain visible on the order. | Local component checks pass. The reminder write uses an overdue fixture, and the order widget renders it. The full seven-day timer is pending. |

The actual demo, client feedback, and independent acceptance session are pending. A classmate can role-play Northline for the submission's client-validation requirement.
